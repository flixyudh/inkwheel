import { enqueue, env, log, sha256, token, vk } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import type { FastifyInstance } from 'fastify';
import { ABSOLUTE_MS, SESSION_COOKIE, audit, createSession, fail, requirePerm, staffOf } from '../http.js';
import { ROLES } from '../roles.js';
import { hashPassword, newTotpSecret, otpauthUrl, passwordProblem, verifyPassword, verifyTotp } from '../security.js';

const MAX_FAILS = 10;
const LOCK_MS = 15 * 60_000;

function cookieOpts() {
  const secure = env.publicUrl.startsWith('https://');
  return { path: '/admin', httpOnly: true, sameSite: 'strict' as const, secure, maxAge: ABSOLUTE_MS / 1000 };
}

/** Creates the Owner from ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD when there is no staff yet. */
export async function bootstrapOwner(): Promise<boolean> {
  const db = getDb();
  const any = await db.selectFrom('staff').select('id').limit(1).executeTakeFirst();
  if (any) return false;
  const email = env.bootstrapOwnerEmail.trim().toLowerCase();
  const pw = env.bootstrapOwnerPassword;
  if (!email || !pw) {
    log.warn('no staff accounts yet: set ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD to create the Owner');
    return false;
  }
  const bad = passwordProblem(pw);
  if (bad) throw new Error(`ADMIN_BOOTSTRAP_PASSWORD ${bad}`);
  await db.insertInto('staff').values({ email, name: 'Owner', roles: ['owner'], password_hash: hashPassword(pw), must_change_password: true }).execute();
  log.info('owner account created from bootstrap settings; two-factor setup is required at first sign-in');
  return true;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const db = getDb();

  app.post('/admin/api/auth/login', { config: { public: true } }, async (req, reply) => {
    const b = (req.body ?? {}) as { email?: string; password?: string; code?: string };
    const email = String(b.email ?? '').trim().toLowerCase();
    const ipKey = `adminlogin:${req.ip}`;
    const n = await vk().incr(ipKey);
    if (n === 1) await vk().pexpire(ipKey, LOCK_MS);
    if (n > 30) fail(429, 'RATE_LIMITED', 'too many sign-in attempts; try again later');
    const s = await db.selectFrom('staff').selectAll().where('email', '=', email).executeTakeFirst();
    const okPw = !!s && verifyPassword(String(b.password ?? ''), s.password_hash as string);
    if (!s || s.disabled_at) fail(401, 'BAD_CREDENTIALS', 'wrong email or password');
    if (s.locked_until && new Date(s.locked_until as Date) > new Date()) fail(423, 'LOCKED', 'account locked for 15 minutes after repeated failures');
    if (!okPw) {
      const fails = Number(s.failed_logins) + 1;
      await db.updateTable('staff').set({ failed_logins: fails >= MAX_FAILS ? 0 : fails, locked_until: fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MS) : null }).where('id', '=', s.id).execute();
      fail(401, 'BAD_CREDENTIALS', 'wrong email or password');
    }
    if (!s.totp_secret) {
      // First sign-in: set up the authenticator app before any session exists.
      const secret = newTotpSecret();
      const t = token(24);
      await vk().set(`adminenrol:${sha256(t)}`, JSON.stringify({ staffId: s.id, secret }), 'EX', 600);
      return { enrol: { token: t, secret, otpauthUrl: otpauthUrl(secret, email) } };
    }
    if (!b.code) return { needCode: true };
    if (!verifyTotp(s.totp_secret as string, String(b.code))) {
      await db.updateTable('staff').set({ failed_logins: Number(s.failed_logins) + 1 }).where('id', '=', s.id).execute();
      fail(401, 'BAD_CODE', 'wrong code');
    }
    await db.updateTable('staff').set({ failed_logins: 0, locked_until: null }).where('id', '=', s.id).execute();
    const t = await createSession(s.id as string, req.ip);
    reply.setCookie(SESSION_COOKIE, t, cookieOpts());
    await db.insertInto('admin_audit').values({ staff_id: s.id, role: (s.roles as string[])[0] ?? 'staff', action: 'auth.login', ip: req.ip }).execute();
    return { ok: true, token: t, mustChangePassword: !!s.must_change_password };
  });

  app.post('/admin/api/auth/enrol', { config: { public: true } }, async (req, reply) => {
    const b = (req.body ?? {}) as { token?: string; code?: string };
    const key = `adminenrol:${sha256(String(b.token ?? ''))}`;
    const raw = await vk().get(key);
    if (!raw) fail(400, 'ENROL_EXPIRED', 'start again from sign-in');
    const { staffId, secret } = JSON.parse(raw) as { staffId: string; secret: string };
    if (!verifyTotp(secret, String(b.code ?? ''))) fail(401, 'BAD_CODE', 'wrong code');
    await db.updateTable('staff').set({ totp_secret: secret, failed_logins: 0 }).where('id', '=', staffId).execute();
    await vk().del(key);
    const s = await db.selectFrom('staff').select(['roles', 'must_change_password']).where('id', '=', staffId).executeTakeFirstOrThrow();
    const t = await createSession(staffId, req.ip);
    reply.setCookie(SESSION_COOKIE, t, cookieOpts());
    await db.insertInto('admin_audit').values({ staff_id: staffId, role: (s.roles as string[])[0] ?? 'staff', action: 'auth.enrol_2fa', ip: req.ip }).execute();
    return { ok: true, token: t, mustChangePassword: !!s.must_change_password };
  });

  app.post('/admin/api/auth/logout', async (req, reply) => {
    const s = staffOf(req);
    await db.deleteFrom('staff_sessions').where('token_hash', '=', s.sessionHash).execute();
    reply.clearCookie(SESSION_COOKIE, { path: '/admin' });
    return { ok: true };
  });

  app.get('/admin/api/auth/me', async (req) => {
    const s = staffOf(req);
    const row = await db.selectFrom('staff').select(['must_change_password']).where('id', '=', s.id).executeTakeFirstOrThrow();
    return { id: s.id, email: s.email, name: s.name, roles: s.roles, solo: s.solo, mustChangePassword: !!row.must_change_password };
  });

  app.post('/admin/api/auth/password', async (req) => {
    const s = staffOf(req);
    const b = (req.body ?? {}) as { current?: string; next?: string };
    const row = await db.selectFrom('staff').select('password_hash').where('id', '=', s.id).executeTakeFirstOrThrow();
    if (!verifyPassword(String(b.current ?? ''), row.password_hash as string)) fail(401, 'BAD_CREDENTIALS', 'current password is wrong');
    const bad = passwordProblem(String(b.next ?? ''));
    if (bad) fail(400, 'WEAK_PASSWORD', `password needs ${bad}`);
    await db.updateTable('staff').set({ password_hash: hashPassword(String(b.next)), must_change_password: false }).where('id', '=', s.id).execute();
    await db.deleteFrom('staff_sessions').where('staff_id', '=', s.id).where('token_hash', '!=', s.sessionHash).execute();
    await audit(req, 'auth.password_changed', { type: 'staff', id: s.id });
    return { ok: true };
  });

  // Staff management (Owner only).
  app.get('/admin/api/staff', { config: { perm: 'staff' } }, async () =>
    db.selectFrom('staff').select(['id', 'email', 'name', 'roles', 'created_at', 'disabled_at', 'totp_secret']).orderBy('created_at').execute().then((rows) => rows.map(({ totp_secret, ...r }) => ({ ...r, twoFactor: !!totp_secret }))),
  );

  app.post('/admin/api/staff', { config: { perm: 'staff' } }, async (req) => {
    const b = (req.body ?? {}) as { email?: string; name?: string; roles?: string[]; tempPassword?: string };
    const email = String(b.email ?? '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'BAD_REQUEST', 'email');
    const roles = (b.roles ?? []).filter((r) => (ROLES as readonly string[]).includes(r) && r !== 'owner');
    if (!roles.length) fail(400, 'BAD_REQUEST', 'pick at least one role (owner cannot be given)');
    const bad = passwordProblem(String(b.tempPassword ?? ''));
    if (bad) fail(400, 'WEAK_PASSWORD', `temporary password needs ${bad}`);
    const row = await db
      .insertInto('staff')
      .values({ email, name: String(b.name ?? email).slice(0, 80), roles, password_hash: hashPassword(String(b.tempPassword)), must_change_password: true })
      .returning('id')
      .executeTakeFirstOrThrow();
    await audit(req, 'staff.create', { type: 'staff', id: row.id as string }, { after: { email, roles } });
    await enqueue('email', 'send', { to: email, template: 'staff_invite', language: 'en', data: { link: `${env.publicUrl}/admin/` } });
    return { id: row.id };
  });

  app.patch('/admin/api/staff/:id', { config: { perm: 'staff' } }, async (req) => {
    const { id } = req.params as { id: string };
    const me = staffOf(req);
    const b = (req.body ?? {}) as { roles?: string[]; disabled?: boolean; resetTwoFactor?: boolean; name?: string };
    const before = await db.selectFrom('staff').select(['roles', 'disabled_at', 'name']).where('id', '=', id).executeTakeFirst();
    if (!before) fail(404, 'NOT_FOUND');
    if ((before.roles as string[]).includes('owner') && id !== me.id) fail(403, 'FORBIDDEN', 'the Owner account cannot be changed by others');
    const set: Record<string, unknown> = {};
    if (b.name) set.name = b.name.slice(0, 80);
    if (b.roles) {
      if (id === me.id) fail(400, 'BAD_REQUEST', 'you cannot change your own roles');
      set.roles = b.roles.filter((r) => (ROLES as readonly string[]).includes(r) && r !== 'owner');
    }
    if (b.disabled !== undefined) {
      if (id === me.id) fail(400, 'BAD_REQUEST', 'you cannot disable yourself');
      set.disabled_at = b.disabled ? new Date() : null;
    }
    if (b.resetTwoFactor) set.totp_secret = null;
    if (Object.keys(set).length) await db.updateTable('staff').set(set).where('id', '=', id).execute();
    if (b.disabled || b.resetTwoFactor || b.roles) await db.deleteFrom('staff_sessions').where('staff_id', '=', id).execute();
    await audit(req, 'staff.update', { type: 'staff', id }, { before, after: set });
    return { ok: true };
  });

  // Incident runbook (data breach suspected): revoke every staff session at once.
  app.post('/admin/api/staff/revoke-all-sessions', { config: { perm: 'staff' } }, async (req) => {
    const s = requirePerm(req, 'staff');
    const r = await db.deleteFrom('staff_sessions').where('token_hash', '!=', s.sessionHash).executeTakeFirst();
    await audit(req, 'staff.revoke_all_sessions', {}, { after: { revoked: Number(r.numDeletedRows) } });
    return { revoked: Number(r.numDeletedRows) };
  });
}
