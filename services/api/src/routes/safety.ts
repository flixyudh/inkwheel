import { recordPrivacyRequest, CLIENT_EVENTS, activeSanctions, capabilities, env, loadGateInput, sendInbox, track, vk } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import { AnalyticsBatchBody, AppealBody, ReportBody, TicketBody } from '@inkwheel/proto';
import { Type as T } from '@sinclair/typebox';
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { ctx, fail } from '../http.js';

const URGENT = new Set(['child_safety', 'threats', 'self_harm']);
const HIGH = new Set(['harassment', 'hate', 'sexual', 'personal_info']);

/** Server-side evidence for a report; never trusts content sent by the client (Backend spec, Reports). */
async function captureEvidence(type: string, targetId: string, context?: { roomId?: string; raceId?: string; channel?: string }) {
  const db = getDb();
  switch (type) {
    case 'message': {
      if (!/^\d+$/.test(targetId)) return { targetPlayer: null, evidence: { error: 'unknown message' } };
      const m = await db.selectFrom('chat_messages').selectAll().where('id', '=', targetId).executeTakeFirst();
      if (!m) return { targetPlayer: null, evidence: { error: 'message not found' } };
      const around = await db
        .selectFrom('chat_messages')
        .select(['id', 'sender', 'body', 'quick_id', 'created_at'])
        .where('channel', '=', m.channel)
        .where('id', '>=', String(Number(m.id) - 200))
        .where('id', '<=', String(Number(m.id) + 200))
        .orderBy('id')
        .execute();
      const idx = around.findIndex((a) => String(a.id) === String(m.id));
      const window = around.slice(Math.max(0, idx - 10), idx + 11);
      await db.updateTable('chat_messages').set({ held_by_report: true }).where('id', 'in', window.map((w) => w.id as string)).execute();
      return { targetPlayer: (m.sender as string) ?? null, evidence: { kind: 'message', channel: m.channel, message: m, context: window } };
    }
    case 'room': {
      const roomId = context?.roomId ?? targetId;
      const chat = await vk().lrange(`roomchat:${roomId}`, 0, -1);
      return { targetPlayer: null, evidence: { kind: 'room', roomId, chat: chat.map((c) => JSON.parse(c)) } };
    }
    case 'race': {
      const race = await db.selectFrom('races').selectAll().where('id', '=', targetId).executeTakeFirst();
      const entries = race ? await db.selectFrom('race_entries').selectAll().where('race_id', '=', targetId).execute() : [];
      return { targetPlayer: null, evidence: { kind: 'race', race, entries, inputsKept: !!race } };
    }
    case 'clan': {
      const cl = await db.selectFrom('clans').select(['id', 'name', 'tag', 'description', 'emblem']).where('id', '=', targetId).executeTakeFirst();
      return { targetPlayer: null, evidence: { kind: 'clan', snapshot: cl ?? null } };
    }
    default: {
      const p = await db
        .selectFrom('players')
        .leftJoin('loadouts', 'loadouts.player_id', 'players.id')
        .select(['players.id', 'players.display_name', 'loadouts.banner', 'loadouts.frame', 'loadouts.rider'])
        .where('players.id', '=', targetId)
        .executeTakeFirst();
      const past = p ? await db.selectFrom('player_names').select(['name', 'changed_at']).where('player_id', '=', targetId).orderBy('changed_at', 'desc').limit(10).execute() : [];
      return { targetPlayer: (p?.id as string) ?? null, evidence: { kind: 'profile', snapshot: p ?? null, pastNames: past } };
    }
  }
}

export async function safetyRoutes(app: FastifyInstance): Promise<void> {
  app.post('/v1/reports', { config: { rate: 'report' }, schema: { body: ReportBody } }, async (req) => {
    const c = ctx(req);
    const b = req.body as { targetType: string; targetId: string; reason: string; note?: string; context?: { roomId?: string; raceId?: string; channel?: string } };
    const db = getDb();
    const { targetPlayer, evidence } = await captureEvidence(b.targetType, b.targetId, b.context);
    if (targetPlayer === c.playerId) fail(400, 'VALIDATION', 'cannot report yourself');
    const dup = await db
      .selectFrom('reports')
      .select('id')
      .where('reporter', '=', c.playerId)
      .where('target_type', '=', b.targetType)
      .where('target_id', '=', b.targetId)
      .where('created_at', '>', new Date(Date.now() - 86400_000))
      .executeTakeFirst();
    if (dup) {
      await db.updateTable('reports').set({ note: sql`coalesce(note, '') || ${'\n' + (b.note ?? '')}` }).where('id', '=', dup.id).execute();
      return { reportId: dup.id, merged: true };
    }
    const priority = URGENT.has(b.reason) ? 'urgent' : HIGH.has(b.reason) ? 'high' : 'normal';
    const row = await db
      .insertInto('reports')
      .values({ reporter: c.playerId, target_player: targetPlayer, target_type: b.targetType, target_id: b.targetId, reason: b.reason, note: b.note ?? null, evidence: JSON.stringify(evidence), priority })
      .returning('id')
      .executeTakeFirstOrThrow();
    // Urgent reports show at the top of the admin queue with a red badge; there is no phone alert (Live-ops spec).
    return { reportId: row.id, merged: false };
  });

  app.get('/v1/sanctions/me', async (req) => {
    const c = ctx(req);
    const active = await activeSanctions(c.playerId);
    const history = await getDb()
      .selectFrom('sanctions')
      .leftJoin('appeals', 'appeals.sanction_id', 'sanctions.id')
      .select(['sanctions.id', 'sanctions.kind', 'sanctions.reason', 'sanctions.starts_at', 'sanctions.ends_at', 'sanctions.revoked_at', 'appeals.status as appeal_status'])
      .where('sanctions.player_id', '=', c.playerId)
      .orderBy('sanctions.starts_at', 'desc')
      .limit(50)
      .execute();
    return {
      active,
      history: history.map((h) => ({
        id: h.id,
        kind: h.kind,
        reason: h.reason,
        startsAt: new Date(h.starts_at as Date).toISOString(),
        endsAt: h.ends_at ? new Date(h.ends_at as Date).toISOString() : null,
        revoked: !!h.revoked_at,
        appeal: h.appeal_status ?? null,
      })),
    };
  });

  app.post('/v1/appeals', { schema: { body: AppealBody } }, async (req) => {
    const c = ctx(req);
    const b = req.body as { sanctionId: string; text: string };
    const db = getDb();
    const s = await db.selectFrom('sanctions').select(['id', 'starts_at', 'kind']).where('id', '=', b.sanctionId).where('player_id', '=', c.playerId).executeTakeFirst();
    if (!s) fail(404, 'NOT_FOUND');
    if (Date.now() - new Date(s.starts_at as Date).getTime() > 14 * 86400_000) fail(409, 'APPEAL_WINDOW_CLOSED');
    if (await db.selectFrom('appeals').select('id').where('sanction_id', '=', b.sanctionId).executeTakeFirst()) fail(409, 'APPEAL_EXISTS');
    const row = await db.insertInto('appeals').values({ sanction_id: b.sanctionId, player_id: c.playerId, text: b.text.trim() }).returning('id').executeTakeFirstOrThrow();
    await vk().del(`sanc:${c.playerId}`);
    return { appealId: row.id };
  });

  app.post('/v1/support/tickets', { config: { rate: 'support', allowPendingDeletion: true }, schema: { body: TicketBody } }, async (req) => {
    const c = ctx(req);
    const b = req.body as { topic: string; body: string; raceId?: string };
    const row = await getDb()
      .insertInto('support_tickets')
      .values({ player_id: c.playerId, source: 'form', topic: b.topic, body: b.body.trim(), race_id: b.raceId && /^[0-9a-f-]{36}$/i.test(b.raceId) ? b.raceId : null })
      .returning('id')
      .executeTakeFirstOrThrow();
    await getDb().insertInto('support_messages').values({ ticket_id: row.id, author: 'player', body: b.body.trim() }).execute();
    if (b.topic === 'privacy') await recordPrivacyRequest(c.playerId, 'other', 'self_serve');
    await sendInbox({ playerId: c.playerId, type: 'support', titleKey: 'inbox.ticket.title', bodyKey: 'inbox.ticket.received', params: { ticketId: row.id } });
    return { ticketId: row.id };
  });

  app.get('/v1/support/tickets', { config: { allowPendingDeletion: true } }, async (req) => {
    const c = ctx(req);
    const db = getDb();
    const ts = await db.selectFrom('support_tickets').selectAll().where('player_id', '=', c.playerId).orderBy('created_at', 'desc').limit(30).execute();
    const msgs = ts.length ? await db.selectFrom('support_messages').selectAll().where('ticket_id', 'in', ts.map((t) => t.id as string)).where('author', '!=', 'internal').orderBy('created_at').execute() : [];
    return {
      items: ts.map((t) => ({
        id: t.id,
        topic: t.topic,
        status: t.status,
        createdAt: new Date(t.created_at as Date).toISOString(),
        messages: msgs.filter((m) => m.ticket_id === t.id).map((m) => ({ author: m.author === 'player' ? 'you' : 'support', body: m.body, at: new Date(m.created_at as Date).toISOString() })),
      })),
    };
  });

  app.post('/v1/support/tickets/:id/reply', { config: { rate: 'support', allowPendingDeletion: true }, schema: { body: T.Object({ body: T.String({ minLength: 1, maxLength: 1000 }) }) } }, async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const t = await getDb().selectFrom('support_tickets').select(['id']).where('id', '=', id).where('player_id', '=', c.playerId).executeTakeFirst();
    if (!t) fail(404, 'NOT_FOUND');
    await getDb().insertInto('support_messages').values({ ticket_id: id, author: 'player', body: (req.body as { body: string }).body.trim() }).execute();
    await getDb().updateTable('support_tickets').set({ status: 'open' }).where('id', '=', id).execute();
    return { ok: true };
  });

  // Inbound mail to support@ (from the mail provider's inbound route), authenticated by a shared secret.
  app.post(
    '/v1/webhooks/support-email',
    { config: { public: true }, schema: { body: T.Object({ from: T.String({ maxLength: 320 }), subject: T.Optional(T.String({ maxLength: 300 })), text: T.String({ maxLength: 20000 }) }) } },
    async (req, reply) => {
      const secret = env.email.inboundSecret;
      const got = String(req.headers['x-inbound-secret'] ?? '');
      if (!secret || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) return reply.status(401).send({ ok: false });
      const b = req.body as { from: string; subject?: string; text: string };
      const email = (/<([^>]+)>/.exec(b.from)?.[1] ?? b.from).trim().toLowerCase();
      const user = await getDb().selectFrom('user').select('id').where('email', '=', email).executeTakeFirst();
      const player = user ? await getDb().selectFrom('players').select('id').where('auth_user_id', '=', user.id).executeTakeFirst() : undefined;
      const text = `${b.subject ? `${b.subject}\n\n` : ''}${b.text}`.slice(0, 5000);
      const row = await getDb()
        .insertInto('support_tickets')
        .values({ player_id: (player?.id as string) ?? null, source: 'email', from_email: email, topic: /privacy|data|hapus|delete/i.test(text) ? 'privacy' : 'other', body: text })
        .returning('id')
        .executeTakeFirstOrThrow();
      await getDb().insertInto('support_messages').values({ ticket_id: row.id, author: 'player', body: text }).execute();
      if (/privacy|data|hapus|delete/i.test(text)) await recordPrivacyRequest((player?.id as string) ?? null, 'other', 'email');
      return { ok: true, ticketId: row.id };
    },
  );

  app.post('/v1/analytics/batch', { config: { rate: 'analytics' }, schema: { body: AnalyticsBatchBody } }, async (req) => {
    const c = ctx(req);
    const b = req.body as { events: { name: string; props?: Record<string, unknown>; ts: string }[] };
    const gate = capabilities(await loadGateInput(c.playerId), c.cfg);
    const s = await getDb().selectFrom('player_settings').select('analytics_opt_out').where('player_id', '=', c.playerId).executeTakeFirst();
    // Opted-out players and players under 18 send only operational events (no profiling).
    const operational = new Set(['session_start', 'session_end', 'error_shown', 'reconnect', 'fps_sample', 'load_time']);
    const allowed = b.events.filter((e) => CLIENT_EVENTS.has(e.name) && ((!s?.analytics_opt_out && gate.profiling) || operational.has(e.name)));
    await track(
      allowed.map((e) => {
        const ts = new Date(e.ts);
        return { playerId: c.playerId, name: e.name, props: e.props, configVersion: c.cfgVersion, clientTs: Number.isNaN(ts.getTime()) ? null : ts };
      }),
    );
    return { accepted: allowed.length };
  });
}
