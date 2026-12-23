import { activeConfig, generateName, invalidateBannedWords, findBannedWord, bannedWords, normalizeForBannedWords, issueSanction, revokeSanction, sendInbox, toChat, toPlayer, vk } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import type { FastifyInstance } from 'fastify';
import { DECISION_REASONS, OFFENCES, REASON_TO_OFFENCE, stepMs, suggest } from '../ladder.js';
import { audit, fail, paging, reasonOf, requirePerm, staffOf } from '../http.js';
import { can } from '../roles.js';

const CLAIM_MS = 15 * 60_000;
type Action = 'none' | 'warning' | 'mute' | 'ranked_ban' | 'name_reset' | 'clan_disband' | 'temp_ban' | 'perm_ban' | 'delete_message' | 'escalate';

async function priorOffences(playerId: string, offence: string): Promise<number> {
  const r = await getDb()
    .selectFrom('sanctions')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('player_id', '=', playerId)
    .where('offence', '=', offence)
    .where('overturned', '=', false)
    .where('starts_at', '>', sql<Date>`now() - interval '180 days'`)
    .executeTakeFirstOrThrow();
  return Number(r.n);
}

async function deleteMessage(id: string, by: string): Promise<void> {
  const db = getDb();
  const m = await db.updateTable('chat_messages').set({ deleted_by: by, body: null }).where('id', '=', Number(id)).returning(['channel']).executeTakeFirst();
  if (m) await toChat(String(m.channel), { t: 'chat.deleted', d: { id: String(id), channel: String(m.channel) } });
}

export async function moderationRoutes(app: FastifyInstance): Promise<void> {
  const db = getDb();

  app.get('/admin/api/guidelines', { config: { perm: 'reports' } }, async () => ({ offences: OFFENCES, reasons: DECISION_REASONS }));

  // ---- Reports queue -------------------------------------------------------------------------
  app.get('/admin/api/reports', { config: { perm: 'reports' } }, async (req) => {
    const q = req.query as { status?: string; priority?: string };
    const { limit, offset } = paging(req.query);
    let s = db
      .selectFrom('reports')
      .leftJoin('players as t', 't.id', 'reports.target_player')
      .select(['reports.id', 'reports.reason', 'reports.priority', 'reports.status', 'reports.target_type', 'reports.target_id', 'reports.created_at', 'reports.assignee', 'reports.claimed_until', 't.display_name as target_name', 'reports.target_player'])
      .select(sql<number>`(select count(*) from reports m where m.merged_into = reports.id)`.as('merged'))
      .where('reports.merged_into', 'is', null);
    s = s.where('reports.status', q.status === 'resolved' ? '=' : '!=', 'resolved');
    if (q.priority) s = s.where('reports.priority', '=', q.priority);
    return s
      .orderBy(sql`case reports.priority when 'urgent' then 0 when 'high' then 1 else 2 end`)
      .orderBy('reports.created_at')
      .limit(limit)
      .offset(offset)
      .execute();
  });

  app.get('/admin/api/reports/:id', { config: { perm: 'reports' } }, async (req) => {
    const { id } = req.params as { id: string };
    const r = await db.selectFrom('reports').selectAll().where('id', '=', id).executeTakeFirst();
    if (!r) fail(404, 'NOT_FOUND');
    const merged = await db.selectFrom('reports').selectAll().where('merged_into', '=', id).execute();
    const reporter = await db.selectFrom('players').select(['id', 'display_name']).where('id', '=', r.reporter).executeTakeFirst();
    let target: Record<string, unknown> | null = null;
    let suggestion = null;
    if (r.target_player) {
      const tp = r.target_player as string;
      const [summary, history, messages] = await Promise.all([
        db.selectFrom('players').select(['id', 'display_name', 'level', 'country', 'age_band', 'status', 'created_at']).where('id', '=', tp).executeTakeFirst(),
        db.selectFrom('sanctions').selectAll().where('player_id', '=', tp).orderBy('starts_at', 'desc').execute(),
        db.selectFrom('chat_messages').select(['id', 'channel', 'body', 'quick_id', 'created_at', 'deleted_by']).where('sender', '=', tp).orderBy('created_at', 'desc').limit(200).execute(),
      ]);
      const offence = REASON_TO_OFFENCE[r.reason as string] ?? 'spam';
      suggestion = { offence, prior: await priorOffences(tp, offence), step: suggest(offence, await priorOffences(tp, offence)) };
      target = { summary, history, messages };
    }
    const evidence = await db.selectFrom('evidence_store').selectAll().where('case_ref', '=', id).execute();
    await audit(req, 'report.view', { type: 'report', id });
    return { report: r, merged, reporter, target, suggestion, preserved: evidence };
  });

  app.post('/admin/api/reports/:id/claim', { config: { perm: 'reports' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    const r = await db
      .updateTable('reports')
      .set({ assignee: s.id, claimed_until: new Date(Date.now() + CLAIM_MS), status: 'claimed' })
      .where('id', '=', id)
      .where('status', '!=', 'resolved')
      .where((eb) => eb.or([eb('assignee', 'is', null), eb('assignee', '=', s.id), eb('claimed_until', '<', new Date())]))
      .executeTakeFirst();
    if (!Number(r.numUpdatedRows)) fail(409, 'CLAIMED', 'another moderator is reviewing this report');
    return { claimedUntil: new Date(Date.now() + CLAIM_MS).toISOString() };
  });

  /** Decide a report: the action, a reason from the list, optional note. */
  app.post('/admin/api/reports/:id/decide', { config: { perm: 'reports' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    const b = req.body as { action: Action; reasonCode: string; note?: string; durationHours?: number; messageIds?: string[]; offence?: string };
    if (!DECISION_REASONS.includes(b.reasonCode as (typeof DECISION_REASONS)[number])) fail(400, 'BAD_REQUEST', 'reasonCode');
    const r = await db.selectFrom('reports').selectAll().where('id', '=', id).executeTakeFirst();
    if (!r) fail(404, 'NOT_FOUND');
    if (r.status === 'resolved') fail(409, 'CONFLICT', 'already decided');
    if (r.assignee && r.assignee !== s.id && r.claimed_until && new Date(r.claimed_until as Date) > new Date()) fail(409, 'CLAIMED');
    const tp = r.target_player as string | null;
    const offence = b.offence ?? REASON_TO_OFFENCE[b.reasonCode] ?? b.reasonCode;
    const durationMs = b.durationHours ? Math.round(b.durationHours * 3600000) : undefined;
    if (b.action === 'temp_ban' && (!durationMs || durationMs > 30 * 86400000)) fail(400, 'BAD_REQUEST', 'temporary bans are 1 hour to 30 days');
    let sanctionId: string | null = null;
    let pending = false;
    const base = { playerId: tp ?? undefined, offence, reason: b.reasonCode, note: b.note ?? undefined, issuedBy: s.id, reportId: id };
    switch (b.action) {
      case 'none':
      case 'escalate':
        break;
      case 'delete_message':
        for (const m of b.messageIds ?? (r.target_type === 'message' ? [String(r.target_id)] : [])) await deleteMessage(m, s.id);
        break;
      case 'name_reset': {
        if (!tp) fail(400, 'BAD_REQUEST');
        const name = await generateName();
        const p = await db.selectFrom('players').select('display_name').where('id', '=', tp).executeTakeFirstOrThrow();
        await db.insertInto('player_names').values({ player_id: tp, name: p.display_name }).execute();
        await db.updateTable('players').set({ display_name: name, name_lower: name.toLowerCase() }).where('id', '=', tp).execute();
        sanctionId = await issueSanction({ ...base, playerId: tp, kind: 'name_reset' });
        break;
      }
      case 'clan_disband': {
        const clanId = r.target_type === 'clan' ? String(r.target_id) : null;
        if (!clanId) fail(400, 'BAD_REQUEST', 'not a clan report');
        await disbandClan(clanId, b.reasonCode);
        sanctionId = await issueSanction({ ...base, playerId: undefined, clanId, kind: 'clan_disband' });
        break;
      }
      case 'perm_ban':
        if (!tp) fail(400, 'BAD_REQUEST');
        if (!can(s.roles, 'permBan')) {
          await db.insertInto('pending_sanctions').values({ player_id: tp, kind: 'perm_ban', offence, reason: b.reasonCode, note: b.note ?? null, report_id: id, requested_by: s.id }).execute();
          pending = true;
        } else sanctionId = await issueSanction({ ...base, playerId: tp, kind: 'perm_ban', approvedBy: s.id });
        break;
      default:
        if (!tp) fail(400, 'BAD_REQUEST');
        sanctionId = await issueSanction({ ...base, playerId: tp, kind: b.action, durationMs });
    }
    const decision = `${b.action}:${b.reasonCode}${pending ? ':pending_approval' : ''}`;
    const status = b.action === 'escalate' ? 'open' : 'resolved';
    await db.updateTable('reports').set({ status, decision, resolved_at: status === 'resolved' ? new Date() : null, assignee: b.action === 'escalate' ? null : s.id }).where((eb) => eb.or([eb('id', '=', id), eb('merged_into', '=', id)])).execute();
    if (status === 'resolved') {
      // The reporters hear back, without details about the other player.
      const reporters = await db.selectFrom('reports').select('reporter').distinct().where((eb) => eb.or([eb('id', '=', id), eb('merged_into', '=', id)])).execute();
      const acted = b.action !== 'none';
      for (const x of reporters) await sendInbox({ playerId: x.reporter as string, type: 'moderation', titleKey: 'inbox.report_reviewed.title', bodyKey: acted ? 'inbox.report_reviewed.action' : 'inbox.report_reviewed.no_action', params: {} });
    }
    await audit(req, 'report.decide', { type: 'report', id }, { after: { action: b.action, reasonCode: b.reasonCode, durationHours: b.durationHours ?? null, sanctionId, pending }, reason: b.note ?? b.reasonCode });
    return { ok: true, sanctionId, pendingApproval: pending };
  });

  // ---- Sanctions ---------------------------------------------------------------------------
  app.get('/admin/api/sanctions', { config: { perm: 'sanction' } }, async (req) => {
    const q = req.query as { active?: string; kind?: string; player?: string };
    const { limit, offset } = paging(req.query);
    let s = db.selectFrom('sanctions').leftJoin('players', 'players.id', 'sanctions.player_id').selectAll('sanctions').select('players.display_name');
    if (q.active !== 'false') s = s.where('sanctions.revoked_at', 'is', null).where((eb) => eb.or([eb('sanctions.ends_at', 'is', null), eb('sanctions.ends_at', '>', new Date())]));
    if (q.kind) s = s.where('sanctions.kind', '=', q.kind);
    if (q.player) s = s.where('sanctions.player_id', '=', q.player);
    return s.orderBy('sanctions.starts_at', 'desc').limit(limit).offset(offset).execute();
  });

  app.post('/admin/api/players/:id/sanctions', { config: { perm: 'sanction' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    const b = req.body as { kind: Action; offence?: string; durationHours?: number; note?: string; reasonCode?: string };
    const reason = b.reasonCode ?? reasonOf(req.body);
    const durationMs = b.durationHours ? Math.round(b.durationHours * 3600000) : undefined;
    if (!['warning', 'mute', 'ranked_ban', 'temp_ban', 'perm_ban', 'purchase_block'].includes(b.kind)) fail(400, 'BAD_REQUEST', 'kind');
    if (b.kind === 'temp_ban' && (!durationMs || durationMs > 30 * 86400000)) fail(400, 'BAD_REQUEST', 'temporary bans are 1 hour to 30 days');
    if (b.kind === 'perm_ban' && !can(s.roles, 'permBan')) {
      await db.insertInto('pending_sanctions').values({ player_id: id, kind: 'perm_ban', offence: b.offence ?? null, reason, note: b.note ?? null, requested_by: s.id }).execute();
      await audit(req, 'sanction.request_perm_ban', { type: 'player', id }, { reason });
      return { pendingApproval: true };
    }
    const sid = await issueSanction({ playerId: id, kind: b.kind as 'mute', offence: b.offence ?? undefined, reason, note: b.note ?? undefined, durationMs, issuedBy: s.id, approvedBy: b.kind === 'perm_ban' ? s.id : null });
    await audit(req, 'sanction.issue', { type: 'player', id }, { after: { sanctionId: sid, kind: b.kind, durationHours: b.durationHours ?? null }, reason });
    return { sanctionId: sid };
  });

  app.post('/admin/api/sanctions/:id/end', { config: { perm: 'sanction' } }, async (req) => {
    const { id } = req.params as { id: string };
    const reason = reasonOf(req.body);
    const before = await db.selectFrom('sanctions').selectAll().where('id', '=', id).executeTakeFirst();
    if (!before) fail(404, 'NOT_FOUND');
    await revokeSanction(id, false);
    await audit(req, 'sanction.end', { type: 'sanction', id }, { before, reason });
    return { ok: true };
  });

  app.get('/admin/api/pending-sanctions', { config: { perm: 'sanction' } }, async () =>
    db.selectFrom('pending_sanctions').leftJoin('players', 'players.id', 'pending_sanctions.player_id').selectAll('pending_sanctions').select('players.display_name').where('decided_at', 'is', null).orderBy('created_at').execute(),
  );

  app.post('/admin/api/pending-sanctions/:id/decide', { config: { perm: 'permBan' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    const b = req.body as { approve: boolean };
    const p = await db.selectFrom('pending_sanctions').selectAll().where('id', '=', id).where('decided_at', 'is', null).executeTakeFirst();
    if (!p) fail(404, 'NOT_FOUND');
    if (p.requested_by === s.id) fail(403, 'FORBIDDEN', 'a second person must approve');
    let sid: string | null = null;
    if (b.approve) sid = await issueSanction({ playerId: p.player_id as string, kind: 'perm_ban', offence: (p.offence as string) ?? undefined, reason: p.reason as string, note: (p.note as string) ?? undefined, issuedBy: p.requested_by as string, approvedBy: s.id, reportId: (p.report_id as string) ?? undefined });
    await db.updateTable('pending_sanctions').set({ decided_by: s.id, decided_at: new Date(), decision: b.approve ? 'approved' : 'rejected' }).where('id', '=', id).execute();
    await audit(req, 'sanction.perm_ban_decision', { type: 'player', id: p.player_id as string }, { after: { approve: b.approve, sanctionId: sid } });
    return { sanctionId: sid };
  });

  // ---- Appeals -----------------------------------------------------------------------------
  app.get('/admin/api/appeals', { config: { perm: 'appeals' } }, async () =>
    db
      .selectFrom('appeals')
      .innerJoin('sanctions', 'sanctions.id', 'appeals.sanction_id')
      .leftJoin('players', 'players.id', 'appeals.player_id')
      .select(['appeals.id', 'appeals.text', 'appeals.status', 'appeals.created_at', 'sanctions.kind', 'sanctions.reason', 'sanctions.issued_by', 'sanctions.starts_at', 'sanctions.ends_at', 'sanctions.report_id', 'players.display_name', 'appeals.player_id'])
      .where('appeals.status', '=', 'open')
      .orderBy('appeals.created_at')
      .execute(),
  );

  app.post('/admin/api/appeals/:id/decide', { config: { perm: 'appeals' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    const b = req.body as { overturn: boolean; note?: string };
    const a = await db.selectFrom('appeals').innerJoin('sanctions', 'sanctions.id', 'appeals.sanction_id').selectAll('appeals').select(['sanctions.issued_by', 'sanctions.kind']).where('appeals.id', '=', id).executeTakeFirst();
    if (!a || a.status !== 'open') fail(404, 'NOT_FOUND');
    // A fresh review: never the issuing moderator, unless the Owner works alone, who waits 24 hours first.
    if (a.issued_by === s.id) {
      if (!s.solo) fail(403, 'FORBIDDEN', 'another moderator must decide this appeal');
      if (new Date(a.created_at as Date).getTime() > Date.now() - 24 * 3600000) fail(409, 'TOO_EARLY', 'while you moderate alone, appeals on your own sanctions wait 24 hours before a decision');
    }
    await db.updateTable('appeals').set({ status: b.overturn ? 'overturned' : 'upheld', decided_by: s.id, decided_at: new Date() }).where('id', '=', id).execute();
    if (b.overturn) await revokeSanction(a.sanction_id as string, true);
    if (a.player_id) await sendInbox({ playerId: a.player_id as string, type: 'moderation', titleKey: 'inbox.appeal.title', bodyKey: b.overturn ? 'inbox.appeal.overturned' : 'inbox.appeal.upheld', params: { kind: a.kind } });
    await audit(req, 'appeal.decide', { type: 'appeal', id }, { after: { overturn: b.overturn }, reason: b.note ?? null });
    return { ok: true };
  });

  // ---- Chat tools --------------------------------------------------------------------------
  app.get('/admin/api/chat', { config: { perm: 'chat' } }, async (req) => {
    const q = req.query as { channel?: string; player?: string; text?: string; from?: string; to?: string; after?: string };
    const { limit } = paging(req.query);
    let s = db
      .selectFrom('chat_messages')
      .leftJoin('players', 'players.id', 'chat_messages.sender')
      .select(['chat_messages.id', 'chat_messages.channel', 'chat_messages.body', 'chat_messages.quick_id', 'chat_messages.created_at', 'chat_messages.deleted_by', 'chat_messages.sender', 'players.display_name'])
      .select(sql<number>`(select count(*) from reports r where r.target_type = 'message' and r.target_id = chat_messages.id::text)`.as('reports'));
    if (q.channel) s = s.where('chat_messages.channel', '=', q.channel);
    else s = s.where((eb) => eb.or([eb('chat_messages.channel', '=', 'global'), eb('chat_messages.channel', 'like', 'region:%')]));
    if (q.player) s = s.where('chat_messages.sender', '=', q.player);
    if (q.text) s = s.where('chat_messages.body', 'ilike', `%${q.text.replace(/[%_\\]/g, '')}%`);
    if (q.from) s = s.where('chat_messages.created_at', '>=', new Date(q.from));
    if (q.to) s = s.where('chat_messages.created_at', '<=', new Date(q.to));
    if (q.after) s = s.where('chat_messages.id', '>', Number(q.after));
    return s.orderBy('chat_messages.id', 'desc').limit(limit).execute();
  });

  app.post('/admin/api/chat/:id/delete', { config: { perm: 'chat' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    await deleteMessage(id, s.id);
    await audit(req, 'chat.delete', { type: 'message', id }, { reason: (req.body as { reason?: string })?.reason ?? null });
    return { ok: true };
  });

  /** Slow mode (Moderator) or freeze (Admin) for a regional or global channel. */
  app.post('/admin/api/chat/freeze', { config: { perm: 'chat' } }, async (req) => {
    const b = req.body as { channel: string; mode: 'slow' | 'readonly' | 'off'; minutes?: number };
    if (!(b.channel === 'global' || /^region:[A-Z]{2}$/.test(b.channel))) fail(400, 'BAD_REQUEST', 'channel');
    if (b.mode === 'readonly') requirePerm(req, 'chatFreeze');
    const key = `chatfreeze:${b.channel}`;
    if (b.mode === 'off') await vk().del(key);
    else await vk().set(key, b.mode, 'EX', Math.max(1, Math.min(24 * 60, Number(b.minutes ?? 30))) * 60);
    await audit(req, `chat.${b.mode}`, { type: 'channel', id: b.channel }, { after: { minutes: b.minutes ?? 30 } });
    return { ok: true };
  });

  app.get('/admin/api/chat/freezes', { config: { perm: 'chat' } }, async () => {
    const keys = await vk().keys('chatfreeze:*');
    const out: { channel: string; mode: string | null; ttl: number }[] = [];
    for (const k of keys) out.push({ channel: k.slice('chatfreeze:'.length), mode: await vk().get(k), ttl: await vk().ttl(k) });
    return out;
  });

  // ---- Clans -------------------------------------------------------------------------------
  async function disbandClan(clanId: string, reason: string): Promise<void> {
    const members = await db.selectFrom('clan_members').select('player_id').where('clan_id', '=', clanId).execute();
    await db.transaction().execute(async (tx) => {
      await tx.deleteFrom('clan_members').where('clan_id', '=', clanId).execute();
      await tx.deleteFrom('clan_requests').where('clan_id', '=', clanId).execute();
      await tx.updateTable('clans').set({ status: 'disbanded' }).where('id', '=', clanId).execute();
    });
    for (const m of members) {
      await sendInbox({ playerId: m.player_id as string, type: 'moderation', titleKey: 'inbox.clan_disbanded.title', bodyKey: 'inbox.clan_disbanded.body', params: { reason } });
      await toPlayer(m.player_id as string, { t: 'clan.update', d: { clanId } });
    }
  }

  async function leaderOf(clanId: string): Promise<string | null> {
    const l = await db.selectFrom('clan_members').select('player_id').where('clan_id', '=', clanId).where('role', '=', 'leader').executeTakeFirst();
    return (l?.player_id as string) ?? null;
  }

  app.get('/admin/api/clans', { config: { perm: 'clans' } }, async (req) => {
    const q = String((req.query as { q?: string }).q ?? '').toLowerCase();
    return db
      .selectFrom('clans')
      .select(['id', 'name', 'tag', 'level', 'status', 'points', 'weekly_points', 'league_group', 'created_at'])
      .select(sql<number>`(select count(*) from clan_members m where m.clan_id = clans.id)`.as('members'))
      .where((eb) => (q ? eb.or([eb('name_lower', 'like', `%${q.replace(/[%_\\]/g, '')}%`), eb(sql`lower(tag)`, '=', q)]) : eb.val(true)))
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute();
  });

  app.get('/admin/api/clans/:id', { config: { perm: 'clans' } }, async (req) => {
    const { id } = req.params as { id: string };
    const c = await db.selectFrom('clans').selectAll().where('id', '=', id).executeTakeFirst();
    if (!c) fail(404, 'NOT_FOUND');
    const members = await db.selectFrom('clan_members').innerJoin('players', 'players.id', 'clan_members.player_id').select(['players.id', 'players.display_name', 'clan_members.role', 'clan_members.joined_at', 'clan_members.weekly_points']).where('clan_members.clan_id', '=', id).execute();
    const chat = await db.selectFrom('chat_messages').select(['id', 'sender', 'body', 'created_at']).where('channel', '=', `clan:${id}`).orderBy('id', 'desc').limit(100).execute();
    return { clan: c, members, chat };
  });

  app.post('/admin/api/clans/:id/action', { config: { perm: 'clans' } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { action: 'rename' | 'remove_member' | 'transfer' | 'disband'; playerId?: string };
    const reason = reasonOf(req.body);
    const c = await db.selectFrom('clans').selectAll().where('id', '=', id).executeTakeFirst();
    if (!c) fail(404, 'NOT_FOUND');
    if (b.action === 'rename') {
      const n = (await generateName()).replace(/_/g, '').slice(0, 14);
      const name = `Clan ${n}`;
      await db.updateTable('clans').set({ name, name_lower: name.toLowerCase(), tag: n.slice(0, 4).toUpperCase(), description: '' }).where('id', '=', id).execute();
    } else if (b.action === 'remove_member') {
      if (!b.playerId) fail(400, 'BAD_REQUEST');
      await db.deleteFrom('clan_members').where('clan_id', '=', id).where('player_id', '=', b.playerId).where('role', '!=', 'leader').execute();
      await toPlayer(b.playerId, { t: 'clan.update', d: { clanId: id } });
    } else if (b.action === 'transfer') {
      if (!b.playerId) fail(400, 'BAD_REQUEST');
      await db.transaction().execute(async (tx) => {
        await tx.updateTable('clan_members').set({ role: 'member' }).where('clan_id', '=', id).where('role', '=', 'leader').execute();
        await tx.updateTable('clan_members').set({ role: 'leader' }).where('clan_id', '=', id).where('player_id', '=', b.playerId!).execute();
      });
    } else if (b.action === 'disband') {
      await disbandClan(id, reason);
    } else fail(400, 'BAD_REQUEST');
    const leader = await leaderOf(id);
    if (leader && b.action !== 'disband') await sendInbox({ playerId: leader, type: 'moderation', titleKey: `inbox.clan_${b.action}.title`, bodyKey: `inbox.clan_${b.action}.body`, params: { reason } });
    await audit(req, `clan.${b.action}`, { type: 'clan', id }, { before: { name: c.name, tag: c.tag }, after: b, reason });
    return { ok: true };
  });

  // ---- Banned words ------------------------------------------------------------------------
  app.get('/admin/api/banned-words', { config: { perm: 'bannedWords' } }, async () => db.selectFrom('banned_words').selectAll().orderBy('lang').orderBy('word').execute());

  app.post('/admin/api/banned-words', { config: { perm: 'bannedWords' } }, async (req) => {
    const b = req.body as { lang: string; word: string; match?: 'contains' | 'whole'; remove?: boolean };
    if (!['en', 'id', 'all'].includes(b.lang)) fail(400, 'BAD_REQUEST', 'lang is en, id or all');
    const word = normalizeForBannedWords(String(b.word ?? ''));
    if (!word) fail(400, 'BAD_REQUEST', 'word');
    if (b.remove) await db.deleteFrom('banned_words').where('lang', '=', b.lang).where('word', '=', word).execute();
    else await db.insertInto('banned_words').values({ lang: b.lang, word, match: b.match ?? 'contains' }).onConflict((oc) => oc.columns(['lang', 'word']).doUpdateSet({ match: b.match ?? 'contains' })).execute();
    invalidateBannedWords();
    await vk().publish('bannedwords:changed', '1');
    await audit(req, b.remove ? 'banned_words.remove' : 'banned_words.add', { type: 'banned_word', id: `${b.lang}:${word}` }, { after: b });
    return { ok: true };
  });

  app.post('/admin/api/banned-words/test', { config: { perm: 'bannedWords' } }, async (req) => {
    const text = String((req.body as { text?: string }).text ?? '');
    const hit = findBannedWord(text, await bannedWords());
    return { normalized: normalizeForBannedWords(text), hit };
  });

  void activeConfig;
}
