// API + chat load: N players browse menus (reads and a few writes) and chat for DURATION seconds.
//   node infra/load/api-mix.mjs [players=1000] [durationSeconds=120]      API=http://127.0.0.1:8081 RT=ws://127.0.0.1:8082
const N = +(process.argv[2] ?? 1000), DUR = +(process.argv[3] ?? 120);
const OFFSET = +(process.env.LOAD_OFFSET ?? 0);
const API = process.env.API ?? 'http://127.0.0.1:8081', RT = process.env.RT ?? 'ws://127.0.0.1:8082';
const lat = new Map(), errs = new Map();
const note = (k, ms) => { (lat.get(k) ?? lat.set(k, []).get(k)).push(ms); };
const bad = (k) => errs.set(k, (errs.get(k) ?? 0) + 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(name, path, ip, h, opts = {}) {
  const t = performance.now();
  try {
    const r = await fetch(API + path, { ...opts, headers: { 'content-type': 'application/json', 'x-client-version': '1.0.0', 'x-forwarded-for': ip, ...h, ...(opts.headers ?? {}) } });
    const txt = await r.text(); note(name, performance.now() - t);
    if (!r.ok) { bad(`${name} ${r.status}`); return null; }
    return txt ? JSON.parse(txt) : null;
  } catch (e) { bad(`${name} ${e.code ?? e.message}`); return null; }
}
const READS = ['/v1/me', '/v1/shop', '/v1/missions', '/v1/pass', '/v1/inbox', '/v1/friends', '/v1/events', '/v1/tour', '/v1/leagues/me', '/v1/inventory', '/v1/badges', '/v1/leaderboards/tracks/w01t1', '/v1/leagues/leaderboard', '/v1/catalog', '/v1/players/search?q=Comet', '/v1/clans/search?q=a'];
async function player(i) {
  const idx = i + OFFSET, ip = `10.${(idx >> 16) & 255}.${(idx >> 8) & 255}.${idx & 255}`;
  const g = await call('guest', '/v1/auth/guest', ip, {}, { method: 'POST', body: '{}' });
  if (!g) return;
  const h = { authorization: `Bearer ${g.token}`, 'x-device-id': `mix-${idx}-${Date.now()}` };
  await call('age', '/v1/me/age', ip, h, { method: 'POST', body: JSON.stringify({ year: 1995, month: 6 }) });
  let ws;
  try {
    ws = new WebSocket(RT);
    ws.onopen = () => { ws.send(JSON.stringify({ t: 'auth', d: { token: g.token } })); setTimeout(() => { try { ws.send(JSON.stringify({ t: 'chat.subscribe', d: { channel: 'global' } })); } catch {} }, 1500); ws._hb = setInterval(() => { try { ws.send(JSON.stringify({ t: 'ping' })); } catch {} }, 25000); };
    ws.onerror = () => bad('rt error');
    ws.onmessage = () => { ws.got = (ws.got ?? 0) + 1; };
  } catch { bad('rt open'); }
  const end = Date.now() + DUR * 1000;
  while (Date.now() < end) {
    const r = Math.random();
    if (r < 0.85) { const rp = READS[Math.floor(Math.random() * READS.length)]; await call(rp.split('?')[0], rp, ip, h); }
    else if (r < 0.92) await call('daily/gift', '/v1/daily/gift', ip, { ...h, 'idempotency-key': `g-${idx}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }, { method: 'POST', body: '{}' });
    else if (ws?.readyState === 1) { try { ws.send(JSON.stringify({ t: 'chat.send', d: { channel: 'global', quickId: 1, clientMsgId: `${idx}-${Date.now()}` } })); } catch {} }
    await sleep(1500 + Math.random() * 2500);
  }
  clearInterval(ws?._hb); try { ws?.close(); } catch {}
  return ws?.got ?? 0;
}
const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
const jobs = []; const t0 = Date.now();
for (let i = 0; i < N; i++) jobs.push(sleep((i / N) * 30000).then(() => player(i)));
const got = (await Promise.all(jobs)).filter((x) => x !== undefined);
console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s; sockets that received pushes: ${got.filter((x) => x > 0).length}/${N}, avg ${Math.round(got.reduce((a, b) => a + b, 0) / Math.max(1, got.length))} msgs`);
console.log('endpoint            n     p50     p95     p99     max (ms)');
for (const [k, v] of [...lat.entries()].sort()) { v.sort((a, b) => a - b); console.log(`${k.padEnd(22)} ${String(v.length).padStart(6)} ${q(v, 0.5).toFixed(0).padStart(6)} ${q(v, 0.95).toFixed(0).padStart(7)} ${q(v, 0.99).toFixed(0).padStart(7)} ${v[v.length - 1].toFixed(0).padStart(7)}`); }
console.log('errors:', Object.fromEntries(errs)); process.exit(0);
