import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closeDb, getDb, runMigrations, sql } from '@inkwheel/db';
import { closeQueues, closeValkey, createPlayer, reloadConfig, vk } from '@inkwheel/core';
import { buildAdmin } from '../src/app.js';
import { bootstrapOwner } from '../src/routes/auth.js';
import { totp } from '../src/security.js';

let app: FastifyInstance;
const OWNER = { email: 'qa-owner@inkwheel.test', password: 'owner-password-123' };
let h: Record<string, string>;

async function signIn(): Promise<Record<string, string>> {
  let r = await app.inject({ method: 'POST', url: '/admin/api/auth/login', payload: OWNER });
  let b = r.json();
  r = await app.inject({ method: 'POST', url: '/admin/api/auth/enrol', payload: { token: b.enrol.token, code: totp(b.enrol.secret) } });
  b = r.json();
  return { authorization: `Bearer ${b.token}`, 'x-admin': '1' };
}

/** Every route the admin service registers, read from the source so new routes are covered automatically. */
function routes(): { method: string; path: string }[] {
  const dir = new URL('../src/routes/', import.meta.url);
  const out: { method: string; path: string }[] = [];
  for (const f of readdirSync(dir)) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/app\.(get|post|put|patch|delete)\(\s*'(\/admin\/api\/[^']*)'/g)) out.push({ method: m[1]!.toUpperCase(), path: m[2]! });
  }
  return out.filter((r) => !r.path.includes('/auth/') || r.path.endsWith('/password') || r.path.endsWith('/me'));
}

beforeAll(async () => {
  process.env.ADMIN_BOOTSTRAP_EMAIL = OWNER.email;
  process.env.ADMIN_BOOTSTRAP_PASSWORD = OWNER.password;
  await runMigrations(process.env.DATABASE_URL, () => undefined);
  await vk().flushdb();
  await sql`truncate players, clans, "user", session, orders, reports, sanctions, appeals, staff, admin_audit, config_versions, seasons, maintenance, inbox_broadcasts, pending_sanctions, support_tickets cascade`.execute(getDb());
  await reloadConfig();
  await bootstrapOwner();
  app = await buildAdmin({ uiDir: '/nonexistent' });
  await app.ready();
  h = await signIn();
});
afterAll(async () => {
  await app?.close();
  await closeQueues();
  await closeValkey();
  await closeDb();
});

describe('QA: no admin route ever answers 500', () => {
  it('finds the routes', () => expect(routes().length).toBeGreaterThan(80));

  const ids = () => [randomUUID(), 'not-a-uuid', '1', "x'--"];
  const bodies: Record<string, unknown>[] = [{}, { reason: 'qa check' }, { reason: 'qa check', id: 5, body: 5, title: 'x', audience: 'x', items: 'x', rewards: 'x', startsAt: 'bad', endsAt: 'bad', expiresAt: 'bad', playerId: 'bad', kind: 'bad', action: 'bad', roles: 'x' }];

  it('survives bad ids, empty bodies and wrong types on every route', async () => {
    const bad: string[] = [];
    for (const r of routes()) {
      if (r.path.endsWith('/revoke-all-sessions') || r.path.endsWith('/password') || r.path === '/admin/api/staff') continue;
      const params = [...r.path.matchAll(/:(\w+)/g)].length;
      for (const id of params ? ids() : [randomUUID()]) {
        const url = r.path.replace(/:\w+/g, id);
        for (const payload of r.method === 'GET' ? [undefined] : bodies) {
          const res = await app.inject({ method: r.method as 'GET', url: r.method === 'GET' ? `${url}?limit=x&offset=-1&q=%27&status=zz` : url, headers: h, payload: payload as Record<string, unknown> | undefined });
          if (res.statusCode >= 500) bad.push(`${r.method} ${url} ${JSON.stringify(payload)?.slice(0, 60)} -> ${res.statusCode} ${res.body.slice(0, 120)}`);
        }
      }
    }
    expect(bad, bad.join('\n')).toEqual([]);
  }, 120_000);
});

describe('QA: real flows', () => {
  const post = (url: string, payload: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: `/admin/api${url}`, headers: h, payload: { reason: 'qa check', ...payload } });
  const get = (url: string) => app.inject({ method: 'GET', url: `/admin/api${url}`, headers: h });
  const db = () => getDb();

  it('support: reply keeps the ticket open for the player, closing marks it closed', async () => {
    const pid = await createPlayer({ authUserId: null, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
    const t = await db().insertInto('support_tickets').values({ player_id: pid, source: 'form', topic: 'bug', body: 'it broke' }).returning('id').executeTakeFirstOrThrow();
    const r1 = await post(`/support/${t.id}/reply`, { body: 'Thanks, looking into it' });
    expect(r1.statusCode, r1.body).toBe(200);
    expect((await get(`/support/${t.id}`)).json().ticket.status).toBe('waiting');
    const r2 = await post(`/support/${t.id}/reply`, { body: 'Fixed', close: true });
    expect(r2.statusCode, r2.body).toBe(200);
    const d = (await get(`/support/${t.id}`)).json();
    expect(d.ticket.status).toBe('closed');
    expect(d.messages).toHaveLength(2);
    const closed = (await get('/support?status=closed')).json();
    expect(closed.some((x: { id: string }) => x.id === t.id)).toBe(true);
  });

  it('every list screen answers 200 for the owner', async () => {
    for (const u of ['/dashboard', '/audit', '/support', '/incidents', '/breaches', '/players', '/privacy-requests', '/maintenance-allowlist', '/orders', '/config', '/config-loaded', '/catalog', '/offers', '/seasons', '/events', '/broadcasts', '/maintenance', '/reports', '/sanctions', '/pending-sanctions', '/appeals', '/chat', '/chat/freezes', '/clans', '/banned-words', '/guidelines', '/staff']) {
      const r = await get(u);
      expect(r.statusCode, `${u} ${r.body.slice(0, 200)}`).toBe(200);
    }
  });

  it('every option the Events form offers is accepted by the server', async () => {
    const { TRACK_INDEX } = await import('@inkwheel/catalog');
    const day = 86_400_000;
    let n = 0;
    for (const weather of ['', 'random', 'rain', 'storm', 'snow', 'wind', 'fog', 'sandstorm']) {
      for (const surface of ['', 'ice', 'snow', 'mud', 'sand']) {
        for (const theme of ['', 'night']) {
          for (const kind of ['twist', 'featured', 'clan_weekend']) {
            const t0 = Date.now() + (10 + n++ * 5) * day;
            const twist = { ...(weather ? { weather } : {}), ...(surface ? { surface } : {}), ...(theme ? { theme } : {}), gravityScale: 1 };
            const r = await post('/events', { kind, name: { en: 'E', id: 'E' }, startsAt: new Date(t0).toISOString(), endsAt: new Date(t0 + 3 * day).toISOString(), tracks: [TRACK_INDEX[0]!.id], twist });
            expect(r.statusCode, `${kind} ${JSON.stringify(twist)} ${r.body}`).toBe(200);
          }
        }
      }
    }
  }, 120_000);

  it('shop preview needs a player and then answers', async () => {
    expect((await get('/shop/preview')).statusCode).toBe(400);
    const pid = await createPlayer({ authUserId: null, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
    expect((await get(`/shop/preview?player=${pid}`)).statusCode).toBe(200);
  });

  it('player tools: sanction, grant, ledger, country, name reset, privacy', async () => {
    const pid = await createPlayer({ authUserId: null, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
    expect((await get(`/players/${pid}`)).statusCode).toBe(200);
    expect((await get(`/players/${pid}/ledger`)).statusCode).toBe(200);
    for (const [u, b] of [
      [`/players/${pid}/grant`, { coins: 10, gems: 1, message: true }],
      [`/players/${pid}/sanctions`, { kind: 'warning', offence: 'spam' }],
      [`/players/${pid}/sanctions`, { kind: 'mute', offence: 'spam', durationHours: 1 }],
      [`/players/${pid}/reset-name`, {}],
      [`/players/${pid}/country`, { country: 'SG' }],
      [`/players/${pid}/revoke-sessions`, {}],
      [`/players/${pid}/privacy/export`, {}],
      [`/players/${pid}/privacy/request`, { kind: 'access', note: 'x' }],
      [`/players/${pid}/privacy/delete`, { mode: 'scheduled' }],
      [`/players/${pid}/privacy/cancel-delete`, {}],
      [`/maintenance-allowlist`, { playerId: pid }],
      [`/maintenance-allowlist`, { playerId: pid, remove: true }],
    ] as [string, Record<string, unknown>][]) {
      const r = await post(u, b);
      expect(r.statusCode, `${u} ${r.body}`).toBe(200);
    }
    const reqs = (await get('/privacy-requests')).json() as { id: string }[];
    if (reqs[0]) expect((await post(`/privacy-requests/${reqs[0].id}/complete`, { note: 'done' })).statusCode).toBe(200);
  });

  it('moderation: report, claim, decide, appeal; chat; clans; banned words', async () => {
    const a = await createPlayer({ authUserId: null, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
    const b = await createPlayer({ authUserId: null, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
    const rep = await db().insertInto('reports').values({ reporter: a, target_player: b, target_type: 'player', target_id: b, reason: 'spam', evidence: JSON.stringify({}) } as never).returning('id').executeTakeFirstOrThrow();
    expect((await get('/reports')).json().length).toBeGreaterThan(0);
    expect((await get(`/reports/${rep.id}`)).statusCode).toBe(200);
    expect((await post(`/reports/${rep.id}/claim`)).statusCode).toBe(200);
    const dec = await post(`/reports/${rep.id}/decide`, { action: 'warning', reasonCode: 'spam', offence: 'spam' });
    expect(dec.statusCode, dec.body).toBe(200);
    const sanc = (await get('/sanctions')).json() as { id: string }[];
    expect(sanc.length).toBeGreaterThan(0);
    expect((await post(`/sanctions/${sanc[0]!.id}/end`)).statusCode).toBe(200);
    expect((await post('/chat/freeze', { channel: 'global', mode: 'slow', minutes: 5 })).statusCode).toBe(200);
    expect((await post('/chat/freeze', { channel: 'global', mode: 'off' })).statusCode).toBe(200);
    expect((await post('/banned-words', { lang: 'en', word: 'qaword', match: 'whole' })).statusCode).toBe(200);
    expect((await post('/banned-words/test', { text: 'qaword here' })).statusCode).toBe(200);
    expect((await post('/banned-words', { lang: 'en', word: 'qaword', remove: true })).statusCode).toBe(200);
  });

  it('live-ops: maintenance lifecycle, season, incident update/close, staff', async () => {
    const m = await post('/maintenance', { startsAt: new Date(Date.now() + 26 * 3600_000).toISOString(), endsAt: new Date(Date.now() + 27 * 3600_000).toISOString(), message: { en: 'x', id: 'x' } });
    expect(m.statusCode, m.body).toBe(200);
    const list = (await get('/maintenance')).json() as { windows: { id: number }[] };
    const id = list.windows[0]!.id;
    for (const act of ['extend', 'cancel']) {
      const r = await post(`/maintenance/${id}/${act}`, { endsAt: new Date(Date.now() + 28 * 3600_000).toISOString() });
      expect(r.statusCode, `${act} ${r.body}`).toBe(200);
    }
    const inc = await post('/incidents', { symptom: 'qa', note: 'n', banner: { en: 'b', id: 'b' } });
    expect(inc.statusCode, inc.body).toBe(200);
    const incs = (await get('/incidents')).json() as { id: string }[];
    expect((await post('/incidents', { id: incs[0]!.id, note: 'update', banner: null })).statusCode).toBe(200);
    expect((await post('/incidents', { id: incs[0]!.id, close: true, banner: null })).statusCode).toBe(200);
    const mk = await post('/staff', { email: 'qa-mod@inkwheel.test', name: 'Mod', roles: ['moderator'], tempPassword: 'moderator-pass-123' });
    expect(mk.statusCode, mk.body).toBe(200);
    const staff = (await get('/staff')).json() as { id: string; email: string }[];
    const mod = staff.find((s) => s.email === 'qa-mod@inkwheel.test')!;
    for (const body of [{ roles: ['support'] }, { resetTwoFactor: true }, { disabled: true }, { disabled: false }]) {
      const r = await app.inject({ method: 'PATCH', url: `/admin/api/staff/${mod.id}`, headers: h, payload: { reason: 'qa check', ...body } });
      expect(r.statusCode, JSON.stringify(body) + r.body).toBe(200);
    }
  });
});
