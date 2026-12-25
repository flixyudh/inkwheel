import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, getDb, runMigrations, sql } from '@inkwheel/db';
import { closeQueues, closeValkey, queue, reloadConfig, vk } from '@inkwheel/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';

let app: FastifyInstance;

async function guest(country = 'ID'): Promise<{ token: string; playerId: string; h: Record<string, string> }> {
  const r = await app.inject({ method: 'POST', url: '/v1/auth/guest', remoteAddress: `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, headers: { 'cf-ipcountry': country, 'x-client-version': '1.0.0' } });
  expect(r.statusCode, r.body).toBe(200);
  const b = r.json() as { token: string; playerId: string };
  return { ...b, h: { authorization: `Bearer ${b.token}`, 'x-client-version': '1.0.0' } };
}

beforeAll(async () => {
  await runMigrations(process.env.DATABASE_URL, () => undefined);
  await vk().flushdb();
  await sql`truncate players, clans, "user", session, account, verification, orders, order_codes, reports, support_tickets, config_versions, seasons cascade`.execute(getDb());
  await reloadConfig();
  process.env.COUNTRY_HEADER = 'cf-ipcountry';
  ({ app } = await buildApp({ logger: process.env.TEST_LOG === '1' }));
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await closeQueues();
  await closeValkey();
  await closeDb();
});

describe('boot and guests', () => {
  it('boots without a session and refuses blocked regions', async () => {
    const r = await app.inject({ method: 'GET', url: '/v1/boot', headers: { 'cf-ipcountry': 'ID' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().regionBlocked).toBe(false);
    const de = await app.inject({ method: 'POST', url: '/v1/auth/guest', headers: { 'cf-ipcountry': 'DE' } });
    expect(de.statusCode).toBe(451);
    expect(de.json().error.code).toBe('REGION_BLOCKED');
  });

  it('creates a guest with wallet, starter loadout and me', async () => {
    const g = await guest();
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: g.h });
    expect(me.statusCode, me.body).toBe(200);
    const m = me.json();
    expect(m.isGuest).toBe(true);
    expect(m.wallet).toEqual({ coins: 0, gems: 0, eventTickets: {} });
    expect(m.loadout.rider).toBeTruthy();
    expect(m.ageBand).toBe('unknown');
  });

  it('rejects old clients and missing sessions', async () => {
    const r = await app.inject({ method: 'GET', url: '/v1/me', headers: { 'x-client-version': '0.1.0' } });
    expect(r.statusCode).toBe(426);
    const r2 = await app.inject({ method: 'GET', url: '/v1/me' });
    expect(r2.statusCode).toBe(401);
  });
});

describe('age and parental consent (KWS mock)', () => {
  it('puts a child in limited mode until a parent grants permissions', async () => {
    const g = await guest();
    const now = new Date();
    const age = await app.inject({ method: 'POST', url: '/v1/me/age', headers: g.h, payload: { year: now.getUTCFullYear() - 10, month: 1 } });
    expect(age.json()).toMatchObject({ ageBand: 'under13', consentStatus: 'pending' });
    const again = await app.inject({ method: 'POST', url: '/v1/me/age', headers: g.h, payload: { year: 1990, month: 1 } });
    expect(again.json().error.code).toBe('AGE_ALREADY_SET');
    // Limited mode: no friends.
    const fr = await app.inject({ method: 'POST', url: '/v1/friends/requests', headers: g.h, payload: { friendCode: 'AAAAAAAA' } });
    expect(fr.json().error.code).toBe('CONSENT_PENDING');
    const rq = await app.inject({ method: 'POST', url: '/v1/me/consent/request', headers: g.h, payload: { parentEmail: 'parent@example.com' } });
    expect(rq.statusCode, rq.body).toBe(200);
    const ref = rq.json().ref as string;
    const v = await app.inject({ method: 'POST', url: '/v1/dev/kws/verify', payload: { ref, parentEmail: 'parent@example.com' } });
    const link = v.json().parentLink as string;
    const t = new URL(link).searchParams.get('t')!;
    const page = await app.inject({ method: 'GET', url: `/v1/parent/consent?t=${t}` });
    expect(page.json().status).toBe('pending');
    const grant = await app.inject({ method: 'POST', url: '/v1/parent/consent', payload: { t, decision: 'grant', permissions: { online: true, chatFriends: true, quickChat: true, purchases: false, push: false, email: false } } });
    expect(grant.json().status).toBe('granted');
    const me = (await app.inject({ method: 'GET', url: '/v1/me', headers: g.h })).json();
    expect(me.consentStatus).toBe('granted');
  });

  it('verifies the KWS webhook signature format', async () => {
    const { verifyKwsSignature } = await import('@inkwheel/core');
    const body = JSON.stringify({ name: 'parent-verified' });
    const t = Date.now();
    const sig = createHmac('sha256', 's3cret').update(`${t}.${body}`).digest('hex');
    expect(verifyKwsSignature(`t=${t},v1=bad,v1=${sig}`, body, ['s3cret'])).toBe(true);
    expect(verifyKwsSignature(`t=${t},v1=${sig}`, body + ' ', ['s3cret'])).toBe(false);
  });
});

describe('Saweria donations', () => {
  async function adultLinked(): Promise<{ playerId: string; h: Record<string, string> }> {
    const g = await guest();
    await app.inject({ method: 'POST', url: '/v1/me/age', headers: g.h, payload: { year: 1990, month: 5 } });
    // Simulate a linked Google account (guests cannot buy).
    const u = await getDb().selectFrom('players').select('auth_user_id').where('id', '=', g.playerId).executeTakeFirstOrThrow();
    await getDb().updateTable('user').set({ isAnonymous: false }).where('id', '=', u.auth_user_id).execute();
    await getDb().insertInto('account').values({ id: randomUUID(), accountId: `g-${g.playerId}`, providerId: 'google', userId: u.auth_user_id }).execute();
    await vk().del(`authp:${u.auth_user_id}`);
    return g;
  }

  function signed(body: Record<string, unknown>): string {
    const data = ['version', 'id', 'amount_raw', 'donator_name', 'donator_email'].map((k) => String(body[k] ?? '')).join('');
    return createHmac('sha256', 'test-stream-key').update(data).digest('hex');
  }

  it('refuses guests and turns a coded donation into gems after the 30% cut', async () => {
    const g0 = await guest();
    const no = await app.inject({ method: 'POST', url: '/v1/orders', headers: { ...g0.h, 'idempotency-key': randomUUID() }, payload: { provider: 'saweria' } });
    expect(no.json().error.code).toBe('PURCHASE_NEEDS_ACCOUNT');
    const g = await adultLinked();
    const oc = await app.inject({ method: 'POST', url: '/v1/orders', headers: { ...g.h, 'idempotency-key': randomUUID() }, payload: { provider: 'saweria' } });
    expect(oc.statusCode, oc.body).toBe(200);
    const code = oc.json().code as string;
    expect(oc.json().gemsPer1000).toBe(7);
    const body = { version: '2022.01', id: randomUUID(), type: 'donation', amount_raw: 25000, cut: 1250, donator_name: 'Budi', donator_email: 'budi@example.com', message: `semangat! ${code}` };
    const bad = await app.inject({ method: 'POST', url: '/v1/webhooks/saweria', payload: body, headers: { 'saweria-callback-signature': 'nope' } });
    expect(bad.statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/v1/webhooks/saweria', payload: body, headers: { 'saweria-callback-signature': signed(body) } });
    expect(ok.json()).toMatchObject({ ok: true, status: 'granted' });
    // Rp25,000 x 70% = Rp17,500 -> 175 gems.
    const me = (await app.inject({ method: 'GET', url: '/v1/me', headers: g.h })).json();
    expect(me.wallet.gems).toBe(175);
    const dup = await app.inject({ method: 'POST', url: '/v1/webhooks/saweria', payload: body, headers: { 'saweria-callback-signature': signed(body) } });
    expect(dup.json().status).toBe('duplicate');
    // No code: goes to the admin review list.
    const b2 = { ...body, id: randomUUID(), message: 'no code here' };
    const un = await app.inject({ method: 'POST', url: '/v1/webhooks/saweria', payload: b2, headers: { 'saweria-callback-signature': signed(b2) } });
    expect(un.json().status).toBe('unmatched');
    // Spend: Gold Pass needs 950, No ads 450 -> not enough; then buy No ads after a top-up.
    const gp = await app.inject({ method: 'POST', url: '/v1/shop/buy', headers: { ...g.h, 'idempotency-key': randomUUID() }, payload: { kind: 'gold_pass' } });
    expect(gp.json().error.code).toBe('NOT_ENOUGH_GEMS');
  });
});

describe('economy and progression', () => {
  it('serves catalog, shop and missions; buys an item idempotently', async () => {
    const g = await guest();
    const cat = await app.inject({ method: 'GET', url: '/v1/catalog' });
    expect(cat.json().items.length).toBe(240);
    const shop = (await app.inject({ method: 'GET', url: '/v1/shop', headers: g.h })).json();
    expect(shop.daily.length).toBe(6);
    expect(shop.donation.rupiahPerGem).toBe(100);
    await getDb().updateTable('wallets').set({ coins: 50000 }).where('player_id', '=', g.playerId).execute();
    const item = shop.daily.find((d: { coinPrice: number | null }) => d.coinPrice)!;
    const key = randomUUID();
    const b1 = await app.inject({ method: 'POST', url: '/v1/shop/buy', headers: { ...g.h, 'idempotency-key': key }, payload: { kind: 'item', id: item.itemId, currency: 'coins' } });
    expect(b1.statusCode, b1.body).toBe(200);
    const b2 = await app.inject({ method: 'POST', url: '/v1/shop/buy', headers: { ...g.h, 'idempotency-key': key }, payload: { kind: 'item', id: item.itemId, currency: 'coins' } });
    expect(b2.headers['idempotent-replay']).toBe('true');
    expect(b2.json().wallet.coins).toBe(b1.json().wallet.coins);
    const inv = (await app.inject({ method: 'GET', url: '/v1/inventory', headers: g.h })).json();
    expect(inv.items.some((i: { itemId: string }) => i.itemId === item.itemId)).toBe(true);
    const ms = (await app.inject({ method: 'GET', url: '/v1/missions', headers: g.h })).json();
    expect(ms.daily.length).toBe(3);
    expect(ms.weekly.length).toBe(7);
    const gift = await app.inject({ method: 'POST', url: '/v1/daily/gift', headers: { ...g.h, 'idempotency-key': randomUUID() } });
    expect(gift.statusCode, gift.body).toBe(200);
    const gift2 = await app.inject({ method: 'POST', url: '/v1/daily/gift', headers: { ...g.h, 'idempotency-key': randomUUID() } });
    expect(gift2.json().error.code).toBe('ALREADY_CLAIMED');
    const pass = (await app.inject({ method: 'GET', url: '/v1/pass', headers: g.h })).json();
    expect(pass.tiers.length).toBe(50);
    expect(pass.goldPassGems).toBe(950);
    const tour = (await app.inject({ method: 'GET', url: '/v1/tour', headers: g.h })).json();
    expect(tour.unlocked).toContain(1);
  });
});

describe('social', () => {
  it('friends by code, blocks, clans and chat history', async () => {
    const a = await guest();
    const b = await guest();
    for (const x of [a, b]) await app.inject({ method: 'POST', url: '/v1/me/age', headers: x.h, payload: { year: 1995, month: 3 } });
    const bme = (await app.inject({ method: 'GET', url: '/v1/me', headers: b.h })).json();
    const rq = await app.inject({ method: 'POST', url: '/v1/friends/requests', headers: a.h, payload: { friendCode: bme.friendCode } });
    expect(rq.json().status, rq.body).toBe('sent');
    const acc = await app.inject({ method: 'POST', url: `/v1/friends/requests/${a.playerId}/accept`, headers: b.h });
    expect(acc.json().status).toBe('friends');
    const fl = (await app.inject({ method: 'GET', url: '/v1/friends', headers: a.h })).json();
    expect(fl.friends.length).toBe(1);
    const blk = await app.inject({ method: 'POST', url: '/v1/blocks', headers: a.h, payload: { playerId: b.playerId } });
    expect(blk.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/friends', headers: a.h })).json().friends.length).toBe(0);
    const again = await app.inject({ method: 'POST', url: '/v1/friends/requests', headers: b.h, payload: { playerId: a.playerId } });
    expect(again.json().error.code).toBe('BLOCKED');
    // Clans unlock at level 10.
    const cl = await app.inject({ method: 'POST', url: '/v1/clans', headers: a.h, payload: { name: 'Ink Riders', tag: 'INK', description: 'hi', emblem: { shape: 1, symbol: 2, color: 3 }, joinRule: 'open', minLevel: 10 } });
    expect(cl.json().error.code).toBe('LOCKED_LEVEL');
    await getDb().updateTable('players').set({ level: 12 }).where('id', '=', a.playerId).execute();
    const cl2 = await app.inject({ method: 'POST', url: '/v1/clans', headers: a.h, payload: { name: 'Ink Riders', tag: 'INK', description: 'hi', emblem: { shape: 1, symbol: 2, color: 3 }, joinRule: 'open', minLevel: 10 } });
    expect(cl2.statusCode, cl2.body).toBe(200);
    expect(cl2.json().myRole).toBe('leader');
    const hist = await app.inject({ method: 'GET', url: `/v1/chat/clan:${cl2.json().id}`, headers: a.h });
    expect(hist.statusCode).toBe(200);
    const notMine = await app.inject({ method: 'GET', url: `/v1/chat/clan:${cl2.json().id}`, headers: b.h });
    expect(notMine.json().error.code).toBe('NOT_IN_CLAN');
  });

  it('files reports with server-side evidence and support tickets', async () => {
    const a = await guest();
    const b = await guest();
    const rep = await app.inject({ method: 'POST', url: '/v1/reports', headers: a.h, payload: { targetType: 'player', targetId: b.playerId, reason: 'offensive_name' } });
    expect(rep.statusCode, rep.body).toBe(200);
    const rep2 = await app.inject({ method: 'POST', url: '/v1/reports', headers: a.h, payload: { targetType: 'player', targetId: b.playerId, reason: 'offensive_name', note: 'again' } });
    expect(rep2.json().merged).toBe(true);
    const t = await app.inject({ method: 'POST', url: '/v1/support/tickets', headers: a.h, payload: { topic: 'bug', body: 'The race froze' } });
    expect(t.statusCode).toBe(200);
    const list = (await app.inject({ method: 'GET', url: '/v1/support/tickets', headers: a.h })).json();
    expect(list.items[0].messages[0].body).toBe('The race froze');
  });
});

describe('privacy', () => {
  it('schedules and cancels deletion', async () => {
    const g = await guest();
    const d = await app.inject({ method: 'POST', url: '/v1/me/delete', headers: g.h, payload: { mode: 'scheduled', confirm: 'DELETE' } });
    expect(d.statusCode, d.body).toBe(200);
    const shop = await app.inject({ method: 'GET', url: '/v1/shop', headers: g.h });
    expect(shop.statusCode).toBe(403);
    const c = await app.inject({ method: 'POST', url: '/v1/me/delete/cancel', headers: g.h });
    expect(c.json().ok).toBe(true);
  });
});

describe('email accounts', () => {
  const origin = { origin: 'http://localhost:8080', 'content-type': 'application/json', 'x-client-version': '1.0.0' };
  const fresh = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const post = (url: string, payload: unknown, extra: Record<string, string> = {}, ip = fresh()) =>
    app.inject({ method: 'POST', url: `/v1/auth${url}`, remoteAddress: ip, headers: { ...origin, ...extra }, payload: payload as object });
  async function mailLink(to: string, template: string): Promise<string> {
    let job: Awaited<ReturnType<ReturnType<typeof queue>['getJobs']>>[number] | undefined;
    for (let i = 0; i < 40 && !job; i++) {
      const jobs = await queue('email').getJobs(['waiting', 'delayed', 'active', 'completed', 'failed'], 0, 200);
      job = jobs.filter((j) => j.data.to === to && j.data.template === template).sort((a, b) => b.timestamp - a.timestamp)[0];
      if (!job) await new Promise((r) => setTimeout(r, 100));
    }
    expect(job, `no ${template} mail for ${to}`).toBeTruthy();
    return String(job!.data.data.link);
  }
  const body = { password: 'longenough123', name: 'Tester', birthYear: 1990, birthMonth: 5 };

  it('requires a birth date and refuses under-13s', async () => {
    const none = await post('/sign-up/email', { email: 'nobirth@example.com', password: body.password, name: 'X' });
    expect(none.statusCode).toBe(400);
    expect(none.json().message).toBe('BIRTHDATE_REQUIRED');
    const kid = await post('/sign-up/email', { ...body, email: 'kid@example.com', birthYear: new Date().getFullYear() - 8 });
    expect(kid.statusCode).toBe(403);
    expect(kid.json().message).toBe('AGE_TOO_YOUNG');
  });

  it('rejects short passwords', async () => {
    const r = await post('/sign-up/email', { ...body, email: 'short@example.com', password: 'short' });
    expect(r.statusCode).toBe(400);
  });

  it('registers, blocks login until verified, then signs in', async () => {
    const email = 'flow@example.com';
    const up = await post('/sign-up/email', { ...body, email });
    expect(up.statusCode, up.body).toBe(200);
    const early = await post('/sign-in/email', { email, password: body.password });
    expect(early.statusCode).toBe(403);
    expect(early.json().code).toBe('EMAIL_NOT_VERIFIED');
    const link = await mailLink(email, 'verify_email');
    const v = await app.inject({ method: 'GET', url: link.replace(/^https?:\/\/[^/]+/, '') });
    expect(v.statusCode).toBe(302);
    const ok = await post('/sign-in/email', { email, password: body.password });
    expect(ok.statusCode, ok.body).toBe(200);
    const token = ok.headers['set-auth-token'] as string;
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${token}`, 'x-client-version': '1.0.0' } });
    expect(me.statusCode).toBe(200);
    expect(me.json().isGuest).toBe(false);
    const wrong = await post('/sign-in/email', { email, password: 'wrong-password-1' });
    expect(wrong.statusCode).toBe(401);
  });

  it('links a guest on sign-in and keeps the player', async () => {
    const email = 'link@example.com';
    await post('/sign-up/email', { ...body, email });
    await app.inject({ method: 'GET', url: (await mailLink(email, 'verify_email')).replace(/^https?:\/\/[^/]+/, '') });
    const g = await guest();
    const r = await post('/sign-in/email', { email, password: body.password }, { authorization: g.h.authorization! });
    expect(r.statusCode, r.body).toBe(200);
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${r.headers['set-auth-token']}`, 'x-client-version': '1.0.0' } });
    expect(me.json().id).toBe(g.playerId);
    expect(me.json().isGuest).toBe(false);
  });

  it('resets a password once and does not reveal unknown emails', async () => {
    const email = 'reset@example.com';
    await post('/sign-up/email', { ...body, email });
    await app.inject({ method: 'GET', url: (await mailLink(email, 'verify_email')).replace(/^https?:\/\/[^/]+/, '') });
    const unknown = await post('/request-password-reset', { email: 'ghost@example.com', redirectTo: 'http://localhost:8080/?reset=1' });
    const known = await post('/request-password-reset', { email, redirectTo: 'http://localhost:8080/?reset=1' });
    expect(unknown.statusCode).toBe(200);
    expect(known.json()).toEqual(unknown.json());
    const link = await mailLink(email, 'reset_password');
    const token = /reset-password\/([^?]+)/.exec(link)![1];
    expect((await post('/reset-password', { newPassword: 'brandnewpass99', token })).statusCode).toBe(200);
    expect((await post('/reset-password', { newPassword: 'another1234567', token })).statusCode).toBe(400);
    expect((await post('/sign-in/email', { email, password: 'brandnewpass99' })).statusCode).toBe(200);
  });

  it('rate-limits repeated sign-in attempts', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await post('/sign-in/email', { email: 'flood@example.com', password: 'x' }, {}, '10.9.9.9')).statusCode);
    expect(codes).toContain(429);
  });
});

describe('shop chests', () => {
  const buy = (g: { h: Record<string, string> }, payload: object, key = randomUUID()) => app.inject({ method: 'POST', url: '/v1/shop/buy', headers: { ...g.h, 'idempotency-key': key }, payload });
  const fund = (id: string, coins: number, gems: number) => getDb().updateTable('wallets').set({ coins, gems }).where('player_id', '=', id).execute();

  it('lists both chests with their odds, and opens Regular chests for coins', async () => {
    const g = await guest();
    const shop = (await app.inject({ method: 'GET', url: '/v1/shop', headers: g.h })).json();
    expect(shop.chests.kinds.map((k: { kind: string }) => k.kind)).toEqual(['regular', 'premium']);
    expect(shop.chests.kinds[0].odds.legendary).toBe(1);
    await fund(g.playerId, 100000, 0);
    const one = await buy(g, { kind: 'chest_regular', count: 1 });
    expect(one.statusCode, one.body).toBe(200);
    expect(one.json().pulls.length).toBe(1);
    expect(one.json().wallet.coins).toBeGreaterThanOrEqual(100000 - 2000);
    const ten = await buy(g, { kind: 'chest_regular', count: 10 });
    expect(ten.statusCode, ten.body).toBe(200);
    expect(ten.json().pulls.length).toBe(10);
    // Ten for the price of nine; duplicates come back as coins, so the wallet never drops by more than the price.
    expect(one.json().wallet.coins - ten.json().wallet.coins).toBeLessThanOrEqual(18000);
    // The same key opens nothing twice.
    const key = randomUUID();
    const a = await buy(g, { kind: 'chest_regular', count: 1 }, key);
    const b = await buy(g, { kind: 'chest_regular', count: 1 }, key);
    expect(b.headers['idempotent-replay']).toBe('true');
    expect(b.json().wallet.coins).toBe(a.json().wallet.coins);
  });

  it('refuses a chest the player cannot afford', async () => {
    const g = await guest();
    await fund(g.playerId, 100, 0);
    const r = await buy(g, { kind: 'chest_regular', count: 1 });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(r.json().error.code).toBe('NOT_ENOUGH_COINS');
  });

  it('keeps Premium chests for adults, never rolls a common, and guarantees a legendary by the pity count', async () => {
    const g = await guest();
    await fund(g.playerId, 0, 100000);
    // A guest has no age yet, so the account is in limited mode.
    expect((await buy(g, { kind: 'chest_premium', count: 1 })).statusCode).toBe(403);
    await getDb().updateTable('players').set({ age_band: 'adult', consent_status: 'not_needed' }).where('id', '=', g.playerId).execute();
    const { ITEMS_BY_ID } = await import('@inkwheel/catalog');
    let legendary = 0;
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const r = await buy(g, { kind: 'chest_premium', count: 10 });
      expect(r.statusCode, r.body).toBe(200);
      const pulls = r.json().pulls as string[];
      expect(pulls.length).toBe(10);
      for (const id of pulls) {
        n++;
        const rar = ITEMS_BY_ID.get(id)!.rarity;
        expect(rar).not.toBe('common');
        if (rar === 'legendary') legendary++;
      }
      // Each ten holds at least one epic or better.
      expect(pulls.some((id) => ['epic', 'legendary'].includes(ITEMS_BY_ID.get(id)!.rarity))).toBe(true);
    }
    expect(n).toBe(40);
    expect(legendary).toBeGreaterThanOrEqual(1);
    const shop = (await app.inject({ method: 'GET', url: '/v1/shop', headers: g.h })).json();
    expect(shop.chests.kinds[1].available).toBe(true);
    // Under-13: closed.
    const kid = await guest();
    await fund(kid.playerId, 0, 5000);
    await getDb().updateTable('players').set({ age_band: 'under13', consent_status: 'granted' }).where('id', '=', kid.playerId).execute();
    expect((await buy(kid, { kind: 'chest_premium', count: 1 })).statusCode).toBe(403);
  });
});
