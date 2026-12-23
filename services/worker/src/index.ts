import { log } from '@inkwheel/core';
import { shutdownAll, startWorker } from './main.js';

const h = await startWorker();
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => {
    log.info({ sig }, 'worker stopping');
    void shutdownAll(h).then(() => process.exit(0));
  });
}
