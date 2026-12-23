import { closeValkey, createPlayer, reloadConfig, vk } from '@inkwheel/core';
import { closeDb, getDb, runMigrations, sql } from '@inkwheel/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startRealtime } from '../src/server.js';

let rt: Awaited<ReturnType<typeof startRealtime>>;

async function makePlayer(band = 'adult'): Promise<{ id: string; token: string }> {
  const userId = randomUUID();
  const token = randomUUID().replace(/-/g, '');
  await getDb().insertInto('user').values({ id: userId, name: 'T', email: `${userId}@t.invalid`, isAnonymous: true }).execute();
  await getDb().insertInto('session').values({ id: randomUUID(), token, userId, expiresAt: new Date(Date.now() + 86400_000) }).execute();
  const id = await createPlayer({ authUserId: userId, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
  await getDb().updateTable('players').set({ age_band: band, consent_status: band === 'adult' ? 'not_needed' : 'granted' }).where('id', '=', id).execute();
  if (band !== 'adult') await getDb().insertInto('consent').values({ player_id: id, status: 'granted', permissions: JSON.stringify({ online: true, chatFriends: true, quickChat: true }) }).execute();
  return { id, token };
}

function connect(token: string): Promise<{ ws: WebSocket; msgs: any[]; next: (t: string, pred?: (m: any) => boolean) => Promise<any> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${rt.port}`);
    const msgs: any[] = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      msgs.push(m);
    });
    const next = (t: string, pred: (m: any) => boolean = () => true) =>
      new Promise<any>((r) => {
        const i = msgs.findIndex((m) => m.t === t && pred(m));
        if (i >= 0) return r(msgs.splice(i, 1)[0]);
        const poll = setInterval(() => {
          const j = msgs.findIndex((m) => m.t === t && pred(m));
          if (j >= 0) {
            clearInterval(poll);
            r(msgs.splice(j, 1)[0]);
          }
        }, 20);
      });
    ws.on('open', async () => {
      ws.send(JSON.stringify({ t: 'auth', d: { token } }));
      await next('hello');
      resolve({ ws, msgs, next });
    });
    ws.on('error', reject);
  });
}

beforeAll(async () => {
  await runMigrations(process.env.DATABASE_URL, () => undefined);
  await vk().flushdb();
  await sql`truncate players, "user", session, chat_messages, config_versions cascade`.execute(getDb());
  await reloadConfig();
  rt = await startRealtime(0);
});

afterAll(async () => {
  await rt?.stop();
  await closeValkey();
  await closeDb();
});

describe('realtime', () => {
  it('delivers global chat, friend DMs and enforces quick-chat for under-16s', async () => {
    const a = await makePlayer();
    const b = await makePlayer();
    const kid = await makePlayer('13to15');
    const [x, y] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    await getDb().insertInto('friendships').values({ a: x, b: y }).execute();
    const ca = await connect(a.token);
    const cb = await connect(b.token);
    const ck = await connect(kid.token);
    for (const c of [ca, cb, ck]) c.ws.send(JSON.stringify({ t: 'chat.subscribe', d: { channel: 'global' } }));
    await new Promise((r) => setTimeout(r, 150));
    ca.ws.send(JSON.stringify({ t: 'chat.send', d: { channel: 'global', body: 'halo semua', clientMsgId: 'c1' } }));
    const echo = await ca.next('chat.message', (m) => m.d.clientMsgId === 'c1');
    expect(echo.d.clientMsgId).toBe('c1');
    const got = await cb.next('chat.message');
    expect(got.d.body).toBe('halo semua');
    // Under 16: free text outside friend DMs is refused, quick-chat is fine.
    ck.ws.send(JSON.stringify({ t: 'chat.send', d: { channel: 'global', body: 'hi', clientMsgId: 'k1' } }));
    expect((await ck.next('chat.error')).d.code).toBe('CHAT_QUICK_ONLY');
    await new Promise((r) => setTimeout(r, 2100));
    ck.ws.send(JSON.stringify({ t: 'chat.send', d: { channel: 'global', quickId: 1, clientMsgId: 'k2' } }));
    expect((await ck.next('chat.message', (m) => m.d.clientMsgId === 'k2')).d.quickId).toBe(1);
    // DM between friends arrives without subscribing.
    const dm = a.id < b.id ? `dm:${a.id}:${b.id}` : `dm:${b.id}:${a.id}`;
    await new Promise((r) => setTimeout(r, 2100));
    ca.ws.send(JSON.stringify({ t: 'chat.send', d: { channel: dm, body: 'race?', clientMsgId: 'd1' } }));
    const dmGot = await cb.next('chat.message', (m) => m.d.channel === dm);
    expect(dmGot.d.channel).toBe(dm);
    // Not friends: DM refused.
    const dm2 = a.id < kid.id ? `dm:${a.id}:${kid.id}` : `dm:${kid.id}:${a.id}`;
    await new Promise((r) => setTimeout(r, 2100));
    ca.ws.send(JSON.stringify({ t: 'chat.send', d: { channel: dm2, body: 'hey', clientMsgId: 'd2' } }));
    expect((await ca.next('chat.error')).d.code).toBe('DM_NOT_ALLOWED');
    // Rate limit: two messages within 2 s.
    await new Promise((r) => setTimeout(r, 2100));
    ca.ws.send(JSON.stringify({ t: 'chat.send', d: { channel: 'global', body: 'one', clientMsgId: 'r1' } }));
    ca.ws.send(JSON.stringify({ t: 'chat.send', d: { channel: 'global', body: 'two', clientMsgId: 'r2' } }));
    expect((await ca.next('chat.error')).d.code).toBe('CHAT_RATE_LIMIT');
    for (const c of [ca, cb, ck]) c.ws.close();
    await new Promise((r) => setTimeout(r, 200));
  });

  it('refuses sockets without a valid session', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${rt.port}`);
    const code = await new Promise<number>((r) => {
      ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', d: { token: 'bad' } })));
      ws.on('close', (c) => r(c));
    });
    expect(code).toBe(4401);
  });
});
