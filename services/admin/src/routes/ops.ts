import { activeConfig, enqueue, sendInbox, toPlayer, vk } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import type { FastifyInstance } from 'fastify';
import { audit, fail, paging, staffOf } from '../http.js';
import { emailOfPlayer } from './players.js';

export async function opsRoutes(app: FastifyInstance): Promise<void> {
  const db = getDb();

  app.get('/admin/api/dashboard', { config: { perm: 'dashboard' } }, async () => {
    const [online, races1m, racesToday, realPerRoom, revenue, reports, incidents, held, jobs, appeals, tickets, privacy] = await Promise.all([
      vk().zremrangebyscore('online', 0, Date.now() - 120_000).then(() => vk().zcard('online')).catch(() => 0),
      db.selectFrom('races').select((eb) => eb.fn.countAll<number>().as('n')).where('ended_at', '>', sql<Date>`now() - interval '1 minute'`).executeTakeFirstOrThrow(),
      db.selectFrom('races').select((eb) => eb.fn.countAll<number>().as('n')).where('ended_at', '>', sql<Date>`date_trunc('day', now())`).executeTakeFirstOrThrow(),
      sql<{ avg: number | null }>`select avg(n)::float as avg from (select count(player_id) n from race_entries re join races r on r.id = re.race_id where r.ended_at > now() - interval '1 hour' and r.mode <> 'tour' group by re.race_id) x`.execute(db),
      db.selectFrom('orders').select([sql<number>`coalesce(sum(amount_minor),0)`.as('minor'), sql<number>`count(*)`.as('n')]).where('status', '=', 'granted').where('granted_at', '>', sql<Date>`date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta'`).executeTakeFirstOrThrow(),
      db.selectFrom('reports').select(['priority', sql<number>`count(*)`.as('n')]).where('status', '!=', 'resolved').where('merged_into', 'is', null).groupBy('priority').execute(),
      db.selectFrom('incidents').selectAll().where('status', '=', 'open').execute(),
      db.selectFrom('orders').select(['status', sql<number>`count(*)`.as('n')]).where('status', 'in', ['held', 'unmatched', 'paid']).groupBy('status').execute(),
      db.selectFrom('job_runs').selectAll().where('name', 'not like', 'clan-week:%').orderBy('name').execute(),
      db.selectFrom('appeals').select(sql<number>`count(*)`.as('n')).where('status', '=', 'open').executeTakeFirstOrThrow(),
      db.selectFrom('support_tickets').select(sql<number>`count(*)`.as('n')).where('status', '!=', 'closed').executeTakeFirstOrThrow(),
      db.selectFrom('privacy_requests').select([sql<number>`count(*)`.as('n'), sql<string>`min(due_at)`.as('next_due')]).where('completed_at', 'is', null).executeTakeFirstOrThrow(),
    ]);
    const waits = (await vk().lrange('metrics:queue_waits', 0, 199).catch(() => [] as string[])).map(Number).sort((a, b) => a - b);
    const queueWait = waits.length ? waits[Math.floor(waits.length / 2)]! : null;
    const { version } = await activeConfig();
    return {
      online: Number(online),
      racesLastMinute: Number(races1m.n),
      racesToday: Number(racesToday.n),
      realPlayersPerRoom: realPerRoom.rows[0]?.avg ?? null,
      queueWaitMs: queueWait,
      revenueTodayIdr: Math.round(Number(revenue.minor) / 100),
      ordersToday: Number(revenue.n),
      openReports: Object.fromEntries(reports.map((r) => [r.priority, Number(r.n)])),
      openAppeals: Number(appeals.n),
      openTickets: Number(tickets.n),
      privacyRequests: { open: Number(privacy.n), nextDue: privacy.next_due },
      ordersNeedingReview: Object.fromEntries(held.map((r) => [r.status, Number(r.n)])),
      incidents,
      configVersion: version,
      jobs,
    };
  });

  // ---- Audit log ----------------------------------------------------------------------------
  app.get('/admin/api/audit', { config: { perm: 'audit' } }, async (req) => {
    const q = req.query as { staff?: string; action?: string; target?: string };
    const { limit, offset } = paging(req.query);
    let s = db.selectFrom('admin_audit').leftJoin('staff', 'staff.id', 'admin_audit.staff_id').selectAll('admin_audit').select('staff.name as staff_name');
    if (q.staff) s = s.where('admin_audit.staff_id', '=', q.staff);
    if (q.action) s = s.where('admin_audit.action', 'like', `${q.action.replace(/[%_\\]/g, '')}%`);
    if (q.target) s = s.where('admin_audit.target_id', '=', q.target);
    return s.orderBy('admin_audit.id', 'desc').limit(limit).offset(offset).execute();
  });

  // ---- Support queue ------------------------------------------------------------------------
  app.get('/admin/api/support', { config: { perm: 'support' } }, async (req) => {
    const q = req.query as { status?: string };
    const { limit, offset } = paging(req.query);
    let s = db.selectFrom('support_tickets').leftJoin('players', 'players.id', 'support_tickets.player_id').selectAll('support_tickets').select('players.display_name');
    s = q.status === 'closed' ? s.where('support_tickets.status', '=', 'closed') : s.where('support_tickets.status', '!=', 'closed');
    return s.orderBy('support_tickets.created_at').limit(limit).offset(offset).execute();
  });

  app.get('/admin/api/support/:id', { config: { perm: 'support' } }, async (req) => {
    const { id } = req.params as { id: string };
    const t = await db.selectFrom('support_tickets').selectAll().where('id', '=', id).executeTakeFirst();
    if (!t) fail(404, 'NOT_FOUND');
    const messages = await db.selectFrom('support_messages').selectAll().where('ticket_id', '=', id).orderBy('created_at').execute();
    return { ticket: t, messages };
  });

  app.post('/admin/api/support/:id/reply', { config: { perm: 'support' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    const b = req.body as { body: string; close?: boolean };
    const body = String(b.body ?? '').trim().slice(0, 5000);
    if (!body) fail(400, 'BAD_REQUEST', 'body');
    const t = await db.selectFrom('support_tickets').selectAll().where('id', '=', id).executeTakeFirst();
    if (!t) fail(404, 'NOT_FOUND');
    await db.insertInto('support_messages').values({ ticket_id: id, author: `staff:${s.id}`, body }).execute();
    await db.updateTable('support_tickets').set({ status: b.close ? 'closed' : 'answered', assignee: s.id, closed_at: b.close ? new Date() : null }).where('id', '=', id).execute();
    if (t.player_id) {
      await sendInbox({ playerId: t.player_id as string, type: 'support', titleKey: 'inbox.support_reply.title', bodyKey: 'inbox.support_reply.body', params: { ticketId: id, text: body.slice(0, 500) } });
    }
    const to = (t.from_email as string | null) ?? (t.player_id ? await emailOfPlayer(t.player_id as string) : null);
    if (to) {
      const lang = t.player_id ? ((await db.selectFrom('players').select('language').where('id', '=', t.player_id as string).executeTakeFirst())?.language ?? 'en') : 'en';
      await enqueue('email', 'send', { to, template: 'support_reply', language: lang, data: { body }, playerId: t.player_id ?? null });
    }
    await audit(req, 'support.reply', { type: 'ticket', id }, { after: { close: !!b.close } });
    return { ok: true };
  });

  // ---- Incidents ----------------------------------------------------------------------------
  app.get('/admin/api/incidents', { config: { perm: 'incidents' } }, async () => db.selectFrom('incidents').selectAll().orderBy('created_at', 'desc').limit(100).execute());

  app.post('/admin/api/incidents', { config: { perm: 'incidents' } }, async (req) => {
    const s = staffOf(req);
    const b = req.body as { id?: string; symptom?: string; note?: string; banner?: { en: string; id: string } | null; close?: boolean };
    if (!b.id) {
      if (!b.symptom) fail(400, 'BAD_REQUEST', 'symptom');
      const row = await db
        .insertInto('incidents')
        .values({ symptom: b.symptom.slice(0, 500), owner: s.id, timeline: JSON.stringify([{ at: new Date().toISOString(), by: s.name, note: 'opened' }]), banner: b.banner ? JSON.stringify(b.banner) : null })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (b.banner) await vk().set('incident:banner', JSON.stringify(b.banner));
      await audit(req, 'incident.open', { type: 'incident', id: row.id as string }, { after: b });
      return { id: row.id };
    }
    const inc = await db.selectFrom('incidents').selectAll().where('id', '=', b.id).executeTakeFirst();
    if (!inc) fail(404, 'NOT_FOUND');
    const timeline = [...((typeof inc.timeline === 'string' ? JSON.parse(inc.timeline) : inc.timeline) as unknown[]), { at: new Date().toISOString(), by: s.name, note: b.close ? `closed${b.note ? `: ${b.note}` : ''}` : (b.note ?? '') }];
    await db
      .updateTable('incidents')
      .set({ timeline: JSON.stringify(timeline), ...(b.banner !== undefined ? { banner: b.banner ? JSON.stringify(b.banner) : null } : {}), ...(b.close ? { status: 'closed', closed_at: new Date() } : {}) })
      .where('id', '=', b.id)
      .execute();
    if (b.close || b.banner === null) await vk().del('incident:banner');
    else if (b.banner) await vk().set('incident:banner', JSON.stringify(b.banner));
    await audit(req, b.close ? 'incident.close' : 'incident.update', { type: 'incident', id: b.id }, { after: b });
    return { ok: true };
  });

  // ---- Breach register (Privacy spec) ----------------------------------------------------------
  app.get('/admin/api/breaches', { config: { perm: 'breach' } }, async () => db.selectFrom('breach_register').selectAll().orderBy('detected_at', 'desc').execute());

  app.post('/admin/api/breaches', { config: { perm: 'breach' } }, async (req) => {
    const s = staffOf(req);
    const b = req.body as { id?: string; detectedAt: string; summary: string; dataKinds?: string[]; playersAffected?: number; countries?: string[]; notifiable?: boolean; actions?: string; notified?: Record<string, string> };
    const values = {
      detected_at: new Date(b.detectedAt),
      summary: String(b.summary ?? '').slice(0, 5000),
      data_kinds: b.dataKinds ?? [],
      players_affected: b.playersAffected ?? null,
      countries: b.countries ?? [],
      notifiable: b.notifiable ?? null,
      actions: b.actions ?? null,
      notified: JSON.stringify(b.notified ?? {}),
    };
    let id = b.id;
    if (id) await db.updateTable('breach_register').set(values).where('id', '=', id).execute();
    else id = (await db.insertInto('breach_register').values({ ...values, created_by: s.id }).returning('id').executeTakeFirstOrThrow()).id as string;
    await audit(req, b.id ? 'breach.update' : 'breach.record', { type: 'breach', id }, { after: b });
    return { id };
  });

  void toPlayer;
}
