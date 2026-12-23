import { activeBroadcastsFor, addPassXp, addXp, applyEconomy, capabilities, env, inboxRowToItem, loadGateInput, pushBadges, rollChest, ownedItems } from '@inkwheel/core';
import { getDb, sql } from '@inkwheel/db';
import { PushSubscribeBody, type InboxItem, type RewardBundle } from '@inkwheel/proto';
import { Type as T } from '@sinclair/typebox';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { ctx, fail, type Ctx } from '../http.js';

/** One-click unsubscribe tokens: base64url(playerId:kind).hmac */
export function unsubscribeToken(playerId: string, kind: string): string {
  const body = Buffer.from(`${playerId}:${kind}`).toString('base64url');
  const sig = createHmac('sha256', env.authSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function readUnsubscribe(t: string): { playerId: string; kind: string } | null {
  const [body, sig] = t.split('.');
  if (!body || !sig) return null;
  const mine = createHmac('sha256', env.authSecret).update(body).digest('base64url');
  if (mine.length !== sig.length || !timingSafeEqual(Buffer.from(mine), Buffer.from(sig))) return null;
  const [playerId, kind] = Buffer.from(body, 'base64url').toString().split(':');
  return playerId && kind ? { playerId, kind } : null;
}

async function grantBundle(c: Ctx, key: string, reason: 'inbox' | 'compensation', ref: string, r: RewardBundle) {
  const owned = await ownedItems(c.playerId);
  return getDb().transaction().execute(async (tx) => {
    let coins = r.coins ?? 0;
    const items = (r.items ?? []).map((itemId) => ({ itemId, source: 'event' }));
    if (r.chest) {
      const ch = rollChest(c.cfg, r.chest, owned);
      coins += ch.coins;
      for (const i of ch.items) items.push({ itemId: i, source: 'chest' });
    }
    const xp = await addXp(tx, c.playerId, r.xp ?? 0, c.cfg);
    await addPassXp(tx, c.playerId, r.passXp ?? 0, c.cfg);
    coins += xp.coins;
    items.push(...xp.items);
    return applyEconomy({ playerId: c.playerId, idempotencyKey: key, reason, ref, currency: { coins, gems: r.gems ?? 0, eventTickets: r.tickets }, items }, c.cfg, tx);
  });
}

export async function mailRoutes(app: FastifyInstance): Promise<void> {
  app.get('/v1/inbox', async (req): Promise<{ items: InboxItem[] }> => {
    const c = ctx(req);
    const own = await getDb()
      .selectFrom('inbox')
      .selectAll()
      .where('player_id', '=', c.playerId)
      .where((eb) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', new Date())]))
      .orderBy('created_at', 'desc')
      .limit(100)
      .execute();
    const bc = await activeBroadcastsFor(c.playerId);
    const j = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);
    const items: InboxItem[] = [
      ...own.map((r) => inboxRowToItem(r as Record<string, unknown>)),
      ...bc.map((b) => ({
        id: `b:${b.id}`,
        type: b.type as InboxItem['type'],
        titleKey: '',
        bodyKey: '',
        title: j(b.title) as Record<string, string>,
        body: j(b.body) as Record<string, string>,
        params: (j(b.params) ?? {}) as Record<string, unknown>,
        rewards: (j(b.rewards) ?? null) as RewardBundle | null,
        action: null,
        readAt: b.read_at ? new Date(b.read_at as Date).toISOString() : null,
        claimedAt: b.claimed_at ? new Date(b.claimed_at as Date).toISOString() : null,
        expiresAt: new Date(b.expires_at as Date).toISOString(),
        createdAt: new Date(b.starts_at as Date).toISOString(),
        broadcast: true,
      })),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { items };
  });

  app.post('/v1/inbox/:id/read', async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    if (id.startsWith('b:')) {
      await sql`insert into inbox_broadcast_reads (broadcast_id, player_id, read_at) values (${id.slice(2)}, ${c.playerId}, now())
        on conflict (broadcast_id, player_id) do update set read_at = coalesce(inbox_broadcast_reads.read_at, now())`.execute(getDb());
    } else {
      await getDb().updateTable('inbox').set({ read_at: sql`coalesce(read_at, now())` }).where('id', '=', id).where('player_id', '=', c.playerId).execute();
    }
    void pushBadges(c.playerId);
    return { ok: true };
  });

  const claimOne = async (c: Ctx, id: string) => {
    const db = getDb();
    if (id.startsWith('b:')) {
      const bid = id.slice(2);
      const b = (await activeBroadcastsFor(c.playerId)).find((x) => x.id === bid);
      if (!b) fail(404, 'NOT_FOUND');
      if (b.claimed_at) fail(409, 'ALREADY_CLAIMED');
      const r = (typeof b.rewards === 'string' ? JSON.parse(b.rewards) : b.rewards) as RewardBundle | null;
      if (!r) fail(409, 'NOT_READY');
      const res = await grantBundle(c, `bcast:${bid}:${c.playerId}`, 'compensation', bid, r);
      await sql`insert into inbox_broadcast_reads (broadcast_id, player_id, read_at, claimed_at) values (${bid}, ${c.playerId}, now(), now())
        on conflict (broadcast_id, player_id) do update set claimed_at = now(), read_at = coalesce(inbox_broadcast_reads.read_at, now())`.execute(db);
      return res;
    }
    const row = await db.selectFrom('inbox').selectAll().where('id', '=', id).where('player_id', '=', c.playerId).executeTakeFirst();
    if (!row) fail(404, 'NOT_FOUND');
    if (row.claimed_at) fail(409, 'ALREADY_CLAIMED');
    if (row.expires_at && new Date(row.expires_at as Date) < new Date()) fail(410, 'REWARD_EXPIRED');
    const r = (typeof row.rewards === 'string' ? JSON.parse(row.rewards) : row.rewards) as RewardBundle | null;
    if (!r) fail(409, 'NOT_READY');
    const res = await grantBundle(c, `inbox:${id}`, 'inbox', id, r);
    await db.updateTable('inbox').set({ claimed_at: new Date(), read_at: sql`coalesce(read_at, now())` }).where('id', '=', id).execute();
    return res;
  };

  app.post('/v1/inbox/:id/claim', { config: { idempotent: true } }, async (req) => {
    const c = ctx(req);
    const r = await claimOne(c, (req.params as { id: string }).id);
    void pushBadges(c.playerId);
    return r;
  });

  app.post('/v1/inbox/claim-all', { config: { idempotent: true } }, async (req) => {
    const c = ctx(req);
    const own = await getDb().selectFrom('inbox').select('id').where('player_id', '=', c.playerId).where('claimed_at', 'is', null).where('rewards', 'is not', null).where((eb) => eb.or([eb('expires_at', 'is', null), eb('expires_at', '>', new Date())])).execute();
    const bc = (await activeBroadcastsFor(c.playerId)).filter((b) => b.rewards && !b.claimed_at);
    const ids = [...own.map((o) => o.id as string), ...bc.map((b) => `b:${b.id}`)];
    let claimed = 0;
    for (const id of ids) {
      try {
        await claimOne(c, id);
        claimed++;
      } catch {
        /* skip ones that changed meanwhile */
      }
    }
    void pushBadges(c.playerId);
    const w = await getDb().selectFrom('wallets').selectAll().where('player_id', '=', c.playerId).executeTakeFirst();
    return { claimed, wallet: { coins: Number(w?.coins ?? 0), gems: Number(w?.gems ?? 0) } };
  });

  app.delete('/v1/inbox/:id', async (req) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    if (id.startsWith('b:')) fail(400, 'VALIDATION');
    await getDb().deleteFrom('inbox').where('id', '=', id).where('player_id', '=', c.playerId).where((eb) => eb.or([eb('rewards', 'is', null), eb('claimed_at', 'is not', null)])).execute();
    return { ok: true };
  });

  app.get('/v1/badges', async (req) => {
    const { computeBadges } = await import('@inkwheel/core');
    return computeBadges(ctx(req).playerId);
  });

  app.post('/v1/push/subscribe', { schema: { body: PushSubscribeBody } }, async (req) => {
    const c = ctx(req);
    const caps = capabilities(await loadGateInput(c.playerId), c.cfg);
    if (!caps.push) fail(403, caps.limitedMode ? 'CONSENT_PENDING' : 'FORBIDDEN');
    if (!env.push.vapidPublic) fail(503, 'FEATURE_OFF');
    const b = req.body as { endpoint: string; keys: { p256dh: string; auth: string } };
    if (!/^https:\/\//.test(b.endpoint)) fail(400, 'VALIDATION');
    await getDb()
      .insertInto('push_subscriptions')
      .values({ player_id: c.playerId, endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth })
      .onConflict((oc) => oc.column('endpoint').doUpdateSet({ player_id: c.playerId, p256dh: b.keys.p256dh, auth: b.keys.auth }))
      .execute();
    const s = await getDb().selectFrom('player_settings').select('push_kinds').where('player_id', '=', c.playerId).executeTakeFirst();
    if (!(s?.push_kinds as string[] | undefined)?.length) {
      await getDb().updateTable('player_settings').set({ push_kinds: ['room_invite', 'clan_night', 'missions', 'season_end', 'rewards'] }).where('player_id', '=', c.playerId).execute();
    }
    return { ok: true };
  });

  app.delete('/v1/push/subscribe', { schema: { body: T.Optional(T.Object({ endpoint: T.Optional(T.String({ maxLength: 1000 })) })) } }, async (req) => {
    const c = ctx(req);
    const ep = (req.body as { endpoint?: string } | undefined)?.endpoint;
    let q = getDb().deleteFrom('push_subscriptions').where('player_id', '=', c.playerId);
    if (ep) q = q.where('endpoint', '=', ep);
    await q.execute();
    return { ok: true };
  });

  app.get('/v1/email/unsubscribe', { config: { public: true, rate: 'auth' }, schema: { querystring: T.Object({ token: T.String({ maxLength: 300 }) }) } }, async (req, reply) => {
    const t = readUnsubscribe((req.query as { token: string }).token);
    if (!t) fail(400, 'VALIDATION', 'invalid link');
    const s = await getDb().selectFrom('player_settings').select('email_optins').where('player_id', '=', t.playerId).executeTakeFirst();
    const left = ((s?.email_optins as string[]) ?? []).filter((k) => t.kind !== 'all' && k !== t.kind);
    await getDb().updateTable('player_settings').set({ email_optins: left }).where('player_id', '=', t.playerId).execute();
    reply.header('content-type', 'text/html; charset=utf-8');
    return '<!doctype html><meta charset="utf-8"><title>Inkwheel</title><body style="font-family:system-ui;padding:2rem"><h1>You are unsubscribed</h1><p>You will not get these emails from Inkwheel any more.</p><p>Anda telah berhenti berlangganan email ini.</p></body>';
  });
  // RFC 8058 one-click: mail clients POST to the same URL.
  app.post('/v1/email/unsubscribe', { config: { public: true, rate: 'auth' } }, async (req) => {
    const tok = (req.query as { token?: string }).token ?? '';
    const t = readUnsubscribe(tok);
    if (!t) fail(400, 'VALIDATION');
    const s = await getDb().selectFrom('player_settings').select('email_optins').where('player_id', '=', t.playerId).executeTakeFirst();
    await getDb().updateTable('player_settings').set({ email_optins: ((s?.email_optins as string[]) ?? []).filter((k) => t.kind !== 'all' && k !== t.kind) }).where('player_id', '=', t.playerId).execute();
    return { ok: true };
  });
}
