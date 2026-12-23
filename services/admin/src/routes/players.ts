import { activeConfig, applyEconomy, enqueue, localDate, recordPrivacyRequest, sendInbox, toPlayer, vk } from '@inkwheel/core';
import { ITEMS_BY_ID } from '@inkwheel/catalog';
import { getDb, sql } from '@inkwheel/db';
import type { FastifyInstance } from 'fastify';
import { audit, fail, paging, reasonOf, requirePerm, staffOf } from '../http.js';
import { SUPPORT_GRANT_LIMIT, can } from '../roles.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function emailOfPlayer(playerId: string): Promise<string | null> {
  const r = await getDb()
    .selectFrom('players')
    .leftJoin('user', 'user.id', 'players.auth_user_id')
    .select(['user.email', 'user.isAnonymous'])
    .where('players.id', '=', playerId)
    .executeTakeFirst();
  if (!r?.email || r.isAnonymous || String(r.email).endsWith('@guest.inkwheel.invalid')) return null;
  return String(r.email);
}

export async function playerRoutes(app: FastifyInstance): Promise<void> {
  const db = getDb();

  app.get('/admin/api/players', { config: { perm: 'viewPlayer' } }, async (req) => {
    const s = staffOf(req);
    const q = String((req.query as { q?: string }).q ?? '').trim();
    if (q.length < 2) return [];
    const ids = new Set<string>();
    if (UUID.test(q)) {
      ids.add(q);
      const o = await db.selectFrom('orders').select('player_id').where('id', '=', q).executeTakeFirst();
      if (o?.player_id) ids.add(o.player_id as string);
    }
    const like = `%${q.toLowerCase().replace(/[%_\\]/g, '')}%`;
    for (const r of await db.selectFrom('players').select('id').where((eb) => eb.or([eb('name_lower', 'like', like), eb('friend_code', '=', q.toUpperCase())])).limit(50).execute()) ids.add(r.id as string);
    for (const r of await db.selectFrom('player_names').select('player_id').where(sql<boolean>`lower(name) like ${like}`).limit(50).execute()) ids.add(r.player_id as string);
    const byRef = await db.selectFrom('orders').select('player_id').where('provider_ref', '=', q).executeTakeFirst();
    if (byRef?.player_id) ids.add(byRef.player_id as string);
    if (can(s.roles, 'viewPii') && q.includes('@')) {
      for (const r of await db.selectFrom('players').innerJoin('user', 'user.id', 'players.auth_user_id').select('players.id').where(sql<boolean>`lower("user".email) = ${q.toLowerCase()}`).execute()) ids.add(r.id as string);
    }
    if (can(s.roles, 'searchByIp') && /^[0-9a-f.:]+$/i.test(q) && q.includes('.')) {
      for (const r of await db.selectFrom('session').innerJoin('players', 'players.auth_user_id', 'session.userId').select('players.id').where('session.ipAddress', '=', q).execute()) ids.add(r.id as string);
    }
    if (!ids.size) return [];
    return db
      .selectFrom('players')
      .select(['id', 'display_name', 'friend_code', 'level', 'country', 'status', 'created_at', 'last_seen_at'])
      .where('id', 'in', [...ids].filter((x) => UUID.test(x)))
      .limit(50)
      .execute();
  });

  app.get('/admin/api/players/:id', { config: { perm: 'viewPlayer' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) fail(400, 'BAD_REQUEST');
    const p = await db.selectFrom('players').selectAll().where('id', '=', id).executeTakeFirst();
    if (!p) fail(404, 'NOT_FOUND');
    const pii = can(s.roles, 'viewPii');
    const by = (t: string) => db.selectFrom(t).selectAll().where('player_id', '=', id);
    const [names, wallet, inventory, orders, races, missions, pass, leagues, ratings, tour, clan, sanctions, reportsAbout, reportsBy, consent, exports, privacy, chat, friends, blocksMade, blocksReceived] = await Promise.all([
      by('player_names').orderBy('changed_at', 'desc').execute(),
      by('wallets').executeTakeFirst(),
      by('inventory').orderBy('acquired_at', 'desc').execute(),
      db.selectFrom('orders').select(['id', 'product_id', 'provider', 'provider_ref', 'amount_minor', 'currency', 'gems', 'status', 'hold_reason', 'created_at', 'granted_at']).where('player_id', '=', id).orderBy('created_at', 'desc').execute(),
      db
        .selectFrom('race_entries')
        .innerJoin('races', 'races.id', 'race_entries.race_id')
        .select(['races.id', 'races.mode', 'races.track_id', 'races.ended_at', 'races.audit_status', 'races.voided', 'race_entries.place', 'race_entries.finish_ms', 'race_entries.left_race', 'race_entries.away_ms', 'race_entries.strikes', 'race_entries.lp_delta'])
        .where('race_entries.player_id', '=', id)
        .orderBy('races.ended_at', 'desc')
        .limit(50)
        .execute(),
      by('missions').execute(),
      by('pass_progress').execute(),
      by('league_state').execute(),
      by('ratings').execute(),
      by('tour_stars').execute(),
      db.selectFrom('clan_members').innerJoin('clans', 'clans.id', 'clan_members.clan_id').select(['clans.id', 'clans.name', 'clans.tag', 'clan_members.role']).where('clan_members.player_id', '=', id).executeTakeFirst(),
      db.selectFrom('sanctions').selectAll().where('player_id', '=', id).orderBy('starts_at', 'desc').execute(),
      db.selectFrom('reports').select(['id', 'reason', 'priority', 'status', 'created_at', 'decision']).where('target_player', '=', id).orderBy('created_at', 'desc').limit(100).execute(),
      db.selectFrom('reports').select(['id', 'reason', 'priority', 'status', 'created_at']).where('reporter', '=', id).orderBy('created_at', 'desc').limit(100).execute(),
      by('consent').executeTakeFirst(),
      by('data_exports').orderBy('created_at', 'desc').execute(),
      by('privacy_requests').orderBy('received_at', 'desc').execute(),
      db.selectFrom('chat_messages').select(['id', 'channel', 'body', 'quick_id', 'created_at', 'deleted_by']).where('sender', '=', id).orderBy('created_at', 'desc').limit(200).execute(),
      db.selectFrom('friendships').select((eb) => eb.fn.countAll<number>().as('n')).where((eb) => eb.or([eb('a', '=', id), eb('b', '=', id)])).executeTakeFirstOrThrow(),
      db.selectFrom('blocks').select((eb) => eb.fn.countAll<number>().as('n')).where('blocker', '=', id).executeTakeFirstOrThrow(),
      db.selectFrom('blocks').select((eb) => eb.fn.countAll<number>().as('n')).where('blocked', '=', id).executeTakeFirstOrThrow(),
    ]);
    let account: Record<string, unknown> | null = null;
    if (pii && p.auth_user_id) {
      const u = await db.selectFrom('user').select(['email', 'isAnonymous', 'createdAt']).where('id', '=', p.auth_user_id as string).executeTakeFirst();
      const providers = await db.selectFrom('account').select(['providerId', 'createdAt']).where('userId', '=', p.auth_user_id as string).execute();
      const sessions = await db.selectFrom('session').select(['id', 'ipAddress', 'userAgent', 'createdAt', 'expiresAt']).where('userId', '=', p.auth_user_id as string).execute();
      account = { email: u && !u.isAnonymous ? u.email : null, guest: !!u?.isAnonymous, providers, sessions };
    }
    const summary = { ...p };
    if (!pii) {
      delete (summary as Record<string, unknown>).birth_year;
      delete (summary as Record<string, unknown>).birth_month;
      delete (summary as Record<string, unknown>).kws_parent_ref;
      delete (summary as Record<string, unknown>).auth_user_id;
    }
    await audit(req, 'player.view', { type: 'player', id });
    return {
      summary,
      account,
      names,
      wallet: wallet ?? null,
      inventory,
      orders,
      races,
      progression: { missions, pass, leagues, ratings, tour },
      social: { clan: clan ?? null, friends: Number(friends.n), blocksMade: Number(blocksMade.n), blocksReceived: Number(blocksReceived.n) },
      chat: pii || can(s.roles, 'chat') ? chat : [],
      reports: { about: reportsAbout, by: reportsBy },
      sanctions,
      privacy: { consent: consent ?? null, exports, requests: privacy },
    };
  });

  app.get('/admin/api/players/:id/ledger', { config: { perm: 'viewPlayer' } }, async (req) => {
    const { id } = req.params as { id: string };
    const { limit, offset } = paging(req.query);
    return db.selectFrom('ledger').selectAll().where('player_id', '=', id).orderBy('id', 'desc').limit(limit).offset(offset).execute();
  });

  app.post('/admin/api/players/:id/revoke-sessions', { config: { perm: 'privacy' } }, async (req) => {
    const { id } = req.params as { id: string };
    const reason = reasonOf(req.body);
    const p = await db.selectFrom('players').select('auth_user_id').where('id', '=', id).executeTakeFirstOrThrow();
    if (p.auth_user_id) {
      const sess = await db.selectFrom('session').select('token').where('userId', '=', p.auth_user_id as string).execute();
      for (const x of sess) await vk().del(`sesstok:${String(x.token)}`);
      await db.deleteFrom('session').where('userId', '=', p.auth_user_id as string).execute();
    }
    await toPlayer(id, { t: 'session.replaced' });
    await audit(req, 'player.revoke_sessions', { type: 'player', id }, { reason });
    return { ok: true };
  });

  app.post('/admin/api/players/:id/reset-name', { config: { perm: 'sanction' } }, async (req) => {
    const { id } = req.params as { id: string };
    const reason = reasonOf(req.body);
    const { generateName } = await import('@inkwheel/core');
    const p = await db.selectFrom('players').select(['display_name']).where('id', '=', id).executeTakeFirstOrThrow();
    const name = await generateName();
    await db.transaction().execute(async (tx) => {
      await tx.insertInto('player_names').values({ player_id: id, name: p.display_name }).execute();
      await tx.updateTable('players').set({ display_name: name, name_lower: name.toLowerCase() }).where('id', '=', id).execute();
    });
    await sendInbox({ playerId: id, type: 'moderation', titleKey: 'inbox.name_reset.title', bodyKey: 'inbox.name_reset.body', params: { name } });
    await audit(req, 'player.reset_name', { type: 'player', id }, { before: p.display_name, after: name, reason });
    return { name };
  });

  app.post('/admin/api/players/:id/country', { config: { perm: 'privacy' } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { country?: string };
    const reason = reasonOf(req.body);
    if (!/^[A-Z]{2}$/.test(String(b.country ?? ''))) fail(400, 'BAD_REQUEST', 'country');
    const p = await db.selectFrom('players').select('country').where('id', '=', id).executeTakeFirstOrThrow();
    await db.updateTable('players').set({ country: b.country!, country_changed_at: new Date() }).where('id', '=', id).execute();
    await audit(req, 'player.country', { type: 'player', id }, { before: p.country, after: b.country, reason });
    return { ok: true };
  });

  /** Grant or remove currency and items (Support: up to 500 gems and 20,000 coins per player per day). */
  app.post('/admin/api/players/:id/grant', { config: { perm: 'grantLimited' } }, async (req) => {
    const s = staffOf(req);
    const { id } = req.params as { id: string };
    const b = req.body as { coins?: number; gems?: number; items?: string[]; reason?: string; message?: boolean };
    const reason = reasonOf(b);
    const coins = Math.trunc(Number(b.coins ?? 0));
    const gems = Math.trunc(Number(b.gems ?? 0));
    const items = (b.items ?? []).filter((x) => ITEMS_BY_ID.has(x));
    if (!coins && !gems && !items.length) fail(400, 'BAD_REQUEST', 'nothing to grant');
    if (!can(s.roles, 'grantUnlimited')) {
      if (coins < 0 || gems < 0) fail(403, 'FORBIDDEN', 'removing currency needs an Admin');
      const key = `admingrant:${id}:${localDate('Asia/Jakarta')}`;
      const used = JSON.parse((await vk().get(key)) ?? '{"coins":0,"gems":0}') as { coins: number; gems: number };
      if (used.coins + coins > SUPPORT_GRANT_LIMIT.coins || used.gems + gems > SUPPORT_GRANT_LIMIT.gems) fail(403, 'OVER_LIMIT', 'over the Support daily limit; ask an Admin');
      await vk().set(key, JSON.stringify({ coins: used.coins + coins, gems: used.gems + gems }), 'EX', 2 * 86400);
    }
    const { config } = await activeConfig();
    const res = await applyEconomy(
      {
        playerId: id,
        idempotencyKey: `admin:${s.id}:${id}:${Date.now()}`,
        reason: coins < 0 || gems < 0 ? 'admin_remove' : 'admin_grant',
        ref: reason.slice(0, 120),
        currency: { coins, gems },
        items: items.map((itemId) => ({ itemId, source: 'admin' })),
      },
      config,
    );
    await toPlayer(id, { t: 'wallet', d: res.wallet });
    if (b.message !== false && (coins > 0 || gems > 0 || items.length)) {
      await sendInbox({ playerId: id, type: 'announcement', titleKey: 'inbox.compensation.title', bodyKey: 'inbox.compensation.body', params: { coins, gems, items: items.length, note: reason } });
    }
    await audit(req, 'player.grant', { type: 'player', id }, { after: { coins, gems, items }, reason });
    return res;
  });

  app.post('/admin/api/players/:id/remove-items', { config: { perm: 'grantUnlimited' } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { items?: string[] };
    const reason = reasonOf(req.body);
    const items = b.items ?? [];
    if (!Array.isArray(items) || !items.length || items.some((i) => typeof i !== 'string')) fail(400, 'BAD_REQUEST', 'items');
    await db.deleteFrom('inventory').where('player_id', '=', id).where('item_id', 'in', items).execute();
    await audit(req, 'player.remove_items', { type: 'player', id }, { before: items, reason });
    return { ok: true };
  });

  /** Fix progress: set a field on league state, pass or tour stars (reason required). */
  app.post('/admin/api/players/:id/fix-progress', { config: { perm: 'grantUnlimited' } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { kind: 'league' | 'pass' | 'tour'; seasonId?: number; set: Record<string, unknown>; trackId?: string };
    const reason = reasonOf(req.body);
    const allowed: Record<string, string[]> = { league: ['league', 'division', 'lp', 'peak', 'peak_division'], pass: ['pass_xp', 'gold'], tour: ['best_ms'] };
    const cols = Object.keys(b.set ?? {}).filter((k) => allowed[b.kind]?.includes(k));
    if (!cols.length) fail(400, 'BAD_REQUEST', 'nothing to change');
    const set = Object.fromEntries(cols.map((k) => [k, b.set[k]]));
    const table = b.kind === 'league' ? 'league_state' : b.kind === 'pass' ? 'pass_progress' : 'tour_stars';
    let q = db.updateTable(table).set(set).where('player_id', '=', id);
    if (b.kind !== 'tour') q = q.where('season_id', '=', Number(b.seasonId));
    else q = q.where('track_id', '=', String(b.trackId));
    const r = await q.executeTakeFirst();
    await audit(req, 'player.fix_progress', { type: 'player', id }, { after: { kind: b.kind, set }, reason });
    return { updated: Number(r.numUpdatedRows) };
  });

  // Privacy tab.
  app.post('/admin/api/players/:id/privacy/export', { config: { perm: 'privacy' } }, async (req) => {
    const { id } = req.params as { id: string };
    const reason = reasonOf(req.body);
    const row = await db.insertInto('data_exports').values({ player_id: id }).returning('id').executeTakeFirstOrThrow();
    await recordPrivacyRequest(id, 'access', 'email', 30 * 24);
    await enqueue('exports', 'export-player', { playerId: id, exportId: row.id });
    await audit(req, 'privacy.export', { type: 'player', id }, { reason });
    return { exportId: row.id };
  });

  app.post('/admin/api/players/:id/privacy/delete', { config: { perm: 'privacy' } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { mode?: 'scheduled' | 'now' };
    const reason = reasonOf(req.body);
    const at = b.mode === 'now' ? new Date() : new Date(Date.now() + 30 * 86400000);
    await db.updateTable('players').set({ status: 'deletion_pending', deletion_scheduled_at: at }).where('id', '=', id).where('status', 'in', ['active', 'suspended', 'deletion_pending']).execute();
    await recordPrivacyRequest(id, 'deletion', 'email', b.mode === 'now' ? 72 : 30 * 24 + 72);
    await enqueue('deletion', 'delete-player', { playerId: id, reason: 'staff' }, { jobId: `del-${id}`, delay: Math.max(0, at.getTime() - Date.now()) });
    await audit(req, 'privacy.delete', { type: 'player', id }, { after: { mode: b.mode ?? 'scheduled', at }, reason });
    return { deletionScheduledAt: at.toISOString() };
  });

  app.post('/admin/api/players/:id/privacy/cancel-delete', { config: { perm: 'privacy' } }, async (req) => {
    const { id } = req.params as { id: string };
    const reason = reasonOf(req.body);
    const r = await db.updateTable('players').set({ status: 'active', deletion_scheduled_at: null }).where('id', '=', id).where('status', '=', 'deletion_pending').where('deletion_scheduled_at', '>', new Date()).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) fail(409, 'CONFLICT', 'no cancellable deletion');
    const { queue } = await import('@inkwheel/core');
    await queue('deletion').remove(`del-${id}`).catch(() => undefined);
    await audit(req, 'privacy.cancel_delete', { type: 'player', id }, { reason });
    return { ok: true };
  });

  /** Records a privacy request received by email (it gets a due date and shows on the Privacy requests list). */
  app.post('/admin/api/players/:id/privacy/request', { config: { perm: 'privacy' } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { kind?: string; note?: string };
    const kinds = ['access', 'correction', 'withdraw', 'restrict', 'object', 'deletion', 'other'];
    if (!kinds.includes(String(b.kind))) fail(400, 'BAD_REQUEST', 'kind');
    await recordPrivacyRequest(id, b.kind as 'access', 'email', 30 * 24);
    if (b.note) await db.updateTable('privacy_requests').set({ note: b.note.slice(0, 2000) }).where('player_id', '=', id).where('kind', '=', b.kind!).where('completed_at', 'is', null).execute();
    await audit(req, 'privacy.request_recorded', { type: 'player', id }, { after: b });
    return { ok: true };
  });

  app.get('/admin/api/privacy-requests', { config: { perm: 'privacy' } }, async (req) => {
    const open = (req.query as { open?: string }).open !== 'false';
    let q = db.selectFrom('privacy_requests').selectAll().orderBy('due_at');
    if (open) q = q.where('completed_at', 'is', null);
    return q.limit(500).execute();
  });

  app.post('/admin/api/privacy-requests/:id/complete', { config: { perm: 'privacy' } }, async (req) => {
    const { id } = req.params as { id: string };
    const s = requirePerm(req, 'privacy');
    const b = req.body as { note?: string };
    await db.updateTable('privacy_requests').set({ completed_at: new Date(), handled_by: s.id, note: b.note ?? null }).where('id', '=', id).execute();
    await audit(req, 'privacy.request_completed', { type: 'privacy_request', id }, { after: b });
    return { ok: true };
  });

  // Staff allowlist for playing during maintenance.
  app.get('/admin/api/maintenance-allowlist', { config: { perm: 'maintenance' } }, async () =>
    db.selectFrom('maintenance_allowlist').innerJoin('players', 'players.id', 'maintenance_allowlist.player_id').select(['players.id', 'players.display_name', 'maintenance_allowlist.created_at']).execute(),
  );
  app.post('/admin/api/maintenance-allowlist', { config: { perm: 'maintenance' } }, async (req) => {
    const s = staffOf(req);
    const b = req.body as { playerId: string; remove?: boolean };
    if (b.remove) await db.deleteFrom('maintenance_allowlist').where('player_id', '=', b.playerId).execute();
    else await db.insertInto('maintenance_allowlist').values({ player_id: b.playerId, added_by: s.id }).onConflict((oc) => oc.column('player_id').doNothing()).execute();
    await vk().del('maint:allow');
    await audit(req, b.remove ? 'maintenance.allow_remove' : 'maintenance.allow_add', { type: 'player', id: b.playerId });
    return { ok: true };
  });

}
