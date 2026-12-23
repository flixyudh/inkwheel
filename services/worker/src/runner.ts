import { log, vk } from '@inkwheel/core';
import { getDb } from '@inkwheel/db';
import { alert } from './alerts.js';

/**
 * Runs a scheduled job under a Valkey lock (one run at a time across workers) and records the
 * outcome in job_runs so the admin panel shows when each job last ran and last succeeded.
 */
export async function runJob<T>(name: string, fn: () => Promise<T>, lockMs = 10 * 60_000): Promise<T | null> {
  const lockKey = `joblock:${name}`;
  const token = `${process.pid}:${Date.now()}:${Math.random()}`;
  const got = await vk().set(lockKey, token, 'PX', lockMs, 'NX');
  if (!got) {
    log.info({ job: name }, 'job already running elsewhere; skipped');
    return null;
  }
  const db = getDb();
  const started = new Date();
  try {
    const out = await fn();
    await db
      .insertInto('job_runs')
      .values({ name, last_run: started, last_ok: new Date(), detail: JSON.stringify({ ok: true, result: out ?? null, ms: Date.now() - started.getTime() }) })
      .onConflict((oc) => oc.column('name').doUpdateSet({ last_run: started, last_ok: new Date(), detail: JSON.stringify({ ok: true, result: out ?? null, ms: Date.now() - started.getTime() }) }))
      .execute();
    return out;
  } catch (err) {
    const message = (err as Error).message;
    log.error({ job: name, err: message }, 'job failed');
    await db
      .insertInto('job_runs')
      .values({ name, last_run: started, detail: JSON.stringify({ ok: false, error: message }) })
      .onConflict((oc) => oc.column('name').doUpdateSet({ last_run: started, detail: JSON.stringify({ ok: false, error: message }) }))
      .execute();
    await alert(`Job ${name} failed: ${message}`);
    throw err;
  } finally {
    // Release only our own lock.
    await vk().eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, lockKey, token);
  }
}
