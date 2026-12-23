import type { AppliedWheel } from './race.js';

/**
 * Compact binary input log, stored per racer per race (a few KB):
 * u16 count, then per wheel: i32 tick, u8 point count, int16 x/y pairs (little endian).
 */
export function encodeInputLog(log: AppliedWheel[]): Uint8Array {
  let size = 2;
  for (const w of log) size += 4 + 1 + w.points.length * 2;
  const buf = new Uint8Array(size);
  const dv = new DataView(buf.buffer);
  let o = 0;
  dv.setUint16(o, log.length, true);
  o += 2;
  for (const w of log) {
    dv.setInt32(o, w.tick, true);
    o += 4;
    dv.setUint8(o, w.points.length / 2);
    o += 1;
    for (const v of w.points) {
      dv.setInt16(o, v, true);
      o += 2;
    }
  }
  return buf;
}

export function decodeInputLog(buf: Uint8Array): AppliedWheel[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let o = 0;
  const n = dv.getUint16(o, true);
  o += 2;
  const out: AppliedWheel[] = [];
  for (let i = 0; i < n; i++) {
    const tick = dv.getInt32(o, true);
    o += 4;
    const np = dv.getUint8(o);
    o += 1;
    const points: number[] = [];
    for (let k = 0; k < np * 2; k++) {
      points.push(dv.getInt16(o, true));
      o += 2;
    }
    out.push({ tick, points });
  }
  return out;
}

/** Binary snapshot of all racers: per racer 7 float32 + u32 wheel id + u8 flags (about 33 bytes). */
export function encodeSnapshot(
  tick: number,
  racers: { x: number; y: number; angle: number; chassisAngle: number; progress: number; wheelId: number; checkpoint: number; controller: 'player' | 'bot'; finished: boolean }[],
): Uint8Array {
  const per = 4 * 5 + 4 + 1 + 1;
  const buf = new Uint8Array(4 + 1 + racers.length * per);
  const dv = new DataView(buf.buffer);
  dv.setInt32(0, tick, true);
  dv.setUint8(4, racers.length);
  let o = 5;
  for (const r of racers) {
    dv.setFloat32(o, r.x, true);
    dv.setFloat32(o + 4, r.y, true);
    dv.setFloat32(o + 8, r.angle, true);
    dv.setFloat32(o + 12, r.chassisAngle, true);
    dv.setFloat32(o + 16, r.progress, true);
    dv.setUint32(o + 20, r.wheelId >>> 0, true);
    dv.setInt8(o + 24, r.checkpoint);
    dv.setUint8(o + 25, (r.controller === 'bot' ? 1 : 0) | (r.finished ? 2 : 0));
    o += per;
  }
  return buf;
}

export interface DecodedSnapshot {
  tick: number;
  racers: { seat: number; x: number; y: number; angle: number; chassisAngle: number; progress: number; wheelId: number; checkpoint: number; controller: 'player' | 'bot'; finished: boolean }[];
}

export function decodeSnapshot(buf: Uint8Array): DecodedSnapshot {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tick = dv.getInt32(0, true);
  const n = dv.getUint8(4);
  const per = 26;
  const racers: DecodedSnapshot['racers'] = [];
  for (let i = 0; i < n; i++) {
    const o = 5 + i * per;
    const flags = dv.getUint8(o + 25);
    racers.push({
      seat: i,
      x: dv.getFloat32(o, true),
      y: dv.getFloat32(o + 4, true),
      angle: dv.getFloat32(o + 8, true),
      chassisAngle: dv.getFloat32(o + 12, true),
      progress: dv.getFloat32(o + 16, true),
      wheelId: dv.getUint32(o + 20, true),
      checkpoint: dv.getInt8(o + 24),
      controller: flags & 1 ? 'bot' : 'player',
      finished: (flags & 2) !== 0,
    });
  }
  return { tick, racers };
}
