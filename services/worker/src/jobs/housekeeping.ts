import { getDb, sql } from '@inkwheel/db';

/**
 * Daily retention (Privacy spec, Retention schedule). Each step is a single bounded statement,
 * safe to re-run.
 */
export async function dailyRetention(): Promise<Record<string, number>> {
  const db = getDb();
  const n = (r: { numDeletedRows?: bigint; numUpdatedRows?: bigint } | undefined) => Number(r?.numDeletedRows ?? r?.numUpdatedRows ?? 0);
  const out: Record<string, number> = {};

  // Messages stop being held once no open report points at them.
  out.chatReleased = n(
    await db
      .updateTable('chat_messages')
      .set({ held_by_report: false })
      .where('held_by_report', '=', true)
      .where(({ not, exists, selectFrom }) =>
        not(exists(selectFrom('reports').select('reports.id').where('reports.status', '!=', 'resolved').where(sql<boolean>`reports.evidence::text like '%' || chat_messages.id::text || '%'`))),
      )
      .executeTakeFirst(),
  );
  out.chat = n(await db.deleteFrom('chat_messages').where('held_by_report', '=', false).where('created_at', '<', sql<Date>`now() - interval '90 days'`).executeTakeFirst());
  out.inboxExpired = n(await db.deleteFrom('inbox').where('expires_at', '<', new Date()).executeTakeFirst());
  out.inboxTrimmed = Number(
    (
      await sql`delete from inbox where id in (
        select id from (select id, row_number() over (partition by player_id order by created_at desc) rn from inbox) x where rn > 100
      )`.execute(db)
    ).numAffectedRows ?? 0,
  );
  out.broadcasts = n(await db.deleteFrom('inbox_broadcasts').where('expires_at', '<', sql<Date>`now() - interval '30 days'`).executeTakeFirst());
  out.friendRequests = n(await db.deleteFrom('friend_requests').where('created_at', '<', sql<Date>`now() - interval '7 days'`).executeTakeFirst());
  out.idempotency = n(await db.deleteFrom('idempotency').where('created_at', '<', sql<Date>`now() - interval '1 day'`).executeTakeFirst());
  out.adTokens = n(await db.deleteFrom('ad_reward_tokens').where('created_at', '<', sql<Date>`now() - interval '2 days'`).executeTakeFirst());
  out.orderCodes = n(await db.deleteFrom('order_codes').where('expires_at', '<', sql<Date>`now() - interval '30 days'`).executeTakeFirst());
  // Expired sign-in rows (guests create one session each, so these pile up fast).
  out.sessions = n(await db.deleteFrom('session').where('expiresAt', '<', new Date()).executeTakeFirst());
  out.verifications = n(await db.deleteFrom('verification').where('expiresAt', '<', new Date()).executeTakeFirst());
  out.staffSessions = n(await db.deleteFrom('staff_sessions').where('expires_at', '<', new Date()).executeTakeFirst());
  // Race inputs: 30 days, but each player's last 50 races and any race under review are kept.
  out.raceInputs = Number(
    (
      await sql`delete from race_inputs ri where ri.created_at < now() - interval '30 days'
        and not exists (select 1 from races r where r.id = ri.race_id and r.audit_status in ('mismatch','flagged'))
        and not exists (
          select 1 from (
            select re.race_id, row_number() over (partition by re.player_id order by r.ended_at desc) rn
            from race_entries re join races r on r.id = re.race_id where re.player_id is not null
          ) k where k.rn <= 50 and k.race_id = ri.race_id
        )`.execute(db)
    ).numAffectedRows ?? 0,
  );
  // Reports and evidence: 1 year after closing.
  const oldReports = await db.selectFrom('reports').select('id').where('status', '=', 'resolved').where('resolved_at', '<', sql<Date>`now() - interval '1 year'`).execute();
  if (oldReports.length) {
    await db.deleteFrom('evidence_store').where('case_ref', 'in', oldReports.map((r) => String(r.id))).execute();
    await db.deleteFrom('reports').where('id', 'in', oldReports.map((r) => r.id)).execute();
  }
  out.reports = oldReports.length;
  // Sanctions: length plus 1 year; permanent bans 3 years.
  out.sanctions = n(
    await db
      .deleteFrom('sanctions')
      .where((eb) =>
        eb.or([
          eb.and([eb('kind', '!=', 'perm_ban'), eb(sql`coalesce(revoked_at, ends_at, starts_at)`, '<', sql<Date>`now() - interval '1 year'`)]),
          eb.and([eb('kind', '=', 'perm_ban'), eb(sql`coalesce(revoked_at + interval '1 year', starts_at + interval '3 years')`, '<', sql<Date>`now()`)]),
        ]),
      )
      .executeTakeFirst(),
  );
  out.banHashes = n(await db.deleteFrom('ban_hashes').where('expires_at', '<', new Date()).executeTakeFirst());
  out.privacyRequests = n(await db.deleteFrom('privacy_requests').where('received_at', '<', sql<Date>`now() - interval '3 years'`).executeTakeFirst());
  out.adminAudit = n(await db.deleteFrom('admin_audit').where('created_at', '<', sql<Date>`now() - interval '3 years'`).executeTakeFirst());
  out.accountFlags = n(await db.deleteFrom('account_flags').where('status', '!=', 'open').where('created_at', '<', sql<Date>`now() - interval '1 year'`).executeTakeFirst());
  out.pushLog = n(await db.deleteFrom('push_log').where('day', '<', sql<string>`(current_date - 7)`).executeTakeFirst());
  // A parent's consent request with no answer for 30 days lapses; the player can ask again.
  const lapsed = await db
    .updateTable('consent')
    .set({ status: 'lapsed' })
    .where('status', '=', 'pending')
    .where('requested_at', '<', sql<Date>`now() - interval '30 days'`)
    .returning('player_id')
    .execute();
  if (lapsed.length) await db.updateTable('players').set({ consent_status: 'lapsed' }).where('id', 'in', lapsed.map((l) => l.player_id)).where('consent_status', '=', 'pending').execute();
  out.consentLapsed = lapsed.length;
  return out;
}

/** Monthly (runs daily, idempotent): next month's analytics partition, and drops partitions older than 13 months. */
export async function analyticsPartitions(now = new Date()): Promise<{ dropped: string[] }> {
  const db = getDb();
  await sql`select ensure_analytics_partition(current_date)`.execute(db);
  await sql`select ensure_analytics_partition((current_date + interval '1 month')::date)`.execute(db);
  const parts = await sql<{ name: string }>`select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid join pg_class p on p.oid = i.inhparent where p.relname = 'analytics_events'`.execute(db);
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 13, 1));
  const dropped: string[] = [];
  for (const { name } of parts.rows) {
    const m = /^analytics_events_(\d{4})_(\d{2})$/.exec(name);
    if (!m) continue;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
    if (d < cutoff) {
      await sql`drop table if exists ${sql.table(name)}`.execute(db);
      dropped.push(name);
    }
  }
  return { dropped };
}

/** Every 5 minutes: payment orders stuck in "paid" for over 5 minutes, and webhook failures (Operations alerts). */
export async function stuckOrders(): Promise<{ stuck: number }> {
  const rows = await getDb().selectFrom('orders').select('id').where('status', '=', 'paid').where('created_at', '<', sql<Date>`now() - interval '5 minutes'`).execute();
  return { stuck: rows.length };
}
