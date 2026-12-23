import { log, sha256, token as newToken } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { can, primaryRole, type Perm } from './roles.js';

export interface Staff {
  id: string;
  email: string;
  name: string;
  roles: string[];
  /** True while this is the only active staff account (solo rules in the Live-ops spec). */
  solo: boolean;
  sessionHash: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    staff?: Staff;
  }
  interface FastifyContextConfig {
    public?: boolean;
    perm?: Perm;
  }
}

export class AdminError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}
export function fail(status: number, code: string, message?: string): never {
  throw new AdminError(status, code, message);
}

export const SESSION_COOKIE = 'iwa_session';
export const IDLE_MS = 30 * 60_000;
export const ABSOLUTE_MS = 12 * 3600_000;

export async function createSession(staffId: string, ip: string): Promise<string> {
  const t = newToken(32);
  await getDb()
    .insertInto('staff_sessions')
    .values({ token_hash: sha256(t), staff_id: staffId, ip, expires_at: new Date(Date.now() + ABSOLUTE_MS) })
    .execute();
  return t;
}

function tokenOf(req: FastifyRequest): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  return (req.cookies as Record<string, string | undefined>)[SESSION_COOKIE] ?? null;
}

export async function staffCount(): Promise<number> {
  const r = await getDb().selectFrom('staff').select((eb) => eb.fn.countAll<number>().as('n')).where('disabled_at', 'is', null).executeTakeFirstOrThrow();
  return Number(r.n);
}

export function staffOf(req: FastifyRequest): Staff {
  if (!req.staff) fail(401, 'UNAUTHORIZED');
  return req.staff;
}

export function requirePerm(req: FastifyRequest, perm: Perm): Staff {
  const s = staffOf(req);
  if (!can(s.roles, perm)) fail(403, 'FORBIDDEN', `needs ${perm}`);
  return s;
}

/** Appends one row to the append-only audit log. */
export async function audit(
  req: FastifyRequest,
  action: string,
  target: { type?: string; id?: string | null },
  change: { before?: unknown; after?: unknown; reason?: string | null } = {},
): Promise<void> {
  const s = staffOf(req);
  await getDb()
    .insertInto('admin_audit')
    .values({
      staff_id: s.id,
      role: primaryRole(s.roles),
      action,
      target_type: target.type ?? null,
      target_id: target.id ?? null,
      before: change.before === undefined ? null : JSON.stringify(change.before),
      after: change.after === undefined ? null : JSON.stringify(change.after),
      reason: change.reason ?? null,
      ip: req.ip,
    })
    .execute();
}

/** Every sanction, grant, refund and config change needs a reason. */
/** A numeric path parameter (a version, season number or maintenance id); anything else is a 400, never a database error. */
export function intParam(x: unknown): number {
  const n = Number(x);
  if (!Number.isInteger(n) || n < 0 || n > 2_147_483_647) fail(400, 'BAD_REQUEST', 'id');
  return n;
}

export function reasonOf(body: unknown): string {
  const r = (body as { reason?: unknown } | undefined)?.reason;
  if (typeof r !== 'string' || r.trim().length < 3) fail(400, 'REASON_REQUIRED', 'a reason is required');
  return r.trim().slice(0, 1000);
}

export function installAdminHooks(app: FastifyInstance): void {
  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, req, reply: FastifyReply) => {
    if (err instanceof AdminError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    const api = err as unknown as { status?: number; code?: string };
    if (typeof api.status === 'number' && typeof api.code === 'string') return reply.status(api.status).send({ error: { code: api.code, message: err.message } });
    if (err.validation) return reply.status(400).send({ error: { code: 'BAD_REQUEST', message: err.message } });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: { code: 'BAD_REQUEST', message: err.message } });
    // Bad input that reaches Postgres (a malformed id, a missing required value) is the caller's mistake, not a server fault.
    const pg = (err as unknown as { code?: string }).code;
    if (typeof pg === 'string' && /^(22|23)/.test(pg)) {
      const dup = pg === '23505' || pg === '23503';
      return reply.status(dup ? 409 : 400).send({ error: { code: dup ? 'CONFLICT' : 'BAD_REQUEST', message: pg === '22P02' ? 'a value has the wrong format' : pg === '23502' ? 'a required value is missing' : dup ? 'conflicts with existing data' : 'a value is not allowed' } });
    }
    if ((err as { name?: string }).name === 'NoResultError' || err.message === 'no result') return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'not found' } });
    // A body with the wrong shape (a string where a list was expected) trips a TypeError in the handler.
    if (err instanceof TypeError && req.method !== 'GET') {
      log.warn({ err: err.message, url: req.url }, 'malformed request body');
      return reply.status(400).send({ error: { code: 'BAD_REQUEST', message: 'the request body has the wrong shape' } });
    }
    log.error({ err: err.message, url: req.url }, 'admin error');
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'internal error' } });
  });

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/admin/api/')) return;
    if (req.routeOptions.config?.public) return;
    // Writes need a custom header, which browsers never send cross-site without CORS (CSRF guard).
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-admin'] !== '1') fail(403, 'CSRF', 'missing x-admin header');
    const t = tokenOf(req);
    if (!t) fail(401, 'UNAUTHORIZED');
    const db = getDb();
    const h = sha256(t);
    const row = await db
      .selectFrom('staff_sessions')
      .innerJoin('staff', 'staff.id', 'staff_sessions.staff_id')
      .select(['staff.id', 'staff.email', 'staff.name', 'staff.roles', 'staff.disabled_at', 'staff.totp_secret', 'staff_sessions.last_used_at', 'staff_sessions.expires_at'])
      .where('staff_sessions.token_hash', '=', h)
      .executeTakeFirst();
    const now = Date.now();
    if (!row || row.disabled_at || !row.totp_secret || new Date(row.expires_at as Date).getTime() < now || new Date(row.last_used_at as Date).getTime() < now - IDLE_MS) {
      if (row) await db.deleteFrom('staff_sessions').where('token_hash', '=', h).execute();
      fail(401, 'SESSION_EXPIRED');
    }
    // Touching the session on every request is a write per click: once a minute is enough for a 30-minute idle limit.
    if (new Date(row.last_used_at as Date).getTime() < now - 60_000) await db.updateTable('staff_sessions').set({ last_used_at: new Date() }).where('token_hash', '=', h).execute();
    req.staff = { id: row.id as string, email: row.email as string, name: row.name as string, roles: row.roles as string[], solo: (await staffCount()) <= 1, sessionHash: h };
  });

  app.addHook('preHandler', async (req) => {
    const perm = req.routeOptions.config?.perm;
    if (perm) requirePerm(req, perm);
  });
}

/** Simple paging from ?limit&offset. */
export function paging(q: unknown): { limit: number; offset: number } {
  const o = (q ?? {}) as { limit?: string; offset?: string };
  return { limit: Math.min(200, Math.max(1, Number(o.limit ?? 50) || 50)), offset: Math.max(0, Number(o.offset ?? 0) || 0) };
}
