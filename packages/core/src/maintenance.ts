import { getDb } from '@inkwheel/db';
import { vk } from './valkey.js';

export interface MaintenanceWindow {
  id: number;
  startsAt: string;
  endsAt: string;
  message: Record<string, string>;
  active: boolean;
  emergency: boolean;
}

/** The scheduled or running maintenance window, if any. Cached 10 s. */
export async function currentMaintenance(): Promise<MaintenanceWindow | null> {
  const c = await vk().get('maint:current');
  if (c) return c === 'none' ? null : (JSON.parse(c) as MaintenanceWindow);
  const now = new Date();
  const row = await getDb()
    .selectFrom('maintenance')
    .selectAll()
    .where('status', 'in', ['scheduled', 'active'])
    .where('ends_at', '>', now)
    .orderBy('starts_at')
    .executeTakeFirst();
  const out: MaintenanceWindow | null = row
    ? {
        id: Number(row.id),
        startsAt: new Date(row.starts_at as Date).toISOString(),
        endsAt: new Date(row.ends_at as Date).toISOString(),
        message: (typeof row.message === 'string' ? JSON.parse(row.message) : row.message) as Record<string, string>,
        active: row.status === 'active' || new Date(row.starts_at as Date) <= now,
        emergency: !!row.emergency,
      }
    : null;
  await vk().set('maint:current', out ? JSON.stringify(out) : 'none', 'EX', 10);
  return out;
}

export async function clearMaintenanceCache(): Promise<void> {
  await vk().del('maint:current');
}

/** Staff test accounts on the maintenance allowlist may play during a window (Live-ops spec). Cached 30 s. */
export async function maintenanceAllowed(playerId: string): Promise<boolean> {
  let raw = await vk().get('maint:allow');
  if (raw === null) {
    const rows = await getDb().selectFrom('maintenance_allowlist').select('player_id').execute();
    raw = JSON.stringify(rows.map((r) => r.player_id));
    await vk().set('maint:allow', raw, 'EX', 30);
  }
  return (JSON.parse(raw) as string[]).includes(playerId);
}
