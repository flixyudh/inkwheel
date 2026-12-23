// Load test: N virtual players against a running stack, hitting the services directly (so per-IP limits do not mask capacity).
//   node infra/load/load.mjs [players=1000] [rampSeconds=60] [races=1]
//   API=http://127.0.0.1:8081 GAME=http://127.0.0.1:2567 RT=ws://127.0.0.1:8082 override the targets.
// Each bot: guest -> age -> me/boot/catalog/shop reads -> chat socket -> quick race (draws a wheel) -> results -> a few more reads.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../apps/client/package.json'));
const { Client } = require('@colyseus/sdk');

const N = +(process.argv[2] ?? 1000);
const RAMP = +(process.argv[3] ?? 60);
const OFFSET = +(process.env.LOAD_OFFSET ?? 0);
const RACES = +(process.argv[4] ?? 1);
const API = process.env.API ?? 'http://127.0.0.1:8081';
const GAME = process.env.GAME ?? 'http://localhost:8000/game'; // through Caddy: matchmaking spreads over the game processes
const RT = process.env.RT ?? 'ws://127.0.0.1:8082';
const lat = new Map();
const errs = new Map();
const note = (k, ms) => { if (!lat.has(k)) lat.set(k, []); lat.get(k).push(ms); };
const bad = (k) => errs.set(k, (errs.get(k) ?? 0) + 1);
let racesDone = 0, botsOk = 0, active = 0, peak = 0;

async function call(name, url, opts = {}, ip) {
  const t = performance.now();
  try {
    const r = await fetch(url, { ...opts, headers: { 'content-type': 'application/json', 'x-client-version': '1.0.0', 'x-forwarded-for': ip, ...(opts.headers ?? {}) } });
    const text = await r.text();
    note(name, performance.now() - t);
    if (!r.ok) { bad(`${name} ${r.status}`); return { ok: false, status: r.status, body: text }; }
    return { ok: true, status: r.status, body: text ? JSON.parse(text) : null };
  } catch (e) { bad(`${name} ${e.code ?? e.message}`); return { ok: false, status: 0 }; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bot(i) {
  const idx = i + OFFSET;
  const ip = `10.${(idx >> 16) & 255}.${(idx >> 8) & 255}.${idx & 255}`;
  const g = await call('guest', `${API}/v1/auth/guest`, { method: 'POST', body: JSON.stringify({ timeZone: 'Asia/Jakarta' }) }, ip);
  if (!g.ok) return;
  const h = { authorization: `Bearer ${g.body.token}`, 'x-device-id': `load-${idx}-${Date.now()}` };
  await call('boot', `${API}/v1/boot`, { headers: h }, ip);
  await call('age', `${API}/v1/me/age`, { method: 'POST', headers: h, body: JSON.stringify({ year: 1995, month: 6 }) }, ip);
  await call('me', `${API}/v1/me`, { headers: h }, ip);
  for (const p of ['catalog', 'shop', 'missions', 'config']) await call(p, `${API}/v1/${p}`, { headers: h }, ip);
  let ws, hb;
  try {
    ws = new WebSocket(RT);
    ws.onopen = () => { ws.send(JSON.stringify({ t: 'auth', d: { token: g.body.token } })); hb = setInterval(() => { try { ws.send(JSON.stringify({ t: 'ping' })); } catch {} }, 25000); };
    ws.onerror = () => bad('rt error');
    ws.onmessage = () => {};
  } catch { bad('rt open'); }
  const poll = setInterval(() => { void call('me', `${API}/v1/me`, { headers: h }, ip); }, 20000 + Math.random() * 10000);
  for (let r = 0; r < RACES; r++) {
    const t0 = performance.now();
    const seat = await call('queue', `${GAME}/iw/queue`, { method: 'POST', headers: h, body: JSON.stringify({ mode: 'quick', waitedMs: 9000 }) }, ip);
    if (!seat.ok) break;
    try {
      const room = await new Client(GAME).consumeSeatReservation(seat.body.reservation);
      note('join', performance.now() - t0);
      let snaps = 0, lastSnap = 0, gaps = 0, gotRes = false, phase = '';
      for (const t of ['race.wheelShape', 'race.hash', 'race.resync', 'race.wheelAck', 'race.finish', 'race.emote', 'room.chat', 'race.pong']) room.onMessage(t, () => undefined);
      room.onMessage('room.state', (v) => { phase = v.phase; });
      room.onMessage('race.snapshot', () => { snaps++; const n = performance.now(); if (lastSnap && n - lastSnap > 250) gaps++; lastSnap = n; });
      room.send('room.ready');
      room.send('room.play');
      const res = await new Promise((resolve) => {
        const to = setTimeout(() => resolve(null), 480000);
        room.onMessage('race.results', (d) => { gotRes = true; clearTimeout(to); resolve(d); });
        room.onError((c, m) => bad(`room error ${c} ${m}`));
        room.onLeave((code, reason) => { clearTimeout(to); if (!gotRes) bad(`left early ${code} after ${Math.round((performance.now() - t0) / 5000) * 5}s phase=${phase} snaps=${snaps}`); resolve(null); });
        setTimeout(() => {
          const pts = [];
          for (let k = 0; k <= 24; k++) { const a = (k / 24) * Math.PI * 2; const rr = k % 2 === 0 ? 256 : 196; pts.push(Math.round(Math.cos(a) * rr), Math.round(Math.sin(a) * rr)); }
          room.send('race.wheel', { points: pts });
        }, 9000 + Math.random() * 3000);
      });
      if (res) { racesDone++; note('raceMs', performance.now() - t0); } else bad('race no results');
      if (gaps) note('snapGaps>250ms', gaps);
      await room.leave(true).catch(() => undefined);
    } catch (e) { bad(`join ${String(e.message ?? e).slice(0, 40)}`); }
    await call('me', `${API}/v1/me`, { headers: h }, ip);
  }
  clearInterval(poll);
  clearInterval(hb);
  try { ws?.close(); } catch {}
  botsOk++;
}

const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
console.log(`load: ${N} players over ${RAMP}s, ${RACES} race(s) each`);
const started = Date.now();
const jobs = [];
for (let i = 0; i < N; i++) {
  jobs.push(sleep((i / N) * RAMP * 1000).then(async () => { active++; peak = Math.max(peak, active); await bot(i + 1); active--; }));
}
const tick = setInterval(() => console.log(`  t=${Math.round((Date.now() - started) / 1000)}s active=${active} races=${racesDone} errors=${[...errs.values()].reduce((a, b) => a + b, 0)}`), 15000);
await Promise.all(jobs);
clearInterval(tick);
console.log(`\ndone in ${Math.round((Date.now() - started) / 1000)}s: bots finished ${botsOk}/${N}, peak concurrent ${peak}, races finished ${racesDone}`);
console.log('endpoint            n     p50     p95     p99     max (ms)');
for (const [k, v] of [...lat.entries()].sort()) {
  v.sort((a, b) => a - b);
  console.log(`${k.padEnd(16)} ${String(v.length).padStart(6)} ${q(v, 0.5).toFixed(0).padStart(7)} ${q(v, 0.95).toFixed(0).padStart(7)} ${q(v, 0.99).toFixed(0).padStart(7)} ${v[v.length - 1].toFixed(0).padStart(7)}`);
}
console.log('errors:', Object.fromEntries(errs));
process.exit(0);
