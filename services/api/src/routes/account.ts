import {
  recordPrivacyRequest,
  activeConfig,
  activeSanctions,
  buildMe,
  capabilities,
  checkDisplayName,
  createPlayer,
  enqueue,
  env,
  getSettings,
  isBanned,
  isRegionBlocked,
  kwsConfigured,
  loadGateInput,
  log,
  nameCheckRateOk,
  applyEconomy,
  currentMaintenance,
  maintenanceAllowed,
  sendParentVerification,
  sendInbox,
  sha256,
  toPlayer,
  token,
  touchSession,
  verifyKwsSignature,
  vk,
  type KwsParentVerified,
} from '@inkwheel/core';
import { publicConfig } from '@inkwheel/config';
import { leaveClan } from './social.js';
import { getDb, sql } from '@inkwheel/db';
import { AgeBody, ApiError, ConsentRequestBody, CountryBody, DeleteBody, NameBody, SettingsPatch, ageBandFor, type BootResponse } from '@inkwheel/proto';
import { Type as T } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { readFile } from 'node:fs/promises';
import { enabledProviders, type Auth } from '../auth.js';
import { countryOf } from '../geo.js';
import { ctx, fail, headersOf, langOf } from '../http.js';

const PERMISSION_KEYS = ['online', 'chatFriends', 'quickChat', 'purchases', 'push', 'email'] as const;

export async function accountRoutes(app: FastifyInstance, auth: Auth): Promise<void> {
  app.get('/v1/boot', { config: { public: true, rate: 'read' } }, async (req): Promise<BootResponse> => {
    const { config, version } = await activeConfig();
    const country = req.ctx ? null : await countryOf(req);
    const m0 = await currentMaintenance();
    const m = m0 && req.ctx && (await maintenanceAllowed(req.ctx.playerId)) ? null : m0;
    let sanctions: BootResponse['sanctions'] = [];
    let banned: BootResponse['banned'] = null;
    let activeRace: BootResponse['activeRace'] = null;
    let deletionScheduledAt: string | null = null;
    let consentDeclined = false;
    let playerCountry = country;
    if (req.ctx) {
      const pid = req.ctx.playerId;
      sanctions = await activeSanctions(pid);
      banned = await isBanned(pid);
      const ar = await vk().get(`activerace:${pid}`);
      if (ar) activeRace = JSON.parse(ar) as { raceId: string; roomId: string };
      const p = await getDb().selectFrom('players').select(['deletion_scheduled_at', 'consent_status', 'country']).where('id', '=', pid).executeTakeFirst();
      deletionScheduledAt = p?.deletion_scheduled_at ? new Date(p.deletion_scheduled_at as Date).toISOString() : null;
      consentDeclined = p?.consent_status === 'denied' || p?.consent_status === 'revoked';
      playerCountry = (p?.country as string) ?? country;
      await touchSession(pid);
    }
    return {
      minClientVersion: config.client.minVersion,
      serverTime: new Date().toISOString(),
      maintenance: m ? { active: m.active, startsAt: m.startsAt, endsAt: m.endsAt, message: m.message } : null,
      regionBlocked: isRegionBlocked(country ?? playerCountry, config),
      country: playerCountry,
      sanctions,
      banned,
      consentDeclined,
      flags: config.client.flags,
      configVersion: version,
      activeRace,
      deletionScheduledAt,
      vapidPublicKey: env.push.vapidPublic || null,
      adsClient: env.adsenseClient || null,
      authProviders: enabledProviders(),
      banner: await vk().get('incident:banner').then((b) => (b ? (JSON.parse(b) as Record<string, string>) : null)),
    };
  });

  app.post('/v1/auth/guest', { config: { public: true, rate: 'guest' } }, async (req, reply) => {
    const { config } = await activeConfig();
    const country = (await countryOf(req)) ?? env.defaultCountry;
    if (isRegionBlocked(country, config)) fail(451, 'REGION_BLOCKED');
    const m = await currentMaintenance();
    if (m?.active) fail(503, 'MAINTENANCE');
    const res = await auth.api.signInAnonymous({ headers: headersOf(req), returnHeaders: true });
    const body = res.response as { token: string; user: { id: string } };
    const tz = typeof req.headers['x-time-zone'] === 'string' && req.headers['x-time-zone'].length < 64 ? req.headers['x-time-zone'] : 'Asia/Jakarta';
    const playerId = await createPlayer({ authUserId: body.user.id, country, language: langOf(req), timeZone: validTz(tz) });
    for (const c of res.headers.getSetCookie?.() ?? []) reply.header('set-cookie', c);
    return { token: body.token, playerId };
  });

  /**
   * After a social sign-in the browser holds only the session cookie; the game client asks for the
   * session token here (same origin, cookie required) to open the race and chat sockets.
   */
  app.get('/v1/session/token', { config: { allowPendingDeletion: true } }, async (req) => {
    const s = await auth.api.getSession({ headers: headersOf(req) });
    if (!s) fail(401, 'SESSION_EXPIRED');
    return { token: s.session.token, playerId: ctx(req).playerId };
  });

  app.get('/v1/me', { config: { allowPendingDeletion: true } }, async (req) => {
    const c = ctx(req);
    return buildMe(c.playerId, c.cfg);
  });

  app.patch('/v1/me/settings', { schema: { body: SettingsPatch } }, async (req) => {
    const c = ctx(req);
    const b = req.body as SettingsPatch;
    const db = getDb();
    const gate = capabilities(await loadGateInput(c.playerId), c.cfg);
    const set: Record<string, unknown> = {};
    if (b.chatRegional !== undefined) set.chat_regional = b.chatRegional;
    if (b.chatGlobal !== undefined) set.chat_global = b.chatGlobal;
    if (b.dmPolicy !== undefined) set.dm_policy = b.dmPolicy;
    if (b.pushKinds !== undefined) set.push_kinds = b.pushKinds;
    if (b.emailOptins !== undefined) {
      if (b.emailOptins.includes('marketing') && !gate.marketingEmail) fail(403, 'FORBIDDEN', 'marketing email is not available for this account');
      if (b.emailOptins.length && !gate.email) fail(403, 'CONSENT_PENDING');
      set.email_optins = b.emailOptins;
    }
    if (b.quietStart !== undefined) set.quiet_start = b.quietStart;
    if (b.quietEnd !== undefined) set.quiet_end = b.quietEnd;
    if (b.adsPersonalised !== undefined) set.ads_personalised = b.adsPersonalised && gate.personalisedAds;
    if (b.analyticsOptOut !== undefined) set.analytics_opt_out = b.analyticsOptOut;
    if (b.privacyChoice) {
      set.privacy_choice_at = new Date();
      set.privacy_text_version = b.privacyChoice.textVersion;
      set.analytics_opt_out = !b.privacyChoice.analytics;
      set.ads_personalised = b.privacyChoice.personalisedAds && gate.personalisedAds;
    }
    if (req.headers['sec-gpc'] === '1') {
      set.gpc = true;
      set.ads_personalised = false;
    }
    if (b.client !== undefined) {
      if (JSON.stringify(b.client).length > 4000) fail(400, 'VALIDATION', 'client settings too large');
      set.client = JSON.stringify(b.client);
    }
    if (Object.keys(set).length) await db.updateTable('player_settings').set(set).where('player_id', '=', c.playerId).execute();
    const pset: Record<string, unknown> = {};
    if (b.language) pset.language = b.language;
    if (b.timeZone) pset.time_zone = validTz(b.timeZone);
    if (b.tutorialDone !== undefined) pset.tutorial_done = b.tutorialDone;
    if (Object.keys(pset).length) await db.updateTable('players').set(pset).where('id', '=', c.playerId).execute();
    return getSettings(c.playerId);
  });

  app.get('/v1/names/check', { config: { rate: 'nameCheck' }, schema: { querystring: T.Object({ name: T.String({ maxLength: 32 }) }) } }, async (req) => {
    const c = ctx(req);
    if (!(await nameCheckRateOk(c.playerId))) fail(429, 'RATE_LIMITED');
    const r = await checkDisplayName((req.query as { name: string }).name, c.playerId);
    return r.ok ? { ok: true } : { ok: false, code: r.code };
  });

  app.post('/v1/me/name', { config: { idempotent: true }, schema: { body: NameBody } }, async (req) => {
    const c = ctx(req);
    const name = (req.body as { name: string }).name.trim();
    const r = await checkDisplayName(name, c.playerId);
    if (!r.ok) fail(r.code === 'NAME_TAKEN' ? 409 : 400, r.code);
    const db = getDb();
    const p = await db.selectFrom('players').select(['name_changes', 'display_name']).where('id', '=', c.playerId).executeTakeFirstOrThrow();
    if (p.display_name === name) return { displayName: name };
    const paid = Number(p.name_changes) >= 1;
    await db.transaction().execute(async (tx) => {
      if (paid) {
        await applyEconomy({ playerId: c.playerId, idempotencyKey: `name:${c.playerId}:${req.headers['idempotency-key']}`, reason: 'name_change', currency: { gems: -c.cfg.economy.nameChangeGems } }, c.cfg, tx);
      }
      try {
        await tx.updateTable('players').set({ display_name: name, name_lower: name.toLowerCase(), name_changes: sql`name_changes + 1` }).where('id', '=', c.playerId).execute();
      } catch {
        throw new ApiError(409, 'NAME_TAKEN');
      }
      await tx.insertInto('player_names').values({ player_id: c.playerId, name: p.display_name }).execute();
    });
    return { displayName: name, charged: paid ? c.cfg.economy.nameChangeGems : 0 };
  });

  app.post('/v1/me/country', { schema: { body: CountryBody } }, async (req) => {
    const c = ctx(req);
    const country = (req.body as { country: string }).country.toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) fail(400, 'VALIDATION');
    if (isRegionBlocked(country, c.cfg)) fail(451, 'REGION_BLOCKED');
    const db = getDb();
    const p = await db.selectFrom('players').select(['country_changed_at']).where('id', '=', c.playerId).executeTakeFirstOrThrow();
    if (p.country_changed_at && Date.now() - new Date(p.country_changed_at as Date).getTime() < 30 * 86400_000) {
      fail(409, 'COUNTRY_CHANGE_TOO_SOON', 'once every 30 days', { nextAt: new Date(new Date(p.country_changed_at as Date).getTime() + 30 * 86400_000).toISOString() });
    }
    await db.updateTable('players').set({ country, country_changed_at: new Date() }).where('id', '=', c.playerId).execute();
    return { country };
  });

  app.post('/v1/me/age', { schema: { body: AgeBody } }, async (req) => {
    const c = ctx(req);
    const { year, month } = req.body as { year: number; month: number };
    const now = new Date();
    if (year > now.getUTCFullYear() || (year === now.getUTCFullYear() && month > now.getUTCMonth() + 1) || year < now.getUTCFullYear() - 120) fail(400, 'VALIDATION', 'invalid birth date');
    const db = getDb();
    const p = await db.selectFrom('players').select(['age_band', 'age_set_at']).where('id', '=', c.playerId).executeTakeFirstOrThrow();
    if (p.age_band !== 'unknown') fail(409, 'AGE_ALREADY_SET');
    // The answer is tied to the device for 24 hours too, so a new guest cannot retry with another age.
    const dev = String(req.headers['x-device-id'] ?? '').slice(0, 64);
    if (dev) {
      const prior = await vk().get(`agedev:${dev}`);
      if (prior && prior !== `${year}-${month}`) fail(409, 'AGE_ALREADY_SET');
      await vk().set(`agedev:${dev}`, `${year}-${month}`, 'EX', 86400);
    }
    const band = ageBandFor(year, month, now);
    const consent = band === 'adult' ? 'not_needed' : 'pending';
    await db.transaction().execute(async (tx) => {
      await tx.updateTable('players').set({ birth_year: year, birth_month: month, age_band: band, age_set_at: now, consent_status: consent }).where('id', '=', c.playerId).execute();
      if (consent === 'pending') {
        await tx.insertInto('consent').values({ player_id: c.playerId, status: 'pending', permissions: '{}' }).onConflict((oc) => oc.column('player_id').doUpdateSet({ status: 'pending' })).execute();
        await tx.updateTable('player_settings').set({ ads_personalised: false, analytics_opt_out: false }).where('player_id', '=', c.playerId).execute();
      }
    });
    return { ageBand: band, consentStatus: consent };
  });

  app.get('/v1/me/consent', async (req) => {
    const c = ctx(req);
    const row = await getDb()
      .selectFrom('players')
      .leftJoin('consent', 'consent.player_id', 'players.id')
      .select(['players.consent_status', 'players.age_band', 'consent.permissions', 'consent.requested_at', 'consent.last_resend_at', 'consent.decided_at'])
      .where('players.id', '=', c.playerId)
      .executeTakeFirstOrThrow();
    const last = row.last_resend_at ? new Date(row.last_resend_at as Date) : null;
    return {
      status: row.consent_status,
      ageBand: row.age_band,
      permissions: (typeof row.permissions === 'string' ? JSON.parse(row.permissions) : row.permissions) ?? {},
      requestedAt: row.requested_at ? new Date(row.requested_at as Date).toISOString() : null,
      canResendAt: last ? new Date(last.getTime() + 86400_000).toISOString() : null,
      decidedAt: row.decided_at ? new Date(row.decided_at as Date).toISOString() : null,
      kwsReady: kwsConfigured(),
    };
  });

  app.post('/v1/me/consent/request', { schema: { body: ConsentRequestBody } }, async (req) => {
    const c = ctx(req);
    const { parentEmail } = req.body as { parentEmail: string };
    const db = getDb();
    const p = await db.selectFrom('players').select(['age_band', 'consent_status', 'country', 'language']).where('id', '=', c.playerId).executeTakeFirstOrThrow();
    if (p.age_band === 'adult' || p.age_band === 'unknown') fail(409, 'CONFLICT', 'consent is not needed');
    if (p.consent_status === 'granted') fail(409, 'CONFLICT', 'consent already granted');
    const cons = await db.selectFrom('consent').select(['last_resend_at']).where('player_id', '=', c.playerId).executeTakeFirst();
    if (cons?.last_resend_at && Date.now() - new Date(cons.last_resend_at as Date).getTime() < 86400_000) fail(429, 'RATE_LIMITED', 'once a day');
    if (!kwsConfigured()) fail(503, 'FEATURE_OFF', 'parental consent service is not configured yet');
    const ref = `ck_${token(12)}`;
    // The parent's email is passed to KWS and not stored (Privacy spec).
    await sendParentVerification({ parentEmail, country: p.country as string, language: p.language === 'id' ? 'id' : 'en', externalPayload: ref });
    await db
      .insertInto('consent')
      .values({ player_id: c.playerId, status: 'pending', kws_request_ref: ref, requested_at: new Date(), last_resend_at: new Date(), permissions: '{}' })
      .onConflict((oc) => oc.column('player_id').doUpdateSet({ kws_request_ref: ref, requested_at: new Date(), last_resend_at: new Date(), status: 'pending' }))
      .execute();
    await db.updateTable('players').set({ consent_status: 'pending' }).where('id', '=', c.playerId).execute();
    return { ok: true, mocked: env.kws.mock, ref: env.kws.mock ? ref : undefined };
  });

  // KWS webhook: parent-verified. Raw body needed for the signature.
  app.post('/v1/webhooks/kws', { config: { public: true } }, async (req, reply) => {
    const raw = (req as unknown as { rawBody?: string }).rawBody ?? '';
    if (!verifyKwsSignature(req.headers['x-kws-signature'] as string | undefined, raw)) {
      log.warn('KWS webhook with a bad signature');
      return reply.status(401).send({ ok: false });
    }
    await handleParentVerified(req.body as KwsParentVerified);
    return { ok: true };
  });

  // Dev only: completes a mocked KWS request as if the parent verified.
  app.post('/v1/dev/kws/verify', { config: { public: true }, schema: { body: T.Object({ ref: T.String(), parentEmail: T.String({ format: 'email' }) }) } }, async (req) => {
    if (!env.kws.mock) fail(404, 'NOT_FOUND');
    const b = req.body as { ref: string; parentEmail: string };
    const link = await handleParentVerified({ name: 'parent-verified', payload: { parentEmail: b.parentEmail, externalPayload: b.ref, status: { verified: true, transactionId: `mock-${Date.now()}` } } });
    return { parentLink: link };
  });

  // Parent permission page (public, signed token from the email sent after KWS verification).
  app.get('/v1/parent/consent', { config: { public: true, rate: 'auth' }, schema: { querystring: T.Object({ t: T.String({ maxLength: 100 }) }) } }, async (req) => {
    const row = await consentByToken((req.query as { t: string }).t);
    return {
      displayName: row.display_name,
      ageBand: row.age_band,
      status: row.status,
      permissions: (typeof row.permissions === 'string' ? JSON.parse(row.permissions) : row.permissions) ?? {},
      spendMonthlyIdr: (await activeConfig()).config.limits.spendMonthlyIdr[row.age_band as 'under13'] ?? null,
      keys: PERMISSION_KEYS,
    };
  });

  app.post(
    '/v1/parent/consent',
    {
      config: { public: true, rate: 'auth' },
      schema: {
        body: T.Object(
          {
            t: T.String({ maxLength: 100 }),
            decision: T.Union([T.Literal('grant'), T.Literal('decline'), T.Literal('withdraw')]),
            permissions: T.Optional(T.Object(Object.fromEntries(PERMISSION_KEYS.map((k) => [k, T.Boolean()])) as Record<string, ReturnType<typeof T.Boolean>>, { additionalProperties: false })),
          },
          { additionalProperties: false },
        ),
      },
    },
    async (req) => {
      const b = req.body as { t: string; decision: 'grant' | 'decline' | 'withdraw'; permissions?: Record<string, boolean> };
      const row = await consentByToken(b.t);
      const db = getDb();
      const pid = row.player_id as string;
      if (b.decision === 'grant') {
        if (!b.permissions) fail(400, 'VALIDATION', 'permissions required');
        await db.updateTable('consent').set({ status: 'granted', permissions: JSON.stringify(b.permissions), decided_at: new Date() }).where('player_id', '=', pid).execute();
        await db.updateTable('players').set({ consent_status: 'granted' }).where('id', '=', pid).execute();
        await toPlayer(pid, { t: 'consent.changed', d: { status: 'granted', permissions: b.permissions } });
        return { status: 'granted' };
      }
      // Declined or withdrawn: online features off now, personal data deleted within 72 hours.
      const status = b.decision === 'decline' ? 'denied' : 'revoked';
      await db.updateTable('consent').set({ status, permissions: '{}', decided_at: new Date() }).where('player_id', '=', pid).execute();
      await db.updateTable('players').set({ consent_status: status, status: 'deletion_pending', deletion_scheduled_at: new Date() }).where('id', '=', pid).execute();
      await enqueue('deletion', 'delete-player', { playerId: pid, reason: `consent_${status}` }, { jobId: `del-${pid}`, delay: 60_000 });
      await toPlayer(pid, { t: 'consent.changed', d: { status, permissions: {} } });
      return { status };
    },
  );

  app.post('/v1/me/delete', { config: { allowPendingDeletion: true }, schema: { body: DeleteBody } }, async (req) => {
    const c = ctx(req);
    const { mode } = req.body as { mode: 'scheduled' | 'now' };
    const at = mode === 'now' ? new Date() : new Date(Date.now() + 30 * 86400_000);
    const db = getDb();
    const current = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').split('.')[0] ?? '';
    await db.transaction().execute(async (tx) => {
      await tx.updateTable('players').set({ status: 'deletion_pending', deletion_scheduled_at: at }).where('id', '=', c.playerId).execute();
      // Backend spec, Account deletion: leave the clan, cancel friend requests, sign out other devices.
      await leaveClan(tx, c.playerId);
      await tx.deleteFrom('friend_requests').where((eb) => eb.or([eb('from_id', '=', c.playerId), eb('to_id', '=', c.playerId)])).execute();
      await tx.deleteFrom('session').where('userId', '=', c.authUserId).where('token', '!=', current).execute();
    });
    await recordPrivacyRequest(c.playerId, 'deletion', 'self_serve', mode === 'now' ? 72 : 30 * 24 + 72);
    const dateText = at.toISOString().slice(0, 10);
    await sendInbox({ playerId: c.playerId, type: 'announcement', titleKey: 'inbox.deletion_scheduled.title', bodyKey: 'inbox.deletion_scheduled.body', params: { date: dateText, mode }, expiresAt: null });
    if (!c.isAnonymous) {
      const u = await db.selectFrom('user').select(['email', 'isAnonymous']).where('id', '=', c.authUserId).executeTakeFirst();
      const lang = (await db.selectFrom('players').select('language').where('id', '=', c.playerId).executeTakeFirst())?.language ?? 'en';
      if (u && !u.isAnonymous && !String(u.email).endsWith('@guest.inkwheel.invalid')) {
        await enqueue('email', 'send', { to: u.email, template: 'deletion_scheduled', language: lang, data: { date: dateText, link: env.publicUrl } });
      }
    }
    await enqueue('deletion', 'delete-player', { playerId: c.playerId, reason: 'self' }, { jobId: `del-${c.playerId}`, delay: Math.max(0, at.getTime() - Date.now()) });
    return { deletionScheduledAt: at.toISOString(), mode };
  });

  app.post('/v1/me/delete/cancel', { config: { allowPendingDeletion: true } }, async (req) => {
    const c = ctx(req);
    const p = await getDb().selectFrom('players').select(['status', 'deletion_scheduled_at', 'consent_status']).where('id', '=', c.playerId).executeTakeFirstOrThrow();
    if (p.status !== 'deletion_pending') fail(409, 'CONFLICT', 'no deletion scheduled');
    if (p.consent_status === 'denied' || p.consent_status === 'revoked') fail(403, 'CONSENT_DECLINED');
    if (p.deletion_scheduled_at && new Date(p.deletion_scheduled_at as Date) <= new Date()) fail(409, 'CONFLICT', 'deletion already running');
    await getDb().updateTable('players').set({ status: 'active', deletion_scheduled_at: null }).where('id', '=', c.playerId).execute();
    const { queue } = await import('@inkwheel/core');
    await queue('deletion').remove(`del-${c.playerId}`).catch(() => undefined);
    return { ok: true };
  });

  app.post('/v1/me/export', { config: { allowPendingDeletion: true } }, async (req) => {
    const c = ctx(req);
    const last = await getDb().selectFrom('data_exports').select('created_at').where('player_id', '=', c.playerId).orderBy('created_at', 'desc').executeTakeFirst();
    if (last && Date.now() - new Date(last.created_at as Date).getTime() < 86400_000) fail(429, 'RATE_LIMITED', 'one export a day');
    const row = await getDb().insertInto('data_exports').values({ player_id: c.playerId, status: 'queued' }).returning('id').executeTakeFirstOrThrow();
    await recordPrivacyRequest(c.playerId, 'access', 'self_serve');
    await enqueue('exports', 'export-player', { playerId: c.playerId, exportId: row.id });
    return { exportId: row.id, status: 'queued' };
  });

  app.get('/v1/me/export/:id', { config: { allowPendingDeletion: true } }, async (req, reply) => {
    const c = ctx(req);
    const id = (req.params as { id: string }).id;
    const row = await getDb().selectFrom('data_exports').selectAll().where('id', '=', id).where('player_id', '=', c.playerId).executeTakeFirst();
    if (!row) fail(404, 'NOT_FOUND');
    if (row.status !== 'ready' || !row.path) return { status: row.status };
    if (row.expires_at && new Date(row.expires_at as Date) < new Date()) fail(410, 'REWARD_EXPIRED', 'export expired');
    const data = await readFile(row.path as string);
    reply.header('content-type', 'application/json').header('content-disposition', 'attachment; filename="inkwheel-data.json"');
    return reply.send(data);
  });

  app.get('/v1/config', { config: { public: true, rate: 'read' } }, async (req, reply) => {
    const { config, version } = await activeConfig();
    const etag = `"cfg-${version}"`;
    if (req.headers['if-none-match'] === etag) return reply.status(304).send();
    reply.header('etag', etag).header('cache-control', 'public, max-age=60');
    return { version, config: publicConfig(config) };
  });

  app.get('/v1/legal/:doc', { config: { public: true, rate: 'read' } }, async (req, reply) => {
    const doc = (req.params as { doc: string }).doc;
    const lang = ((req.query as { lang?: string }).lang ?? 'en') === 'id' ? 'id' : 'en';
    if (!['privacy', 'terms', 'credits', 'children', 'cookies'].includes(doc)) fail(404, 'NOT_FOUND');
    const file = new URL(`../../legal/${doc}.${lang}.md`, import.meta.url);
    const text = await readFile(file, 'utf8').catch(() => readFile(new URL(`../../legal/${doc}.en.md`, import.meta.url), 'utf8'));
    reply.header('cache-control', 'public, max-age=3600').header('content-type', 'text/markdown; charset=utf-8');
    return text;
  });
}

function validTz(tz: string): string {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz;
  } catch {
    return 'Asia/Jakarta';
  }
}

async function consentByToken(t: string) {
  const row = await getDb()
    .selectFrom('consent')
    .innerJoin('players', 'players.id', 'consent.player_id')
    .select(['consent.player_id', 'consent.status', 'consent.permissions', 'consent.parent_token_expires', 'players.display_name', 'players.age_band'])
    .where('consent.parent_token_hash', '=', sha256(t))
    .executeTakeFirst();
  if (!row || (row.parent_token_expires && new Date(row.parent_token_expires as Date) < new Date())) throw new ApiError(404, 'NOT_FOUND', 'link expired or invalid');
  return row;
}

/** parent-verified: mark the request verified and email the parent a link to choose permissions. */
async function handleParentVerified(ev: KwsParentVerified): Promise<string | null> {
  if (ev.name !== 'parent-verified') return null;
  const ref = ev.payload.externalPayload;
  if (!ref || !ev.payload.status?.verified) return null;
  const db = getDb();
  const row = await db.selectFrom('consent').innerJoin('players', 'players.id', 'consent.player_id').select(['consent.player_id', 'players.language', 'players.display_name']).where('consent.kws_request_ref', '=', ref).executeTakeFirst();
  if (!row) {
    log.warn({ ref }, 'KWS webhook for unknown consent request');
    return null;
  }
  const t = token(24);
  await db
    .updateTable('consent')
    .set({ parent_token_hash: sha256(t), parent_token_expires: new Date(Date.now() + 365 * 86400_000), kws_transaction_id: ev.payload.status?.transactionId ?? null })
    .where('player_id', '=', row.player_id)
    .execute();
  const link = `${env.publicUrl}/parent?t=${t}`;
  if (ev.payload.parentEmail) {
    // The address comes from KWS for this one email and is not stored.
    await enqueue('email', 'send', { to: ev.payload.parentEmail, template: 'consent_result', language: row.language, data: { link, childName: row.display_name } }, { removeOnComplete: true, removeOnFail: true });
  }
  return link;
}

export { PERMISSION_KEYS };
