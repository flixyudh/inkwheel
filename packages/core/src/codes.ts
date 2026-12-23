import { randomBytes, randomInt, createHash } from 'node:crypto';

/** Letters and digits without 0, O, 1, I (room codes and friend codes). */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode(len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

export function token(bytes = 24): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

/** One-way hash used when a deleted player's id must stay on tax records. */
export function playerHash(playerId: string, secret: string): string {
  return createHash('sha256').update(`${secret}:${playerId}`).digest('hex');
}
