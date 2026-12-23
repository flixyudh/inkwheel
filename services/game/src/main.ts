import { Server, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { RedisDriver } from '@colyseus/redis-driver';
import { RedisPresence } from '@colyseus/redis-presence';
import { checkProduction, closeValkey, env, log, playerFromSessionToken, reloadConfig, vkSub, watchConfig } from '@inkwheel/core';
import { closeDb } from '@inkwheel/db';
import { ApiError } from '@inkwheel/proto';
import { initRapier } from '@inkwheel/sim';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { RaceRoom } from './RaceRoom.js';
import { createFriendsRoom, joinByCode, partyTicket, queue, rejoin, tour } from './matchmaking.js';

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > 16 * 1024) throw new ApiError(413, 'VALIDATION');
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new ApiError(400, 'VALIDATION');
  }
}

/** Matchmaking endpoints in front of Colyseus: every seat comes with a signed ticket. */
async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://x');
  if (!url.pathname.startsWith('/iw/')) {
    if (url.pathname === '/healthz') {
      send(res, 200, { ok: true });
      return true;
    }
    return false;
  }
  try {
    if (req.method !== 'POST') throw new ApiError(405, 'VALIDATION');
    const auth = String(req.headers.authorization ?? '');
    const playerId = await playerFromSessionToken(auth.startsWith('Bearer ') ? auth.slice(7) : undefined);
    if (!playerId) throw new ApiError(401, 'SESSION_EXPIRED');
    const b = await readJson(req);
    switch (url.pathname) {
      case '/iw/queue': {
        const mode = b.mode;
        if (mode !== 'quick' && mode !== 'ranked' && mode !== 'event') throw new ApiError(400, 'VALIDATION');
        const t = await queue(playerId, mode, Number(b.waitedMs ?? 0), typeof b.eventId === 'string' ? b.eventId : undefined);
        send(res, 200, t[0] ?? t.find(Boolean));
        return true;
      }
      case '/iw/party-ticket':
        send(res, 200, await partyTicket(playerId));
        return true;
      case '/iw/tour': {
        const goal = Number(b.starGoal ?? 1);
        send(res, 200, await tour(playerId, String(b.trackId ?? ''), goal >= 3 ? 3 : goal >= 2 ? 2 : 1));
        return true;
      }
      case '/iw/friends/create':
        send(res, 200, await createFriendsRoom(playerId, !!b.clanNight));
        return true;
      case '/iw/friends/join':
        send(res, 200, await joinByCode(playerId, String(b.code ?? '').slice(0, 8)));
        return true;
      case '/iw/rejoin':
        send(res, 200, await rejoin(playerId));
        return true;
    }
    throw new ApiError(404, 'NOT_FOUND');
  } catch (err) {
    if (err instanceof ApiError) send(res, err.status, { error: { code: err.code, message: err.message, details: err.details ?? {} } });
    else {
      log.error({ err }, 'game http error');
      send(res, 500, { error: { code: 'UNKNOWN', message: 'internal error', details: {} } });
    }
    return true;
  }
}

export async function startGame(port = env.port): Promise<{ stop: () => Promise<void>; port: number }> {
  checkProduction('game');
  await initRapier();
  await reloadConfig();
  watchConfig();
  const http = createServer();
  // Our routes run first; Colyseus's own routes stay reachable only for seat reservations
  // (joins without our signed ticket are refused in RaceRoom.onAuth).
  const gameServer = new Server({
    transport: new WebSocketTransport({ server: http, maxPayload: 8 * 1024, pingInterval: Number(process.env.GAME_PING_MS ?? 5000), pingMaxRetries: Number(process.env.GAME_PING_RETRIES ?? 4) }),
    presence: new RedisPresence(env.valkeyUrl),
    driver: new RedisDriver(env.valkeyUrl),
    gracefullyShutdown: true,
    // With more than one game process, each tells clients the path that reaches it (Caddy sends /game/<shard>/ to that process).
    ...(process.env.GAME_PUBLIC_ADDRESS ? { publicAddress: process.env.GAME_PUBLIC_ADDRESS } : {}),
  });
  gameServer.define('race', RaceRoom);
  // Bans end running seats in any process.
  const sub = vkSub();
  await sub.subscribe('rt:kick');
  sub.on('message', (ch, msg) => {
    if (ch !== 'rt:kick') return;
    const { playerId, reason } = JSON.parse(msg) as { playerId: string; reason: string };
    void (async () => {
      const raw = await (await import('@inkwheel/core')).vk().get(`activerace:${playerId}`);
      if (!raw) return;
      const { roomId } = JSON.parse(raw) as { roomId: string };
      await matchMaker.remoteRoomCall(roomId, 'kickPlayer' as never, [playerId, reason]).catch(() => undefined);
    })();
  });
  // Event-loop lag is the first thing to degrade under load: report it so capacity problems show up in the logs.
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();
  const lagTimer = setInterval(() => {
    const p99 = lag.percentile(99) / 1e6;
    const max = lag.max / 1e6;
    const rooms = matchMaker.stats.local.roomCount;
    if (max > 250 || p99 > 100) log.warn({ p99: Math.round(p99), max: Math.round(max), rooms, ccu: matchMaker.stats.local.ccu }, 'game event loop is lagging');
    else if (rooms > 0) log.debug({ p99: Math.round(p99), max: Math.round(max), rooms, ccu: matchMaker.stats.local.ccu }, 'game load');
    lag.reset();
  }, 10_000);
  lagTimer.unref();
  await gameServer.listen(port);
  // Our dispatcher owns HTTP: /iw/* matchmaking and /healthz. Colyseus's public /matchmake
  // routes are closed, so every seat goes through our matchmaker and its signed ticket.
  const theirs = http.listeners('request') as ((req: IncomingMessage, res: ServerResponse) => void)[];
  http.removeAllListeners('request');
  http.on('request', (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path.startsWith('/iw/') || path === '/healthz') {
      void handle(req, res);
      return;
    }
    if (path.startsWith('/matchmake')) {
      send(res, 404, { error: { code: 'NOT_FOUND', message: '', details: {} } });
      return;
    }
    for (const l of theirs) l.call(http, req, res);
  });
  const addr = http.address();
  const bound = typeof addr === 'object' && addr ? addr.port : port;
  log.info({ port: bound }, 'game listening');
  return {
    port: bound,
    stop: async () => {
      await sub.unsubscribe().catch(() => undefined);
      await gameServer.gracefullyShutdown(false).catch(() => undefined);
    },
  };
}

