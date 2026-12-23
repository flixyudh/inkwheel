import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { env, log } from '@inkwheel/core';
import Fastify, { type FastifyInstance } from 'fastify';
import { createAuth, type Auth } from './auth.js';
import { headersOf, installHooks } from './http.js';
import { accountRoutes } from './routes/account.js';
import { competitiveRoutes } from './routes/competitive.js';
import { economyRoutes } from './routes/economy.js';
import { mailRoutes } from './routes/mail.js';
import { safetyRoutes } from './routes/safety.js';
import { socialRoutes } from './routes/social.js';

export async function buildApp(opts: { logger?: boolean } = {}): Promise<{ app: FastifyInstance; auth: Auth }> {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: env.logLevel },
    trustProxy: env.trustProxy,
    bodyLimit: 256 * 1024,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: 'array', useDefaults: true } },
  });
  // Keep the raw JSON body for webhook signatures (KWS signs the exact bytes).
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as unknown as { rawBody: string }).rawBody = body as string;
    if (!body) return done(null, undefined);
    try {
      done(null, JSON.parse(body as string));
    } catch {
      const err = new Error('invalid JSON') as Error & { statusCode: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });
  await app.register(cookie);
  await app.register(cors, { origin: [env.publicUrl], credentials: true, allowedHeaders: ['content-type', 'authorization', 'idempotency-key', 'x-client-version', 'x-time-zone', 'x-device-id'] });
  const auth = createAuth();
  installHooks(app, auth);

  app.get('/healthz', { config: { public: true } }, async () => ({ ok: true }));

  // Better Auth handles /v1/auth/* (social sign-in, callbacks, sign-out, session).
  app.route({
    method: ['GET', 'POST'],
    url: '/v1/auth/*',
    config: { public: true, rate: 'auth' },
    async handler(req, reply) {
      const url = new URL(req.url, env.publicUrl);
      const body = req.method === 'POST' ? ((req as unknown as { rawBody?: string }).rawBody ?? (req.body ? JSON.stringify(req.body) : undefined)) : undefined;
      const res = await auth.handler(new Request(url, { method: req.method, headers: headersOf(req), body }));
      reply.status(res.status);
      res.headers.forEach((v, k) => {
        if (k.toLowerCase() !== 'set-cookie') reply.header(k, v);
      });
      for (const c of res.headers.getSetCookie()) reply.header('set-cookie', c);
      return reply.send(res.body ? Buffer.from(await res.arrayBuffer()) : null);
    },
  });

  await accountRoutes(app, auth);
  await economyRoutes(app);
  await competitiveRoutes(app);
  await socialRoutes(app);
  await mailRoutes(app);
  await safetyRoutes(app);
  log.debug('routes registered');
  return { app, auth };
}
