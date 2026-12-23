import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely';
import pg from 'pg';
import { DATABASE_SETTINGS_HINT, databaseUrl } from './url.js';

export { sql };
// Rows are typed at the call site; the schema lives in ../migrations.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DB = Kysely<any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Tx = Transaction<any>;

let pool: pg.Pool | null = null;
let db: DB | null = null;

/** Opens the shared pool from the POSTGRES_* settings in .env (or DATABASE_URL). */
export function getDb(url = databaseUrl()): DB {
  if (db) return db;
  if (!url) throw new Error(DATABASE_SETTINGS_HINT);
  pool = new pg.Pool({ connectionString: url, max: Number(process.env.DATABASE_POOL_MAX ?? 20) });
  // bigint columns arrive as strings by default; game values fit in a JS number.
  pg.types.setTypeParser(20, (v) => Number(v));
  // date columns stay 'YYYY-MM-DD' strings so local-day keys never shift with the server time zone.
  pg.types.setTypeParser(1082, (v) => v);
  db = new Kysely({ dialect: new PostgresDialect({ pool }) });
  return db;
}

export function getPool(): pg.Pool {
  if (!pool) getDb();
  return pool!;
}

export async function closeDb(): Promise<void> {
  await db?.destroy();
  db = null;
  pool = null;
}

export { runMigrations } from './migrate.js';
export { databaseUrl } from './url.js';
