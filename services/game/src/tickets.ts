import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '@inkwheel/core';

/** A join ticket: our matchmaker's signed permission for one player to take a seat in one room. */
export function signTicket(roomId: string, playerId: string, ttlMs = 60_000): string {
  const exp = Date.now() + ttlMs;
  const body = `${roomId}.${playerId}.${exp}`;
  const sig = createHmac('sha256', env.authSecret).update(`ticket:${body}`).digest('base64url');
  return `${body}.${sig}`;
}

export function readTicket(ticket: unknown, roomId: string): string | null {
  if (typeof ticket !== 'string' || ticket.length > 300) return null;
  const parts = ticket.split('.');
  if (parts.length !== 4) return null;
  const [rid, pid, exp, sig] = parts as [string, string, string, string];
  if (rid !== roomId || Number(exp) < Date.now()) return null;
  const mine = createHmac('sha256', env.authSecret).update(`ticket:${rid}.${pid}.${exp}`).digest('base64url');
  if (mine.length !== sig.length || !timingSafeEqual(Buffer.from(mine), Buffer.from(sig))) return null;
  return pid;
}
