import { ITEMS } from '@inkwheel/catalog';
import type { GameConfig } from '@inkwheel/config';
import { LEAGUES, RESET_TO, activeConfig, currentSeason, enqueue, log, passTierFor, sendInbox, vk, type SeasonRow } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import type { League, PassTier, RewardBundle } from '@inkwheel/proto';

/** Ranked queues refuse new matches while this key exists (Backend spec: frozen 10 minutes at rollover). */
export const RANKED_FROZEN_KEY = 'ranked:frozen';

export function leagueInk(league: League): string | null {
  return ITEMS.find((i) => i.set === `league_${league}`)?.id ?? null;
}

export function mergeRewards(list: (RewardBundle | null | undefined)[]): RewardBundle | null {
  const out: RewardBundle = {};
  let any = false;
  for (const r of list) {
    if (!r) continue;
    any = true;
    for (const k of ['coins', 'gems', 'xp', 'passXp'] as const) if (r[k]) out[k] = (out[k] ?? 0) + r[k]!;
    if (r.items?.length) out.items = [...(out.items ?? []), ...r.items];
    if (r.tickets) {
      out.tickets = { ...(out.tickets ?? {}) };
      for (const [e, n] of Object.entries(r.tickets)) out.tickets[e] = (out.tickets[e] ?? 0) + n;
    }
    if (r.chest) out.chest = r.chest;
  }
  return any ? out : null;
}

/** Pass rewards the player earned and did not claim. */
export function unclaimedPass(tiers: PassTier[], passXp: number, gold: boolean, claimedFree: number[], claimedGold: number[], cfg: GameConfig): RewardBundle | null {
  const reached = Math.min(passTierFor(passXp, cfg).tier, tiers.length);
  const out: (RewardBundle | null)[] = [];
  for (const t of tiers) {
    if (t.tier > reached) break;
    if (t.free && !claimedFree.includes(t.tier)) out.push(t.free);
    if (gold && t.gold && !claimedGold.includes(t.tier)) out.push(t.gold);
  }
  return mergeRewards(out);
}

/**
 * Season rollover at the season's end (Backend spec, Progression jobs): freezes Ranked for 10 minutes,
 * pays league rewards by peak, resets leagues for the next season, sends unclaimed pass rewards to the
 * inbox for 30 days, closes the season and opens the next one. Safe to re-run.
 */
export async function rolloverSeasons(now = new Date()): Promise<{ closed: number[] }> {
  const db = getDb();
  const { config: cfg } = await activeConfig();
  // A season scheduled in the admin panel becomes active at its start.
  await db.updateTable('seasons').set({ status: 'active' }).where('status', '=', 'scheduled').where('starts_at', '<=', now).execute();
  // Ranked freezes 5 minutes before the end; the rollover waits 4 minutes after it so races
  // already running finish and count for the old season.
  const soon = await db.selectFrom('seasons').select(['number', 'ends_at']).where('status', '=', 'active').where('ends_at', '<=', new Date(now.getTime() + 5 * 60000)).execute();
  for (const s of soon) {
    const ms = new Date(s.ends_at as Date).getTime() + 10 * 60000 - now.getTime();
    if (ms > 0) await vk().set(RANKED_FROZEN_KEY, String(s.number), 'PX', ms);
  }
  const ended = (await db.selectFrom('seasons').selectAll().where('status', '=', 'active').where('ends_at', '<=', new Date(now.getTime() - 4 * 60000)).orderBy('number').execute()) as SeasonRow[];
  const closed: number[] = [];
  for (const s of ended) {
    const next = await currentSeason(cfg);
    // League rewards and resets, in batches.
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows = await db
        .selectFrom('league_state')
        .selectAll()
        .where('season_id', '=', s.id)
        .where('player_id', '>', after)
        .orderBy('player_id')
        .limit(500)
        .execute();
      if (!rows.length) break;
      after = rows[rows.length - 1]!.player_id as string;
      for (const r of rows) {
        const pid = r.player_id as string;
        if (Number(r.races) > 0 && !r.rewarded) {
          const peak = r.peak as League;
          const ink = leagueInk(peak);
          const gems = cfg.leagues.seasonRewardGems[peak] ?? 0;
          await db.transaction().execute(async (tx) => {
            const upd = await tx.updateTable('league_state').set({ rewarded: true }).where('player_id', '=', pid).where('season_id', '=', s.id).where('rewarded', '=', false).executeTakeFirst();
            if (Number(upd.numUpdatedRows) === 0) return;
            await tx.insertInto('achievements').values({ player_id: pid, badge: `league_s${s.number}_${peak}` }).onConflict((oc) => oc.columns(['player_id', 'badge']).doNothing()).execute();
            await sendInbox(
              {
                playerId: pid,
                type: 'reward',
                titleKey: 'inbox.season_league.title',
                bodyKey: 'inbox.season_league.body',
                params: { season: s.number, league: peak },
                rewards: { gems, items: ink ? [ink] : [] },
                expiresAt: new Date(now.getTime() + 30 * 86400000),
              },
              tx,
            );
          });
        }
        const reset = RESET_TO[(LEAGUES.includes(r.league as League) ? r.league : 'bronze') as League];
        await db
          .insertInto('league_state')
          .values({ player_id: pid, season_id: next.id, league: reset.league, division: reset.division, lp: 0, peak: reset.league, peak_division: reset.division })
          .onConflict((oc) => oc.columns(['player_id', 'season_id']).doNothing())
          .execute();
      }
    }
    // Pass: unclaimed rewards go to the inbox for 30 days.
    const tiers = (typeof s.pass === 'string' ? JSON.parse(s.pass) : s.pass) as PassTier[];
    let afterP = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows = await db.selectFrom('pass_progress').selectAll().where('season_id', '=', s.id).where('player_id', '>', afterP).orderBy('player_id').limit(500).execute();
      if (!rows.length) break;
      afterP = rows[rows.length - 1]!.player_id as string;
      for (const r of rows) {
        const pid = r.player_id as string;
        const bundle = unclaimedPass(tiers, Number(r.pass_xp), !!r.gold, (r.claimed_free as number[]) ?? [], (r.claimed_gold as number[]) ?? [], cfg);
        if (!bundle) continue;
        await db.transaction().execute(async (tx) => {
          // Mark everything reached as claimed so a re-run never pays twice.
          const reached = Math.min(passTierFor(Number(r.pass_xp), cfg).tier, tiers.length);
          const all = Array.from({ length: reached }, (_, k) => k + 1);
          const upd = await tx
            .updateTable('pass_progress')
            .set({ claimed_free: all, claimed_gold: r.gold ? all : ((r.claimed_gold as number[]) ?? []) })
            .where('player_id', '=', pid)
            .where('season_id', '=', s.id)
            .where(sql<boolean>`claimed_free = ${sql.val(r.claimed_free)}::int[]`)
            .executeTakeFirst();
          if (Number(upd.numUpdatedRows) === 0) return;
          await sendInbox(
            { playerId: pid, type: 'reward', titleKey: 'inbox.season_pass.title', bodyKey: 'inbox.season_pass.body', params: { season: s.number }, rewards: bundle, expiresAt: new Date(now.getTime() + 30 * 86400000) },
            tx,
          );
        });
      }
    }
    // Clan leagues: every member of a ranked clan gets the clan league banner and frame, and a badge.
    const clanItems = ITEMS.filter((i) => i.set === 'clan_league').map((i) => i.id);
    const members = await db
      .selectFrom('clan_members')
      .innerJoin('clans', 'clans.id', 'clan_members.clan_id')
      .select(['clan_members.player_id', 'clans.league_group', 'clans.name'])
      .where('clans.status', '=', 'active')
      .where('clans.league_group', 'is not', null)
      .execute();
    for (const m of members) {
      const pid = m.player_id as string;
      const badge = `clan_league_s${s.number}_g${String(m.league_group)}`;
      const ins = await db.insertInto('achievements').values({ player_id: pid, badge }).onConflict((oc) => oc.columns(['player_id', 'badge']).doNothing()).executeTakeFirst();
      if (Number(ins.numInsertedOrUpdatedRows ?? 0) === 0) continue;
      await sendInbox({ playerId: pid, type: 'reward', titleKey: 'inbox.season_clan.title', bodyKey: 'inbox.season_clan.body', params: { season: s.number, clan: m.name, group: m.league_group }, rewards: { items: clanItems }, expiresAt: new Date(now.getTime() + 30 * 86400000) });
    }
    await db.updateTable('seasons').set({ status: 'closed' }).where('id', '=', s.id).execute();
    closed.push(s.number);
    log.info({ season: s.number, next: next.number }, 'season rolled over');
  }
  return { closed };
}

/**
 * Every 5 minutes: the top `legendSize` Master players in each region are Legend; everyone
 * else at that level is Master. Peak becomes Legend for players who reach it.
 */
export async function rebuildLegend(): Promise<{ legends: number }> {
  const db = getDb();
  const { config: cfg } = await activeConfig();
  const season = await currentSeason(cfg);
  const keys = await vk().keys(`lb:league:${season.id}:*`);
  const top = new Set<string>();
  for (const k of keys) {
    const ids = await vk().zrevrange(k, 0, cfg.leagues.legendSize - 1);
    // Only players still at Master or above count.
    for (const id of ids) top.add(id);
  }
  const masters = await db.selectFrom('league_state').select(['player_id', 'league']).where('season_id', '=', season.id).where('league', 'in', ['master', 'legend']).execute();
  let legends = 0;
  for (const m of masters) {
    const isLegend = top.has(m.player_id as string);
    if (isLegend) legends++;
    const want = isLegend ? 'legend' : 'master';
    if (m.league !== want) {
      await db
        .updateTable('league_state')
        .set(isLegend ? { league: 'legend', peak: 'legend' } : { league: 'master' })
        .where('player_id', '=', m.player_id)
        .where('season_id', '=', season.id)
        .execute();
    }
  }
  return { legends };
}

/** Hourly: once per season, a push 24 hours before the end to players with pass progress. */
export async function seasonEndingSoon(now = new Date()): Promise<{ pushed: number }> {
  const db = getDb();
  const s = await db
    .selectFrom('seasons')
    .selectAll()
    .where('status', '=', 'active')
    .where('ends_at', '>', now)
    .where('ends_at', '<=', new Date(now.getTime() + 24 * 3600000))
    .executeTakeFirst();
  if (!s) return { pushed: 0 };
  const flag = await vk().set(`season:endpush:${String(s.id)}`, '1', 'EX', 3 * 86400, 'NX');
  if (!flag) return { pushed: 0 };
  const rows = await db
    .selectFrom('pass_progress')
    .innerJoin('player_settings', 'player_settings.player_id', 'pass_progress.player_id')
    .select('pass_progress.player_id')
    .where('pass_progress.season_id', '=', s.id as number)
    .where(sql<boolean>`'season_end' = any(player_settings.push_kinds)`)
    .execute();
  for (const r of rows) await enqueue('push', 'send', { playerId: r.player_id, kind: 'season_end', titleKey: 'push.season_end.title', bodyKey: 'push.season_end.body', url: '/pass' }, { removeOnComplete: true, removeOnFail: true });
  return { pushed: rows.length };
}
