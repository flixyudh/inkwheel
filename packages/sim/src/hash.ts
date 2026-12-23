import type { RacerState } from './racer.js';

/**
 * State hash compared by client and server every 60 ticks. Values are quantized
 * (1/1024 m, 1/1024 rad) so invisible float noise never forces a resync.
 */
export function stateHash(s: RacerState): number {
  const vals = [
    s.tick,
    Math.round(s.x * 1024),
    Math.round(s.y * 1024),
    Math.round(s.angle * 1024),
    Math.round(s.vx * 256),
    Math.round(s.vy * 256),
    s.checkpoint,
    s.finishedTick,
    s.wheelId,
  ];
  let h = 0x811c9dc5;
  for (const v of vals) {
    let x = v | 0;
    for (let i = 0; i < 4; i++) {
      h ^= x & 0xff;
      h = Math.imul(h, 0x01000193) >>> 0;
      x >>>= 8;
    }
  }
  return h >>> 0;
}
