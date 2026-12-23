import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { env } from '@inkwheel/core';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installAdminHooks } from './http.js';
import { authRoutes } from './routes/auth.js';
import { commerceRoutes } from './routes/commerce.js';
import { liveopsRoutes } from './routes/liveops.js';
import { moderationRoutes } from './routes/moderation.js';
import { opsRoutes } from './routes/ops.js';
import { playerRoutes } from './routes/players.js';

/** The admin panel's API, plus the built panel (apps/admin/dist) served at /admin/. */
export async function buildAdmin(opts: { logger?: boolean; uiDir?: string } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ? { level: env.logLevel } : false, trustProxy: env.trustProxy, bodyLimit: 2 * 1024 * 1024 });
  await app.register(cookie);
  installAdminHooks(app);
  // Browsers never load this panel inside another site, and it sends no referrer outside.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'");
  });
  app.get('/admin/api/healthz', { config: { public: true } }, async () => ({ ok: true }));
  await authRoutes(app);
  await playerRoutes(app);
  await moderationRoutes(app);
  await commerceRoutes(app);
  await liveopsRoutes(app);
  await opsRoutes(app);
  const ui = opts.uiDir ?? process.env.ADMIN_UI_DIR ?? fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url));
  if (existsSync(ui)) {
    await app.register(fastifyStatic, { root: ui, prefix: '/admin/', index: 'index.html', wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/admin/') && !req.url.startsWith('/admin/api/')) return reply.sendFile('index.html');
      return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'not found' } });
    });
  }
  app.get('/', async (_req, reply) => reply.redirect('/admin/'));
  // The address people type has no trailing slash.
  app.get('/admin', async (_req, reply) => reply.redirect('/admin/'));
  return app;
}
