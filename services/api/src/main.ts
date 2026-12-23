import { checkProduction, closeQueues, closeValkey, env, log, reloadConfig, watchConfig } from '@inkwheel/core';
import { closeDb, runMigrations } from '@inkwheel/db';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  checkProduction('api');
  if (process.env.MIGRATE_ON_START !== 'false') await runMigrations(env.databaseUrl, (m) => log.info(m));
  await reloadConfig();
  watchConfig();
  const { app } = await buildApp();
  await app.listen({ host: '0.0.0.0', port: env.port });
  const stop = async () => {
    log.info('api shutting down');
    await app.close();
    await closeQueues();
    await closeValkey();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err) => {
  log.fatal({ err }, 'api failed to start');
  process.exit(1);
});
