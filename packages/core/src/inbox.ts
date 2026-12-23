import { getDb, sql, type Tx } from '@inkwheel/db';
import type { Badges, InboxItem, RewardBundle } from '@inkwheel/proto';
import { toPlayer } from './publish.js';

export type InboxType = InboxItem['type'];

const DEFAULT_EXPIRY_DAYS: Record<InboxType, number | null> = {
  reward: 30,
  receipt: 365,
  announcement: 14,
  social: 7,
  moderation: null,
  support: 90,
};

export interface InboxSend {
  playerId: string;
  type: InboxType;
  titleKey: string;
  bodyKey: string;
  params?: Record<string, unknown>;
  rewards?: RewardBundle | null;
  action?: InboxItem['action'];
  expiresAt?: Date | null;
}

function rowToItem(r: Record<string, unknown>): InboxItem {
  const j = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return {
    id: r.id as string,
    type: r.type as InboxType,
    titleKey: r.title_key as string,
    bodyKey: r.body_key as string,
    params: (j(r.params) ?? {}) as Record<string, unknown>,
    rewards: (j(r.rewards) ?? null) as RewardBundle | null,
    action: (j(r.action) ?? null) as InboxItem['action'],
    readAt: iso(r.read_at),
    claimedAt: iso(r.claimed_at),
    expiresAt: iso(r.expires_at),
    createdAt: iso(r.created_at)!,
  };
}

/** One function every service uses to write an inbox row; bumps badges and pushes inbox.new. */
export async function sendInbox(m: InboxSend, tx?: Tx): Promise<InboxItem> {
  const days = DEFAULT_EXPIRY_DAYS[m.type];
  const expires = m.expiresAt !== undefined ? m.expiresAt : days === null ? null : new Date(Date.now() + days * 86400000);
  const q = (tx ?? getDb())
    .insertInto('inbox')
    .values({
      player_id: m.playerId,
      type: m.type,
      title_key: m.titleKey,
      body_key: m.bodyKey,
      params: JSON.stringify(m.params ?? {}),
      rewards: m.rewards ? JSON.stringify(m.rewards) : null,
      action: m.action ? JSON.stringify(m.action) : null,
      expires_at: expires,
    })
    .returningAll();
  const row = await q.executeTakeFirstOrThrow();
  const item = rowToItem(row);
  // Pushes happen after the write; a lost push is repaired by the next badges fetch.
  void toPlayer(m.playerId, { t: 'inbox.new', d: item }).catch(() => undefined);
  void pushBadges(m.playerId).catch(() => undefined);
  return item;
}

export { rowToItem as inboxRowToItem };

export interface BroadcastAudience {
  all?: boolean;
  countries?: string[];
  minLevel?: number;
  maxLevel?: number;
  ageBands?: string[];
  payers?: boolean;
  playerIds?: string[];
  createdBefore?: string;
}

/** Broadcasts (announcements, compensation) currently shown to this player, with read/claim state. */
export async function activeBroadcastsFor(playerId: string) {
  const db = getDb();
  const p = await db.selectFrom('players').select(['country', 'level', 'age_band', 'is_payer', 'created_at']).where('id', '=', playerId).executeTakeFirst();
  if (!p) return [];
  const now = new Date();
  const rows = await db
    .selectFrom('inbox_broadcasts')
    .leftJoin('inbox_broadcast_reads', (j) => j.onRef('inbox_broadcast_reads.broadcast_id', '=', 'inbox_broadcasts.id').on('inbox_broadcast_reads.player_id', '=', playerId))
    .selectAll('inbox_broadcasts')
    .select(['inbox_broadcast_reads.read_at', 'inbox_broadcast_reads.claimed_at'])
    .where('inbox_broadcasts.starts_at', '<=', now)
    .where('inbox_broadcasts.expires_at', '>', now)
    .execute();
  return rows.filter((b) => matchesAudience((typeof b.audience === 'string' ? JSON.parse(b.audience) : b.audience) as BroadcastAudience, { ...p, id: playerId }));
}

/** Whether a broadcast's audience includes this player. */
export function matchesAudience(a: BroadcastAudience, p: { id: string; country: unknown; level: unknown; age_band: unknown; is_payer: unknown; created_at: unknown }): boolean {
  if (a.playerIds && !a.playerIds.includes(p.id)) return false;
  if (a.countries && !a.countries.includes(p.country as string)) return false;
  if (a.minLevel !== undefined && Number(p.level) < a.minLevel) return false;
  if (a.maxLevel !== undefined && Number(p.level) > a.maxLevel) return false;
  if (a.ageBands && !a.ageBands.includes(p.age_band as string)) return false;
  if (a.payers !== undefined && !!p.is_payer !== a.payers) return false;
  if (a.createdBefore && new Date(p.created_at as Date) > new Date(a.createdBefore)) return false;
  return true;
}

export async function unreadInbox(playerId: string): Promise<number> {
  const own = await sql<{ n: number }>`select count(*)::int as n from inbox where player_id = ${playerId} and read_at is null and (expires_at is null or expires_at > now())`.execute(getDb());
  const bc = (await activeBroadcastsFor(playerId)).filter((b) => !b.read_at).length;
  return (own.rows[0]?.n ?? 0) + bc;
}

/** Badge counts pushed on change (inbox, social, pass, missions, shop). */
export async function computeBadges(playerId: string): Promise<Badges> {
  const db = getDb();
  const inbox = await unreadInbox(playerId);
  const social = await sql<{ n: number }>`select count(*)::int as n from friend_requests where to_id = ${playerId}`.execute(db);
  const missions = await sql<{ n: number }>`select count(*)::int as n from missions where player_id = ${playerId} and progress >= target and not claimed`.execute(db);
  return { inbox, social: social.rows[0]?.n ?? 0, pass: 0, missions: missions.rows[0]?.n ?? 0, shop: 0 };
}

export async function pushBadges(playerId: string): Promise<void> {
  await toPlayer(playerId, { t: 'badges', d: await computeBadges(playerId) });
}
