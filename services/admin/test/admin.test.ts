import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closeDb, getDb, runMigrations, sql } from '@inkwheel/db';
import { activeConfig, closeQueues, closeValkey, createPlayer, reloadConfig, vk } from '@inkwheel/core';
import { buildAdmin } from '../src/app.js';
import { bootstrapOwner } from '../src/routes/auth.js';
import { hashPassword, totp } from '../src/security.js';
import { TRACK_INDEX } from '@inkwheel/catalog';
import { checkSeason } from '../src/routes/liveops.js';

let app: FastifyInstance;
const db = () => getDb();
const OWNER = { email: 'owner@inkwheel.test', password: 'owner-password-123' };

async function signIn(email: string, password: string): Promise<Record<string, string>> {
  let r = await app.inject({ method: 'POST', url: '/admin/api/auth/login', payload: { email, password } });
  expect(r.statusCode, r.body).toBe(200);
  let b = r.json();
  if (b.enrol) {
    r = await app.inject({ method: 'POST', url: '/admin/api/auth/enrol', payload: { token: b.enrol.token, code: totp(b.enrol.secret) } });
    expect(r.statusCode, r.body).toBe(200);
    b = r.json();
  } else {
    const s = await db().selectFrom('staff').select('totp_secret').where('email', '=', email).executeTakeFirstOrThrow();
    r = await app.inject({ method: 'POST', url: '/admin/api/auth/login', payload: { email, password, code: totp(s.totp_secret as string) } });
    expect(r.statusCode, r.body).toBe(200);
    b = r.json();
  }
  return { authorization: `Bearer ${b.token}`, 'x-admin': '1' };
}

beforeAll(async () => {
  process.env.ADMIN_BOOTSTRAP_EMAIL = OWNER.email;
  process.env.ADMIN_BOOTSTRAP_PASSWORD = OWNER.password;
  await runMigrations(process.env.DATABASE_URL, () => undefined);
  await vk().flushdb();
  await sql`truncate players, clans, "user", session, orders, reports, sanctions, appeals, staff, admin_audit, config_versions, seasons, maintenance, inbox_broadcasts, pending_sanctions cascade`.execute(getDb());
  await reloadConfig();
  expect(await bootstrapOwner()).toBe(true);
  app = await buildAdmin({ uiDir: '/nonexistent' });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await closeQueues();
  await closeValkey();
  await closeDb();
});

describe('staff sign-in', () => {
  it('requires two-factor setup, then codes; refuses wrong passwords and writes without the CSRF header', async () => {
    const bad = await app.inject({ method: 'POST', url: '/admin/api/auth/login', payload: { email: OWNER.email, password: 'nope-nope-nope-1' } });
    expect(bad.statusCode).toBe(401);
    const h = await signIn(OWNER.email, OWNER.password);
    const me = await app.inject({ method: 'GET', url: '/admin/api/auth/me', headers: h });
    expect(me.json()).toMatchObject({ email: OWNER.email, roles: ['owner'], solo: true, mustChangePassword: true });
    const noCsrf = await app.inject({ method: 'POST', url: '/admin/api/auth/logout', headers: { authorization: h.authorization! } });
    expect(noCsrf.statusCode).toBe(403);
    const needCode = await app.inject({ method: 'POST', url: '/admin/api/auth/login', payload: OWNER });
    expect(needCode.json()).toEqual({ needCode: true });
    const anon = await app.inject({ method: 'GET', url: '/admin/api/dashboard' });
    expect(anon.statusCode).toBe(401);
  });
});

describe('roles and players', () => {
  it('limits Support grants and hides admin-only screens', async () => {
    const owner = await signIn(OWNER.email, OWNER.password);
    const mk = await app.inject({ method: 'POST', url: '/admin/api/staff', headers: owner, payload: { email: 'sup@inkwheel.test', name: 'Sup', roles: ['support'], tempPassword: 'support-pass-123' } });
    expect(mk.statusCode, mk.body).toBe(200);
    const sup = await signIn('sup@inkwheel.test', 'support-pass-123');
    const pid = await createPlayer({ authUserId: null, country: 'ID', language: 'id', timeZone: 'Asia/Jakarta' });
    const name = (await db().selectFrom('players').select('display_name').where('id', '=', pid).executeTakeFirstOrThrow()).display_name as string;
    const found = await app.inject({ method: 'GET', url: `/admin/api/players?q=${encodeURIComponent(name.slice(0, 6))}`, headers: sup });
    expect(found.json().some((p: { id: string }) => p.id === pid)).toBe(true);
    const detail = await app.inject({ method: 'GET', url: `/admin/api/players/${pid}`, headers: sup });
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json().inventory.length).toBeGreaterThan(0);
    const noReason = await app.inject({ method: 'POST', url: `/admin/api/players/${pid}/grant`, headers: sup, payload: { gems: 100 } });
    expect(noReason.json().error.code).toBe('REASON_REQUIRED');
    const ok = await app.inject({ method: 'POST', url: `/admin/api/players/${pid}/grant`, headers: sup, payload: { gems: 400, coins: 1000, reason: 'lost race rewards' } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().wallet.gems).toBe(400);
    const over = await app.inject({ method: 'POST', url: `/admin/api/players/${pid}/grant`, headers: sup, payload: { gems: 200, reason: 'more' } });
    expect(over.json().error.code).toBe('OVER_LIMIT');
    expect((await app.inject({ method: 'GET', url: '/admin/api/audit', headers: sup })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/admin/api/reports', headers: sup })).statusCode).toBe(403);
    const audit = await app.inject({ method: 'GET', url: '/admin/api/audit?action=player.grant', headers: owner });
    expect(audit.json()).toHaveLength(1);
    expect(audit.json()[0].reason).toBe('lost race rewards');
  });
});

describe('moderation', () => {
  it('decides a report, tells the reporter, and needs a second person for a Moderator permanent ban', async () => {
    const owner = await signIn(OWNER.email, OWNER.password);
    await app.inject({ method: 'POST', url: '/admin/api/staff', headers: owner, payload: { email: 'mod@inkwheel.test', name: 'Mod', roles: ['moderator'], tempPassword: 'moderator-pass-1' } });
    const mod = await signIn('mod@inkwheel.test', 'moderator-pass-1');
    const reporter = await createPlayer({ authUserId: null, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
    const target = await createPlayer({ authUserId: null, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
    const rep = await db().insertInto('reports').values({ reporter, target_player: target, target_type: 'player', target_id: target, reason: 'harassment', evidence: JSON.stringify({}), priority: 'high' }).returning('id').executeTakeFirstOrThrow();
    const list = await app.inject({ method: 'GET', url: '/admin/api/reports', headers: mod });
    expect(list.json()[0].id).toBe(rep.id);
    const view = await app.inject({ method: 'GET', url: `/admin/api/reports/${rep.id}`, headers: mod });
    expect(view.json().suggestion.step.kind).toBe('warning');
    expect((await app.inject({ method: 'POST', url: `/admin/api/reports/${rep.id}/claim`, headers: mod })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/admin/api/reports/${rep.id}/claim`, headers: owner })).statusCode).toBe(409);
    const d = await app.inject({ method: 'POST', url: `/admin/api/reports/${rep.id}/decide`, headers: mod, payload: { action: 'mute', reasonCode: 'harassment', durationHours: 24 } });
    expect(d.statusCode, d.body).toBe(200);
    const sanc = await db().selectFrom('sanctions').selectAll().where('player_id', '=', target).executeTakeFirstOrThrow();
    expect(sanc.kind).toBe('mute');
    const note = await db().selectFrom('inbox').select('body_key').where('player_id', '=', reporter).executeTakeFirstOrThrow();
    expect(note.body_key).toBe('inbox.report_reviewed.action');
    // Moderator permanent ban waits for an Admin; the requester cannot approve it.
    const pb = await app.inject({ method: 'POST', url: `/admin/api/players/${target}/sanctions`, headers: mod, payload: { kind: 'perm_ban', reason: 'threats after warning' } });
    expect(pb.json().pendingApproval).toBe(true);
    const pending = await app.inject({ method: 'GET', url: '/admin/api/pending-sanctions', headers: owner });
    const pidReq = pending.json()[0].id as string;
    expect((await app.inject({ method: 'POST', url: `/admin/api/pending-sanctions/${pidReq}/decide`, headers: mod, payload: { approve: true } })).statusCode).toBe(403);
    const ap = await app.inject({ method: 'POST', url: `/admin/api/pending-sanctions/${pidReq}/decide`, headers: owner, payload: { approve: true } });
    expect(ap.json().sanctionId).toBeTruthy();
  });

  it('keeps appeals away from the issuing moderator', async () => {
    const mod = await signIn('mod@inkwheel.test', 'moderator-pass-1');
    const owner = await signIn(OWNER.email, OWNER.password);
    const p = await createPlayer({ authUserId: null, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
    const s = await app.inject({ method: 'POST', url: `/admin/api/players/${p}/sanctions`, headers: mod, payload: { kind: 'mute', durationHours: 1, reason: 'spam in global' } });
    const a = await db().insertInto('appeals').values({ sanction_id: s.json().sanctionId, player_id: p, text: 'sorry' }).returning('id').executeTakeFirstOrThrow();
    expect((await app.inject({ method: 'POST', url: `/admin/api/appeals/${a.id}/decide`, headers: mod, payload: { overturn: true } })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: `/admin/api/appeals/${a.id}/decide`, headers: owner, payload: { overturn: true } });
    expect(ok.statusCode, ok.body).toBe(200);
    const row = await db().selectFrom('sanctions').selectAll().where('id', '=', s.json().sanctionId).executeTakeFirstOrThrow();
    expect(row.overturned).toBe(true);
  });

  it('tests names against the banned-word list', async () => {
    const owner = await signIn(OWNER.email, OWNER.password);
    await app.inject({ method: 'POST', url: '/admin/api/banned-words', headers: owner, payload: { lang: 'id', word: 'jelekbanget', match: 'contains' } });
    const t = await app.inject({ method: 'POST', url: '/admin/api/banned-words/test', headers: owner, payload: { text: 'JeLek_Banget99' } });
    expect(t.json().hit.word).toBe('jelekbanget');
    const ok = await app.inject({ method: 'POST', url: '/admin/api/banned-words/test', headers: owner, payload: { text: 'Cassandra' } });
    expect(ok.json().hit).toBeNull();
  });
});

describe('config', () => {
  it('drafts, holds the solo review for 60 seconds, approves and activates', async () => {
    const owner = await signIn(OWNER.email, OWNER.password);
    // Two extra staff exist from earlier tests; disable them so the Owner works alone again.
    await db().updateTable('staff').set({ disabled_at: new Date() }).where('email', '!=', OWNER.email).execute();
    const { config, version } = await activeConfig();
    const next = structuredClone(config);
    next.economy.dailyShopSize = 7;
    const d = await app.inject({ method: 'POST', url: '/admin/api/config/drafts', headers: owner, payload: { data: next, note: 'bigger shop' } });
    expect(d.statusCode, d.body).toBe(200);
    const v = d.json().version as number;
    const diff = await app.inject({ method: 'GET', url: `/admin/api/config/${v}`, headers: owner });
    expect(diff.json().diff.map((x: { path: string }) => x.path)).toContain('economy.dailyShopSize');
    await app.inject({ method: 'POST', url: `/admin/api/config/drafts/${v}/review`, headers: owner });
    const early = await app.inject({ method: 'POST', url: `/admin/api/config/drafts/${v}/approve`, headers: owner, payload: { reason: 'checked' } });
    expect(early.json().error.code).toBe('REVIEW_HOLD');
    await db().updateTable('config_versions').set({ review_started_at: new Date(Date.now() - 61_000) }).where('version', '=', v).execute();
    expect((await app.inject({ method: 'POST', url: `/admin/api/config/drafts/${v}/approve`, headers: owner, payload: { reason: 'checked' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/admin/api/config/${v}/activate`, headers: owner, payload: { reason: 'go live' } })).statusCode).toBe(200);
    await reloadConfig();
    expect((await activeConfig()).config.economy.dailyShopSize).toBe(7);
    const rb = await app.inject({ method: 'POST', url: `/admin/api/config/${version}/activate`, headers: owner, payload: { reason: 'roll back' } });
    expect(rb.statusCode, rb.body).toBe(200);
    const bad = structuredClone(config) as unknown as Record<string, unknown>;
    (bad.economy as Record<string, unknown>).dailyShopSize = 999;
    expect((await app.inject({ method: 'POST', url: '/admin/api/config/drafts', headers: owner, payload: { data: bad } })).json().error.code).toBe('CONFIG_INVALID');
  });
});

describe('live-ops', () => {
  it('checks seasons, refuses short-notice maintenance and runs emergency maintenance', async () => {
    const errs = checkSeason({ number: 9, startsAt: new Date('2027-03-03T00:00:00Z'), endsAt: new Date('2027-04-14T00:00:00Z'), pass: [], rankedPool: ['w01t1'] }, []);
    expect(errs.join(' ')).toMatch(/Mondays/);
    expect(errs.join(' ')).toMatch(/50 tiers/);
    const owner = await signIn(OWNER.email, OWNER.password);
    const soon = await app.inject({ method: 'POST', url: '/admin/api/maintenance', headers: owner, payload: { startsAt: new Date(Date.now() + 3600_000).toISOString(), endsAt: new Date(Date.now() + 7200_000).toISOString(), message: { en: 'Update', id: 'Pembaruan' }, reason: 'deploy' } });
    expect(soon.json().error.code).toBe('TOO_SOON');
    const em = await app.inject({ method: 'POST', url: '/admin/api/maintenance', headers: owner, payload: { emergency: true, endsAt: new Date(Date.now() + 3600_000).toISOString(), message: { en: 'Fixing a fault', id: 'Memperbaiki gangguan' }, reason: 'exploit' } });
    expect(em.statusCode, em.body).toBe(200);
    const m = await app.inject({ method: 'GET', url: '/admin/api/maintenance', headers: owner });
    expect(m.json().current.active).toBe(true);
    await app.inject({ method: 'POST', url: `/admin/api/maintenance/${em.json().id}/end`, headers: owner, payload: { reason: 'fixed' } });
    expect((await app.inject({ method: 'GET', url: '/admin/api/maintenance', headers: owner })).json().current).toBeNull();
  });

  it('grants an unmatched donation to the right player after review', async () => {
    const owner = await signIn(OWNER.email, OWNER.password);
    const p = await createPlayer({ authUserId: null, country: 'ID', language: 'id', timeZone: 'Asia/Jakarta' });
    const o = await db().insertInto('orders').values({ product_id: 'donation', provider: 'saweria', provider_ref: randomUUID(), amount_minor: 1_000_000, currency: 'IDR', status: 'unmatched', message: 'lupa kode' }).returning('id').executeTakeFirstOrThrow();
    const g = await app.inject({ method: 'POST', url: `/admin/api/orders/${o.id}/grant`, headers: owner, payload: { playerId: p, reason: 'donor sent screenshot' } });
    expect(g.statusCode, g.body).toBe(200);
    expect(g.json().gems).toBe(70);
    const w = await db().selectFrom('wallets').select('gems').where('player_id', '=', p).executeTakeFirstOrThrow();
    expect(Number(w.gems)).toBe(70);
    const dash = await app.inject({ method: 'GET', url: '/admin/api/dashboard', headers: owner });
    expect(dash.json().revenueTodayIdr).toBe(10000);
    void hashPassword;
  });
});

describe('forms send what the server reads', () => {
  it('accepts the exact payloads the admin screens send', async () => {
    const h = await signIn(OWNER.email, OWNER.password);
    const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/admin/api${url}`, headers: h, payload: { reason: 'test', ...payload } });
    const local = (d: Date) => new Date(d.toISOString().slice(0, 16)).toISOString();
    const in1h = local(new Date(Date.now() + 3_600_000));
    const in2d = local(new Date(Date.now() + 2 * 86_400_000));
    const bi = (x: string) => ({ en: x, id: `${x} id` });

    const b = await post('/broadcasts', { type: 'announcement', title: bi('Hi'), body: bi('Body'), audience: { all: true }, channels: ['inbox'], startsAt: undefined, expiresAt: in2d });
    expect(b.statusCode, b.body).toBe(200);
    const noExpiry = await post('/broadcasts', { type: 'announcement', title: bi('Hi'), body: bi('Body'), audience: { all: true } });
    expect(noExpiry.statusCode).toBe(400);
    const list = await app.inject({ method: 'GET', url: '/admin/api/broadcasts', headers: h });
    expect(list.json().some((x: { id: string }) => x.id === b.json().id)).toBe(true);
    const cancel = await post(`/broadcasts/${b.json().id}/cancel`, {});
    expect(cancel.statusCode, cancel.body).toBe(200);

    const comp = await post('/compensation', { scope: 'active24h', rewards: { coins: 50 }, title: bi('Sorry'), body: bi('Sorry') });
    expect(comp.statusCode, comp.body).toBe(200);

    const in3d = local(new Date(Date.now() + 3 * 86_400_000));
    const ev = await post('/events', { kind: 'twist', name: bi('Ice day'), startsAt: in1h, endsAt: in3d, tracks: [TRACK_INDEX[0]!.id], twist: { surface: 'ice' } });
    expect(ev.statusCode, ev.body).toBe(200);

    const inc = await post('/incidents', { symptom: 'Slow', note: 'x', banner: null });
    expect(inc.statusCode, inc.body).toBe(200);
    const br = await post('/breaches', { detectedAt: in1h, summary: 'x', dataKinds: [], countries: [], notifiable: false, actions: 'y' });
    expect(br.statusCode, br.body).toBe(200);
  });
});
