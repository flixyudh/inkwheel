import { MISSION_TEMPLATES, type MissionMetric, type MissionTemplate } from '@inkwheel/catalog';
import type { GameConfig } from '@inkwheel/config';
import { getDb, sql, type Tx } from '@inkwheel/db';
import { ApiError, type MissionDto } from '@inkwheel/proto';
import { Prng, hashString } from '@inkwheel/sim';
import { localDate, localWeekStart } from './time.js';

const BY_ID = new Map(MISSION_TEMPLATES.map((m) => [m.id, m]));

function draw(pool: MissionTemplate[], n: number, seed: string, exclude: Set<string>): MissionTemplate[] {
  const rng = new Prng(hashString(seed));
  const avail = pool.filter((m) => !exclude.has(m.id));
  const out: MissionTemplate[] = [];
  while (out.length < n && avail.length) {
    const i = rng.int(0, avail.length - 1);
    const m = avail.splice(i, 1)[0]!;
    // One mission per metric family per set, so a set is varied.
    if (out.some((o) => o.metric === m.metric)) continue;
    out.push(m);
  }
  return out;
}

/** Draws missing daily (3) and weekly (7) missions for the current local periods (lazy job). */
export async function ensureMissions(playerId: string, tz: string, level: number, cfg: GameConfig, tx?: Tx): Promise<void> {
  const db = tx ?? getDb();
  const day = localDate(tz);
  const week = localWeekStart(tz);
  for (const [period, start, count] of [
    ['daily', day, cfg.missions.dailyCount],
    ['weekly', week, cfg.missions.weeklyCount],
  ] as const) {
    const have = await db.selectFrom('missions').select(['slot']).where('player_id', '=', playerId).where('period_start', '=', start).where('slot', 'like', `${period}%`).execute();
    if (have.length >= count) continue;
    const pool = MISSION_TEMPLATES.filter((m) => m.period === period && m.minLevel <= level);
    const picks = draw(pool, count, `${playerId}:${period}:${start}`, new Set());
    for (let i = have.length; i < picks.length; i++) {
      const m = picks[i]!;
      await db
        .insertInto('missions')
        .values({ player_id: playerId, slot: `${period}${i}`, template_id: m.id, progress: 0, target: m.target, period_start: start })
        .onConflict((oc) => oc.columns(['player_id', 'slot', 'period_start']).doNothing())
        .execute();
    }
  }
}

export async function listMissions(playerId: string, tz: string, cfg: GameConfig): Promise<{ daily: MissionDto[]; weekly: MissionDto[] }> {
  const rows = await getDb()
    .selectFrom('missions')
    .selectAll()
    .where('player_id', '=', playerId)
    .where((eb) => eb.or([eb('period_start', '=', localDate(tz)), eb('period_start', '=', localWeekStart(tz))]))
    .orderBy('slot')
    .execute();
  const day = localDate(tz);
  const week = localWeekStart(tz);
  const map = (r: Record<string, unknown>): MissionDto => {
    const t = BY_ID.get(r.template_id as string)!;
    const period = t.period;
    const rw = period === 'daily' ? cfg.missions.daily : cfg.missions.weekly;
    return {
      id: `${r.slot}:${new Date(r.period_start as string).toISOString().slice(0, 10)}`,
      slot: r.slot as string,
      period,
      templateId: t.id,
      text: t.text,
      progress: Math.min(Number(r.progress), Number(r.target)),
      target: Number(r.target),
      claimed: !!r.claimed,
      rewards: { coins: rw.coins, passXp: rw.passXp, xp: rw.xp },
    };
  };
  const ps = (r: Record<string, unknown>) => new Date(r.period_start as string).toISOString().slice(0, 10);
  return {
    daily: rows.filter((r) => (r.slot as string).startsWith('daily') && ps(r) === day).map(map),
    weekly: rows.filter((r) => (r.slot as string).startsWith('weekly') && ps(r) === week).map(map),
  };
}

export interface MissionEvent {
  metric: MissionMetric;
  amount: number;
  world?: number;
}

/** Adds race or progression events to the player's open missions. Returns changed missions. */
export async function progressMissions(tx: Tx, playerId: string, tz: string, events: MissionEvent[]): Promise<{ id: string; text: { en: string; id: string }; progress: number; target: number; completed: boolean }[]> {
  if (!events.length) return [];
  const rows = await tx
    .selectFrom('missions')
    .selectAll()
    .where('player_id', '=', playerId)
    .where('claimed', '=', false)
    .where((eb) => eb.or([eb('period_start', '=', localDate(tz)), eb('period_start', '=', localWeekStart(tz))]))
    .execute();
  const out: { id: string; text: { en: string; id: string }; progress: number; target: number; completed: boolean }[] = [];
  for (const r of rows) {
    const t = BY_ID.get(r.template_id as string);
    if (!t) continue;
    let add = 0;
    for (const e of events) {
      if (e.metric !== t.metric) continue;
      if (t.world !== undefined && e.world !== t.world) continue;
      add += e.amount;
    }
    if (!add || Number(r.progress) >= Number(r.target)) continue;
    const np = Math.min(Number(r.target), Number(r.progress) + add);
    await tx.updateTable('missions').set({ progress: np }).where('player_id', '=', playerId).where('slot', '=', r.slot).where('period_start', '=', r.period_start).execute();
    out.push({ id: `${r.slot}`, text: t.text, progress: np, target: Number(r.target), completed: np >= Number(r.target) });
  }
  return out;
}

/** Marks a finished mission claimed and returns its rewards (granted by the caller). */
export async function claimMission(tx: Tx, playerId: string, missionId: string, tz: string, cfg: GameConfig) {
  const [slot, start] = missionId.split(':');
  if (!slot || !start) throw new ApiError(400, 'VALIDATION');
  const r = await tx.selectFrom('missions').selectAll().where('player_id', '=', playerId).where('slot', '=', slot).where('period_start', '=', start).forUpdate().executeTakeFirst();
  if (!r) throw new ApiError(404, 'NOT_FOUND');
  if (r.claimed) throw new ApiError(409, 'ALREADY_CLAIMED');
  if (Number(r.progress) < Number(r.target)) throw new ApiError(409, 'NOT_READY');
  const okPeriod = start === localDate(tz) || start === localWeekStart(tz);
  if (!okPeriod) throw new ApiError(409, 'REWARD_EXPIRED');
  await tx.updateTable('missions').set({ claimed: true }).where('player_id', '=', playerId).where('slot', '=', slot).where('period_start', '=', start).execute();
  const t = BY_ID.get(r.template_id as string)!;
  return t.period === 'daily' ? cfg.missions.daily : cfg.missions.weekly;
}

/** Rerolls one unclaimed mission to another template (free once a day, then by ad or coins). */
export async function rerollMission(tx: Tx, playerId: string, missionId: string, level: number) {
  const [slot, start] = missionId.split(':');
  const r = await tx.selectFrom('missions').selectAll().where('player_id', '=', playerId).where('slot', '=', slot!).where('period_start', '=', start!).forUpdate().executeTakeFirst();
  if (!r) throw new ApiError(404, 'NOT_FOUND');
  if (r.claimed || Number(r.progress) >= Number(r.target)) throw new ApiError(409, 'ALREADY_CLAIMED');
  const t = BY_ID.get(r.template_id as string)!;
  const current = await tx.selectFrom('missions').select('template_id').where('player_id', '=', playerId).where('period_start', '=', start!).execute();
  const exclude = new Set(current.map((c) => c.template_id as string));
  const pool = MISSION_TEMPLATES.filter((m) => m.period === t.period && m.minLevel <= level && m.metric !== t.metric);
  const pick = draw(pool, 1, `${playerId}:${missionId}:${Number(r.rerolls) + 1}`, exclude)[0];
  if (!pick) throw new ApiError(409, 'LIMIT_REACHED');
  await tx
    .updateTable('missions')
    .set({ template_id: pick.id, target: pick.target, progress: 0, rerolls: sql`rerolls + 1` })
    .where('player_id', '=', playerId)
    .where('slot', '=', slot!)
    .where('period_start', '=', start!)
    .execute();
}
