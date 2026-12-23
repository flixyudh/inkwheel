import { getDb, type Tx } from '@inkwheel/db';
import type { SanctionSummary } from '@inkwheel/proto';
import { toPlayer } from './publish.js';
import { vk } from './valkey.js';

type Kind = SanctionSummary['kind'];

const APPEAL_DAYS = 14;

/** Active sanctions for a player, newest first. Cached for 30 s; issue/revoke clear the cache. */
export async function activeSanctions(playerId: string): Promise<SanctionSummary[]> {
  const cached = await vk().get(`sanc:${playerId}`);
  if (cached) return JSON.parse(cached) as SanctionSummary[];
  const rows = await getDb()
    .selectFrom('sanctions')
    .leftJoin('appeals', 'appeals.sanction_id', 'sanctions.id')
    .select(['sanctions.id', 'sanctions.kind', 'sanctions.reason', 'sanctions.starts_at', 'sanctions.ends_at', 'appeals.id as appeal_id'])
    .where('sanctions.player_id', '=', playerId)
    .where('sanctions.revoked_at', 'is', null)
    .where((eb) => eb.or([eb('sanctions.ends_at', 'is', null), eb('sanctions.ends_at', '>', new Date())]))
    .where('sanctions.kind', '!=', 'warning')
    .orderBy('sanctions.starts_at', 'desc')
    .execute();
  const out: SanctionSummary[] = rows.map((r) => ({
    id: r.id as string,
    kind: r.kind as Kind,
    reason: r.reason as string,
    startsAt: new Date(r.starts_at as Date).toISOString(),
    endsAt: r.ends_at ? new Date(r.ends_at as Date).toISOString() : null,
    canAppeal: !r.appeal_id && Date.now() - new Date(r.starts_at as Date).getTime() < APPEAL_DAYS * 86400_000,
  }));
  await vk().set(`sanc:${playerId}`, JSON.stringify(out), 'EX', 30);
  return out;
}

export function hasKind(list: SanctionSummary[], ...kinds: Kind[]): SanctionSummary | null {
  return list.find((s) => kinds.includes(s.kind)) ?? null;
}

export async function isBanned(playerId: string): Promise<SanctionSummary | null> {
  return hasKind(await activeSanctions(playerId), 'temp_ban', 'perm_ban');
}

export async function isMuted(playerId: string): Promise<SanctionSummary | null> {
  return hasKind(await activeSanctions(playerId), 'mute');
}

export interface IssueSanction {
  playerId?: string | null;
  clanId?: string | null;
  kind: Kind;
  offence?: string;
  reason: string;
  note?: string;
  durationMs?: number | null;
  issuedBy: string;
  approvedBy?: string | null;
  reportId?: string | null;
}

export async function issueSanction(s: IssueSanction, tx?: Tx): Promise<string> {
  const db = tx ?? getDb();
  const row = await db
    .insertInto('sanctions')
    .values({
      player_id: s.playerId ?? null,
      clan_id: s.clanId ?? null,
      kind: s.kind,
      offence: s.offence ?? null,
      reason: s.reason,
      note: s.note ?? null,
      ends_at: s.durationMs ? new Date(Date.now() + s.durationMs) : null,
      issued_by: s.issuedBy,
      approved_by: s.approvedBy ?? null,
      report_id: s.reportId ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  if (s.playerId) {
    await vk().del(`sanc:${s.playerId}`);
    if (s.kind === 'temp_ban' || s.kind === 'perm_ban') {
      await vk().publish('rt:kick', JSON.stringify({ playerId: s.playerId, reason: 'BANNED' }));
    }
    void toPlayer(s.playerId, {
      t: 'sanction',
      d: { id: row.id as string, kind: s.kind, reason: s.reason, startsAt: new Date().toISOString(), endsAt: s.durationMs ? new Date(Date.now() + s.durationMs).toISOString() : null, canAppeal: s.kind !== 'warning' },
    });
  }
  return row.id as string;
}

export async function revokeSanction(id: string, overturned: boolean): Promise<void> {
  const row = await getDb().updateTable('sanctions').set({ revoked_at: new Date(), overturned }).where('id', '=', id).returning('player_id').executeTakeFirst();
  if (row?.player_id) await vk().del(`sanc:${row.player_id}`);
}

/** Issuer id for sanctions the system applies by itself (for example ban evasion). */
export const SYSTEM_STAFF_ID = '00000000-0000-0000-0000-000000000000';
