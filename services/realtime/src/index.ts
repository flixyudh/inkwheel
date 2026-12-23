import { checkProduction, closeValkey, env, log, reloadConfig, watchConfig } from '@inkwheel/core';
import { closeDb } from '@inkwheel/db';
import { startRealtime } from './server.js';

async function main(): Promise<void> {
  checkProduction('realtime');
  await reloadConfig();
  watchConfig();
  const rt = await startRealtime(env.port);
  log.info({ port: rt.port }, 'realtime listening');
  const bye = async () => {
    await rt.stop();
    await closeValkey();
    await closeDb();
    process.exit(0);
  };
  process.on('SIGTERM', bye);
  process.on('SIGINT', bye);
}

main().catch((err) => {
  log.fatal({ err }, 'realtime failed to start');
  process.exit(1);
});
