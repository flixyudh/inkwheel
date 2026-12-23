import { activeConfig, applyEconomy, enqueue, grantOrderManually, sendInbox, toPlayer } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import type { FastifyInstance } from 'fastify';
import { audit, fail, paging, reasonOf, staffOf } from '../http.js';
import { can } from '../roles.js';
import { emailOfPlayer } from './players.js';

export async function commerceRoutes(app: FastifyInstance): Promise<void> {
  const db = getDb();

  app.get('/admin/api/orders', { config: { perm: 'orders' } }, async (req) => {
    const q = req.query as { status?: string; q?: string; player?: string };
    const { limit, offset } = paging(req.query);
    let s = db
      .selectFrom('orders')
      .leftJoin('players', 'players.id', 'orders.player_id')
      .select(['orders.id', 'orders.player_id', 'players.display_name', 'orders.product_id', 'orders.provider', 'orders.provider_ref', 'orders.amount_minor', 'orders.currency', 'orders.gems', 'orders.status', 'orders.hold_reason', 'orders.message', 'orders.donor_name', 'orders.created_at', 'orders.granted_at']);
    if (q.status) s = s.where('orders.status', '=', q.status);
    if (q.player) s = s.where('orders.player_id', '=', q.player);
    if (q.q) s = s.where((eb) => eb.or([eb('orders.provider_ref', '=', q.q!), eb('orders.message', 'ilike', `%${q.q!.replace(/[%_\\]/g, '')}%`), eb('orders.donor_name', 'ilike', `%${q.q!.replace(/[%_\\]/g, '')}%`)]));
    return s.orderBy('orders.created_at', 'desc').limit(limit).offset(offset).execute();
  });

  app.get('/admin/api/orders/:id', { config: { perm: 'orders' } }, async (req) => {
    const { id } = req.params as { id: string };
    const o = await db.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirst();
    if (!o) fail(404, 'NOT_FOUND');
    const ledger = await db.selectFrom('ledger').selectAll().where('ref', '=', id).execute();
    return { order: o, ledger };
  });

  /** Grants a held or unmatched donation to a player after review (idempotent). */
  app.post('/admin/api/orders/:id/grant', { config: { perm: 'grantUnlimited' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    const b = req.body as { playerId?: string };
    const reason = reasonOf(req.body);
    const o = await db.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirst();
    if (!o) fail(404, 'NOT_FOUND');
    const playerId = b.playerId ?? (o.player_id as string | null);
    if (!playerId) fail(400, 'BAD_REQUEST', 'choose the player to grant to');
    const { config } = await activeConfig();
    const gems = await grantOrderManually(id, playerId, config, s.id);
    await audit(req, 'order.grant', { type: 'order', id }, { before: { status: o.status, player: o.player_id }, after: { playerId, gems }, reason });
    return { gems };
  });

  /** Marks an order refunded and takes back the gems (the money itself is returned outside the game). */
  app.post('/admin/api/orders/:id/refund', { config: { perm: 'orders' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    const reason = reasonOf(req.body);
    if (!can(s.roles, 'refund')) {
      await audit(req, 'order.refund_requested', { type: 'order', id }, { reason });
      return { requested: true };
    }
    const o = await db.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirst();
    if (!o) fail(404, 'NOT_FOUND');
    if (o.status === 'refunded') return { ok: true };
    const { config } = await activeConfig();
    let removed = 0;
    if (o.status === 'granted' && o.player_id) {
      const w = await db.selectFrom('wallets').select('gems').where('player_id', '=', o.player_id).executeTakeFirst();
      removed = Math.min(Number(o.gems), Number(w?.gems ?? 0));
      if (removed > 0) {
        const r = await applyEconomy({ playerId: o.player_id as string, idempotencyKey: `refund:${id}`, reason: 'refund', ref: id, currency: { gems: -removed } }, config);
        await toPlayer(o.player_id as string, { t: 'wallet', d: r.wallet });
      }
      await sendInbox({ playerId: o.player_id as string, type: 'receipt', titleKey: 'inbox.refund.title', bodyKey: 'inbox.refund.body', params: { orderId: id, gems: removed } });
    }
    await db.updateTable('orders').set({ status: 'refunded' }).where('id', '=', id).execute();
    await audit(req, 'order.refund', { type: 'order', id }, { before: { status: o.status }, after: { gemsRemoved: removed }, reason });
    return { ok: true, gemsRemoved: removed };
  });

  app.post('/admin/api/orders/:id/resend-receipt', { config: { perm: 'orders' } }, async (req) => {
    const { id } = req.params as { id: string };
    const o = await db.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirst();
    if (!o?.player_id || o.status !== 'granted') fail(409, 'CONFLICT', 'only granted orders have receipts');
    const email = await emailOfPlayer(o.player_id as string);
    if (!email) fail(409, 'CONFLICT', 'player has no email');
    const p = await db.selectFrom('players').select('language').where('id', '=', o.player_id as string).executeTakeFirstOrThrow();
    await enqueue('email', 'send', { to: email, template: 'receipt', language: p.language, data: { orderId: id, gems: Number(o.gems), amountIdr: Math.round(Number(o.amount_minor) / 100) }, playerId: o.player_id });
    await audit(req, 'order.resend_receipt', { type: 'order', id });
    return { ok: true };
  });
}
