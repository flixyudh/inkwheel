import { ITEMS, TRACK_INDEX, WORLDS } from '@inkwheel/catalog';
import { activeSanctions, applyEconomy, currentSeason, hasKind, leagueScore, ownedItems, rollChest, vk } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import type { League, LeaderboardEntry, LeagueState, RaceResultDto, TourResponse } from '@inkwheel/proto';
import { Type as T } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { ctx, fail } from '../http.js';

const WORLD_SET = (worldKey: string) => ITEMS.filter((i) => i.sources.includes('tour') && i.set === `world_${worldKey}`).map((i) => i.id);

async function names(ids: string[]): Promise<Map<string, { name: string; frame: string | null; clanTag: string | null }>> {
  if (!ids.length) return new Map();
  const rows = await getDb()
    .selectFrom('players')
    .leftJoin('loadouts', 'loadouts.player_id', 'players.id')
    .leftJoin('clan_members', 'clan_members.player_id', 'players.id')
    .leftJoin('clans', 'clans.id', 'clan_members.clan_id')
    .select(['players.id', 'players.display_name', 'loadouts.frame', 'clans.tag'])
    .where('players.id', 'in', ids)
    .where('players.status', '=', 'active')
    .execute();
  return new Map(rows.map((r) => [r.id as string, { name: r.display_name as string, frame: (r.frame as string) ?? null, clanTag: (r.tag as string) ?? null }]));
}

export async function competitiveRoutes(app: FastifyInstance): Promise<void> {
  app.get('/v1/leagues/me', async (req): Promise<LeagueState> => {
    const c = ctx(req);
    const s = await currentSeason(c.cfg);
    const ls = await getDb().selectFrom('league_state').selectAll().where('player_id', '=', c.playerId).where('season_id', '=', s.id).executeTakeFirst();
    const p = await getDb().selectFrom('players').select('level').where('id', '=', c.playerId).executeTakeFirstOrThrow();
    const ban = hasKind(await activeSanctions(c.playerId), 'ranked_ban');
    return {
      seasonId: s.id,
      league: (ls?.league as League) ?? 'bronze',
      division: Number(ls?.division ?? 3),
      lp: Number(ls?.lp ?? 0),
      peak: (ls?.peak as League) ?? 'bronze',
      protectRaces: Number(ls?.protect_races ?? 0),
      races: Number(ls?.races ?? 0),
      placement: Number(ls?.races ?? 0) < c.cfg.leagues.placementRaces,
      unlocked: Number(p.level) >= c.cfg.levels.unlocks.ranked,
      rankedBannedUntil: ban ? (ban.endsAt ?? 'permanent') : null,
      rewards: c.cfg.leagues.seasonRewardGems as Record<string, number>,
      leavePenalty: c.cfg.race.leavePenaltyLp,
    };
  });

  app.get('/v1/leagues/leaderboard', { schema: { querystring: T.Object({ region: T.Optional(T.String({ maxLength: 8 })), scope: T.Optional(T.Union([T.Literal('region'), T.Literal('friends')])) }) } }, async (req) => {
    const c = ctx(req);
    const q = req.query as { region?: string; scope?: string };
    const s = await currentSeason(c.cfg);
    const db = getDb();
    let rows: { player_id: string; league: string; division: number; lp: number }[];
    if (q.scope === 'friends') {
      const fr = await db.selectFrom('friendships').select(['a', 'b']).where((eb) => eb.or([eb('a', '=', c.playerId), eb('b', '=', c.playerId)])).execute();
      const ids = [c.playerId, ...fr.map((f) => (f.a === c.playerId ? f.b : f.a) as string)];
      rows = (await db.selectFrom('league_state').select(['player_id', 'league', 'division', 'lp']).where('season_id', '=', s.id).where('player_id', 'in', ids).execute()) as typeof rows;
    } else {
      const me = await db.selectFrom('players').select('country').where('id', '=', c.playerId).executeTakeFirstOrThrow();
      const region = q.region ?? (me.country as string);
      rows = (await db
        .selectFrom('league_state')
        .innerJoin('players', 'players.id', 'league_state.player_id')
        .select(['league_state.player_id', 'league_state.league', 'league_state.division', 'league_state.lp'])
        .where('league_state.season_id', '=', s.id)
        .where('players.country', '=', region)
        .where('players.status', '=', 'active')
        .orderBy(sql`case league_state.league when 'legend' then 7 when 'master' then 6 when 'diamond' then 5 when 'platinum' then 4 when 'gold' then 3 when 'silver' then 2 else 1 end`, 'desc')
        .orderBy('league_state.division', 'asc')
        .orderBy('league_state.lp', 'desc')
        .limit(100)
        .execute()) as typeof rows;
    }
    rows.sort((a, b) => leagueScore({ league: b.league as League, division: Number(b.division), lp: Number(b.lp) }) - leagueScore({ league: a.league as League, division: Number(a.division), lp: Number(a.lp) }));
    const nm = await names(rows.map((r) => r.player_id));
    const items: (LeaderboardEntry & { league: string; division: number })[] = rows
      .filter((r) => nm.has(r.player_id))
      .slice(0, 100)
      .map((r, i) => ({ rank: i + 1, playerId: r.player_id, name: nm.get(r.player_id)!.name, value: Number(r.lp), frame: nm.get(r.player_id)!.frame, clanTag: nm.get(r.player_id)!.clanTag, league: r.league, division: Number(r.division) }));
    return { seasonId: s.id, items };
  });

  // Events that are on now or start within 7 days (Mode picker and Home).
  app.get('/v1/events', async (req) => {
    const c = ctx(req);
    const now = new Date();
    const rows = await getDb()
      .selectFrom('events_live')
      .select(['id', 'kind', 'name', 'starts_at', 'ends_at', 'tracks', 'twist', 'status'])
      .where('ends_at', '>', now)
      .where('starts_at', '<', new Date(now.getTime() + 7 * 86400_000))
      .where('status', 'not in', ['ended', 'archived', 'cancelled'])
      .orderBy('starts_at', 'asc')
      .execute();
    const w = await getDb().selectFrom('wallets').select('event_tickets').where('player_id', '=', c.playerId).executeTakeFirst();
    const tickets = ((typeof w?.event_tickets === 'string' ? JSON.parse(w.event_tickets) : w?.event_tickets) ?? {}) as Record<string, number>;
    return {
      items: rows.map((r) => ({
        id: r.id as string,
        kind: r.kind as string,
        name: (typeof r.name === 'string' ? JSON.parse(r.name) : r.name) as Record<string, string>,
        startsAt: new Date(r.starts_at as Date).toISOString(),
        endsAt: new Date(r.ends_at as Date).toISOString(),
        tracks: r.tracks as string[],
        twist: (typeof r.twist === 'string' ? JSON.parse(r.twist) : r.twist) as Record<string, unknown>,
        live: new Date(r.starts_at as Date) <= now,
        tickets: tickets[r.id as string] ?? 0,
      })),
    };
  });

  app.get('/v1/tour', async (req): Promise<TourResponse & { unlocked: number[] }> => {
    const c = ctx(req);
    const db = getDb();
    const rows = await db.selectFrom('tour_stars').selectAll().where('player_id', '=', c.playerId).execute();
    const chests = await db.selectFrom('world_chests').selectAll().where('player_id', '=', c.playerId).execute();
    const p = await db.selectFrom('players').select('level').where('id', '=', c.playerId).executeTakeFirstOrThrow();
    const stars: TourResponse['stars'] = {};
    for (const r of rows) stars[r.track_id as string] = { stars: Number(r.stars), bestMs: r.best_ms === null ? null : Number(r.best_ms) };
    const worldChests: TourResponse['worldChests'] = {};
    for (const w of WORLDS) {
      const total = TRACK_INDEX.filter((t) => t.worldId === w.id).reduce((a, t) => a + (stars[t.id]?.stars ?? 0), 0);
      worldChests[w.id] = { stars: total, claimed: Number(chests.find((x) => Number(x.world_id) === w.id)?.claimed ?? 0), thresholds: c.cfg.rewards.worldChestStars };
    }
    return { stars, worldChests, unlocked: WORLDS.filter((w) => w.unlockLevel <= Number(p.level)).map((w) => w.id) };
  });

  app.post('/v1/tour/chests/:worldId/claim', { config: { idempotent: true } }, async (req) => {
    const c = ctx(req);
    const worldId = Number((req.params as { worldId: string }).worldId);
    const world = WORLDS.find((w) => w.id === worldId);
    if (!world) fail(404, 'NOT_FOUND');
    const db = getDb();
    const stars = await db.selectFrom('tour_stars').select(sql<number>`coalesce(sum(stars), 0)`.as('n')).where('player_id', '=', c.playerId).where('track_id', 'like', `w${String(worldId).padStart(2, '0')}t%`).executeTakeFirstOrThrow();
    const owned = await ownedItems(c.playerId);
    return db.transaction().execute(async (tx) => {
      await sql`insert into world_chests (player_id, world_id) values (${c.playerId}, ${worldId}) on conflict do nothing`.execute(tx);
      const wc = await tx.selectFrom('world_chests').select('claimed').where('player_id', '=', c.playerId).where('world_id', '=', worldId).forUpdate().executeTakeFirstOrThrow();
      const th = c.cfg.rewards.worldChestStars;
      const k = Number(wc.claimed);
      if (k >= th.length) fail(409, 'ALREADY_CLAIMED');
      if (Number(stars.n) < th[k]!) fail(409, 'NOT_READY', 'not enough stars', { need: th[k] });
      const chest = rollChest(c.cfg, 'world', owned);
      // The world's launch set comes with the chests: one piece per chest, the rest in the last one.
      const set = WORLD_SET(world.key).filter((i) => !owned.has(i));
      const setItems = k === th.length - 1 ? set : set.slice(0, 1);
      await tx.updateTable('world_chests').set({ claimed: k + 1 }).where('player_id', '=', c.playerId).where('world_id', '=', worldId).execute();
      if (k === th.length - 1) await tx.insertInto('achievements').values({ player_id: c.playerId, badge: `world_${world.key}` }).onConflict((oc) => oc.columns(['player_id', 'badge']).doNothing()).execute();
      const r = await applyEconomy(
        {
          playerId: c.playerId,
          idempotencyKey: `worldchest:${c.playerId}:${worldId}:${k}`,
          reason: 'tour_chest',
          ref: `w${worldId}`,
          currency: { coins: chest.coins },
          items: [...chest.items.map((i) => ({ itemId: i, source: 'chest' })), ...setItems.map((i) => ({ itemId: i, source: 'tour' }))],
        },
        c.cfg,
        tx,
      );
      return { ...r, chest: { coins: chest.coins, items: [...chest.items, ...setItems] } };
    });
  });

  app.get('/v1/leaderboards/tracks/:trackId', { schema: { querystring: T.Object({ scope: T.Optional(T.Union([T.Literal('region'), T.Literal('friends')])) }) } }, async (req) => {
    const c = ctx(req);
    const trackId = (req.params as { trackId: string }).trackId;
    if (!TRACK_INDEX.some((t) => t.id === trackId)) fail(404, 'NOT_FOUND');
    const db = getDb();
    const scope = (req.query as { scope?: string }).scope ?? 'region';
    let rows: { player_id: string; best_ms: number }[];
    if (scope === 'friends') {
      const fr = await db.selectFrom('friendships').select(['a', 'b']).where((eb) => eb.or([eb('a', '=', c.playerId), eb('b', '=', c.playerId)])).execute();
      const ids = [c.playerId, ...fr.map((f) => (f.a === c.playerId ? f.b : f.a) as string)];
      rows = (await db.selectFrom('best_times').select(['player_id', 'best_ms']).where('track_id', '=', trackId).where('player_id', 'in', ids).orderBy('best_ms').limit(100).execute()) as typeof rows;
    } else {
      const me = await db.selectFrom('players').select('country').where('id', '=', c.playerId).executeTakeFirstOrThrow();
      // The same board is asked for by every player in the country: compute it once every 20 seconds.
      const cacheKey = `lb:track:${trackId}:${me.country}`;
      const hit = await vk().get(cacheKey);
      if (hit) rows = JSON.parse(hit) as typeof rows;
      else {
      rows = (await db
        .selectFrom('best_times')
        .innerJoin('players', 'players.id', 'best_times.player_id')
        .select(['best_times.player_id', 'best_times.best_ms'])
        .where('best_times.track_id', '=', trackId)
        .where('players.country', '=', me.country)
        .where('players.status', '=', 'active')
        .orderBy('best_times.best_ms')
        .limit(100)
        .execute()) as typeof rows;
      await vk().set(cacheKey, JSON.stringify(rows), 'EX', 20);
      }
    }
    const nm = await names(rows.map((r) => r.player_id));
    const items: LeaderboardEntry[] = rows.filter((r) => nm.has(r.player_id)).map((r, i) => ({ rank: i + 1, playerId: r.player_id, name: nm.get(r.player_id)!.name, value: Number(r.best_ms), frame: nm.get(r.player_id)!.frame, clanTag: nm.get(r.player_id)!.clanTag }));
    const mine = await db.selectFrom('best_times').select('best_ms').where('player_id', '=', c.playerId).where('track_id', '=', trackId).executeTakeFirst();
    return { trackId, scope, items, me: mine ? Number(mine.best_ms) : null };
  });

  app.get('/v1/races/:id', async (req): Promise<RaceResultDto> => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const db = getDb();
    const race = await db.selectFrom('races').selectAll().where('id', '=', id).executeTakeFirst();
    if (!race) fail(404, 'NOT_FOUND');
    const entries = await db.selectFrom('race_entries').selectAll().where('race_id', '=', id).orderBy('place').execute();
    const mine = entries.find((e) => e.player_id === c.playerId);
    if (!mine) fail(403, 'FORBIDDEN');
    const nm = await names(entries.filter((e) => e.player_id).map((e) => e.player_id as string));
    const stored = await vk().get(`raceresult:${id}:${c.playerId}`);
    if (stored) return JSON.parse(stored) as RaceResultDto;
    return {
      raceId: id,
      mode: race.mode as RaceResultDto['mode'],
      trackId: race.track_id as string,
      endedAt: new Date(race.ended_at as Date).toISOString(),
      entries: entries.map((e) => ({
        slot: Number(e.slot),
        playerId: (e.player_id as string) ?? null,
        name: e.player_id ? (nm.get(e.player_id as string)?.name ?? 'Racer') : ((e.bot_name as string) ?? 'Bot'),
        isBot: !e.player_id && !!e.bot_tier,
        place: Number(e.place),
        finishMs: e.finish_ms === null ? null : Number(e.finish_ms),
        distance: Number(e.distance),
        leftRace: !!e.left_race,
        awayMs: Number(e.away_ms),
        loadout: {},
        lpDelta: e.lp_delta === null ? null : Number(e.lp_delta),
      })),
      me: null,
    };
  });

  app.get('/v1/session/active-race', async (req) => {
    const c = ctx(req);
    const ar = await vk().get(`activerace:${c.playerId}`);
    return ar ? JSON.parse(ar) : null;
  });
}
