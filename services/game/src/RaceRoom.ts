import { BOT_NAMES, ITEMS, TRACK_INDEX, WORLDS } from '@inkwheel/catalog';
import { loadTrack } from '@inkwheel/catalog/tracks-node';
import type { GameConfig } from '@inkwheel/config';
import { activeConfig, applyTwist, resolveWeather, weatherIds, CLEAR, type ResolvedWeather, currentSeason, loadEvent, log, type LiveEvent, recordRace, sendInbox, vk, type RaceRecord, type RaceSeatMeta } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import { QUICK_CHAT } from '@inkwheel/catalog';
import type { Loadout, Mode, RaceResultDto, RoomPhase, RoomStateView, SeatView } from '@inkwheel/proto';
import { DEFAULT_BOT_TIERS, Prng, RaceSim, SNAPSHOT_EVERY, TICK_HZ, encodeSnapshot, tiersForRating, wheelId, type BotTier, type Track } from '@inkwheel/sim';
import { Room, type Client } from '@colyseus/core';
import { randomUUID, randomInt } from 'node:crypto';
import { readTicket } from './tickets.js';
import { loadRoomPlayer, type RoomPlayer } from './players.js';

export interface RaceRoomOptions {
  mode: Mode;
  region: string;
  trackId?: string;
  hostId?: string;
  code?: string;
  eventId?: string;
  clanNight?: string | null;
  tourStarGoal?: number;
  avgRating?: number;
}

interface Seat {
  slot: number;
  player: RoomPlayer | null;
  botName: string | null;
  botTier: BotTier | null;
  botLoadout: Partial<Loadout>;
  client: Client | null;
  joinedAt: number;
  ready: boolean;
  tappedLeave: boolean;
  hiddenSince: number | null;
  emotes: number;
  lastEmoteAt: number;
  idle: boolean;
  partyId: string | null;
}

const MAX_SEATS = 8;
/** Test-only speed-up (GAME_TIME_SCALE); always 1 in production. */
const SCALE = Math.max(1, Number(process.env.GAME_TIME_SCALE ?? 1));
const WHEEL_SEND = 'race.wheelShape';

function freeLoadout(rng: Prng): Partial<Loadout> {
  const pick = (slot: string) => {
    const pool = ITEMS.filter((i) => i.slot === slot && !i.hidden && (i.rarity === 'common' || i.rarity === 'rare'));
    return pool.length ? rng.pick(pool).id : null;
  };
  return { rider: pick('rider'), vehicle: pick('vehicle'), ink: pick('ink'), trail: pick('trail'), frame: pick('frame') };
}

/**
 * One race room for every mode (Backend spec, Room lifecycle). Matchmade rooms close after one
 * race; Friends rooms return to their lobby. The sim runs at 60 Hz with a fixed-step accumulator.
 */
export class RaceRoom extends Room {
  override maxClients = MAX_SEATS;
  override autoDispose = true;
  private opts!: RaceRoomOptions;
  private cfg!: GameConfig;
  private cfgVersion = 0;
  private seats: Seat[] = [];
  private phase: RoomPhase = 'filling';
  private trackId: string | null = null;
  private track: Track | null = null;
  private sim: RaceSim | null = null;
  private raceId: string | null = null;
  private seed = 0;
  private fillEndsAt: number | null = null;
  private phaseEndsAt: number | null = null;
  private goAt: number | null = null;
  private wheelsSent: number[] = [];
  private hostId: string | null = null;
  private botFill = true;
  private botTier: BotTier = 'racer';
  private weatherPick = 'random';
  private weather: ResolvedWeather = CLEAR;
  private hostLocked = false;
  private kicked = new Map<string, number>();
  private acc = 0;
  private startedAt: Date | null = null;
  private recentChat: { from: { id: string; name: string }; body?: string; quickId?: number; ts: number }[] = [];
  private rng = new Prng(randomInt(2 ** 31));
  private lastProgress = new Map<number, { x: number; at: number }>();
  private closing = false;

  override async onCreate(options: RaceRoomOptions): Promise<void> {
    this.opts = options;
    const { config, version } = await activeConfig();
    this.cfg = config;
    this.cfgVersion = version;
    if (options.mode === 'tour') this.maxClients = 1;
    this.hostId = options.hostId ?? null;
    this.trackId = options.trackId ?? null;
    // Friends rooms and matchmade rooms both wait in a lobby. A matchmade room starts searching (and its fill timer)
    // only when its first player presses Play; tour races still start on join.
    this.phase = options.mode === 'tour' ? 'filling' : 'lobby';
    this.botFill = options.mode === 'friends';
    if (options.mode === 'friends') this.autoDispose = false;
    if (this.waits()) this.clock.setInterval(() => this.idleCheck(), 30_000);
    await this.syncMetadata();
    this.registerMessages();
    this.setSimulationInterval((dt) => this.update(dt), 1000 / TICK_HZ);
    this.setPatchRate(null as unknown as number);
  }

  // ---------------- join, leave, reconnect ----------------

  override onAuth(_client: Client, options: { ticket?: string }): { playerId: string } {
    const pid = readTicket(options.ticket, this.roomId);
    if (!pid) throw new Error('bad ticket');
    if (this.kicked.has(pid) && Date.now() - this.kicked.get(pid)! < this.cfg.race.kickBanMs) throw new Error('kicked');
    return { playerId: pid };
  }

  override async onJoin(client: Client, _options: unknown, auth?: { playerId: string }): Promise<void> {
    const playerId = (auth ?? (client.auth as { playerId: string })).playerId;
    client.userData = { playerId };
    const existing = this.seats.find((s) => s.player?.id === playerId);
    if (existing) {
      // Rejoin: the seat is kept for the whole race; control returns at the next tick.
      if (existing.client && existing.client !== client) existing.client.leave(4001, 'SESSION_REPLACED');
      existing.client = client;
      existing.hiddenSince = null;
      if (this.sim && existing.player) this.sim.setController(existing.slot, 'player');
      this.sendRacerState(client, existing.slot);
      this.broadcastState();
      return;
    }
    if (this.isLocked()) {
      client.leave(4002, 'ROOM_LOCKED');
      return;
    }
    const family = this.opts.mode === 'ranked' ? 'ranked' : 'casual';
    const player = await loadRoomPlayer(playerId, this.cfg, family);
    const partyId = (await vk().get(`partyof:${playerId}`)) ?? null;
    // Everything above awaited: the room may have locked or filled meanwhile, so look again and take the seat in one synchronous step.
    if (this.isLocked() || (this.phase !== 'filling' && this.phase !== 'lobby')) {
      client.leave(4002, 'ROOM_LOCKED');
      return;
    }
    const slot = this.freeSlot();
    if (slot < 0) {
      client.leave(4003, 'ROOM_FULL');
      return;
    }
    this.seats.push({
      slot,
      player,
      botName: null,
      botTier: null,
      botLoadout: {},
      client,
      joinedAt: Date.now(),
      ready: false,
      tappedLeave: false,
      hiddenSince: null,
      emotes: 0,
      lastEmoteAt: 0,
      idle: false,
      partyId,
    });
    if (!this.hostId && this.waits()) this.hostId = playerId;
    await this.setPresence(playerId, 'room');
    this.broadcastState();
    await this.syncMetadata();
    if (this.opts.mode === 'tour') void this.lockAndStart();
    else if (this.seats.filter((s) => s.player).length >= MAX_SEATS && this.opts.mode !== 'friends' && this.phase === 'filling') void this.lockAndStart();
  }

  override async onLeave(client: Client, code?: number): Promise<void> {
    if (this.phase === 'racing' && code !== 1000) log.info({ roomId: this.roomId, code, playerId: (client.userData as { playerId?: string } | undefined)?.playerId }, 'player left mid-race');
    const pid = (client.userData as { playerId?: string } | undefined)?.playerId;
    const seat = this.seats.find((s) => s.client === client);
    if (!seat) return;
    seat.client = null;
    if (this.phase === 'results' && this.sim) {
      // The race is being recorded: the seat stays so the record matches the sim; a Friends room drops it when it returns to the lobby.
      if (pid) await this.setPresence(pid, 'menu');
      return;
    }
    if (!this.isLocked() || this.phase === 'lobby' || this.phase === 'results') {
      // Before lock, leaving frees the seat and leaves no record.
      this.seats = this.seats.filter((s) => s !== seat);
      if (pid) await this.setPresence(pid, 'menu');
      if (pid && this.hostId === pid) this.migrateHost();
      this.broadcastState();
      await this.syncMetadata();
      return;
    }
    // After lock: a bot takes the seat; the player may come back at any time during the race.
    if (this.sim) this.sim.setController(seat.slot, 'bot');
    this.broadcastState();
  }

  override async disconnect(closeCode?: number): Promise<unknown> {
    // Closing a room mid-race is unexpected: log who asked.
    if (this.phase === 'racing' || this.phase === 'intro' || this.phase === 'countdown') log.warn({ roomId: this.roomId, phase: this.phase, closeCode, stack: new Error().stack?.split('\n').slice(2, 6).join(' | ') }, 'room closed mid-race');
    return super.disconnect(closeCode);
  }

  override async onDispose(): Promise<void> {
    if (this.sim && !this.sim.ended) {
      // Server shutdown mid-race: finish the race in fast-forward so nobody loses the result.
      try {
        this.sim.runToEnd();
        await this.finishRace();
      } catch (err) {
        log.error({ err, raceId: this.raceId }, 'could not finish race on dispose');
      }
    }
    this.sim?.dispose();
    if (this.opts.code) await vk().del(`roomcode:${this.opts.code}`);
    await vk().zrem(`mm:${this.opts.mode}:${this.opts.region}`, this.roomId);
  }

  // ---------------- messages ----------------

  private seatOf(client: Client): Seat | undefined {
    return this.seats.find((s) => s.client === client);
  }

  private registerMessages(): void {
    this.onMessage('room.ready', (client) => {
      const s = this.seatOf(client);
      if (s) {
        s.ready = true;
        this.broadcastState();
      }
    });

    this.onMessage('race.wheel', (client, msg: { tick?: number; points?: number[] }) => {
      const s = this.seatOf(client);
      if (!s || !this.sim || !s.player) return;
      if (this.phase !== 'intro' && this.phase !== 'countdown' && this.phase !== 'racing' && this.phase !== 'wrapup') return;
      const tick = Number.isInteger(msg?.tick) ? (msg.tick as number) : this.sim.tick;
      const r = this.sim.submitWheel(s.slot, tick, msg?.points);
      if (!r.ok) {
        client.send('race.wheelAck', { tick, ok: false, reason: r.reason });
        void this.checkStrikes(s);
        return;
      }
      this.lastProgress.set(s.slot, { x: this.sim.stateOf(s.slot).x, at: Date.now() });
      s.idle = false;
      client.send('race.wheelAck', { tick, ok: true, appliedAt: r.appliedAt });
      if (r.late) this.sendRacerState(client, s.slot, 'late');
    });

    // Latency for the HUD connection icon (amber over 250 ms).
    this.onMessage('race.ping', (client, msg: { t?: number }) => client.send('race.pong', { t: msg?.t ?? 0 }));

    this.onMessage('race.emote', (client, msg: { emoteId?: string }) => {
      const s = this.seatOf(client);
      if (!s || !s.player || typeof msg?.emoteId !== 'string') return;
      if (Date.now() - s.lastEmoteAt < 3000) return;
      if (!s.player.loadout.emotes.includes(msg.emoteId)) return;
      s.lastEmoteAt = Date.now();
      s.emotes++;
      this.broadcast('race.emote', { seat: s.slot, emoteId: msg.emoteId });
    });

    this.onMessage('race.leave', (client) => {
      const s = this.seatOf(client);
      if (!s || !this.sim) return;
      s.tappedLeave = true;
      this.sim.leave(s.slot);
      this.broadcastState();
    });

    this.onMessage('race.visibility', (client, msg: { hidden?: boolean }) => {
      const s = this.seatOf(client);
      if (!s) return;
      s.hiddenSince = msg?.hidden ? Date.now() : null;
      if (!msg?.hidden && this.sim && s.player && !s.tappedLeave) this.sim.setController(s.slot, 'player');
    });

    this.onMessage('room.chat', (client, msg: { body?: string; quickId?: number }) => void this.onChat(client, msg));

    this.onMessage('room.host.track', (client, msg: { trackId?: string }) => {
      if (!this.isHost(client) || this.isLocked()) return;
      const t = TRACK_INDEX.find((x) => x.id === msg?.trackId);
      if (!t) return;
      // Only worlds every seated player has unlocked.
      if (!this.seats.every((s) => !s.player || s.player.worldsUnlocked.includes(t.worldId))) return client.send('room.error', { code: 'LOCKED_LEVEL' });
      this.trackId = t.id;
      this.broadcastState();
    });
    this.onMessage('room.host.weather', (client, msg: { weather?: string }) => {
      if (!this.isHost(client) || this.isLocked()) return;
      const w = msg?.weather;
      if (w !== 'random' && w !== 'clear' && !(typeof w === 'string' && weatherIds(this.cfg).includes(w))) return;
      this.weatherPick = w;
      this.broadcastState();
    });
    this.onMessage('room.host.botFill', (client, msg: { on?: boolean }) => {
      if (!this.isWaitHost(client) || this.isLocked()) return;
      this.botFill = !!msg?.on;
      this.broadcastState();
    });
    this.onMessage('room.host.botTier', (client, msg: { tier?: string }) => {
      if (!this.isHost(client) || this.isLocked()) return;
      if (msg?.tier && msg.tier in DEFAULT_BOT_TIERS) this.botTier = msg.tier as BotTier;
      this.broadcastState();
    });
    this.onMessage('room.host.lock', (client, msg: { locked?: boolean }) => {
      if (!this.isHost(client) || this.isLocked()) return;
      this.hostLocked = !!msg?.locked;
      void this.syncMetadata();
      this.broadcastState();
    });
    this.onMessage('room.host.kick', (client, msg: { playerId?: string }) => {
      if (!this.isHost(client) || this.isLocked() || !msg?.playerId) return;
      const s = this.seats.find((x) => x.player?.id === msg.playerId);
      if (!s || s.player?.id === this.hostId) return;
      this.kicked.set(msg.playerId, Date.now());
      s.client?.send('room.kicked', { reason: 'host' });
      s.client?.leave(4004, 'ROOM_KICKED');
    });
    // Quick, Ranked and Event: the first player presses Play. With bots on, the race starts at once with bots in the empty seats;
    // otherwise the room opens to the matchmaker for its fill window, and bots fill whatever is still empty.
    this.onMessage('room.play', (client) => {
      if (this.opts.mode === 'friends' || this.opts.mode === 'tour' || !this.isWaitHost(client) || this.phase !== 'lobby') return;
      if (this.botFill && this.opts.mode === 'quick') return void this.lockAndStart();
      const ms = (this.cfg.race.fillWindowMs as Record<string, number>)[this.opts.mode] ?? 8000;
      this.phase = 'filling';
      this.fillEndsAt = Date.now() + ms;
      this.clock.setTimeout(() => void this.lockAndStart(), ms / SCALE);
      this.broadcastState();
      void this.syncMetadata();
      if (this.seats.filter((x) => x.player).length >= MAX_SEATS) void this.lockAndStart();
    });
    this.onMessage('room.host.start', (client) => {
      if (!this.isHost(client) || this.phase !== 'lobby') return;
      if (!this.trackId) return client.send('room.error', { code: 'VALIDATION' });
      void this.lockAndStart();
    });
    this.onMessage('room.again', (client) => {
      if (this.opts.mode !== 'friends' || this.phase !== 'results') return;
      const s = this.seatOf(client);
      if (s) {
        s.ready = true;
        this.broadcastState();
      }
    });
  }

  /** True for rooms that wait in a lobby for a host: Friends rooms and the first player's matchmade room. */
  private waits(): boolean {
    return this.opts.mode !== 'tour';
  }

  /** The host of a waiting matchmade room (Quick, Ranked, Event) while it is still in its lobby. */
  private isWaitHost(client: Client): boolean {
    const pid = (client.userData as { playerId?: string })?.playerId;
    if (this.opts.mode === 'friends') return pid === this.hostId;
    return this.waits() && this.phase === 'lobby' && pid === this.hostId;
  }

  private isHost(client: Client): boolean {
    return this.opts.mode === 'friends' && (client.userData as { playerId?: string })?.playerId === this.hostId;
  }

  private async onChat(client: Client, msg: { body?: string; quickId?: number }): Promise<void> {
    const s = this.seatOf(client);
    if (!s?.player) return;
    // Room chat is pre-race, post-race and Friends lobby only.
    if (this.phase === 'racing' || this.phase === 'intro' || this.phase === 'countdown') return;
    if (s.player.muted) return client.send('room.error', { code: 'CHAT_MUTED' });
    const ok = await vk().set(`rchat:${s.player.id}`, '1', 'PX', this.cfg.limits.chatMinIntervalMs, 'NX');
    if (ok !== 'OK') return client.send('room.error', { code: 'CHAT_RATE_LIMIT' });
    const entry: { from: { id: string; name: string }; body?: string; quickId?: number; ts: number } = { from: { id: s.player.id, name: s.player.name }, ts: Date.now() };
    if (typeof msg?.quickId === 'number') {
      if (!QUICK_CHAT.some((q) => q.id === msg.quickId)) return;
      if (!s.player.quickChatStrangers && !s.player.freeChatStrangers) return client.send('room.error', { code: 'CHAT_PARENT_OFF' });
      entry.quickId = msg.quickId;
    } else {
      const body = String(msg?.body ?? '').trim();
      if (!body || body.length > this.cfg.limits.chatMessageMax) return;
      // Under-16s may only use quick-chat with players who are not their friends.
      if (!s.player.freeChatStrangers) return client.send('room.error', { code: 'CHAT_QUICK_ONLY' });
      entry.body = body;
    }
    this.recentChat.push(entry);
    if (this.recentChat.length > 100) this.recentChat.shift();
    await vk().rpush(`roomchat:${this.roomId}`, JSON.stringify(entry));
    await vk().ltrim(`roomchat:${this.roomId}`, -100, -1);
    await vk().expire(`roomchat:${this.roomId}`, 3 * 86400);
    for (const other of this.seats) {
      if (!other.client || !other.player) continue;
      const blocked = await vk().sismember(`blocks:${other.player.id}`, s.player.id);
      const muted = await vk().sismember(`mutes:${other.player.id}`, s.player.id);
      // Players who may see only quick-chat do not receive free text from strangers.
      if (entry.body && !other.player.freeChatStrangers && other.player.id !== s.player.id) continue;
      if (!blocked && !muted) other.client.send('room.chat', entry);
    }
  }

  private async checkStrikes(s: Seat): Promise<void> {
    if (!this.sim || !s.player) return;
    const strikes = this.sim.seats[s.slot]!.strikes;
    if (strikes === 5) {
      await getDb().insertInto('account_flags').values({ player_id: s.player.id, kind: 'input_strikes', detail: JSON.stringify({ strikes }), race_id: this.raceId }).execute();
    }
  }

  // ---------------- lifecycle ----------------

  private isLocked(): boolean {
    return !(this.phase === 'filling' || this.phase === 'lobby');
  }

  private freeSlot(): number {
    for (let i = 0; i < this.maxClients; i++) if (!this.seats.some((s) => s.slot === i)) return i;
    return -1;
  }

  private migrateHost(): void {
    const next = this.seats.filter((s) => s.player && s.client).sort((a, b) => a.joinedAt - b.joinedAt)[0];
    this.hostId = next?.player?.id ?? null;
    if (next?.player) this.broadcast('room.hostChanged', { hostId: next.player.id, name: next.player.name });
  }

  private idleCheck(): void {
    if (!this.waits() || this.phase !== 'lobby') return;
    const humans = this.seats.filter((s) => s.player && s.client);
    // A matchmade waiting room is for the next minute or two, not for hours.
    const limit = this.opts.mode === 'friends' ? this.cfg.race.friendsRoomIdleCloseMs : 3 * 60_000;
    if (!humans.length || Date.now() - (this.lastActivity ?? this.createdAt.getTime()) > limit) {
      this.broadcast('room.closed', { reason: 'idle' });
      void this.disconnect();
    }
  }
  private lastActivity: number | null = null;
  private createdAt = new Date();

  private pickTrack(): string {
    if (this.trackId) return this.trackId;
    const humans = this.seats.filter((s) => s.player).map((s) => s.player!);
    if (this.opts.mode === 'event' && this.event?.tracks.length) return this.rng.pick(this.event.tracks);
    if (this.opts.mode === 'ranked') {
      // Season pool, worlds everyone has unlocked.
      return this.rng.pick(this.rankedPool.length ? this.rankedPool : TRACK_INDEX.map((t) => t.id));
    }
    const unlocked = WORLDS.filter((w) => humans.every((h) => h.worldsUnlocked.includes(w.id))).map((w) => w.id);
    const pool = TRACK_INDEX.filter((t) => unlocked.includes(t.worldId));
    return this.rng.pick(pool.length ? pool : TRACK_INDEX.filter((t) => t.worldId === 1)).id;
  }
  private rankedPool: string[] = [];
  private event: LiveEvent | null = null;

  /** True from the first call to lockAndStart until the room returns to its lobby: the fill timer and the eighth join can both ask to start. */
  private starting = false;

  private async lockAndStart(): Promise<void> {
    if (this.starting) return;
    if (this.isLocked() && this.phase !== 'results') return;
    const humans = this.seats.filter((s) => s.player);
    if (!humans.length) {
      void this.disconnect();
      return;
    }
    this.starting = true;
    if (this.opts.mode === 'ranked') this.rankedPool = (await currentSeason(this.cfg)).ranked_pool;
    if (this.opts.mode === 'event' && this.opts.eventId) this.event = await loadEvent(this.opts.eventId);
    this.phase = 'locked';
    await this.lock();
    this.lastActivity = Date.now();
    // Fill empty seats with bots (a spread of tiers around the room's rating).
    const want = this.opts.mode === 'friends' ? (this.botFill ? MAX_SEATS : humans.length) : this.opts.mode === 'tour' ? MAX_SEATS : MAX_SEATS;
    const avg = humans.reduce((a, s) => a + s.player!.rating, 0) / humans.length;
    const newbie = humans.every((s) => s.player!.racesTotal < this.cfg.bots.newPlayerRookieRaces);
    const n = want - this.seats.length;
    let tiers: BotTier[];
    if (this.opts.mode === 'tour') tiers = Array.from({ length: n }, (_, i) => this.tourTier(i));
    else if (this.opts.mode === 'friends') tiers = Array.from({ length: n }, () => this.botTier);
    else if (newbie) tiers = Array.from({ length: n }, () => 'rookie');
    else tiers = tiersForRating(avg, n, this.rng);
    const usedNames = new Set<string>();
    for (let i = 0; i < n; i++) {
      let name = this.rng.pick(BOT_NAMES);
      while (usedNames.has(name)) name = this.rng.pick(BOT_NAMES);
      usedNames.add(name);
      this.seats.push({
        slot: this.freeSlotForBot(),
        player: null,
        botName: name,
        botTier: tiers[i]!,
        botLoadout: freeLoadout(this.rng),
        client: null,
        joinedAt: Date.now(),
        ready: true,
        tappedLeave: false,
        hiddenSince: null,
        emotes: 0,
        lastEmoteAt: 0,
        idle: false,
        partyId: null,
      });
    }
    this.seats.sort((a, b) => a.slot - b.slot);
    this.trackId = this.pickTrack();
    // An event twist changes the physics equally for every racer in the event.
    this.raceId = randomUUID();
    this.seed = randomInt(2 ** 31);
    // Weather changes physics for everyone alike; ranked and World Tour stay clear (see resolveWeather).
    this.weather = resolveWeather({
      cfg: this.cfg,
      mode: this.opts.mode,
      worldId: TRACK_INDEX.find((x) => x.id === this.trackId)?.worldId ?? 1,
      seed: this.seed,
      eventWeather: this.event?.twist?.weather,
      hostPick: this.weatherPick,
    });
    this.track = applyTwist(loadTrack(this.trackId), this.event?.twist, this.weather);
    this.wheelsSent = [];
    this.sim = new RaceSim({
      track: this.track,
      seed: this.seed,
      seats: this.seats.map((s) => (s.player ? { playerId: s.player.id, rating: s.player.rating } : { playerId: null, botTier: s.botTier! })),
      wrapUpTicks: Math.round((this.cfg.race.wrapUpMs / 1000) * TICK_HZ),
      botParams: this.cfg.bots.tiers as never,
    });
    for (const s of humans) await vk().set(`activerace:${s.player!.id}`, JSON.stringify({ raceId: this.raceId, roomId: this.roomId }), 'EX', 3600);
    for (const s of humans) await this.setPresence(s.player!.id, 'race');
    this.phase = 'intro';
    log.info({ roomId: this.roomId, humans: humans.length, seats: this.seats.length }, 'race starting');
    this.phaseEndsAt = Date.now() + this.cfg.race.introMs;
    this.goAt = this.phaseEndsAt + this.cfg.race.countdownMs;
    this.broadcastState();
    await this.syncMetadata();
    const introMs = this.cfg.race.introMs / SCALE;
    const countMs = this.cfg.race.countdownMs / SCALE;
    this.clock.setTimeout(() => {
      this.phase = 'countdown';
      this.phaseEndsAt = this.goAt;
      this.broadcastState();
    }, introMs);
    this.clock.setTimeout(() => {
      this.phase = 'racing';
      this.phaseEndsAt = null;
      this.startedAt = new Date();
      this.acc = 0;
      this.broadcastState();
    }, introMs + countMs);
  }

  private freeSlotForBot(): number {
    for (let i = 0; i < MAX_SEATS; i++) if (!this.seats.some((s) => s.slot === i)) return i;
    return this.seats.length;
  }

  /** World Tour: the field matches the star goal; the Ace field is the three-star challenge. */
  private tourTier(i: number): BotTier {
    if ((this.opts.tourStarGoal ?? 1) >= 3) return 'ace';
    const t = TRACK_INDEX.find((x) => x.id === this.trackId);
    const w = t?.worldId ?? 1;
    const base: BotTier[] = w <= 2 ? ['rookie', 'casual'] : w <= 5 ? ['casual', 'racer'] : w <= 9 ? ['racer', 'pro'] : ['pro', 'ace'];
    return base[i % 2]!;
  }

  // ---------------- simulation ----------------

  private update(dt: number): void {
    if (!this.sim || this.phase !== 'racing' && this.phase !== 'wrapup') return;
    this.acc += dt * SCALE;
    const stepMs = 1000 / TICK_HZ;
    let steps = 0;
    while (this.acc >= stepMs && steps < 8 * SCALE && !this.sim.ended) {
      this.acc -= stepMs;
      steps++;
      this.tickOnce();
    }
    if (this.acc > stepMs * 8 * SCALE) this.acc = 0;
  }

  private tickOnce(): void {
    const sim = this.sim!;
    const now = Date.now();
    // Hidden tab for 5 s, or idle (no wheel and no progress for 30 s): a bot takes over.
    for (const s of this.seats) {
      if (!s.player || s.tappedLeave) continue;
      const rt = sim.seats[s.slot]!;
      if (s.hiddenSince && now - s.hiddenSince > this.cfg.race.hiddenTabTakeoverMs && rt.controller === 'player') sim.setController(s.slot, 'bot');
      if (sim.tick % 60 === 0 && rt.controller === 'player' && !rt.racer.finished) {
        const lp = this.lastProgress.get(s.slot);
        const x = rt.racer.state().x;
        if (!lp || Math.abs(x - lp.x) > 2) this.lastProgress.set(s.slot, { x, at: now });
        else if (now - lp.at > this.cfg.race.idleHandOffMs) {
          s.idle = true;
          sim.setController(s.slot, 'bot');
        }
      }
    }
    const fin = sim.step();
    // Every wheel applied this tick (players, bots and takeovers) goes to every client once, by id.
    for (let i = 0; i < sim.seats.length; i++) {
      const seat = sim.seats[i]!;
      const sent = this.wheelsSent[i] ?? 0;
      if (seat.log.length > sent) {
        for (const w of seat.log.slice(sent)) this.broadcast(WHEEL_SEND, { seat: i, wheelId: wheelId(w.points), points: w.points, tick: w.tick });
        this.wheelsSent[i] = seat.log.length;
      }
    }
    for (const f of fin) {
      this.broadcast('race.finish', f);
      if (this.phase === 'racing') this.phase = 'wrapup';
    }
    if (sim.tick % SNAPSHOT_EVERY === 0) {
      const snap = encodeSnapshot(sim.tick, sim.snapshot());
      for (const s of this.seats) s.client?.sendBytes('race.snapshot', snap);
    }
    if (sim.isHashTick) {
      for (const s of this.seats) if (s.client) s.client.send('race.hash', { tick: sim.tick, hash: sim.hashOf(s.slot) });
    }
    if (sim.ended) void this.finishRace();
  }

  private sendRacerState(client: Client, slot: number, reason: 'late' | 'mismatch' | 'rejoin' = 'rejoin'): void {
    this.sendStateTo(client);
    if (!this.sim) return;
    client.send('race.resync', { tick: this.sim.tick, state: this.sim.stateOf(slot), reason, log: this.sim.seats[slot]!.log.slice(-1) });
  }

  private async finishRace(): Promise<void> {
    if (this.closing || !this.sim || !this.track || !this.raceId) return;
    this.closing = true;
    this.phase = 'results';
    log.info({ roomId: this.roomId, raceId: this.raceId, tick: this.sim.tick }, 'race finishing');
    const sim = this.sim;
    const results = sim.results();
    const s = this.opts.mode === 'ranked' || this.opts.mode === 'quick' || this.opts.mode === 'event' || this.opts.mode === 'tour' ? await currentSeason(this.cfg) : null;
    const rec: RaceRecord = {
      raceId: this.raceId,
      mode: this.opts.mode,
      trackId: this.trackId!,
      track: this.track,
      seasonId: s?.id ?? (await currentSeason(this.cfg)).id,
      seed: this.seed,
      roomId: this.roomId,
      eventId: this.opts.eventId ?? null,
      configVersion: this.cfgVersion,
      startedAt: this.startedAt ?? new Date(),
      endedAt: new Date(),
      wrapUpTicks: Math.round((this.cfg.race.wrapUpMs / 1000) * TICK_HZ),
      maxTicks: Math.max(5 * 60 * TICK_HZ, Math.round((this.track.targetMs / 1000) * 3 * TICK_HZ)),
      tourStarGoal: this.opts.tourStarGoal,
      clanNight: this.opts.clanNight ?? null,
      region: this.opts.region,
    };
    const meta: RaceSeatMeta[] = this.seats.map((st) => ({
      slot: st.slot,
      playerId: st.player?.id ?? null,
      name: st.player?.name ?? st.botName ?? 'Bot',
      botTier: st.botTier,
      rating: st.player?.rating ?? 1500,
      loadout: st.player?.loadout ?? st.botLoadout,
      tappedLeave: st.tappedLeave,
      idle: st.idle,
      emotes: st.emotes,
      partyId: st.partyId,
    }));
    let dtos = new Map<string, RaceResultDto>();
    if (meta.length !== results.length) log.warn({ roomId: this.roomId, mode: this.opts.mode, locked: this.isLocked(), results: results.map((r) => r.seat), seats: meta.map((m) => [m.slot, m.playerId ? 'p' : 'b']) }, 'seat list does not match the sim');
    const t0 = Date.now();
    try {
      dtos = await recordRace(rec, results, meta, sim.inputLogs(), this.cfg);
      const took = Date.now() - t0;
      if (took > 2000) log.warn({ raceId: this.raceId, took }, 'recording a race was slow');
    } catch (err) {
      log.error({ err, raceId: this.raceId }, 'recordRace failed');
    }
    for (const st of this.seats) {
      if (!st.player) continue;
      const dto = dtos.get(st.player.id);
      if (dto) await vk().set(`raceresult:${this.raceId}:${st.player.id}`, JSON.stringify(dto), 'EX', 7 * 86400);
      await vk().del(`activerace:${st.player.id}`);
      st.client?.send('race.results', dto ?? null);
      await this.setPresence(st.player.id, st.client ? 'room' : 'menu');
      if (this.opts.mode === 'ranked' && st.tappedLeave) {
        void sendInbox({ playerId: st.player.id, type: 'moderation', titleKey: 'inbox.leave_penalty.title', bodyKey: 'inbox.leave_penalty.body', params: { lp: this.cfg.race.leavePenaltyLp } });
      }
    }
    log.info({ roomId: this.roomId, raceId: this.raceId }, 'race results sent');
    this.broadcastState();
    sim.dispose();
    this.sim = null;
    if (this.opts.mode === 'friends') {
      // Friends rooms return to the lobby; bots leave, players stay.
      this.clock.setTimeout(() => this.backToLobby(), 15_000 / SCALE);
    } else {
      this.clock.setTimeout(() => void this.disconnect(), 30_000 / SCALE);
    }
  }

  private backToLobby(): void {
    this.seats = this.seats.filter((s) => s.player && s.client);
    for (const s of this.seats) {
      s.ready = false;
      s.tappedLeave = false;
      s.idle = false;
      s.emotes = 0;
    }
    this.phase = 'lobby';
    this.starting = false;
    this.raceId = null;
    this.closing = false;
    this.track = null;
    this.goAt = null;
    this.phaseEndsAt = null;
    void this.unlock();
    if (this.hostId && !this.seats.some((s) => s.player?.id === this.hostId)) this.migrateHost();
    this.broadcastState();
    void this.syncMetadata();
  }

  // ---------------- state ----------------

  private view(): RoomStateView {
    return {
      roomId: this.roomId,
      mode: this.opts.mode,
      phase: this.phase,
      trackId: this.trackId,
      twist: this.event?.twist ?? null,
      weather: this.weather.id === 'clear' ? null : { id: this.weather.id, windDir: this.weather.windDir, physics: this.weather.physics },
      weatherPick: this.weatherPick,
      weatherOptions: this.opts.mode === 'friends' ? ['random', 'clear', ...weatherIds(this.cfg).filter((i) => i !== 'clear')] : [],
      seats: this.seats.map(
        (s): SeatView => ({
          slot: s.slot,
          playerId: s.player?.id ?? null,
          name: s.player?.name ?? s.botName ?? 'Bot',
          isBot: !s.player,
          connected: !!s.client || !s.player,
          controller: this.sim ? this.sim.seats[s.slot]?.controller ?? 'player' : s.player ? 'player' : 'bot',
          loadout: s.player?.loadout ?? s.botLoadout,
          league: s.player?.league ?? null,
          clanTag: s.player?.clanTag ?? null,
          level: s.player?.level ?? 0,
          joinedAt: s.joinedAt,
          ready: s.ready,
        }),
      ),
      fillEndsAt: this.fillEndsAt,
      phaseEndsAt: this.phaseEndsAt,
      serverTime: Date.now(),
      hostId: this.hostId,
      code: this.opts.code ?? null,
      locked: this.hostLocked,
      botFill: this.botFill,
      botTier: this.botTier,
      raceId: this.raceId,
      seed: this.sim ? this.seed : null,
      goAt: this.goAt,
      clanNight: !!this.opts.clanNight,
    };
  }

  private sendStateTo(client: Client): void {
    client.send('room.state', this.view());
  }

  private broadcastState(): void {
    this.broadcast('room.state', this.view());
  }

  private async syncMetadata(): Promise<void> {
    const humans = this.seats.filter((s) => s.player);
    const avg = humans.length ? humans.reduce((a, s) => a + s.player!.rating, 0) / humans.length : (this.opts.avgRating ?? 1500);
    const free = MAX_SEATS - humans.length;
    await this.setMetadata({ mode: this.opts.mode, region: this.opts.region, avgRating: avg, free, phase: this.phase, players: humans.map((s) => s.player!.id), eventId: this.opts.eventId ?? null } as never);
    const key = `mm:${this.opts.mode}:${this.opts.region}`;
    if ((this.opts.mode === 'quick' || this.opts.mode === 'ranked' || this.opts.mode === 'event') && this.phase === 'filling' && free > 0) await vk().zadd(key, avg, this.roomId);
    else await vk().zrem(key, this.roomId);
    if (this.opts.mode === 'friends') {
      await vk().hset(`room:${this.roomId}`, { mode: 'friends', host: this.hostId ?? '', locked: this.hostLocked ? '1' : '0', phase: this.phase, players: JSON.stringify(humans.map((s) => s.player!.id)) });
      await vk().expire(`room:${this.roomId}`, 3 * 3600);
    }
  }

  private async setPresence(playerId: string, state: string): Promise<void> {
    await vk().hset(`presence:${playerId}`, { state, roomId: this.opts.mode === 'friends' ? this.roomId : '', updated: String(Date.now()) });
    await vk().expire(`presence:${playerId}`, 90);
    await vk().publish('rt:presence', JSON.stringify({ playerId, state, roomId: this.opts.mode === 'friends' ? this.roomId : undefined }));
  }

  /** Remote call from the matchmaker: can this party sit here? */
  canSeat(playerIds: string[]): boolean {
    if (this.isLocked() || this.hostLocked) return false;
    if (this.opts.mode !== 'friends' && this.phase !== 'filling') return false;
    return MAX_SEATS - this.seats.filter((s) => s.player).length >= playerIds.length;
  }

  /** Remote call: a sanction or ban ends a running seat (a bot finishes it; Ranked counts it as leaving). */
  kickPlayer(playerId: string, reason: string): void {
    const s = this.seats.find((x) => x.player?.id === playerId);
    if (!s) return;
    if (this.sim) {
      s.tappedLeave = true;
      this.sim.leave(s.slot);
    }
    s.client?.send('room.kicked', { reason });
    s.client?.leave(4005, reason);
  }
}

