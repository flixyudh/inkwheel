import { getDb } from '@inkwheel/db';
import { vk } from './valkey.js';

/**
 * Resolves a Better Auth session token (bearer token, or the cookie value "token.signature") to
 * its player. Used by the game and realtime services, which do not run Better Auth themselves.
 */
export async function playerFromSessionToken(raw: string | undefined | null): Promise<string | null> {
  if (!raw) return null;
  const tok = decodeURIComponent(raw).split('.')[0]!;
  if (!tok || tok.length > 200) return null;
  const cached = await vk().get(`sesstok:${tok}`);
  if (cached) return cached === '-' ? null : cached;
  const row = await getDb()
    .selectFrom('session')
    .innerJoin('players', 'players.auth_user_id', 'session.userId')
    .select(['players.id', 'players.status', 'session.expiresAt'])
    .where('session.token', '=', tok)
    .executeTakeFirst();
  const ok = row && new Date(row.expiresAt as Date) > new Date() && (row.status === 'active' || row.status === 'deletion_pending');
  const id = ok ? (row!.id as string) : null;
  await vk().set(`sesstok:${tok}`, id ?? '-', 'EX', id ? 60 : 10);
  return id;
}
