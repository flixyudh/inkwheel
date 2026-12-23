import {
  GRID,
  MIN_STROKE_SHARE,
  MIN_WHEEL_LENGTH,
  WHEEL_MAX_POINTS,
  WHEEL_REACH_Q,
} from './constants.js';

/** A point in pad pixels, y pointing down (screen space). */
export interface PadPoint {
  x: number;
  y: number;
}

/**
 * A wheel as sent on the wire: x, y pairs on the 1/256 m grid, axle at 0,0, y up.
 * At most 32 points (64 numbers), every value in [-256, 256].
 */
export type WheelPoints = number[];

export type StrokeResult =
  | { ok: true; points: WheelPoints }
  | { ok: false; reason: 'too_short' | 'degenerate' };

/** Distance between consecutive raw samples, in pad pixels. */
export const SAMPLE_SPACING_PX = 4;
export const MAX_RAW_POINTS = 256;

/** Collects pointer samples the way the pad does: one every 4 px of movement, at most 256. */
export class StrokeCapture {
  readonly points: PadPoint[] = [];
  add(p: PadPoint): boolean {
    const last = this.points[this.points.length - 1];
    if (last) {
      const dx = p.x - last.x;
      const dy = p.y - last.y;
      if (dx * dx + dy * dy < SAMPLE_SPACING_PX * SAMPLE_SPACING_PX) return false;
    }
    if (this.points.length >= MAX_RAW_POINTS) return false;
    this.points.push({ x: p.x, y: p.y });
    return true;
  }
  clear(): void {
    this.points.length = 0;
  }
}

function polylineLength(pts: PadPoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    len += Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
  }
  return len;
}

/** Resamples to evenly spaced points along the polyline. */
export function resample(pts: PadPoint[], count: number): PadPoint[] {
  if (pts.length < 2) return pts.slice();
  const total = polylineLength(pts);
  if (total === 0) return [pts[0]!];
  const step = total / (count - 1);
  const out: PadPoint[] = [{ ...pts[0]! }];
  let acc = 0;
  let i = 1;
  let prev = pts[0]!;
  while (i < pts.length && out.length < count - 1) {
    const cur = pts[i]!;
    const seg = Math.sqrt((cur.x - prev.x) ** 2 + (cur.y - prev.y) ** 2);
    if (acc + seg >= step && seg > 0) {
      const t = (step - acc) / seg;
      const np = { x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t };
      out.push(np);
      prev = np;
      acc = 0;
    } else {
      acc += seg;
      prev = cur;
      i++;
    }
  }
  out.push({ ...pts[pts.length - 1]! });
  return out;
}

function perpDist(p: PadPoint, a: PadPoint, b: PadPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.sqrt((p.x - a.x) ** 2 + (p.y - a.y) ** 2);
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  const cx = a.x + t * dx;
  const cy = a.y + t * dy;
  return Math.sqrt((p.x - cx) ** 2 + (p.y - cy) ** 2);
}

/** Ramer-Douglas-Peucker simplification. */
export function rdp(pts: PadPoint[], tol: number): PadPoint[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDist(pts[i]!, pts[s]!, pts[e]!);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > tol) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i] === 1);
}

/**
 * Turns a raw stroke into a wheel, following the GDD pipeline:
 * validate, resample, simplify (at most 32 points), normalise to 1.0 m reach around the
 * centroid, flip to y-up, and quantize to the 1/256 m grid.
 */
export function strokeToWheel(raw: PadPoint[], padWidth: number, padHeight: number): StrokeResult {
  const diag = Math.sqrt(padWidth * padWidth + padHeight * padHeight);
  if (raw.length < 2 || polylineLength(raw) < MIN_STROKE_SHARE * diag) {
    return { ok: false, reason: 'too_short' };
  }
  const even = resample(raw, 128);
  let tol = 0.01 * Math.max(padWidth, padHeight);
  let simple = rdp(even, tol);
  while (simple.length > WHEEL_MAX_POINTS) {
    tol *= 1.25;
    simple = rdp(even, tol);
  }
  // Centroid of the polyline weighted by segment length (the axle).
  let cx = 0;
  let cy = 0;
  let total = 0;
  for (let i = 1; i < simple.length; i++) {
    const a = simple[i - 1]!;
    const b = simple[i]!;
    const l = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
    cx += ((a.x + b.x) / 2) * l;
    cy += ((a.y + b.y) / 2) * l;
    total += l;
  }
  if (total === 0) return { ok: false, reason: 'degenerate' };
  cx /= total;
  cy /= total;
  let far = 0;
  for (const p of simple) {
    const d = Math.sqrt((p.x - cx) ** 2 + (p.y - cy) ** 2);
    if (d > far) far = d;
  }
  if (far === 0) return { ok: false, reason: 'degenerate' };
  const out: WheelPoints = [];
  for (const p of simple) {
    const x = Math.round(((p.x - cx) / far) * WHEEL_REACH_Q);
    const y = Math.round((-(p.y - cy) / far) * WHEEL_REACH_Q);
    const last = out.length;
    if (last >= 2 && out[last - 2] === x && out[last - 1] === y) continue;
    out.push(clampQ(x), clampQ(y));
  }
  if (out.length < 4) return { ok: false, reason: 'degenerate' };
  return { ok: true, points: out };
}

function clampQ(v: number): number {
  return v < -WHEEL_REACH_Q ? -WHEEL_REACH_Q : v > WHEEL_REACH_Q ? WHEEL_REACH_Q : v;
}

export type WheelCheck = { ok: true } | { ok: false; reason: 'count' | 'bounds' | 'length' | 'reach' | 'format' };

/** Server-side check of a wheel received from a client (anti-cheat: impossible wheels). */
export function validateWheel(points: unknown): WheelCheck {
  if (!Array.isArray(points) || points.length % 2 !== 0) return { ok: false, reason: 'format' };
  if (points.length < 4 || points.length > WHEEL_MAX_POINTS * 2) return { ok: false, reason: 'count' };
  let maxR2 = 0;
  for (const v of points) {
    if (typeof v !== 'number' || !Number.isInteger(v)) return { ok: false, reason: 'format' };
    if (v < -WHEEL_REACH_Q || v > WHEEL_REACH_Q) return { ok: false, reason: 'bounds' };
  }
  let len = 0;
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i] as number;
    const y = points[i + 1] as number;
    const r2 = x * x + y * y;
    if (r2 > maxR2) maxR2 = r2;
    if (i >= 2) {
      const dx = x - (points[i - 2] as number);
      const dy = y - (points[i - 1] as number);
      len += Math.sqrt(dx * dx + dy * dy);
    }
  }
  // The farthest point must sit at the 1.0 m reach (rounding allows a few grid units).
  const r = Math.sqrt(maxR2);
  if (r < WHEEL_REACH_Q - 4 || r > WHEEL_REACH_Q + 4) return { ok: false, reason: 'reach' };
  if (len / GRID < MIN_WHEEL_LENGTH) return { ok: false, reason: 'length' };
  return { ok: true };
}

/** A stable id for a wheel shape (FNV-1a over its integers). */
export function wheelId(points: WheelPoints): number {
  let h = 0x811c9dc5;
  for (const v of points) {
    h ^= v & 0xffff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** A plain circle, used when a racer has no wheel at GO. */
export const DEFAULT_CIRCLE: WheelPoints = [
  256, 0, 237, 98, 181, 181, 98, 237, 0, 256, -98, 237, -181, 181, -237, 98, -256, 0, -237, -98, -181, -181,
  -98, -237, 0, -256, 98, -237, 181, -181, 237, -98, 256, 0,
];
