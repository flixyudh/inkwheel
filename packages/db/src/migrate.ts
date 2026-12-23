import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { DATABASE_SETTINGS_HINT, databaseUrl } from './url.js';

const DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

/** Applies every migrations/*.sql file not yet recorded, in name order, each in a transaction. */
export async function runMigrations(url = databaseUrl(), log: (m: string) => void = console.log): Promise<string[]> {
  if (!url) throw new Error(DATABASE_SETTINGS_HINT);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('select pg_advisory_lock(727272)');
    await client.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await client.query('select name from schema_migrations')).rows.map((r) => r.name as string));
    const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const text = readFileSync(DIR + f, 'utf8');
      await client.query('begin');
      try {
        await client.query(text);
        await client.query('insert into schema_migrations (name) values ($1)', [f]);
        await client.query('commit');
        applied.push(f);
        log(`migrated ${f}`);
      } catch (e) {
        await client.query('rollback');
        throw new Error(`migration ${f} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    await client.query('select pg_advisory_unlock(727272)').catch(() => undefined);
    await client.end();
  }
  return applied;
}
