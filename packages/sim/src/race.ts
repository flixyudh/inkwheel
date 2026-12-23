import { BotBrain, DEFAULT_BOT_TIERS, tierForRating, type BotTier, type BotTierParams } from './bot.js';
import { HASH_EVERY, INPUT_EARLY_TICKS, INPUT_LATE_TICKS, SNAPSHOT_EVERY, SWAP_COOLDOWN_TICKS, TICK_HZ } from './constants.js';
import { stateHash } from './hash.js';
import { hashString } from './prng.js';
import { RacerSim, type RacerState } from './racer.js';
import { DEFAULT_CIRCLE, validateWheel, wheelId, type WheelPoints } from './stroke.js';
import type { Track } from './track.js';

export type Controller = 'player' | 'bot';

export interface SeatSpec {
  /** Player id, or null for a bot seat. */
  playerId: string | null;
  botTier?: BotTier;
  /** Player's rating, used to pick a takeover bot. */
  rating?: number;
}

export interface RaceOptions {
  track: Track;
  seats: SeatSpec[];
  seed: number;
  /** Wrap-up after the winner, ticks (GDD: up to 20 s). */
  wrapUpTicks?: number;
  /** Hard stop for a race nobody finishes, ticks. */
  maxTicks?: number;
  botParams?: Partial<Record<BotTier, BotTierParams>>;
  /** Replay mode: no bot brains; all wheels come from the log. */
  replay?: boolean;
}

export interface AppliedWheel {
  tick: number;
  points: WheelPoints;
}

export interface SeatRuntime {
  index: number;
  spec: SeatSpec;
  racer: RacerSim;
  controller: Controller;
  brain: BotBrain | null;
  /** Bot used while the player is away. */
  takeover: BotBrain | null;
  log: AppliedWheel[];
  queue: AppliedWheel[];
  awayTicks: number;
  leftRace: boolean;
  strikes: number;
  /** Ticks since the last wheel (idle detection). */
  lastWheelTick: number;
}

export type WheelSubmitResult =
  | { ok: true; appliedAt: number; late: boolean }
  | { ok: false; reason: 'invalid' | 'cooldown' | 'future' | 'finished' | 'not_player' };

export interface FinishEvent {
  seat: number;
  place: number;
  ms: number;
}

export interface SeatResult {
  seat: number;
  playerId: string | null;
  botTier: BotTier | null;
  place: number;
  finished: boolean;
  /** Finish time, or null for a racer ranked by distance. */
  finishMs: number | null;
  distance: number;
  leftRace: boolean;
  awayMs: number;
  wheelsUsed: number;
  falls: number;
  strikes: number;
}

export interface RacerSnapshot {
  seat: number;
  x: number;
  y: number;
  angle: number;
  chassisAngle: number;
  wheelId: number;
  checkpoint: number;
  controller: Controller;
  finished: boolean;
  progress: number;
}

/**
 * A whole race: up to 8 racers, each in its own world, stepped together at 60 Hz.
 * Tick 0 is GO. Wheels drawn before GO (during intro and countdown) are applied at tick 0.
 */
export class RaceSim {
  readonly track: Track;
  readonly seats: SeatRuntime[];
  readonly seed: number;
  tick = 0;
  ended = false;
  firstFinishTick = -1;
  private readonly wrapUpTicks: number;
  private readonly maxTicks: number;
  private readonly botParams: Record<BotTier, BotTierParams>;
  private readonly replay: boolean;
  private readonly finishes: FinishEvent[] = [];
  private started = false;

  constructor(opts: RaceOptions) {
    this.track = opts.track;
    this.seed = opts.seed >>> 0;
    this.replay = !!opts.replay;
    this.wrapUpTicks = opts.wrapUpTicks ?? 20 * TICK_HZ;
    this.maxTicks = opts.maxTicks ?? Math.max(5 * 60 * TICK_HZ, Math.round((opts.track.targetMs / 1000) * 3 * TICK_HZ));
    this.botParams = { ...DEFAULT_BOT_TIERS, ...(opts.botParams ?? {}) } as Record<BotTier, BotTierParams>;
    this.seats = opts.seats.map((spec, index) => {
      const racer = new RacerSim(opts.track);
      const isBot = spec.playerId === null;
      const tier = spec.botTier ?? 'racer';
      const brain =
        isBot && !this.replay ? new BotBrain(tier, this.seatSeed(index, 'bot'), this.botParams[tier]) : null;
      return {
        index,
        spec,
        racer,
        controller: isBot ? 'bot' : 'player',
        brain,
        takeover: null,
        log: [],
        queue: [],
        awayTicks: 0,
        leftRace: false,
        strikes: 0,
        lastWheelTick: 0,
      } satisfies SeatRuntime;
    });
    // Bots "draw" their first wheel during the intro.
    if (!this.replay) {
      for (const s of this.seats) {
        if (s.brain) {
          const d = s.brain.firstWheel(this.track, -INPUT_EARLY_TICKS * 4);
          s.queue.push({ tick: Math.min(0, d.tick), points: d.points });
        }
      }
    }
  }

  private seatSeed(index: number, tag: string): number {
    return (hashString(`${this.seed}:${index}:${tag}`) ^ this.seed) >>> 0;
  }

  /** Queues a player's wheel. `tick` is the client's stamp (negative before GO). */
  submitWheel(seatIndex: number, tick: number, points: unknown): WheelSubmitResult {
    const s = this.seats[seatIndex];
    if (!s || s.spec.playerId === null) return { ok: false, reason: 'not_player' };
    if (s.racer.finished) return { ok: false, reason: 'finished' };
    const v = validateWheel(points);
    if (!v.ok) {
      s.strikes++;
      return { ok: false, reason: 'invalid' };
    }
    if (tick > this.tick + INPUT_EARLY_TICKS) {
      s.strikes++;
      return { ok: false, reason: 'future' };
    }
    const lastQueued = s.queue.length ? s.queue[s.queue.length - 1]!.tick : s.racer.lastSwapTick;
    if (this.started && tick - lastQueued < SWAP_COOLDOWN_TICKS && tick >= 0) {
      s.strikes++;
      return { ok: false, reason: 'cooldown' };
    }
    let at = tick;
    let late = false;
    if (this.started && tick < this.tick) {
      if (this.tick - tick > INPUT_LATE_TICKS) {
        at = this.tick;
        late = true;
      } else {
        // Applied at the stamped tick would need a rewind; the server applies it now and tells the
        // client to replay from here (late = true) when the stamp is in the past.
        at = this.tick;
        late = tick !== this.tick;
      }
    }
    if (!this.started && at > 0) at = 0;
    if (!this.started) at = 0;
    s.queue.push({ tick: at, points: points as WheelPoints });
    s.queue.sort((a, b) => a.tick - b.tick);
    return { ok: true, appliedAt: at, late };
  }

  /** Switches a seat between the player and a takeover bot (disconnects, hidden tab, idle). */
  setController(seatIndex: number, c: Controller): void {
    const s = this.seats[seatIndex];
    if (!s || s.spec.playerId === null || s.controller === c) return;
    s.controller = c;
    if (c === 'bot' && !s.takeover && !this.replay) {
      const tier = tierForRating(s.spec.rating ?? 1500);
      s.takeover = new BotBrain(tier, this.seatSeed(s.index, `takeover:${this.tick}`), this.botParams[tier]);
    }
  }

  /** Marks a player as having tapped Leave race; a bot drives to the finish. */
  leave(seatIndex: number): void {
    const s = this.seats[seatIndex];
    if (!s || s.spec.playerId === null) return;
    s.leftRace = true;
    this.setController(seatIndex, 'bot');
  }

  private applyDue(s: SeatRuntime): void {
    while (s.queue.length && s.queue[0]!.tick <= this.tick) {
      const w = s.queue.shift()!;
      s.racer.setWheel(w.points, this.tick);
      s.racer.wheelId = wheelId(w.points);
      s.log.push({ tick: this.tick, points: w.points });
      s.lastWheelTick = this.tick;
    }
  }

  /** Advances the race by one tick. Returns finishes that happened on this tick. */
  step(): FinishEvent[] {
    if (this.ended) return [];
    const events: FinishEvent[] = [];
    if (!this.started) {
      this.started = true;
      for (const s of this.seats) {
        this.applyDue(s);
        if (!s.racer.hasWheel) {
          s.racer.setWheel(DEFAULT_CIRCLE, 0);
          s.racer.wheelId = wheelId(DEFAULT_CIRCLE);
          s.log.push({ tick: 0, points: DEFAULT_CIRCLE });
        }
      }
    }
    for (const s of this.seats) {
      if (!this.replay && this.tick % 6 === 0 && !s.racer.finished) {
        const brain = s.controller === 'bot' ? (s.brain ?? s.takeover) : null;
        if (brain) {
          const d = brain.think(this.track, s.racer.state().x, this.tick);
          if (d && this.tick - s.racer.lastSwapTick >= SWAP_COOLDOWN_TICKS) {
            s.queue.push({ tick: this.tick, points: d.points });
          }
        }
      }
      this.applyDue(s);
      if (s.spec.playerId !== null && s.controller === 'bot' && !s.racer.finished) s.awayTicks++;
      const wasFinished = s.racer.finished;
      s.racer.step(this.tick);
      if (!wasFinished && s.racer.finished) {
        const place = this.finishes.length + 1;
        const ev = { seat: s.index, place, ms: Math.round((s.racer.finishedTick * 1000) / TICK_HZ) };
        this.finishes.push(ev);
        events.push(ev);
        if (this.firstFinishTick < 0) this.firstFinishTick = this.tick;
      }
    }
    this.tick++;
    const allDone = this.seats.every((s) => s.racer.finished);
    if (
      allDone ||
      (this.firstFinishTick >= 0 && this.tick - this.firstFinishTick >= this.wrapUpTicks) ||
      this.tick >= this.maxTicks
    ) {
      this.ended = true;
    }
    return events;
  }

  /** Runs until the race ends (servers step tick by tick; tests and replays use this). */
  runToEnd(): void {
    while (!this.ended) this.step();
  }

  snapshot(): RacerSnapshot[] {
    return this.seats.map((s) => {
      const st = s.racer.state();
      return {
        seat: s.index,
        x: st.x,
        y: st.y,
        angle: st.angle,
        chassisAngle: st.chassisAngle,
        wheelId: st.wheelId,
        checkpoint: st.checkpoint,
        controller: s.controller,
        finished: s.racer.finished,
        progress: s.racer.progress(),
      };
    });
  }

  /** Live positions: finishers by finish order, then by distance. */
  positions(): number[] {
    const order = this.seats.map((s) => s.index);
    order.sort((a, b) => this.compareSeats(a, b));
    return order;
  }

  private compareSeats(a: number, b: number): number {
    const ra = this.seats[a]!.racer;
    const rb = this.seats[b]!.racer;
    if (ra.finished && rb.finished) return ra.finishedTick - rb.finishedTick || a - b;
    if (ra.finished) return -1;
    if (rb.finished) return 1;
    return rb.progress() - ra.progress() || a - b;
  }

  results(): SeatResult[] {
    const order = this.positions();
    return order.map((seat, i) => {
      const s = this.seats[seat]!;
      return {
        seat,
        playerId: s.spec.playerId,
        botTier: s.spec.playerId === null ? (s.spec.botTier ?? 'racer') : null,
        place: i + 1,
        finished: s.racer.finished,
        finishMs: s.racer.finished ? Math.round((s.racer.finishedTick * 1000) / TICK_HZ) : null,
        distance: Math.round(s.racer.progress() * 100) / 100,
        leftRace: s.leftRace || (s.spec.playerId !== null && s.controller === 'bot' && this.ended),
        awayMs: Math.round((s.awayTicks * 1000) / TICK_HZ),
        wheelsUsed: s.log.length,
        falls: s.racer.falls,
        strikes: s.strikes,
      };
    });
  }

  stateOf(seat: number): RacerState {
    return this.seats[seat]!.racer.state();
  }

  hashOf(seat: number): number {
    return stateHash(this.stateOf(seat));
  }

  get isSnapshotTick(): boolean {
    return this.tick % SNAPSHOT_EVERY === 0;
  }

  get isHashTick(): boolean {
    return this.tick % HASH_EVERY === 0;
  }

  /** The applied wheels of every seat, for storage and replay. */
  inputLogs(): AppliedWheel[][] {
    return this.seats.map((s) => s.log.slice());
  }

  dispose(): void {
    for (const s of this.seats) s.racer.dispose();
  }
}

/** Re-simulates a stored race from its input logs. Used by the replay audit and by support. */
export function replayRace(
  track: Track,
  seats: SeatSpec[],
  logs: AppliedWheel[][],
  seed: number,
  opts: { wrapUpTicks?: number; maxTicks?: number } = {},
): SeatResult[] {
  const race = new RaceSim({ track, seats, seed, replay: true, ...opts });
  const cursors = logs.map(() => 0);
  while (!race.ended) {
    for (let i = 0; i < logs.length; i++) {
      const log = logs[i]!;
      while (cursors[i]! < log.length && log[cursors[i]!]!.tick === race.tick) {
        race.seats[i]!.queue.push({ tick: race.tick, points: log[cursors[i]!]!.points });
        cursors[i]!++;
      }
    }
    race.step();
  }
  const res = race.results();
  race.dispose();
  return res;
}
