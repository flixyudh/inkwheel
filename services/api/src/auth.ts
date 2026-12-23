import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { anonymous, bearer } from 'better-auth/plugins';
import { SYSTEM_STAFF_ID, enqueue, env, issueSanction, log, toPlayer, vk } from '@inkwheel/core';
import { ageBandFor } from '@inkwheel/proto';
import { getDb, getPool } from '@inkwheel/db';
import { isBanEvasion } from './http.js';

const DAY = 86400;

function providers() {
  const out: Record<string, { clientId: string; clientSecret: string }> = {};
  if (env.google.id && env.google.secret) out.google = { clientId: env.google.id, clientSecret: env.google.secret };
  if (env.apple.id && env.apple.secret) out.apple = { clientId: env.apple.id, clientSecret: env.apple.secret };
  if (env.discord.id && env.discord.secret) out.discord = { clientId: env.discord.id, clientSecret: env.discord.secret };
  return out;
}

function langFrom(request?: Request): string {
  return String(request?.headers.get('accept-language') ?? '').toLowerCase().startsWith('id') ? 'id' : 'en';
}

export function enabledProviders(): string[] {
  return Object.keys(providers());
}

/**
 * Better Auth with guests (anonymous plugin), Google/Apple/Discord sign-in and bearer tokens.
 * Game data lives on players; linking only re-points players.auth_user_id (Backend spec, Identity).
 */
export function createAuth() {
  return betterAuth({
    appName: 'Inkwheel',
    baseURL: env.publicUrl,
    basePath: '/v1/auth',
    secret: env.authSecret,
    database: getPool(),
    trustedOrigins: [env.publicUrl],
    // Email and password: 13 and older (checked on sign-up), the address must be confirmed before the first sign-in.
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 3600,
      sendResetPassword: async ({ user, url }, request) => {
        await enqueue('email', 'send', { to: user.email, template: 'reset_password', language: langFrom(request), data: { link: url } }, { removeOnComplete: true, removeOnFail: true });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      expiresIn: 3600,
      sendVerificationEmail: async ({ user, url }, request) => {
        await enqueue('email', 'send', { to: user.email, template: 'verify_email', language: langFrom(request), data: { link: url } }, { removeOnComplete: true, removeOnFail: true });
      },
    },
    rateLimit: { enabled: true, window: 60, max: 30, customRules: { '/sign-in/email': { window: 60, max: 8 }, '/sign-up/email': { window: 3600, max: 10 }, '/request-password-reset': { window: 3600, max: 5 }, '/send-verification-email': { window: 3600, max: 5 } } },
    socialProviders: providers(),
    session: { expiresIn: 60 * DAY, updateAge: DAY },
    account: { accountLinking: { enabled: true, allowDifferentEmails: true } },
    advanced: { cookiePrefix: 'iw', useSecureCookies: env.publicUrl.startsWith('https://') },
    hooks: {
      before: createAuthMiddleware(async (c) => {
        if (c.path !== '/sign-up/email') return;
        const b = (c.body ?? {}) as { birthYear?: unknown; birthMonth?: unknown };
        const year = Number(b.birthYear);
        const month = Number(b.birthMonth);
        if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || year < 1900) throw new APIError('BAD_REQUEST', { message: 'BIRTHDATE_REQUIRED' });
        const now = new Date();
        if (ageBandFor(year, month, now) === 'under13') throw new APIError('FORBIDDEN', { message: 'AGE_TOO_YOUNG' });
        // A device that already told us a different (younger) age keeps that answer for 24 hours.
        const dev = String(c.headers?.get('x-device-id') ?? '').slice(0, 64);
        const prior = dev ? await vk().get(`agedev:${dev}`) : null;
        if (prior) {
          const [py, pm] = prior.split('-').map(Number);
          if (py && pm && ageBandFor(py, pm, now) === 'under13') throw new APIError('FORBIDDEN', { message: 'AGE_TOO_YOUNG' });
        }
      }),
    },
    plugins: [
      bearer(),
      anonymous({
        emailDomainName: 'guest.inkwheel.invalid',
        async onLinkAccount({ anonymousUser, newUser }) {
          const db = getDb();
          // Linking a guest to an account that matches a permanently banned, deleted account.
          if (await isBanEvasion(newUser.user.id)) {
            const guest = await db.selectFrom('players').select('id').where('auth_user_id', '=', anonymousUser.user.id).executeTakeFirst();
            if (guest) await issueSanction({ playerId: guest.id as string, kind: 'perm_ban', reason: 'ban_evasion', issuedBy: SYSTEM_STAFF_ID });
            return;
          }
          await db.transaction().execute(async (tx) => {
            const guest = await tx.selectFrom('players').select('id').where('auth_user_id', '=', anonymousUser.user.id).executeTakeFirst();
            const existing = await tx.selectFrom('players').select('id').where('auth_user_id', '=', newUser.user.id).executeTakeFirst();
            if (!guest) return;
            if (existing) {
              // Same person on a second device: keep the signed-in player, park the guest for 30 days.
              await tx.updateTable('players').set({ status: 'orphaned', auth_user_id: null, deletion_scheduled_at: new Date(Date.now() + 30 * 86400000) }).where('id', '=', guest.id).execute();
              log.info({ guest: guest.id, kept: existing.id }, 'guest orphaned on sign-in');
            } else {
              await tx.updateTable('players').set({ auth_user_id: newUser.user.id }).where('id', '=', guest.id).execute();
            }
          });
          await vk().del(`authp:${anonymousUser.user.id}`, `authp:${newUser.user.id}`);
        },
      }),
    ],
    databaseHooks: {
      session: {
        create: {
          // One active game session per account: older sessions end with session.replaced.
          after: async (session) => {
            const db = getDb();
            const old = await db.selectFrom('session').select(['id']).where('userId', '=', session.userId).where('id', '!=', session.id).execute();
            if (!old.length) return;
            await db.deleteFrom('session').where('userId', '=', session.userId).where('id', '!=', session.id).execute();
            const p = await db.selectFrom('players').select('id').where('auth_user_id', '=', session.userId).executeTakeFirst();
            if (p) await toPlayer(p.id as string, { t: 'session.replaced' });
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
