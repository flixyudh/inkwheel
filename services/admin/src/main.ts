import { checkProduction, closeValkey, env, log, reloadConfig, watchConfig } from '@inkwheel/core';
import { closeDb, runMigrations } from '@inkwheel/db';
import { buildAdmin } from './app.js';
import { bootstrapOwner } from './routes/auth.js';

checkProduction('admin');
if (process.env.MIGRATE_ON_START !== 'false') await runMigrations(env.databaseUrl, (m) => log.info(m));
await reloadConfig();
watchConfig();
await bootstrapOwner();
const app = await buildAdmin({ logger: true });
const port = Number(process.env.ADMIN_PORT ?? 8090);
await app.listen({ port, host: process.env.ADMIN_HOST ?? '0.0.0.0' });
log.info({ port }, 'admin listening');
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => {
    void app.close().then(async () => {
      await closeValkey();
      await closeDb();
      process.exit(0);
    });
  });
}
