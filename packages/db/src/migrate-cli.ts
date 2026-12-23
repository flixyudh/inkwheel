import { runMigrations } from './migrate.js';

runMigrations()
  .then((a) => {
    console.log(a.length ? `applied ${a.length} migration(s)` : 'database is up to date');
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
