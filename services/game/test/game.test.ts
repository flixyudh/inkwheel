import { Client } from '@colyseus/sdk';
import { closeQueues, closeValkey, createPlayer, reloadConfig, vk } from '@inkwheel/core';
import { closeDb, getDb, runMigrations, sql } from '@inkwheel/db';
import { DEFAULT_CIRCLE } from '@inkwheel/sim';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startGame } from '../src/main.js';

let game: { stop: () => Promise<void>; port: number };

async function makePlayer(level = 10): Promise<{ id: string; token: string }> {
  const userId = randomUUID();
  const token = randomUUID().replace(/-/g, '');
  await getDb().insertInto('user').values({ id: userId, name: 'Test', email: `${userId}@test.invalid`, isAnonymous: true }).execute();
  await getDb().insertInto('session').values({ id: randomUUID(), token, userId, expiresAt: new Date(Date.now() + 86400_000) }).execute();
  const id = await createPlayer({ authUserId: userId, country: 'ID', language: 'en', timeZone: 'Asia/Jakarta' });
  await getDb().updateTable('players').set({ level, age_band: 'adult', consent_status: 'not_needed' }).where('id', '=', id).execute();
  return { id, token };
}

async function call(path: string, token: string, body: unknown): Promise<{ status: number; json: any }> {
  const r = await fetch(`http://127.0.0.1:${game.port}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
}

beforeAll(async () => {
  await runMigrations(process.env.DATABASE_URL, () => undefined);
  await vk().flushdb();
  await sql`truncate players, "user", session, races, seasons, config_versions cascade`.execute(getDb());
  await reloadConfig();
  game = await startGame(0);
});

afterAll(async () => {
  await game?.stop();
  await closeQueues();
  await closeValkey();
  await closeDb();
});

describe('race server', () => {
  it('runs a World Tour race against 7 bots and pays rewards', async () => {
    const p = await makePlayer(1);
    const bad = await call('/iw/tour', 'nope', { trackId: 'w01t1' });
    expect(bad.status).toBe(401);
    const t = await call('/iw/tour', p.token, { trackId: 'w01t1', starGoal: 1 });
    expect(t.status, JSON.stringify(t.json)).toBe(200);
    const client = new Client(`http://127.0.0.1:${game.port}`);
    // Colyseus's own matchmaking routes are closed: seats come only from our matchmaker.
    const mm = await fetch(`http://127.0.0.1:${game.port}/matchmake/joinOrCreate/race`, { method: 'POST', body: '{}' });
    expect(mm.status).toBe(404);
    const room = await client.consumeSeatReservation(t.json.reservation);
    const states: any[] = [];
    let snapshots = 0;
    room.onMessage('room.state', (s: any) => states.push(s));
    room.onMessage('race.snapshot', () => snapshots++);
    room.onMessage('race.hash', () => undefined);
    room.onMessage('race.finish', () => undefined);
    room.onMessage('race.wheelAck', () => undefined);
    room.onMessage('race.wheelShape', () => undefined);
    room.onMessage('race.emote', () => undefined);
    const results = await new Promise<any>((resolve) => {
      room.onMessage('race.results', (r: any) => resolve(r));
      room.send('room.ready');
      // Draw a circle during the intro.
      setTimeout(() => room.send('race.wheel', { tick: -10, points: DEFAULT_CIRCLE }), 50);
    });
    expect(states.some((s) => s.phase === 'racing')).toBe(true);
    expect(states.find((s) => s.phase === 'racing')?.seats.length).toBe(8);
    expect(snapshots).toBeGreaterThan(10);
    expect(results.entries.length).toBe(8);
    expect(results.me.rewards.xp).toBeGreaterThan(0);
    const w = await getDb().selectFrom('wallets').select('coins').where('player_id', '=', p.id).executeTakeFirstOrThrow();
    expect(Number(w.coins)).toBeGreaterThan(0);
    const race = await getDb().selectFrom('races').selectAll().where('id', '=', results.raceId).executeTakeFirstOrThrow();
    expect(race.mode).toBe('tour');
    const inputs = await getDb().selectFrom('race_inputs').select(['slot']).where('race_id', '=', results.raceId).execute();
    expect(inputs.length).toBe(8);
    await room.leave();
  });

  it('waits in a lobby until Play, then lets a second player join the search and fills with bots', async () => {
    const a = await makePlayer(10);
    const b = await makePlayer(10);
    const ta = await call('/iw/queue', a.token, { mode: 'quick', waitedMs: 0 });
    expect(ta.status, JSON.stringify(ta.json)).toBe(200);
    const ca = new Client(`http://127.0.0.1:${game.port}`);
    const cb = new Client(`http://127.0.0.1:${game.port}`);
    const ra = await ca.consumeSeatReservation(ta.json.reservation);
    const statesA: any[] = [];
    ra.onMessage('room.state', (st) => statesA.push(st));
    for (const m of ['race.snapshot', 'race.hash', 'race.finish', 'race.wheelAck', 'race.wheelShape', 'race.emote', 'race.resync']) ra.onMessage(m, () => undefined);
    // Nothing starts by itself, and the waiting room is not offered to other players.
    await new Promise((r) => setTimeout(r, 1500));
    expect(statesA.at(-1).phase).toBe('lobby');
    const stray = await call('/iw/queue', b.token, { mode: 'quick', waitedMs: 0 });
    expect(stray.json.roomId).not.toBe(ta.json.roomId);
    ra.send('room.play');
    await new Promise((r) => setTimeout(r, 150));
    expect(statesA.some((x) => x.phase === 'filling')).toBe(true);
    const tb = await call('/iw/queue', b.token, { mode: 'quick', waitedMs: 0 });
    expect(tb.json.roomId).toBe(ta.json.roomId);
    const rb = await cb.consumeSeatReservation(tb.json.reservation);
    for (const r of [rb]) for (const m of ['race.snapshot', 'race.hash', 'race.finish', 'race.wheelAck', 'race.wheelShape', 'room.state', 'race.emote', 'race.resync']) r.onMessage(m, () => undefined);
    const done = (r: typeof ra) => new Promise<any>((resolve) => r.onMessage('race.results', resolve));
    // b drops mid-race; a bot drives; b rejoins with a fresh ticket.
    setTimeout(() => void rb.leave(false), 1200);
    const resA = await done(ra);
    expect(resA.entries.length).toBe(8);
    expect(resA.entries.filter((e: any) => !e.isBot).length).toBe(2);
    await ra.leave();
  });

  it('runs an event race with its twist, and refuses events that are not running', async () => {
    const p = await makePlayer(10);
    const missing = await call('/iw/queue', p.token, { mode: 'event', eventId: '00000000-0000-0000-0000-000000000001' });
    expect(missing.status).toBe(404);
    const ev = await getDb()
      .insertInto('events_live')
      .values({ kind: 'twist', name: JSON.stringify({ en: 'Moon Weekend', id: 'Akhir Pekan Bulan' }), starts_at: new Date(Date.now() - 3600_000), ends_at: new Date(Date.now() + 2 * 86400_000), tracks: ['w01t2'], twist: JSON.stringify({ gravityScale: 0.6, theme: 'night' }), status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const t = await call('/iw/queue', p.token, { mode: 'event', eventId: ev.id, waitedMs: 0 });
    expect(t.status, JSON.stringify(t.json)).toBe(200);
    const c = new Client(`http://127.0.0.1:${game.port}`);
    const r = await c.consumeSeatReservation(t.json.reservation);
    for (const m of ['race.snapshot', 'race.hash', 'race.finish', 'race.wheelAck', 'race.wheelShape', 'race.emote', 'race.resync']) r.onMessage(m, () => undefined);
    const states: any[] = [];
    r.onMessage('room.state', (st) => states.push(st));
    r.send('room.play');
    const res = await new Promise<any>((resolve) => r.onMessage('race.results', resolve));
    const racing = states.find((x) => x.phase === 'racing');
    expect(racing.trackId).toBe('w01t2');
    expect(racing.twist).toEqual({ gravityScale: 0.6, theme: 'night' });
    expect(res.me.rewards.tickets).toBeGreaterThan(0);
    await r.leave();
  });

  it('refuses ranked below level 8 and friends rooms by code', async () => {
    const p = await makePlayer(3);
    const r = await call('/iw/queue', p.token, { mode: 'ranked' });
    expect(r.json.error.code).toBe('LOCKED_LEVEL');
    const host = await makePlayer(5);
    const f = await call('/iw/friends/create', host.token, {});
    expect(f.status, JSON.stringify(f.json)).toBe(200);
    expect(f.json.code).toMatch(/^[A-Z2-9]{6}$/);
    const guest = await makePlayer(5);
    const j = await call('/iw/friends/join', guest.token, { code: f.json.code });
    expect(j.status, JSON.stringify(j.json)).toBe(200);
    const nf = await call('/iw/friends/join', guest.token, { code: 'ZZZZZZ' });
    expect(nf.json.error.code).toBe('ROOM_NOT_FOUND');
  });
});
