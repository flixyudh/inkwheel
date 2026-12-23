import { checkProduction, closeQueues, closeValkey, env, log, QUEUES, queue, bullConnection, reloadConfig, watchConfig, type EmailJob, type PushJob } from '@inkwheel/core';
import { closeDb, runMigrations } from '@inkwheel/db';
import { Worker, type Job } from 'bullmq';
import { alert, startAlertRelay } from './alerts.js';
import { sendEmail } from './email.js';
import { auditPending, auditRace } from './jobs/audit.js';
import { sendBroadcasts } from './jobs/broadcasts.js';
import { weeklyClanReset } from './jobs/clans.js';
import { cleanupGuests, deletePlayer, runDueDeletions } from './jobs/deletion.js';
import { eventTick, maintenanceTick } from './jobs/events.js';
import { buildExport, expireExports } from './jobs/exports.js';
import { analyticsPartitions, dailyRetention, stuckOrders } from './jobs/housekeeping.js';
import { rebuildLegend, rolloverSeasons, seasonEndingSoon } from './jobs/seasons.js';
import { sendPush } from './push.js';
import { runJob } from './runner.js';

/** Scheduled jobs (Backend spec, Progression jobs), as BullMQ job schedulers on the housekeeping queue. */
export const SCHEDULES: { name: string; pattern?: string; every?: number; run: () => Promise<unknown> }[] = [
  { name: 'season-rollover', every: 60_000, run: () => rolloverSeasons() },
  { name: 'season-ending-push', every: 3_600_000, run: () => seasonEndingSoon() },
  { name: 'legend-table', every: 5 * 60_000, run: () => rebuildLegend() },
  { name: 'events', every: 60_000, run: () => eventTick() },
  { name: 'maintenance', every: 60_000, run: () => maintenanceTick() },
  { name: 'broadcasts', every: 60_000, run: () => sendBroadcasts() },
  { name: 'clan-weekly', pattern: '0 0 * * 1', run: () => weeklyClanReset() },
  { name: 'retention', pattern: '0 3 * * *', run: () => dailyRetention() },
  { name: 'exports-expiry', pattern: '15 3 * * *', run: () => expireExports() },
  { name: 'guests', pattern: '0 4 * * *', run: () => cleanupGuests() },
  { name: 'deletions', pattern: '5 * * * *', run: () => runDueDeletions() },
  { name: 'analytics-partitions', pattern: '30 4 * * *', run: () => analyticsPartitions() },
  { name: 'replay-audit', every: 5 * 60_000, run: () => auditPending() },
  {
    name: 'stuck-orders',
    every: 5 * 60_000,
    run: async () => {
      const r = await stuckOrders();
      if (r.stuck) await alert(`${r.stuck} payment order(s) have been paid but not granted for over 5 minutes. Check Orders in the admin panel.`);
      return r;
    },
  },
];

export interface WorkerHandle {
  close(): Promise<void>;
}

export async function startWorker(opts: { schedules?: boolean } = {}): Promise<WorkerHandle> {
  checkProduction('worker');
  if (process.env.MIGRATE_ON_START !== 'false') await runMigrations(env.databaseUrl, (m) => log.info(m));
  await reloadConfig();
  watchConfig();
  const connection = bullConnection();
  const workers: Worker[] = [];
  const add = (name: string, fn: (job: Job) => Promise<unknown>, concurrency = 4) => {
    const w = new Worker(name, fn, { connection, concurrency });
    w.on('failed', (job, err) => {
      log.error({ queue: name, job: job?.name, err: err.message }, 'job failed');
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) void alert(`Queue ${name} job ${job.name} failed for good: ${err.message}`);
    });
    workers.push(w);
  };
  add(QUEUES.email, (job) => sendEmail(job.data as EmailJob), 8);
  add(QUEUES.push, (job) => sendPush(job.data as PushJob), 8);
  add(QUEUES.deletion, async (job) => {
    const d = job.data as { playerId: string; reason?: string };
    const force = !!d.reason?.startsWith('consent_');
    return deletePlayer(d.playerId, { force, reason: d.reason });
  });
  add(QUEUES.exports, async (job) => {
    const d = job.data as { playerId: string; exportId: string };
    return buildExport(d.playerId, d.exportId);
  }, 2);
  add(QUEUES.replayAudit, async (job) => auditRace((job.data as { raceId: string }).raceId), 2);
  add(QUEUES.housekeeping, async (job) => {
    const s = SCHEDULES.find((x) => x.name === job.name);
    if (!s) return null;
    return runJob(s.name, s.run);
  }, 4);
  if (opts.schedules !== false) {
    const q = queue(QUEUES.housekeeping);
    for (const s of SCHEDULES) {
      await q.upsertJobScheduler(s.name, s.pattern ? { pattern: s.pattern, tz: 'UTC' } : { every: s.every! }, { name: s.name, data: {}, opts: { removeOnComplete: 100, removeOnFail: 500, attempts: 1 } });
    }
  }
  const stopRelay = await startAlertRelay();
  log.info({ queues: Object.values(QUEUES).length, schedules: SCHEDULES.length, env: env.nodeEnv }, 'worker started');
  return {
    async close() {
      await Promise.all(workers.map((w) => w.close()));
      await stopRelay();
      await closeQueues();
    },
  };
}

export async function shutdownAll(h: WorkerHandle): Promise<void> {
  await h.close();
  await closeValkey();
  await closeDb();
}
