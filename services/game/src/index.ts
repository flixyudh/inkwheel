import { closeValkey, log } from '@inkwheel/core';
import { closeDb } from '@inkwheel/db';
import { startGame } from './main.js';

startGame()
  .then(({ stop }) => {
    const bye = async () => {
      await stop();
      await closeValkey();
      await closeDb();
      process.exit(0);
    };
    process.on('SIGTERM', bye);
    process.on('SIGINT', bye);
  })
  .catch((err) => {
    log.fatal({ err }, 'game failed to start');
    process.exit(1);
  });
