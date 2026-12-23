import { clearMaintenanceCache, currentMaintenance, toAll } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';

/** Every minute: opens and closes live events; removes tickets 7 days after an event ends. */
export async function eventTick(now = new Date()): Promise<{ opened: number; closed: number }> {
  const db = getDb();
  const opened = await db.updateTable('events_live').set({ status: 'active' }).where('status', '=', 'scheduled').where('starts_at', '<=', now).where('ends_at', '>', now).returning('id').execute();
  const closed = await db.updateTable('events_live').set({ status: 'ended' }).where('status', 'in', ['scheduled', 'active']).where('ends_at', '<=', now).returning('id').execute();
  const expired = await db.selectFrom('events_live').select('id').where('status', '=', 'ended').where('ends_at', '<=', new Date(now.getTime() - 7 * 86400000)).execute();
  for (const e of expired) {
    await sql`update wallets set event_tickets = event_tickets - ${String(e.id)} where event_tickets ? ${String(e.id)}`.execute(db);
    await db.updateTable('events_live').set({ status: 'archived' }).where('id', '=', e.id).execute();
  }
  if (opened.length || closed.length) await toAll({ t: 'config.changed', d: { version: 0 } });
  return { opened: opened.length, closed: closed.length };
}

/** Every minute: moves maintenance windows between scheduled, active and ended, and tells every client. */
export async function maintenanceTick(now = new Date()): Promise<{ started: number; ended: number }> {
  const db = getDb();
  const started = await db.updateTable('maintenance').set({ status: 'active' }).where('status', '=', 'scheduled').where('starts_at', '<=', now).where('ends_at', '>', now).returningAll().execute();
  const ended = await db.updateTable('maintenance').set({ status: 'ended' }).where('status', 'in', ['scheduled', 'active']).where('ends_at', '<=', now).returningAll().execute();
  if (started.length || ended.length) {
    await clearMaintenanceCache();
    const m = await currentMaintenance();
    if (m) await toAll({ t: 'maintenance', d: { startsAt: m.startsAt, endsAt: m.endsAt, message: m.message, active: m.active } });
    for (const e of ended) {
      if (!m) {
        await toAll({
          t: 'maintenance',
          d: { startsAt: new Date(e.starts_at as Date).toISOString(), endsAt: new Date(e.ends_at as Date).toISOString(), message: (typeof e.message === 'string' ? JSON.parse(e.message) : e.message) as Record<string, string>, active: false },
        });
      }
    }
  }
  return { started: started.length, ended: ended.length };
}
