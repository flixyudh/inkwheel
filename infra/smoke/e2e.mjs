// End-to-end smoke test against a running stack (through Caddy). Usage:
//   BASE=https://localhost:8443 node infra/smoke/e2e.mjs      (add NODE_TLS_REJECT_UNAUTHORIZED=0 for a local CA)
// It plays as a new guest: boot, age check, a World Tour race to the finish, chat socket, and an
// admin sign-in when ADMIN_EMAIL/ADMIN_PASSWORD are given (add ADMIN_TOTP_SECRET once two-step sign-in is set up).
import { createHmac } from 'node:crypto';
import { Client } from '@colyseus/sdk';

const BASE = process.env.BASE ?? 'https://localhost:8443';
const ok = (c, m) => {
  if (!c) throw new Error(`FAIL: ${m}`);
  console.log(`ok - ${m}`);
};
async function j(path, opts = {}) {
  const r = await fetch(BASE + path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) } });
  const t = await r.text();
  let body = null;
  try {
    body = t ? JSON.parse(t) : null;
  } catch {
    body = t;
  }
  return { status: r.status, body, headers: r.headers };
}

const home = await fetch(BASE + '/');
ok(home.status === 200 && (await home.text()).includes('Inkwheel'), 'game page loads');
const tr = await j('/tracks/w01t1.json');
ok(tr.status === 200 && tr.body.id === 'w01t1', 'track data served');
const legal = await fetch(BASE + '/v1/legal/privacy?lang=id');
ok(legal.status === 200 && (await legal.text()).includes('Kebijakan Privasi'), 'Indonesian privacy policy served');

const g = await j('/v1/auth/guest', { method: 'POST', body: JSON.stringify({ timeZone: 'Asia/Jakarta' }) });
ok(g.status === 200 && g.body.token, 'guest account created');
const auth = { authorization: `Bearer ${g.body.token}` };
const boot = await j('/v1/boot', { headers: auth });
ok(boot.status === 200 && boot.body.regionBlocked === false, 'boot says the player can play');
const age = await j('/v1/me/age', { method: 'POST', headers: { ...auth, 'x-device-id': `smoke-${Date.now()}` }, body: JSON.stringify({ year: 1995, month: 6 }) });
ok(age.status === 200 && age.body.ageBand === 'adult', 'age check (adult)');
const me = await j('/v1/me', { headers: auth });
ok(me.status === 200 && me.body.wallet, `player loaded (${me.body.displayName})`);
const shop = await j('/v1/shop', { headers: auth });
ok(shop.status === 200 && shop.body.donation.cutPercent === 30 && shop.body.gems.goldPass === 950, 'shop: 30% cut, Gold Pass 950 gems');

// Chat socket.
await new Promise((resolve, reject) => {
  const ws = new WebSocket(BASE.replace('https', 'wss') + '/rt');
  const to = setTimeout(() => reject(new Error('FAIL: realtime hello timeout')), 10000);
  ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', d: { token: g.body.token } }));
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.t === 'hello') {
      clearTimeout(to);
      ok(true, 'chat socket signed in');
      ws.close();
      resolve();
    }
  };
  ws.onerror = () => reject(new Error('FAIL: realtime socket error'));
});

// A World Tour race, start to finish, through the race server.
const seat = await j('/game/iw/tour', { method: 'POST', headers: auth, body: JSON.stringify({ trackId: 'w01t1', starGoal: 1 }) });
ok(seat.status === 200 && seat.body.reservation, 'tour seat reserved');
const client = new Client(`${BASE}/game`);
const room = await client.consumeSeatReservation(seat.body.reservation);
ok(!!room.roomId, 'joined the race room');
let snaps = 0;
let phase = '';
room.onMessage('race.snapshot', () => snaps++);
room.onMessage('room.state', (v) => (phase = v.phase));
for (const t of ['race.wheelShape', 'race.hash', 'race.resync', 'race.wheelAck', 'race.finish', 'race.emote', 'room.chat', 'race.pong']) room.onMessage(t, () => undefined);
const results = await new Promise((resolve, reject) => {
  const to = setTimeout(() => reject(new Error(`FAIL: no results (phase ${phase}, ${snaps} snapshots)`)), 240000);
  room.onMessage('race.results', (d) => (clearTimeout(to), resolve(d)));
  // Draw a gear wheel a few seconds in, like a player would.
  setTimeout(() => {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const r = i % 2 === 0 ? 256 : 196;
      pts.push(Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r));
    }
    room.send('race.wheel', { points: pts }); // no tick: the server applies it at its current tick
  }, 9000);
});
ok(snaps > 100, `snapshots streamed (${snaps})`);
ok(results && results.me && results.entries.length === 8, `race finished: place ${results.entries.find((e) => e.slot === results.me.slot)?.place} of 8, +${results.me.rewards.coins} coins`);
await room.leave(true).catch(() => undefined);
const me2 = await j('/v1/me', { headers: auth });
ok(me2.body.wallet.coins >= me.body.wallet.coins, 'coins saved after the race');
const tour = await j('/v1/tour', { headers: auth });
const mine = results.entries.find((e) => e.slot === results.me.slot);
const row = tour.body.stars?.w01t1 ?? null;
// The test rider never draws, so it may not reach the finish; a best time is saved only for a finish.
ok(tour.status === 200 && (mine?.finishMs ? row && row.bestMs === mine.finishMs : row === null), mine?.finishMs ? `tour best time saved (${row?.bestMs} ms)` : 'tour page read; no best time for a rider who did not finish');

// Donation webhook without a valid signature is refused.
const wh = await j('/v1/webhooks/saweria', { method: 'POST', body: JSON.stringify({ type: 'donation', amount_raw: 10000 }) });
ok(wh.status === 401, 'unsigned Saweria webhook refused');

// Admin panel (optional).
if (process.env.ADMIN_EMAIL) {
  const page = await fetch(BASE + '/admin/');
  ok(page.status === 200 && (await page.text()).includes('Inkwheel admin'), 'admin panel page loads');
  const totp = (secret) => {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = '';
    for (const c of secret.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0');
    const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
    const ctr = Buffer.alloc(8);
    ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const h = createHmac('sha1', key).update(ctr).digest();
    const o = h[h.length - 1] & 15;
    return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
  };
  let cookie;
  if (process.env.ADMIN_TOTP_SECRET) {
    // An admin who already set up two-step sign-in: give the secret from the authenticator app.
    const body = { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, code: totp(process.env.ADMIN_TOTP_SECRET) };
    const login = await j('/admin/api/auth/login', { method: 'POST', headers: { 'x-admin': '1' }, body: JSON.stringify(body) });
    ok(login.status === 200, 'admin signs in with a two-step code');
    cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  } else {
    // The first sign-in of the bootstrap admin.
    const login = await j('/admin/api/auth/login', { method: 'POST', headers: { 'x-admin': '1' }, body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }) });
    ok(login.status === 200 && login.body.enrol, 'admin sign-in asks to set up two-step codes');
    const en = await j('/admin/api/auth/enrol', { method: 'POST', headers: { 'x-admin': '1' }, body: JSON.stringify({ token: login.body.enrol.token, code: totp(login.body.enrol.secret) }) });
    ok(en.status === 200 && en.body.mustChangePassword === true, 'two-step set up; password change required');
    cookie = (en.headers.get('set-cookie') ?? '').split(';')[0];
  }
  const dash = await j('/admin/api/dashboard', { headers: { cookie } });
  ok(dash.status === 200 && typeof dash.body.online === 'number', `admin dashboard (${dash.body.racesToday} races today)`);
}
console.log('all checks passed');
process.exit(0);
