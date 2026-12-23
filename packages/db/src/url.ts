/**
 * The database address, built from the same POSTGRES_* values the postgres container reads from
 * .env, so each value is set once. DATABASE_URL, when set, wins (handy for local development and tests).
 */
export function databaseUrl(e: NodeJS.ProcessEnv = process.env): string | undefined {
  if (e.DATABASE_URL) return e.DATABASE_URL;
  const { POSTGRES_USER: user, POSTGRES_PASSWORD: pass, POSTGRES_HOST: host, POSTGRES_DB: name } = e;
  if (!user || !pass || !host || !name) return undefined;
  const port = e.POSTGRES_PORT || '5432';
  return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}/${encodeURIComponent(name)}`;
}

export const DATABASE_SETTINGS_HINT = 'Set POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_HOST and POSTGRES_DB in .env (or DATABASE_URL)';
