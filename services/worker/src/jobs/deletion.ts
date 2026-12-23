import { enqueue, env, log, playerHash, randomCode, sha256, type EmailJob } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import { rmSync } from 'node:fs';

const GUEST_DOMAIN = '@guest.inkwheel.invalid';

/** The player's real email, or null for guests. */
async function emailOf(authUserId: string | null): Promise<string | null> {
  if (!authUserId) return null;
  const u = await getDb().selectFrom('user').select(['email', 'isAnonymous']).where('id', '=', authUserId).executeTakeFirst();
  if (!u || u.isAnonymous || String(u.email).endsWith(GUEST_DOMAIN)) return null;
  return String(u.email);
}

/**
 * Erases one player (Backend spec, Account deletion). Safe to re-run. `force` skips the 30-day
 * window check (Delete now, a parent's refusal or withdrawal, and orphaned or idle guests).
 */
export async function deletePlayer(playerId: string, opts: { force?: boolean; reason?: string } = {}): Promise<'deleted' | 'skipped'> {
  const db = getDb();
  const p = await db.selectFrom('players').selectAll().where('id', '=', playerId).executeTakeFirst();
  if (!p || p.status === 'deleted') return 'skipped';
  const due = p.status === 'deletion_pending' && p.deletion_scheduled_at && new Date(p.deletion_scheduled_at as Date) <= new Date();
  if (!opts.force && !due) return 'skipped';

  const authId = (p.auth_user_id as string | null) ?? null;
  const email = await emailOf(authId);
  const hash = playerHash(playerId, env.playerHashSecret);

  // A permanent ban survives deletion as hashes only, for 3 years, to stop ban evasion.
  const permBan = await db
    .selectFrom('sanctions')
    .select('id')
    .where('player_id', '=', playerId)
    .where('kind', '=', 'perm_ban')
    .where('revoked_at', 'is', null)
    .executeTakeFirst();

  // Exports on disk go too.
  const exportsOnDisk = await db.selectFrom('data_exports').select('path').where('player_id', '=', playerId).execute();

  await db.transaction().execute(async (tx) => {
    const banExpires = new Date(Date.now() + 3 * 365 * 86400000);
    if (permBan) {
      const hashes: { hash: string; kind: string }[] = [];
      if (email) hashes.push({ hash: sha256(`email:${email.toLowerCase()}`), kind: 'email' });
      if (authId) {
        const accounts = await tx.selectFrom('account').select(['providerId', 'accountId']).where('userId', '=', authId).execute();
        for (const a of accounts) hashes.push({ hash: sha256(`acct:${String(a.providerId)}:${String(a.accountId)}`), kind: 'account' });
      }
      for (const h of hashes) {
        await tx.insertInto('ban_hashes').values({ hash: h.hash, kind: h.kind, expires_at: banExpires }).onConflict((oc) => oc.column('hash').doUpdateSet({ expires_at: banExpires })).execute();
      }
    }

    // Clan: pass leadership on if the player still leads one.
    const cm = await tx.selectFrom('clan_members').select(['clan_id', 'role']).where('player_id', '=', playerId).executeTakeFirst();
    if (cm) {
      await tx.deleteFrom('clan_members').where('player_id', '=', playerId).execute();
      if (cm.role === 'leader') {
        const next = await tx
          .selectFrom('clan_members')
          .select('player_id')
          .where('clan_id', '=', cm.clan_id)
          .orderBy(sql`case role when 'officer' then 0 else 1 end`)
          .orderBy('joined_at')
          .executeTakeFirst();
        if (next) await tx.updateTable('clan_members').set({ role: 'leader' }).where('player_id', '=', next.player_id).execute();
        else await tx.updateTable('clans').set({ status: 'disbanded' }).where('id', '=', cm.clan_id).execute();
      }
    }

    // Chat: messages held by an open report stay with the report until its retention ends.
    await tx.deleteFrom('chat_messages').where('sender', '=', playerId).where('held_by_report', '=', false).execute();
    await tx.deleteFrom('friendships').where((eb) => eb.or([eb('a', '=', playerId), eb('b', '=', playerId)])).execute();
    await tx.deleteFrom('friend_requests').where((eb) => eb.or([eb('from_id', '=', playerId), eb('to_id', '=', playerId)])).execute();
    await tx.deleteFrom('blocks').where((eb) => eb.or([eb('blocker', '=', playerId), eb('blocked', '=', playerId)])).execute();
    await tx.deleteFrom('mutes').where((eb) => eb.or([eb('muter', '=', playerId), eb('muted', '=', playerId)])).execute();
    for (const t of [
      'inbox',
      'inbox_broadcast_reads',
      'push_subscriptions',
      'push_log',
      'player_settings',
      'loadouts',
      'inventory',
      'wallets',
      'missions',
      'daily_state',
      'pass_progress',
      'ratings',
      'league_state',
      'tour_stars',
      'world_chests',
      'best_times',
      'achievements',
      'purchase_limits',
      'spend_limits',
      'ad_reward_tokens',
      'economy_changes',
      'clan_requests',
      'order_codes',
      'player_names',
      'consent',
      'data_exports',
      'analytics_events',
    ] as const) {
      await tx.deleteFrom(t).where('player_id', '=', playerId).execute();
    }
    const tickets = await tx.selectFrom('support_tickets').select('id').where('player_id', '=', playerId).execute();
    if (tickets.length) {
      await tx.deleteFrom('support_messages').where('ticket_id', 'in', tickets.map((t) => t.id)).execute();
      await tx.deleteFrom('support_tickets').where('player_id', '=', playerId).execute();
    }
    await tx.updateTable('clan_race_results').set({ player_id: null }).where('player_id', '=', playerId).execute();
    // Race results stay for the other racers, without this player.
    await tx.updateTable('race_entries').set({ player_id: null }).where('player_id', '=', playerId).execute();
    await tx.updateTable('race_inputs').set({ player_id: null }).where('player_id', '=', playerId).execute();
    // Payment records are kept for 10 years (tax law) under a one-way hash.
    await tx.updateTable('orders').set({ player_id: null, player_hash: hash, donor_name: null, message: null, raw: null }).where('player_id', '=', playerId).execute();
    await tx.updateTable('ledger').set({ player_id: null, player_hash: hash }).where('player_id', '=', playerId).execute();
    await tx.updateTable('account_flags').set({ status: 'closed' }).where('player_id', '=', playerId).where('status', '=', 'open').execute();

    await tx
      .updateTable('players')
      .set({
        auth_user_id: null,
        display_name: 'Deleted player',
        name_lower: `deleted_${playerId}`,
        friend_code: `Z${randomCode(7)}`,
        country: 'ZZ',
        time_zone: 'UTC',
        birth_year: null,
        birth_month: null,
        kws_parent_ref: null,
        flags: [],
        status: 'deleted',
        deletion_scheduled_at: null,
        last_seen_at: null,
      })
      .where('id', '=', playerId)
      .execute();
    if (authId) await tx.deleteFrom('user').where('id', '=', authId).execute();
    // The privacy request is complete.
    await tx.updateTable('privacy_requests').set({ completed_at: new Date() }).where('player_id', '=', playerId).where('kind', 'in', ['deletion', 'withdraw']).where('completed_at', 'is', null).execute();
  });

  for (const e of exportsOnDisk) {
    if (e.path) rmSync(String(e.path), { force: true });
  }
  // The final confirmation goes out before the address is forgotten: it is only in this job's data.
  if (email) {
    const job: EmailJob = { to: email, template: 'deletion_done', language: String(p.language), data: {} };
    await enqueue('email', 'send', job, { removeOnComplete: true, removeOnFail: true, attempts: 5 });
  }
  log.info({ reason: opts.reason ?? 'scheduled' }, 'player deleted');
  return 'deleted';
}

/** Hourly: runs every deletion whose window has ended (catches up if a delayed job was lost). */
export async function runDueDeletions(): Promise<{ deleted: number }> {
  const due = await getDb()
    .selectFrom('players')
    .select('id')
    .where('status', '=', 'deletion_pending')
    .where('deletion_scheduled_at', '<=', new Date())
    .limit(500)
    .execute();
  let deleted = 0;
  for (const r of due) if ((await deletePlayer(r.id as string)) === 'deleted') deleted++;
  return { deleted };
}

/** Daily: guests orphaned by linking more than 30 days ago, and guests idle for 180 days. */
export async function cleanupGuests(): Promise<{ orphaned: number; idle: number }> {
  const db = getDb();
  const orphaned = await db
    .selectFrom('players')
    .select('id')
    .where('status', '=', 'orphaned')
    .where(sql<boolean>`coalesce(last_seen_at, created_at) < now() - interval '30 days'`)
    .limit(1000)
    .execute();
  for (const r of orphaned) await deletePlayer(r.id as string, { force: true, reason: 'orphaned_guest' });
  const idle = await db
    .selectFrom('players')
    .innerJoin('user', 'user.id', 'players.auth_user_id')
    .select('players.id')
    .where('players.status', '=', 'active')
    .where('user.isAnonymous', '=', true)
    .where(sql<boolean>`coalesce(players.last_seen_at, players.created_at) < now() - interval '180 days'`)
    .where(({ not, exists, selectFrom }) => not(exists(selectFrom('session').select('session.id').whereRef('session.userId', '=', 'user.id').where('session.expiresAt', '>', new Date()))))
    .limit(1000)
    .execute();
  for (const r of idle) await deletePlayer(r.id as string, { force: true, reason: 'idle_guest' });
  return { orphaned: orphaned.length, idle: idle.length };
}
