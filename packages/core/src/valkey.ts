import { Redis } from 'ioredis';
import { env } from './env.js';

let client: Redis | null = null;
let sub: Redis | null = null;

/** Shared Valkey connection (Valkey speaks the Redis protocol). */
export function vk(): Redis {
  if (!client) client = new Redis(env.valkeyUrl, { maxRetriesPerRequest: null, lazyConnect: false });
  return client;
}

/** A second connection for pub/sub subscriptions. */
export function vkSub(): Redis {
  if (!sub) sub = new Redis(env.valkeyUrl, { maxRetriesPerRequest: null });
  return sub;
}

export function newValkey(): Redis {
  return new Redis(env.valkeyUrl, { maxRetriesPerRequest: null });
}

export async function closeValkey(): Promise<void> {
  await client?.quit().catch(() => undefined);
  await sub?.quit().catch(() => undefined);
  client = null;
  sub = null;
}
