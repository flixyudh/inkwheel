import { DEFAULT_CONFIG, checkConfig, type GameConfig } from '@inkwheel/config';
import { getDb } from '@inkwheel/db';
import { log } from './log.js';
import { vk, vkSub } from './valkey.js';

let cached: { version: number; config: GameConfig } | null = null;
let listening = false;

/** The active config. Every service picks up a new version within 5 seconds (pub/sub plus a 5 s refresh). */
export async function activeConfig(): Promise<{ version: number; config: GameConfig }> {
  if (cached) return cached;
  await reloadConfig();
  return cached!;
}

export async function reloadConfig(): Promise<void> {
  const raw = await vk().get('config:active');
  if (raw) {
    const parsed = JSON.parse(raw) as { version: number; data: GameConfig };
    // The cached copy can predate keys added in code, so it gets the defaults too.
    cached = { version: parsed.version, config: mergeDefaults(parsed.data) };
    return;
  }
  const db = getDb();
  let row = await db.selectFrom('config_versions').selectAll().where('status', '=', 'active').orderBy('version', 'desc').executeTakeFirst();
  if (!row) {
    // First boot: the GDD defaults become version 1.
    row = await db
      .insertInto('config_versions')
      .values({ data: JSON.stringify(DEFAULT_CONFIG), note: 'GDD defaults', status: 'active', activated_at: new Date() })
      .returningAll()
      .executeTakeFirstOrThrow();
  }
  const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
  const merged = mergeDefaults(data as GameConfig);
  cached = { version: row.version as number, config: merged };
  await vk().set('config:active', JSON.stringify({ version: row.version, data: merged }));
}

/** New keys added in code get their defaults even when the stored version predates them. */
function mergeDefaults(c: GameConfig): GameConfig {
  const walk = (def: unknown, got: unknown): unknown => {
    if (got === undefined) return def;
    if (typeof def === 'object' && def && !Array.isArray(def) && typeof got === 'object' && got && !Array.isArray(got)) {
      const out: Record<string, unknown> = { ...(got as Record<string, unknown>) };
      for (const [k, v] of Object.entries(def)) out[k] = walk(v, (got as Record<string, unknown>)[k]);
      return out;
    }
    return got;
  };
  const merged = walk(DEFAULT_CONFIG, c) as GameConfig;
  const chk = checkConfig(merged);
  if (!chk.ok) log.error({ errors: chk.errors }, 'stored config fails the schema; using it anyway until fixed');
  return merged;
}

/** Subscribes to config.changed so a new version loads without a restart. */
export function watchConfig(onChange?: (version: number) => void): void {
  if (listening) return;
  listening = true;
  const s = vkSub();
  void s.subscribe('config:changed');
  s.on('message', (ch, msg) => {
    if (ch !== 'config:changed') return;
    cached = null;
    void activeConfig().then((c) => {
      log.info({ version: c.version }, 'config reloaded');
      onChange?.(Number(msg));
    });
  });
  // Each process reports the version it runs, so the admin panel shows when every service has loaded it.
  const who = `${process.env.SERVICE_NAME ?? 'inkwheel'}:${process.env.HOSTNAME ?? 'local'}:${process.pid}`;
  setInterval(() => {
    void vk()
      .get('config:active')
      .then(async (raw) => {
        if (!raw) return;
        const v = (JSON.parse(raw) as { version: number }).version;
        if (cached && v !== cached.version) cached = null;
        const c = await activeConfig();
        await vk().set(`cfgloaded:${who}`, String(c.version), 'EX', 15);
      })
      .catch(() => undefined);
  }, 5000).unref();
}

/** Activates a stored version: one active row, Valkey updated, every service told. */
export async function activateConfigVersion(version: number, approver: string | null): Promise<void> {
  const db = getDb();
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('config_versions').set({ status: 'retired' }).where('status', '=', 'active').execute();
    await tx.updateTable('config_versions').set({ status: 'active', activated_at: new Date(), approver }).where('version', '=', version).execute();
  });
  cached = null;
  const row = await db.selectFrom('config_versions').selectAll().where('version', '=', version).executeTakeFirstOrThrow();
  const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
  await vk().set('config:active', JSON.stringify({ version, data }));
  await vk().publish('config:changed', String(version));
  await vk().publish('rt:broadcast', JSON.stringify({ t: 'config.changed', d: { version } }));
}
