import { ApiError } from '@inkwheel/proto';
import { vk } from './valkey.js';

/**
 * Fixed-window counter in Valkey. Returns how many calls remain; throws RATE_LIMITED when spent.
 * Keys expire with the window, so nothing piles up.
 */
export async function rateLimit(key: string, max: number, windowMs: number, code: 'RATE_LIMITED' | 'CHAT_RATE_LIMIT' = 'RATE_LIMITED'): Promise<number> {
  const bucket = Math.floor(Date.now() / windowMs);
  const k = `rl:${key}:${bucket}`;
  // One round trip, and the expiry is always set together with the count, so a crash can never leave a key that lives forever.
  const res = await vk().multi().incr(k).pexpire(k, windowMs + 1000).exec();
  const n = Number(res?.[0]?.[1] ?? 1);
  if (n > max) throw new ApiError(429, code, 'too many requests', { retryAfterMs: windowMs - (Date.now() % windowMs) });
  return max - n;
}

/** Minimum gap between two actions (chat send interval, slow mode). */
export async function minInterval(key: string, ms: number, code: 'RATE_LIMITED' | 'CHAT_RATE_LIMIT' = 'RATE_LIMITED'): Promise<void> {
  if (ms <= 0) return;
  const ok = await vk().set(`gap:${key}`, '1', 'PX', ms, 'NX');
  if (ok !== 'OK') throw new ApiError(429, code, 'slow down', { retryAfterMs: ms });
}
