import { loadTrack } from '@inkwheel/catalog/tracks-node';
import { applyTwist, loadEvent, log } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import { decodeInputLog, initRapier, replayRace, type AppliedWheel, type BotTier, type SeatSpec } from '@inkwheel/sim';

/** 1% of races are checked, chosen by race id so every worker picks the same ones. */
export function sampled(raceId: string, rate = 0.01): boolean {
  const h = parseInt(raceId.replace(/-/g, '').slice(0, 8), 16);
  return h / 0xffffffff < rate;
}

/** Re-simulates one race from its stored inputs and compares the finishing order and times. */
export async function auditRace(raceId: string): Promise<'ok' | 'mismatch' | 'skipped'> {
  const db = getDb();
  const race = await db.selectFrom('races').selectAll().where('id', '=', raceId).executeTakeFirst();
  if (!race) return 'skipped';
  const entries = await db.selectFrom('race_entries').selectAll().where('race_id', '=', raceId).orderBy('slot').execute();
  const inputs = await db.selectFrom('race_inputs').select(['slot', 'inputs']).where('race_id', '=', raceId).execute();
  if (!entries.length || inputs.length < entries.length) {
    await db.updateTable('races').set({ audit_status: 'skipped' }).where('id', '=', raceId).execute();
    return 'skipped';
  }
  await initRapier();
  const seats: SeatSpec[] = entries.map((e) => ({ playerId: e.player_id ? String(e.player_id) : e.bot_tier ? null : `deleted-${String(e.slot)}`, botTier: (e.bot_tier as BotTier | null) ?? undefined, rating: e.rating === null ? undefined : Number(e.rating) }));
  const logs: AppliedWheel[][] = entries.map((e) => {
    const row = inputs.find((i) => Number(i.slot) === Number(e.slot));
    return row ? decodeInputLog(new Uint8Array(row.inputs as Buffer)) : [];
  });
  let status: 'ok' | 'mismatch' = 'ok';
  let detail: Record<string, unknown> = {};
  try {
    const ev = race.event_id ? await loadEvent(String(race.event_id)) : null;
    const res = replayRace(applyTwist(loadTrack(String(race.track_id)), ev?.twist), seats, logs, Number(race.seed), { wrapUpTicks: Number(race.wrap_up_ticks), maxTicks: Number(race.max_ticks) });
    for (const e of entries) {
      const r = res.find((x) => x.seat === Number(e.slot));
      if (!r) continue;
      const placeOk = e.place === null || Number(e.place) === r.place;
      const timeOk = e.finish_ms === null ? r.finishMs === null : r.finishMs !== null && Math.abs(Number(e.finish_ms) - r.finishMs) <= 17;
      if (!placeOk || !timeOk) {
        status = 'mismatch';
        detail = { slot: e.slot, stored: { place: e.place, finishMs: e.finish_ms }, replay: { place: r.place, finishMs: r.finishMs } };
        break;
      }
    }
  } catch (err) {
    status = 'mismatch';
    detail = { error: (err as Error).message };
  }
  await db.updateTable('races').set({ audit_status: status }).where('id', '=', raceId).execute();
  if (status === 'mismatch') {
    for (const e of entries.filter((x) => x.player_id)) {
      await db.insertInto('account_flags').values({ player_id: e.player_id as string, kind: 'replay_mismatch', detail: JSON.stringify(detail), race_id: raceId }).execute();
    }
    log.warn({ raceId, detail }, 'replay mismatch');
  }
  await db.updateTable('account_flags').set({ status: 'reviewed_replay' }).where('race_id', '=', raceId).where('kind', '!=', 'replay_mismatch').where('status', '=', 'open').execute().catch(() => undefined);
  return status;
}

/** Every 5 minutes: audits sampled races and every race with an open flag. */
export async function auditPending(limit = 50): Promise<{ checked: number; mismatches: number }> {
  const db = getDb();
  const candidates = await db
    .selectFrom('races')
    .select('id')
    .where('audit_status', 'is', null)
    .where('ended_at', 'is not', null)
    .where('ended_at', '>', sql<Date>`now() - interval '7 days'`)
    .where((eb) => eb.or([eb.exists(eb.selectFrom('account_flags').select('account_flags.id').whereRef('account_flags.race_id', '=', 'races.id').where('account_flags.status', '=', 'open')), eb(sql`('x' || substr(replace(races.id::text, '-', ''), 1, 8))::bit(32)::bigint`, '<', Math.floor(0xffffffff * 0.01))]))
    .orderBy('ended_at')
    .limit(limit)
    .execute();
  let mismatches = 0;
  for (const c of candidates) if ((await auditRace(String(c.id))) === 'mismatch') mismatches++;
  return { checked: candidates.length, mismatches };
}
