import { activeConfig, isBanned, playerByAuthUser, createPlayer, rateLimit, vk, env, isRegionBlocked, sha256 } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import { ApiError, type ErrorCode } from '@inkwheel/proto';
import type { GameConfig } from '@inkwheel/config';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Auth } from './auth.js';
import { countryOf } from './geo.js';

export type RateGroup = 'auth' | 'guest' | 'read' | 'write' | 'report' | 'friendReq' | 'clanCreate' | 'nameCheck' | 'support' | 'analytics';
export const RATE: Record<RateGroup, [number, number]> = {
  auth: [10, 60_000],
  // Guests are the front door and mobile carriers put many players behind one address: a looser limit than sign-in.
  guest: [40, 60_000],
  read: [120, 60_000],
  write: [30, 60_000],
  report: [10, 3_600_000],
  friendReq: [30, 3_600_000],
  clanCreate: [3, 86_400_000],
  nameCheck: [30, 60_000],
  support: [3, 86_400_000],
  analytics: [60, 60_000],
};

export interface Ctx {
  playerId: string;
  authUserId: string;
  isAnonymous: boolean;
  cfg: GameConfig;
  cfgVersion: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    ctx?: Ctx;
  }
  interface FastifyContextConfig {
    rate?: RateGroup;
    idempotent?: boolean;
    public?: boolean;
    /** Players with a scheduled deletion may still call this route. */
    allowPendingDeletion?: boolean;
  }
}

export function headersOf(req: FastifyRequest): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) for (const x of v) h.append(k, x);
    else h.set(k, String(v));
  }
  return h;
}

export function semverLt(a: string, b: string): boolean {
  const pa = a.split('.').map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  }
  return false;
}

/** A new account whose email or sign-in id matches a permanently banned, deleted account (Privacy spec: kept 3 years as hashes). */
export async function isBanEvasion(userId: string): Promise<boolean> {
  const db = getDb();
  const u = await db.selectFrom('user').select(['email', 'isAnonymous']).where('id', '=', userId).executeTakeFirst();
  if (!u || u.isAnonymous) return false;
  const hashes = [sha256(`email:${String(u.email).toLowerCase()}`)];
  const accts = await db.selectFrom('account').select(['providerId', 'accountId']).where('userId', '=', userId).execute();
  for (const a of accts) hashes.push(sha256(`acct:${String(a.providerId)}:${String(a.accountId)}`));
  const hit = await db.selectFrom('ban_hashes').select('hash').where('hash', 'in', hashes).where('expires_at', '>', new Date()).executeTakeFirst();
  return !!hit;
}

/** Resolves the session to a player, creating the player on a first sign-in. */
export async function resolveSession(auth: Auth, req: FastifyRequest): Promise<Ctx | null> {
  const s = await auth.api.getSession({ headers: headersOf(req) });
  if (!s) return null;
  const userId = s.user.id;
  let playerId = await vk().get(`authp:${userId}`);
  if (!playerId) {
    playerId = await playerByAuthUser(userId);
    if (!playerId) {
      const { config } = await activeConfig();
      const country = (await countryOf(req)) ?? env.defaultCountry;
      if (isRegionBlocked(country, config)) throw new ApiError(451, 'REGION_BLOCKED');
      if (await isBanEvasion(userId)) throw new ApiError(403, 'BANNED');
      playerId = await createPlayer({ authUserId: userId, country, language: langOf(req), timeZone: 'Asia/Jakarta' });
    }
    await vk().set(`authp:${userId}`, playerId, 'EX', 300);
  }
  const { config, version } = await activeConfig();
  return { playerId, authUserId: userId, isAnonymous: !!(s.user as { isAnonymous?: boolean }).isAnonymous, cfg: config, cfgVersion: version };
}

export function langOf(req: FastifyRequest): string {
  const al = String(req.headers['accept-language'] ?? '').toLowerCase();
  return al.startsWith('id') ? 'id' : 'en';
}

export function ctx(req: FastifyRequest): Ctx {
  if (!req.ctx) throw new ApiError(401, 'SESSION_EXPIRED');
  return req.ctx;
}

export function fail(status: number, code: ErrorCode, message?: string, details?: Record<string, unknown>): never {
  throw new ApiError(status, code, message, details);
}

/** Wires error format, client version, session, bans, rate limits and idempotency onto every route. */
export function installHooks(app: FastifyInstance, auth: Auth): void {
  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof ApiError) {
      if (err.status === 429 && err.details?.retryAfterMs) reply.header('Retry-After', Math.ceil(Number(err.details.retryAfterMs) / 1000));
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, details: err.details ?? {} } });
    }
    const e = err as { validation?: unknown; statusCode?: number; message?: string; code?: string };
    if (e.validation) return reply.status(400).send({ error: { code: 'VALIDATION', message: e.message ?? 'invalid request', details: {} } });
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: { code: e.statusCode === 404 ? 'NOT_FOUND' : 'VALIDATION', message: e.message ?? '', details: {} } });
    req.log.error({ err }, 'unhandled error');
    return reply.status(500).send({ error: { code: 'UNKNOWN', message: 'internal error', details: {} } });
  });

  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'no such route', details: {} } }));

  // Cross-site writes: browsers always send Origin on them. A mismatch is a forged request, whatever the cookies say.
  // (Webhooks come from servers, which send no Origin, and are checked by signature instead.)
  const allowedOrigins = new Set([env.publicUrl.replace(/\/$/, ''), ...(process.env.EXTRA_ALLOWED_ORIGINS ?? '').split(',').map((x) => x.trim()).filter(Boolean)]);
  app.addHook('onRequest', async (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      const origin = req.headers.origin;
      if (typeof origin === 'string' && origin !== 'null' && !allowedOrigins.has(origin) && !req.url.startsWith('/v1/webhooks/')) fail(403, 'FORBIDDEN', 'cross-site request');
      if (origin === 'null') fail(403, 'FORBIDDEN', 'cross-site request');
    }
    const url = req.url;
    if (!url.startsWith('/v1/') || url.startsWith('/v1/auth/') || url.startsWith('/v1/webhooks/') || url.startsWith('/v1/legal/')) return;
    const v = req.headers['x-client-version'];
    if (typeof v === 'string' && v) {
      const { config } = await activeConfig();
      if (semverLt(v, config.client.minVersion)) fail(426, 'CLIENT_OUTDATED', 'update the game', { minVersion: config.client.minVersion });
    }
  });

  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    const rc = req.routeOptions.config ?? {};
    const group = rc.rate;
    if (rc.public) {
      if (group) await rateLimit(`${group}:ip:${req.ip}`, RATE[group][0], RATE[group][1]);
      // Boot works with or without a session.
      if (req.headers.authorization || req.headers.cookie) {
        try {
          req.ctx = (await resolveSession(auth, req)) ?? undefined;
        } catch (e) {
          if (!(e instanceof ApiError)) throw e;
        }
      }
      return;
    }
    const c = await resolveSession(auth, req);
    if (!c) fail(401, 'SESSION_EXPIRED');
    req.ctx = c;
    const st = await getDb().selectFrom('players').select(['status']).where('id', '=', c.playerId).executeTakeFirst();
    if (!st || st.status === 'deleted' || st.status === 'orphaned') fail(401, 'SESSION_EXPIRED');
    if (st.status === 'deletion_pending' && !rc.allowPendingDeletion) fail(403, 'FORBIDDEN', 'account deletion is scheduled');
    const ban = await isBanned(c.playerId);
    if (ban && !req.url.startsWith('/v1/sanctions') && !req.url.startsWith('/v1/appeals') && !req.url.startsWith('/v1/me/delete') && !req.url.startsWith('/v1/support') && !req.url.startsWith('/v1/me/export')) {
      fail(403, 'BANNED', 'account banned', { sanction: ban });
    }
    await rateLimit(`${group ?? (req.method === 'GET' ? 'read' : 'write')}:${c.playerId}`, ...RATE[group ?? (req.method === 'GET' ? 'read' : 'write')]);
    if (rc.idempotent) {
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(key)) fail(400, 'VALIDATION', 'Idempotency-Key header required');
      const stored = await vk().get(`idem:${c.playerId}:${key}`);
      if (stored) {
        const s = JSON.parse(stored) as { url: string; status: number; body: unknown };
        if (s.url !== `${req.method} ${req.routeOptions.url}`) fail(409, 'IDEMPOTENCY_CONFLICT');
        reply.header('Idempotent-Replay', 'true');
        return reply.status(s.status).send(s.body);
      }
      const lock = await vk().set(`idemlock:${c.playerId}:${key}`, '1', 'EX', 30, 'NX');
      if (lock !== 'OK') fail(409, 'IDEMPOTENCY_CONFLICT', 'the same request is still running');
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    // Account data must never sit in a shared cache or the browser's back-forward cache.
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', req.url.startsWith('/v1/legal/') ? 'public, max-age=300' : 'no-store');
    const rc = req.routeOptions.config ?? {};
    if (rc.idempotent && req.ctx && reply.getHeader('Idempotent-Replay') !== 'true') {
      const key = req.headers['idempotency-key'] as string | undefined;
      if (key) {
        if (reply.statusCode < 500) {
          let body: unknown = payload;
          try {
            body = typeof payload === 'string' ? JSON.parse(payload) : payload;
          } catch {
            /* keep raw */
          }
          await vk().set(`idem:${req.ctx.playerId}:${key}`, JSON.stringify({ url: `${req.method} ${req.routeOptions.url}`, status: reply.statusCode, body }), 'EX', 86400);
        }
        await vk().del(`idemlock:${req.ctx.playerId}:${key}`);
      }
    }
    return payload;
  });
}
