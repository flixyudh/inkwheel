import { Queue, type JobsOptions } from 'bullmq';
import { env } from './env.js';

/** BullMQ queue names used by the worker service (Backend spec, Jobs). */
export const QUEUES = {
  email: 'email',
  push: 'push',
  deletion: 'deletion',
  exports: 'exports',
  seasons: 'seasons',
  maintenance: 'maintenance',
  replayAudit: 'replay-audit',
  donations: 'donations',
  housekeeping: 'housekeeping',
  broadcasts: 'broadcasts',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export function bullConnection(): { url: string } & Record<string, unknown> {
  return { url: env.valkeyUrl, maxRetriesPerRequest: null };
}

const queues = new Map<string, Queue>();
export function queue(name: QueueName): Queue {
  let q = queues.get(name);
  if (!q) {
    q = new Queue(name, { connection: bullConnection(), defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 1000, removeOnFail: 5000 } });
    queues.set(name, q);
  }
  return q;
}

export async function enqueue(name: QueueName, job: string, data: unknown, opts?: JobsOptions): Promise<void> {
  await queue(name).add(job, data, opts);
}

export async function closeQueues(): Promise<void> {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
}

export interface EmailJob {
  to: string;
  template: 'receipt' | 'security' | 'deletion_scheduled' | 'deletion_done' | 'export_ready' | 'support_reply' | 'consent_result' | 'staff_invite' | 'marketing' | 'verify_email' | 'reset_password';
  language: string;
  data: Record<string, unknown>;
  playerId?: string | null;
}

export interface PushJob {
  playerId: string;
  kind: string;
  titleKey: string;
  bodyKey: string;
  params?: Record<string, string | number>;
  url?: string;
}
