import { QUICK_CHAT } from '@inkwheel/catalog';
import { activeConfig, activeSanctions, capabilities, hasKind, loadGateInput, log, newValkey, playerFromSessionToken, vk } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import { dmChannel, type ChatMessageDto, type ClientToRt, type RtToClient } from '@inkwheel/proto';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

interface Conn {
  id: string;
  ws: WebSocket;
  playerId: string | null;
  channels: Set<string>;
  friends: Set<string>;
  lastSeen: number;
  /** Flood guard: messages seen in the current 5-second window. */
  winStart: number;
  winCount: number;
}

const conns = new Set<Conn>();
const byPlayer = new Map<string, Set<Conn>>();
const byChannel = new Map<string, Set<Conn>>();

function send(c: Conn, msg: RtToClient): void {
  if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(msg));
}

async function loadFriends(playerId: string): Promise<Set<string>> {
  const fr = await getDb().selectFrom('friendships').select(['a', 'b']).where((eb) => eb.or([eb('a', '=', playerId), eb('b', '=', playerId)])).execute();
  return new Set(fr.map((f) => (f.a === playerId ? f.b : f.a) as string));
}

async function setPresence(playerId: string, state: string, roomId?: string): Promise<void> {
  await vk().hset(`presence:${playerId}`, { state, roomId: roomId ?? '', updated: String(Date.now()) });
  await vk().expire(`presence:${playerId}`, 90);
  // Online count for the admin dashboard: members seen in the last 2 minutes.
  if (state === 'offline') await vk().zrem('online', playerId);
  else await vk().zadd('online', Date.now(), playerId);
  await vk().publish('rt:presence', JSON.stringify({ playerId, state, roomId }));
}

type ChatCheck = { ok: true; dmTo?: string } | { ok: false; code: string; until?: string };

/** Channel membership and chat rules (Backend spec, Chat send path). */
async function canUseChannel(playerId: string, channel: string, sending: boolean, quick: boolean): Promise<ChatCheck> {
  const { config } = await activeConfig();
  const caps = capabilities(await loadGateInput(playerId), config);
  if (!caps.online) return { ok: false, code: caps.limitedMode ? 'CONSENT_PENDING' : 'CHAT_PARENT_OFF' };
  if (config.client.switches.disabledChannels.includes(channel.split(':')[0]!)) return { ok: false, code: 'FEATURE_OFF' };
  const db = getDb();
  if (channel === 'global') {
    if (!config.client.switches.chatGlobal) return { ok: false, code: 'FEATURE_OFF' };
  } else if (channel.startsWith('region:')) {
    const p = await db.selectFrom('players').select('country').where('id', '=', playerId).executeTakeFirstOrThrow();
    if (channel !== `region:${p.country}`) return { ok: false, code: 'FORBIDDEN' };
    if (!config.client.switches.chatRegional) return { ok: false, code: 'FEATURE_OFF' };
  } else if (channel.startsWith('clan:')) {
    const m = await db.selectFrom('clan_members').select('clan_id').where('player_id', '=', playerId).executeTakeFirst();
    if (!m || channel !== `clan:${m.clan_id}`) return { ok: false, code: 'NOT_IN_CLAN' };
  } else if (channel.startsWith('dm:')) {
    const [, a, b] = channel.split(':');
    if (!a || !b || (a !== playerId && b !== playerId) || channel !== dmChannel(a, b)) return { ok: false, code: 'FORBIDDEN' };
    const other = a === playerId ? b : a;
    if (!sending) return { ok: true, dmTo: other };
    const [x, y] = a < b ? [a, b] : [b, a];
    const fr = await db.selectFrom('friendships').select('a').where('a', '=', x).where('b', '=', y).executeTakeFirst();
    if (!fr) return { ok: false, code: 'DM_NOT_ALLOWED' };
    const blk = await db.selectFrom('blocks').select('blocker').where((eb) => eb.or([eb.and([eb('blocker', '=', a), eb('blocked', '=', b)]), eb.and([eb('blocker', '=', b), eb('blocked', '=', a)])])).executeTakeFirst();
    if (blk) return { ok: false, code: 'DM_NOT_ALLOWED' };
    const st = await db.selectFrom('player_settings').select('dm_policy').where('player_id', '=', other).executeTakeFirst();
    if (st?.dm_policy === 'nobody') return { ok: false, code: 'DM_NOT_ALLOWED' };
    if (!quick && !caps.freeChatFriends) return { ok: false, code: 'CHAT_PARENT_OFF' };
    if (quick && !caps.quickChatStrangers && !caps.freeChatFriends) return { ok: false, code: 'CHAT_PARENT_OFF' };
    return { ok: true, dmTo: other };
  } else return { ok: false, code: 'NOT_FOUND' };
  if (sending) {
    // Outside friend DMs: under-16s quick-chat only; parent switches apply.
    if (!quick && !caps.freeChatStrangers) return { ok: false, code: caps.quickChatStrangers ? 'CHAT_QUICK_ONLY' : 'CHAT_PARENT_OFF' };
    if (quick && !caps.quickChatStrangers) return { ok: false, code: 'CHAT_PARENT_OFF' };
    const s = await db.selectFrom('player_settings').select(['chat_regional', 'chat_global']).where('player_id', '=', playerId).executeTakeFirst();
    if (channel === 'global' && s && !s.chat_global) return { ok: false, code: 'FEATURE_OFF' };
    if (channel.startsWith('region:') && s && !s.chat_regional) return { ok: false, code: 'FEATURE_OFF' };
  }
  return { ok: true };
}

async function onChatSend(c: Conn, d: { channel?: string; body?: string; quickId?: number; clientMsgId?: string }): Promise<void> {
  const pid = c.playerId!;
  const channel = String(d?.channel ?? '');
  const clientMsgId = typeof d?.clientMsgId === 'string' ? d.clientMsgId.slice(0, 64) : undefined;
  const err = (code: string, until?: string) => send(c, { t: 'chat.error', d: { clientMsgId, code, until } });
  const quick = typeof d?.quickId === 'number';
  if (quick && !QUICK_CHAT.some((q) => q.id === d.quickId)) return err('VALIDATION');
  const body = quick ? null : String(d?.body ?? '').trim();
  const { config } = await activeConfig();
  if (!quick && (!body || body.length > config.limits.chatMessageMax)) return err('VALIDATION');
  const mute = hasKind(await activeSanctions(pid), 'mute');
  if (mute) return err('CHAT_MUTED', mute.endsAt ?? undefined);
  const chk = await canUseChannel(pid, channel, true, quick);
  if (!chk.ok) return err(chk.code);
  // Moderator freeze: read-only or slow mode (1 per 30 s).
  const freeze = await vk().get(`chatfreeze:${channel}`);
  if (freeze === 'readonly') return err('FEATURE_OFF');
  const gap = freeze === 'slow' ? config.chat.slowModeSeconds * 1000 : config.limits.chatMinIntervalMs;
  if ((await vk().set(`chatgap:${pid}`, '1', 'PX', gap, 'NX')) !== 'OK') return err('CHAT_RATE_LIMIT');
  if (channel === 'global') {
    const k = `chatg:${pid}:${Math.floor(Date.now() / 10_000)}`;
    const n = await vk().incr(k);
    if (n === 1) await vk().expire(k, 15);
    if (n > config.limits.chatGlobalPer10s) return err('CHAT_RATE_LIMIT');
  }
  const row = await getDb()
    .insertInto('chat_messages')
    .values({ channel, sender: pid, body, quick_id: quick ? d.quickId! : null, kind: quick ? 'quick' : 'text' })
    .returning(['id', 'created_at'])
    .executeTakeFirstOrThrow();
  const me = await getDb()
    .selectFrom('players')
    .leftJoin('loadouts', 'loadouts.player_id', 'players.id')
    .leftJoin('clan_members', 'clan_members.player_id', 'players.id')
    .leftJoin('clans', 'clans.id', 'clan_members.clan_id')
    .select(['players.display_name', 'loadouts.frame', 'clans.tag'])
    .where('players.id', '=', pid)
    .executeTakeFirstOrThrow();
  const msg: ChatMessageDto = {
    id: String(row.id),
    channel,
    from: { id: pid, name: me.display_name as string, frame: (me.frame as string) ?? null, clanTag: (me.tag as string) ?? null },
    ...(quick ? { quickId: d.quickId } : { body: body! }),
    ts: new Date(row.created_at as Date).toISOString(),
  };
  if (channel === 'global' || channel.startsWith('region:')) {
    await vk().xadd(`chat:${channel}`, 'MAXLEN', '~', '100', '*', 'm', JSON.stringify(msg));
  }
  await vk().publish(`rt:chat:${channel}`, JSON.stringify({ t: 'chat.message', d: msg }));
  send(c, { t: 'chat.message', d: { ...msg, clientMsgId } });
  if (chk.dmTo) {
    await vk().hincrby(`dmunread:${chk.dmTo}`, pid, 1);
    await vk().publish(`rt:player:${chk.dmTo}`, JSON.stringify({ t: 'chat.message', d: msg }));
  }
}

async function onMessage(c: Conn, raw: string): Promise<void> {
  let m: ClientToRt | { t: 'auth'; d: { token: string } };
  try {
    m = JSON.parse(raw) as typeof m;
  } catch {
    return;
  }
  c.lastSeen = Date.now();
  if (m.t === 'auth') {
    if (c.playerId) return;
    const pid = await playerFromSessionToken(m.d?.token);
    if (!pid) {
      c.ws.close(4401, 'SESSION_EXPIRED');
      return;
    }
    c.playerId = pid;
    let set = byPlayer.get(pid);
    if (!set) byPlayer.set(pid, (set = new Set()));
    set.add(c);
    c.friends = await loadFriends(pid);
    send(c, { t: 'hello', d: { playerId: pid, serverTime: Date.now() } });
    const cur = await vk().hget(`presence:${pid}`, 'state');
    if (!cur || cur === 'offline') await setPresence(pid, 'menu');
    // Tell this player where their friends are.
    for (const f of c.friends) {
      const p = await vk().hgetall(`presence:${f}`);
      if (p.state) send(c, { t: 'presence.update', d: { playerId: f, state: p.state, roomId: p.roomId || undefined } });
    }
    return;
  }
  if (!c.playerId) return;
  switch (m.t) {
    case 'ping':
      send(c, { t: 'pong', d: { ts: Date.now() } });
      await vk().expire(`presence:${c.playerId}`, 90);
      await vk().zadd('online', Date.now(), c.playerId);
      return;
    case 'presence.set':
      if (['menu', 'queue', 'race', 'room'].includes(m.d?.state)) await setPresence(c.playerId, m.d.state, m.d.roomId);
      return;
    case 'chat.subscribe': {
      const ch = String(m.d?.channel ?? '');
      const chk = await canUseChannel(c.playerId, ch, false, false);
      if (!chk.ok) return send(c, { t: 'chat.error', d: { code: chk.code } });
      c.channels.add(ch);
      let s = byChannel.get(ch);
      if (!s) byChannel.set(ch, (s = new Set()));
      s.add(c);
      return;
    }
    case 'chat.unsubscribe': {
      const ch = String(m.d?.channel ?? '');
      c.channels.delete(ch);
      byChannel.get(ch)?.delete(c);
      return;
    }
    case 'chat.send':
      await onChatSend(c, m.d);
      return;
  }
}

function drop(c: Conn): void {
  conns.delete(c);
  for (const ch of c.channels) byChannel.get(ch)?.delete(c);
  if (c.playerId) {
    const s = byPlayer.get(c.playerId);
    s?.delete(c);
    if (s && !s.size) {
      byPlayer.delete(c.playerId);
      const pid = c.playerId;
      // Offline unless another replica still holds a socket (presence expires with the heartbeat).
      void vk()
        .hget(`presence:${pid}`, 'state')
        .then((st) => (st === 'menu' ? setPresence(pid, 'offline') : undefined));
    }
  }
}

/** Fan-out from Valkey: per player, per chat channel, presence, broadcasts and kicks. */
async function subscribe(): Promise<void> {
  const sub = newValkey();
  await sub.psubscribe('rt:player:*', 'rt:chat:*');
  await sub.subscribe('rt:broadcast', 'rt:presence', 'rt:kick');
  sub.on('pmessage', (_p, ch, msg) => {
    if (ch.startsWith('rt:player:')) {
      const pid = ch.slice('rt:player:'.length);
      const parsed = JSON.parse(msg) as RtToClient;
      for (const c of byPlayer.get(pid) ?? []) {
        // A DM the player already receives through the channel subscription is not sent twice.
        if (parsed.t === 'chat.message' && c.channels.has(parsed.d.channel)) continue;
        if (parsed.t === 'friend.update') void loadFriends(pid).then((f) => (c.friends = f));
        c.ws.send(msg);
        if (parsed.t === 'session.replaced') c.ws.close(4409, 'SESSION_REPLACED');
      }
      return;
    }
    if (ch.startsWith('rt:chat:')) {
      const channel = ch.slice('rt:chat:'.length);
      const parsed = JSON.parse(msg) as RtToClient;
      const sender = parsed.t === 'chat.message' ? parsed.d.from.id : null;
      for (const c of byChannel.get(channel) ?? []) {
        if (sender && c.playerId === sender) continue;
        if (sender && c.playerId) {
          // Blocks and mutes hide the sender's messages.
          void Promise.all([vk().sismember(`blocks:${c.playerId}`, sender), vk().sismember(`mutes:${c.playerId}`, sender)]).then(([b, mu]) => {
            if (!b && !mu) c.ws.send(msg);
          });
        } else c.ws.send(msg);
      }
    }
  });
  sub.on('message', (ch, msg) => {
    if (ch === 'rt:broadcast') {
      for (const c of conns) if (c.playerId) c.ws.send(msg);
    } else if (ch === 'rt:presence') {
      const p = JSON.parse(msg) as { playerId: string; state: string; roomId?: string };
      // Only friends see a player's presence.
      for (const c of conns) if (c.friends.has(p.playerId)) send(c, { t: 'presence.update', d: p });
    } else if (ch === 'rt:kick') {
      const { playerId } = JSON.parse(msg) as { playerId: string };
      for (const c of byPlayer.get(playerId) ?? []) c.ws.close(4403, 'BANNED');
    }
  });
}

export async function startRealtime(port: number): Promise<{ server: Server; port: number; stop: () => Promise<void> }> {
  await subscribe();
  const server = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, sockets: conns.size }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const wss = new WebSocketServer({ server, maxPayload: 8 * 1024 });
  wss.on('connection', (ws) => {
    const c: Conn = { id: randomUUID(), ws, playerId: null, channels: new Set(), friends: new Set(), lastSeen: Date.now(), winStart: Date.now(), winCount: 0 };
    conns.add(c);
    const authTimer = setTimeout(() => {
      if (!c.playerId) ws.close(4401, 'SESSION_EXPIRED');
    }, 5000);
    ws.on('message', (data) => {
      const now = Date.now();
      if (now - c.winStart > 5000) (c.winStart = now, c.winCount = 0);
      // Real clients send a heartbeat every 25 s plus chat (itself rate limited): 60 per 5 s is a flood.
      if (++c.winCount > 60) return void ws.close(4429, 'RATE_LIMITED');
      void onMessage(c, data.toString()).catch((err) => log.warn({ err }, 'realtime message failed'));
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      drop(c);
    });
    ws.on('error', () => drop(c));
  });
  // Sockets without a heartbeat for 90 s are closed.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const c of conns) if (now - c.lastSeen > 90_000) c.ws.terminate();
  }, 15_000);
  await new Promise<void>((r) => server.listen(port, r));
  const addr = server.address();
  return {
    server,
    port: typeof addr === 'object' && addr ? addr.port : port,
    stop: async () => {
      clearInterval(sweep);
      for (const c of conns) c.ws.terminate();
      await new Promise<void>((r) => wss.close(() => r()));
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
