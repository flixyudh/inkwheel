import type { GameConfig } from '@inkwheel/config';
import { TRACK_INDEX } from '@inkwheel/catalog';
import { getDb } from '@inkwheel/db';
import { Prng } from '@inkwheel/sim';
import { generatePassTiers } from './pass.js';

export interface SeasonRow {
  id: number;
  number: number;
  theme: string;
  starts_at: Date;
  ends_at: Date;
  pass: unknown;
  ranked_pool: string[];
  status: string;
}

/** Next Monday 00:00 UTC on or after a date. */
export function mondayOnOrAfter(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = x.getUTCDay();
  const add = dow === 1 ? 0 : (8 - dow) % 7;
  x.setUTCDate(x.getUTCDate() + add);
  return x;
}

/** The season's 15-track Ranked pool with at least one track from each of 8 worlds. */
export function rankedPool(number: number, size: number): string[] {
  const rng = new Prng(5000 + number);
  const worlds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const pickWorlds: number[] = [];
  while (pickWorlds.length < 8) {
    const w = rng.pick(worlds);
    if (!pickWorlds.includes(w)) pickWorlds.push(w);
  }
  const pool = new Set<string>();
  for (const w of pickWorlds) pool.add(rng.pick(TRACK_INDEX.filter((t) => t.worldId === w)).id);
  while (pool.size < size) pool.add(rng.pick(TRACK_INDEX).id);
  return [...pool];
}

/** Returns the active season, creating Season 1 on a fresh install. */
export async function currentSeason(cfg: GameConfig): Promise<SeasonRow> {
  const db = getDb();
  const now = new Date();
  let s = (await db.selectFrom('seasons').selectAll().where('starts_at', '<=', now).where('ends_at', '>', now).orderBy('number', 'desc').executeTakeFirst()) as SeasonRow | undefined;
  if (s) return s;
  const last = (await db.selectFrom('seasons').selectAll().orderBy('number', 'desc').executeTakeFirst()) as SeasonRow | undefined;
  const number = last ? last.number + 1 : 1;
  // Fresh install: Season 1 starts the Monday before now, so the game always has a season.
  const start = last ? new Date(last.ends_at) : new Date(mondayOnOrAfter(new Date(now.getTime() - 7 * 86400000)));
  const end = new Date(start.getTime() + cfg.seasons.lengthWeeks * 7 * 86400000);
  s = (await db
    .insertInto('seasons')
    .values({
      number,
      theme: number === 1 ? 'clockwork_carnival' : `season_${number}`,
      starts_at: start,
      ends_at: end,
      pass: JSON.stringify(generatePassTiers(number, cfg)),
      ranked_pool: rankedPool(number, cfg.seasons.rankedPoolSize),
      status: 'active',
    })
    .onConflict((oc) => oc.column('number').doNothing())
    .returningAll()
    .executeTakeFirst()) as SeasonRow | undefined;
  if (!s) return currentSeason(cfg);
  return s;
}
