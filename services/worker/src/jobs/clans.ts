import { ITEMS } from '@inkwheel/catalog';
import { isoWeek, sendInbox, toPlayer } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import type { RewardBundle } from '@inkwheel/proto';

export const CLAN_GROUP_SIZE = 20;
const MOVE = 3;

/** The clan's weekly goal tiers and rewards (same rule the API shows on the clan screen). */
export function weeklyGoal(level: number): { tiers: number[]; rewards: RewardBundle[] } {
  const banner = ITEMS.find((i) => i.set === 'clan_goal')?.id;
  return { tiers: [1000, 2500, 5000].map((x) => x + 250 * (level - 1)), rewards: [{ coins: 300 }, { coins: 600 }, { coins: 1000, items: banner ? [banner] : [] }] };
}

/** Clan level from lifetime points: level n needs 5,000 × (n-1) × n / 2 points, capped at 20. */
export function clanLevel(points: number): number {
  let lvl = 1;
  while (lvl < 20 && points >= (5000 * lvl * (lvl + 1)) / 2) lvl++;
  return lvl;
}

/**
 * Monday 00:00 UTC (Backend spec, Weekly clan reset): pays the goal tiers each clan reached to every
 * member's inbox, moves the top 3 of each 20-clan league group up and the bottom 3 down, updates clan
 * levels and resets weekly points. Runs once per ISO week.
 */
export async function weeklyClanReset(now = new Date()): Promise<{ clans: number; paid: number }> {
  const db = getDb();
  const week = isoWeek(new Date(now.getTime() - 86400000)); // the week that just ended
  const done = await db.selectFrom('job_runs').select('detail').where('name', '=', `clan-week:${week}`).executeTakeFirst();
  if (done) return { clans: 0, paid: 0 };
  const clans = await db.selectFrom('clans').selectAll().where('status', '=', 'active').execute();
  let paid = 0;
  for (const c of clans) {
    const goal = weeklyGoal(Number(c.level));
    const reached = goal.tiers.filter((t) => Number(c.weekly_points) >= t).length;
    if (reached === 0) continue;
    const got = goal.rewards.slice(0, reached);
    const coins = got.reduce((a, r) => a + (r.coins ?? 0), 0);
    const items = got.flatMap((r) => r.items ?? []);
    const members = await db.selectFrom('clan_members').select('player_id').where('clan_id', '=', c.id).execute();
    for (const m of members) {
      await sendInbox({
        playerId: m.player_id as string,
        type: 'reward',
        titleKey: 'inbox.clan_goal.title',
        bodyKey: 'inbox.clan_goal.body',
        params: { clan: c.name, tiers: reached },
        rewards: { coins, items },
      });
      paid++;
    }
  }
  // League groups: rank inside each group, then move the top 3 up and the bottom 3 down.
  const ranked = [...clans].sort((a, b) => (Number(a.league_group ?? 1e9) - Number(b.league_group ?? 1e9)) || Number(b.weekly_points) - Number(a.weekly_points) || Number(b.points) - Number(a.points));
  const groups = new Map<number, typeof clans>();
  for (const c of ranked) {
    const g = c.league_group === null || c.league_group === undefined ? 1e9 : Number(c.league_group);
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  const order: { id: string; pos: number }[] = [];
  let base = 0;
  for (const g of [...groups.keys()].sort((a, b) => a - b)) {
    const list = groups.get(g)!;
    list.forEach((c, i) => {
      let pos = base + i;
      if (g !== 1e9 && base > 0 && i < MOVE) pos -= CLAN_GROUP_SIZE; // promoted
      if (i >= list.length - MOVE && list.length > MOVE) pos += CLAN_GROUP_SIZE; // relegated
      order.push({ id: c.id as string, pos });
    });
    base += list.length;
  }
  order.sort((a, b) => a.pos - b.pos);
  await db.transaction().execute(async (tx) => {
    for (const [i, o] of order.entries()) {
      const c = clans.find((x) => x.id === o.id)!;
      await tx
        .updateTable('clans')
        .set({ league_group: Math.floor(i / CLAN_GROUP_SIZE) + 1, weekly_points: 0, level: clanLevel(Number(c.points)) })
        .where('id', '=', o.id)
        .execute();
    }
    await tx.updateTable('clan_members').set({ weekly_points: 0 }).execute();
    await tx.insertInto('job_runs').values({ name: `clan-week:${week}`, last_run: now, last_ok: now, detail: JSON.stringify({ clans: clans.length, paid }) }).execute();
  });
  for (const c of clans) {
    const members = await db.selectFrom('clan_members').select('player_id').where('clan_id', '=', c.id).execute();
    for (const m of members) await toPlayer(m.player_id as string, { t: 'clan.update', d: { clanId: c.id as string } });
  }
  return { clans: clans.length, paid };
}
