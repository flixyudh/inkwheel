import { TRACK_INDEX } from '@inkwheel/catalog';
import type { GameConfig } from '@inkwheel/config';
import { getDb, sql, type Tx } from '@inkwheel/db';
import type { League, Loadout, Mode, RaceResultDto, RewardBundle } from '@inkwheel/proto';
import { encodeInputLog, type AppliedWheel, type SeatResult, type Track } from '@inkwheel/sim';
import { applyEconomy } from './economy.js';
import { addXp } from './progression.js';
import { glicko2, opponentsFor, type Rating } from './glicko.js';
import { applyLp, lpForResult, type LeaguePos } from './leagues.js';
import { progressMissions, type MissionEvent } from './missions.js';
import { localDate } from './time.js';
import { vk } from './valkey.js';
import { log } from './log.js';
import { toPlayer } from './publish.js';
import { pushBadges } from './inbox.js';

export interface RaceSeatMeta {
  slot: number;
  playerId: string | null;
  name: string;
  botTier: string | null;
  rating: number;
  loadout: Partial<Loadout>;
  /** Player tapped Leave race or was idle-handed (no rewards outside Ranked). */
  tappedLeave: boolean;
  idle: boolean;
  emotes: number;
  partyId: string | null;
}

export interface RaceRecord {
  raceId: string;
  mode: Mode;
  trackId: string;
  track: Track;
  seasonId: number | null;
  seed: number;
  roomId: string;
  eventId: string | null;
  configVersion: number;
  startedAt: Date;
  endedAt: Date;
  wrapUpTicks: number;
  maxTicks: number;
  /** World Tour: stars the bot field was set for (3 = Ace field). */
  tourStarGoal?: number;
  clanNight?: string | null;
  region: string;
  voided?: boolean;
}

const FAMILY: Record<Mode, string | null> = { quick: 'casual', event: 'casual', friends: null, tour: null, ranked: 'ranked' };

/** Stores a finished race and pays every real player, one transaction per player, idempotent. */
export async function recordRace(rec: RaceRecord, results: SeatResult[], seats: RaceSeatMeta[], logs: AppliedWheel[][], cfg: GameConfig): Promise<Map<string, RaceResultDto>> {
  const db = getDb();
  const bySlot = new Map(seats.map((s) => [s.slot, s]));
  await db.transaction().execute(async (tx) => {
    await tx
      .insertInto('races')
      .values({
        id: rec.raceId,
        mode: rec.mode,
        track_id: rec.trackId,
        season_id: rec.seasonId,
        seed: rec.seed,
        room_id: rec.roomId,
        event_id: rec.eventId,
        started_at: rec.startedAt,
        ended_at: rec.endedAt,
        config_version: rec.configVersion,
        wrap_up_ticks: rec.wrapUpTicks,
        max_ticks: rec.maxTicks,
        voided: !!rec.voided,
      })
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
    for (const r of results) {
      const s = bySlot.get(r.seat)!;
      await tx
        .insertInto('race_entries')
        .values({
          race_id: rec.raceId,
          slot: r.seat,
          player_id: s.playerId,
          bot_tier: s.botTier,
          bot_name: s.playerId ? null : s.name,
          rating: s.rating,
          place: r.place,
          finish_ms: r.finishMs,
          distance: r.distance,
          left_race: r.leftRace || s.tappedLeave,
          away_ms: r.awayMs,
          wheels_used: r.wheelsUsed,
          falls: r.falls,
          strikes: r.strikes,
        })
        .onConflict((oc) => oc.columns(['race_id', 'slot']).doNothing())
        .execute();
      await tx
        .insertInto('race_inputs')
        .values({ race_id: rec.raceId, slot: r.seat, player_id: s.playerId, inputs: Buffer.from(encodeInputLog(logs[r.seat] ?? [])) })
        .onConflict((oc) => oc.columns(['race_id', 'slot']).doNothing())
        .execute();
    }
  });

  const entriesDto: RaceResultDto['entries'] = results.map((r) => {
    const s = bySlot.get(r.seat)!;
    return {
      slot: r.seat,
      playerId: s.playerId,
      name: s.name,
      isBot: s.playerId === null,
      place: r.place,
      finishMs: r.finishMs,
      distance: r.distance,
      leftRace: r.leftRace || s.tappedLeave,
      awayMs: r.awayMs,
      loadout: s.loadout,
      lpDelta: null,
    };
  });

  // Ratings: one Glicko-2 update per mode family, bots at half weight.
  const family = FAMILY[rec.mode];
  const ratingUpdates = new Map<string, Rating>();
  if (family && !rec.voided) {
    const order = results.map((r) => {
      const s = bySlot.get(r.seat)!;
      return { id: s.playerId ?? `bot:${r.seat}`, isBot: !s.playerId, rating: { rating: s.rating, rd: s.playerId ? 200 : 120, vol: 0.06 } };
    });
    const real = order.filter((o) => !o.isBot).map((o) => o.id);
    if (real.length) {
      const rows = await db.selectFrom('ratings').selectAll().where('family', '=', family).where('player_id', 'in', real).execute();
      for (const row of rows) {
        const o = order.find((x) => x.id === row.player_id)!;
        o.rating = { rating: Number(row.rating), rd: Number(row.rd), vol: Number(row.vol) };
      }
      const opps = opponentsFor(order, cfg.matchmaking.botResultWeight);
      for (const o of order) if (!o.isBot) ratingUpdates.set(o.id, glicko2(o.rating, opps.get(o.id) ?? []));
    }
  }

  // Friends in this race (first race with a friend each day gives 100 XP).
  const realIds = seats.filter((s) => s.playerId).map((s) => s.playerId!);
  const friendPairs = new Set<string>();
  if (realIds.length > 1) {
    const fr = await db.selectFrom('friendships').select(['a', 'b']).where('a', 'in', realIds).where('b', 'in', realIds).execute();
    for (const f of fr) {
      friendPairs.add(f.a as string);
      friendPairs.add(f.b as string);
    }
  }
  const clanOf = new Map<string, string>();
  if (realIds.length) {
    const cm = await db.selectFrom('clan_members').select(['player_id', 'clan_id']).where('player_id', 'in', realIds).execute();
    for (const c of cm) clanOf.set(c.player_id as string, c.clan_id as string);
  }

  const out = new Map<string, RaceResultDto>();
  // Players are paid in parallel (each in its own transaction); a failure for one never blocks the others.
  await Promise.all(
    results.map(async (r) => {
      const s = bySlot.get(r.seat);
      if (!s?.playerId) return;
      try {
        const me = await payPlayer(rec, r, s, cfg, {
          ratingAfter: ratingUpdates.get(s.playerId) ?? null,
          family,
          withFriend: friendPairs.has(s.playerId),
          clanId: clanOf.get(s.playerId) ?? null,
          withClanmate: [...clanOf.entries()].some(([pid, cid]) => pid !== s.playerId && cid === clanOf.get(s.playerId!)),
        });
        const entry = entriesDto.find((e) => e.slot === r.seat)!;
        entry.lpDelta = me.rewards.lp;
        out.set(s.playerId, { raceId: rec.raceId, mode: rec.mode, trackId: rec.trackId, endedAt: rec.endedAt.toISOString(), entries: entriesDto, me });
      } catch (e) {
        log.error({ err: e, raceId: rec.raceId, playerId: s.playerId }, 'paying race rewards failed; the replay audit will retry');
      }
    }),
  );
  // Every player's DTO shares the same entries (with LP deltas filled in).
  for (const v of out.values()) v.entries = entriesDto;
  return out;
}

interface PayCtx {
  ratingAfter: Rating | null;
  family: string | null;
  withFriend: boolean;
  clanId: string | null;
  withClanmate: boolean;
}

async function payPlayer(rec: RaceRecord, r: SeatResult, s: RaceSeatMeta, cfg: GameConfig, ctx: PayCtx): Promise<NonNullable<RaceResultDto['me']>> {
  const playerId = s.playerId!;
  const db = getDb();
  const left = s.tappedLeave || (rec.mode === 'ranked' && r.leftRace);
  const away = r.awayMs > 0 && !left;
  const noRewards = (s.tappedLeave && rec.mode !== 'ranked') || s.idle || rec.voided;
  const rw = cfg.rewards;
  const place = r.place;
  const top3 = place <= 3 && r.finished;
  const player = await db.selectFrom('players').select(['time_zone']).where('id', '=', playerId).executeTakeFirstOrThrow();
  const tz = player.time_zone as string;
  const day = localDate(tz);
  const reward = { xp: 0, coins: 0, passXp: 0, lp: null as number | null, stars: null as number | null, tickets: 0, clanPoints: 0 };
  let missionsProgressed: NonNullable<RaceResultDto['me']>['missionsProgressed'] = [];
  let levelUp: NonNullable<RaceResultDto['me']>['levelUp'] = null;
  let leagueInfo: NonNullable<RaceResultDto['me']>['league'] = null;
  let bestTime = false;

  await db.transaction().execute(async (tx) => {
    const key = `race:${rec.raceId}:${playerId}`;
    const done = await tx.selectFrom('economy_changes').select('result').where('idempotency_key', '=', key).executeTakeFirst();
    if (done) return;
    if (!noRewards) {
      reward.xp = (r.finished ? rw.xpFinish : Math.round(rw.xpFinish / 2)) + (r.finished ? (rw.xpPlacement[place - 1] ?? 0) : 0);
      reward.coins = rw.coinsPlacement[place - 1] ?? 0;
      reward.passXp = rw.passXpRace + (top3 ? rw.passXpTop3 : 0);
      if (ctx.withFriend) {
        const ds = await tx.selectFrom('daily_state').select('friend_bonus').where('player_id', '=', playerId).where('day', '=', day).executeTakeFirst();
        if (!ds?.friend_bonus) {
          reward.xp += rw.xpFriendDaily;
          await sql`insert into daily_state (player_id, day, friend_bonus) values (${playerId}, ${day}, true)
            on conflict (player_id, day) do update set friend_bonus = true`.execute(tx);
        }
      }
      if (rec.mode === 'event' && rec.eventId) reward.tickets = [20, 16, 13, 10, 8, 6, 5, 4][place - 1] ?? 4;
      if (ctx.clanId) {
        reward.clanPoints = rw.clanPointsRace + (top3 ? rw.clanPointsTop3 : 0);
        await sql`update clan_members set weekly_points = weekly_points + ${reward.clanPoints} where player_id = ${playerId}`.execute(tx);
        await sql`update clans set points = points + ${reward.clanPoints}, weekly_points = weekly_points + ${reward.clanPoints} where id = ${ctx.clanId}`.execute(tx);
        if (rec.clanNight === ctx.clanId) {
          await tx.insertInto('clan_race_results').values({ clan_id: ctx.clanId, race_id: rec.raceId, player_id: playerId, points: 9 - place }).execute();
        }
      }
    }
    // Ranked LP (also charged for leaving).
    if (rec.mode === 'ranked' && rec.seasonId && !rec.voided) {
      await tx.insertInto('league_state').values({ player_id: playerId, season_id: rec.seasonId }).onConflict((oc) => oc.columns(['player_id', 'season_id']).doNothing()).execute();
      const ls = await tx.selectFrom('league_state').selectAll().where('player_id', '=', playerId).where('season_id', '=', rec.seasonId).forUpdate().executeTakeFirstOrThrow();
      const before: LeaguePos = { league: ls.league as League, division: Number(ls.division), lp: Number(ls.lp) };
      const delta = lpForResult(cfg, place, left, before.league);
      const res = applyLp(before, delta, cfg, { protect: Number(ls.protect_races), fromLeave: left });
      const peakOrder = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master', 'legend'];
      const peak = peakOrder.indexOf(res.pos.league) > peakOrder.indexOf(ls.peak as string) ? res.pos.league : (ls.peak as string);
      await tx
        .updateTable('league_state')
        .set({
          league: res.pos.league,
          division: res.pos.division,
          lp: res.pos.lp,
          peak,
          protect_races: res.promoted ? cfg.leagues.protectRaces : Math.max(0, Number(ls.protect_races) - 1),
          races: Number(ls.races) + 1,
        })
        .where('player_id', '=', playerId)
        .where('season_id', '=', rec.seasonId)
        .execute();
      await tx.updateTable('race_entries').set({ lp_delta: delta }).where('race_id', '=', rec.raceId).where('slot', '=', r.seat).execute();
      reward.lp = delta;
      leagueInfo = { before, after: res.pos, promoted: res.promoted, demoted: res.demoted };
      if (res.pos.league === 'master' || res.pos.league === 'legend') await vk().zadd(`lb:league:${rec.seasonId}:${rec.region}`, res.pos.lp, playerId);
    }
    if (ctx.ratingAfter && ctx.family) {
      await sql`insert into ratings (player_id, family, rating, rd, vol, games) values (${playerId}, ${ctx.family}, ${ctx.ratingAfter.rating}, ${ctx.ratingAfter.rd}, ${ctx.ratingAfter.vol}, 1)
        on conflict (player_id, family) do update set rating = excluded.rating, rd = excluded.rd, vol = excluded.vol, games = ratings.games + 1`.execute(tx);
    }
    // World Tour stars.
    if (rec.mode === 'tour' && !noRewards) {
      let stars = 0;
      if (r.finished && place <= 3) stars = 1;
      if (r.finished && place === 1) stars = 2;
      if (r.finished && place === 1 && (rec.tourStarGoal ?? 0) >= 3) stars = 3;
      reward.stars = stars;
      if (stars > 0 || r.finishMs) {
        await sql`insert into tour_stars (player_id, track_id, stars, best_ms) values (${playerId}, ${rec.trackId}, ${stars}, ${r.finishMs})
          on conflict (player_id, track_id) do update set stars = greatest(tour_stars.stars, excluded.stars),
          best_ms = case when excluded.best_ms is null then tour_stars.best_ms when tour_stars.best_ms is null then excluded.best_ms else least(tour_stars.best_ms, excluded.best_ms) end`.execute(tx);
      }
    }
    // Best time and leaderboards.
    // Weather changes the physics, so only clear-weather times count toward best times and leaderboards.
    if (r.finished && r.finishMs && !rec.voided && !rec.track.weather) {
      const prev = await tx.selectFrom('best_times').select('best_ms').where('player_id', '=', playerId).where('track_id', '=', rec.trackId).executeTakeFirst();
      if (!prev || Number(prev.best_ms) > r.finishMs) {
        bestTime = true;
        await sql`insert into best_times (player_id, track_id, best_ms) values (${playerId}, ${rec.trackId}, ${r.finishMs})
          on conflict (player_id, track_id) do update set best_ms = excluded.best_ms, set_at = now()`.execute(tx);
        await vk().zadd(`lb:${rec.trackId}:${rec.region}`, r.finishMs, playerId);
      }
    }
    // Stats.
    await sql`update players set races_total = races_total + 1,
      wins_total = wins_total + ${place === 1 && r.finished ? 1 : 0},
      podiums_total = podiums_total + ${top3 ? 1 : 0}, last_seen_at = now() where id = ${playerId}`.execute(tx);
    // Missions.
    if (!noRewards) {
      const meta = TRACK_INDEX.find((t) => t.id === rec.trackId);
      const world = meta?.worldId;
      const passedHints = rec.track.hints.filter((h) => h.x < rec.track.start.x + r.distance);
      const all: MissionEvent[] = [
        { metric: 'races_finished', amount: r.finished ? 1 : 0 },
        { metric: 'top3', amount: top3 ? 1 : 0 },
        { metric: 'wins', amount: place === 1 && r.finished ? 1 : 0 },
        { metric: 'races_in_world', amount: 1, world },
        { metric: 'top3_in_world', amount: top3 ? 1 : 0, world },
        { metric: 'water_crossed', amount: r.falls === 0 ? passedHints.filter((h) => h.type === 'water').length : 0 },
        { metric: 'stairs_climbed', amount: passedHints.filter((h) => h.type === 'stairs').length },
        { metric: 'win_few_wheels', amount: top3 && r.wheelsUsed <= 5 ? 1 : 0 },
        { metric: 'race_with_friend', amount: ctx.withFriend ? 1 : 0 },
        { metric: 'race_with_clanmate', amount: ctx.withClanmate ? 1 : 0 },
        { metric: 'tour_stars', amount: reward.stars ?? 0 },
        { metric: 'wheels_drawn', amount: r.wheelsUsed },
        { metric: 'ranked_races', amount: rec.mode === 'ranked' ? 1 : 0 },
        { metric: 'no_falls_race', amount: r.finished && r.falls === 0 ? 1 : 0 },
        { metric: 'quick_races', amount: rec.mode === 'quick' ? 1 : 0 },
        { metric: 'event_races', amount: rec.mode === 'event' ? 1 : 0 },
        { metric: 'checkpoints', amount: rec.track.checkpoints.filter((c) => c.x < rec.track.start.x + r.distance).length },
        { metric: 'emotes_used', amount: s.emotes },
        { metric: 'distance_m', amount: Math.round(r.distance) },
      ];
      const ev = all.filter((e) => e.amount > 0);
      missionsProgressed = await progressMissions(tx, playerId, tz, ev);
    }
    // Level and pass XP.
    const xpRes = await addXp(tx, playerId, reward.xp, cfg);
    const levelRewards: RewardBundle = xpRes.levelUp?.rewards ?? {};
    const items = xpRes.items;
    if (xpRes.levelUp) levelUp = xpRes.levelUp;
    if (rec.seasonId && reward.passXp) {
      await sql`insert into pass_progress (player_id, season_id, pass_xp) values (${playerId}, ${rec.seasonId}, ${reward.passXp})
        on conflict (player_id, season_id) do update set pass_xp = pass_progress.pass_xp + ${reward.passXp}`.execute(tx);
    }
    await applyEconomy(
      {
        playerId,
        idempotencyKey: key,
        reason: 'race_reward',
        ref: rec.raceId,
        currency: { coins: reward.coins + (levelRewards.coins ?? 0), eventTickets: reward.tickets && rec.eventId ? { [rec.eventId]: reward.tickets } : undefined },
        items,
      },
      cfg,
      tx,
    );
  });
  // Pushes after commit.
  void pushBadges(playerId).catch(() => undefined);
  const w = await db.selectFrom('wallets').selectAll().where('player_id', '=', playerId).executeTakeFirst();
  if (w) void toPlayer(playerId, { t: 'wallet', d: { coins: Number(w.coins), gems: Number(w.gems), eventTickets: (typeof w.event_tickets === 'string' ? JSON.parse(w.event_tickets) : w.event_tickets) as Record<string, number> } });
  if (levelUp) void toPlayer(playerId, { t: 'popup', d: { kind: 'level_up', priority: 1, payload: levelUp, id: `level_up:${rec.raceId}` } });
  const lg = leagueInfo as NonNullable<RaceResultDto['me']>['league'];
  if (lg && (lg.promoted || lg.demoted)) void toPlayer(playerId, { t: 'popup', d: { kind: lg.promoted ? 'league_promoted' : 'league_demoted', priority: 1, payload: lg, id: `league:${rec.raceId}` } });
  if (rec.mode === 'ranked' && s.tappedLeave) {
    // Leaving Ranked on purpose 10 or more times in 24 hours flags the account for review.
    const n = await vk().incr(`leaves:${playerId}`);
    if (n === 1) await vk().expire(`leaves:${playerId}`, 86400);
    if (n === cfg.moderation.leaveWarnPer24h) {
      await getDb().insertInto('account_flags').values({ player_id: playerId, kind: 'ranked_leaving', detail: JSON.stringify({ count: n }) }).execute();
    }
  }
  return {
    slot: r.seat,
    rewards: reward,
    missionsProgressed,
    levelUp,
    league: lg,
    leftRace: left,
    away,
    bestTime,
    doubleCoinsAvailable: !noRewards && reward.coins > 0,
  };
}
