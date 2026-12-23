import { CAPSULE_RADIUS, GRID, WHEEL_MASS } from './constants.js';
import { datan2 } from './detmath.js';
import type { WheelPoints } from './stroke.js';

export interface WheelSegment {
  /** Midpoint in body space, metres. */
  mx: number;
  my: number;
  /** Endpoints in body space, metres. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  len: number;
  /** Capsule rotation (capsules are built along y). */
  rot: number;
}

/** Shape descriptors in [0, 1], computed with arithmetic and sqrt only (deterministic). */
export interface ShapeMetrics {
  /** 1 for a perfect circle: closed and every point at the same radius. */
  roundness: number;
  /** 1 for a straight line: thin compared to its length. */
  flatness: number;
  /** 1 for a sharp star or gear: many radius peaks far from the mean radius. */
  spikiness: number;
  /** 1 for an open curve that bends back on itself (L, J, question mark). */
  hookness: number;
  /** 1 for a closed, compact oval of medium aspect. */
  ovalness: number;
}

export interface WheelBuild {
  metrics: ShapeMetrics;
  segments: WheelSegment[];
  mass: number;
  inertia: number;
  /** Total stroke length, metres. */
  length: number;
  /** Points in metres, for rendering. */
  pts: number[];
}

const HALF_PI = 1.5707963267948966;

/** Builds the compound-capsule wheel from quantized points. Pure arithmetic, deterministic. */
export function buildWheel(points: WheelPoints): WheelBuild {
  const pts: number[] = [];
  for (let i = 0; i < points.length; i++) pts.push(points[i]! / GRID);
  const segments: WheelSegment[] = [];
  let total = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i]!;
    const ay = pts[i + 1]!;
    const bx = pts[i + 2]!;
    const by = pts[i + 3]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-4) continue;
    segments.push({
      mx: (ax + bx) / 2,
      my: (ay + by) / 2,
      ax,
      ay,
      bx,
      by,
      len,
      rot: datan2(dy, dx) - HALF_PI,
    });
    total += len;
  }
  // Same mass for every wheel (4 kg), spread along the stroke; axle at the origin.
  let inertia = 0;
  for (const s of segments) {
    const m = (WHEEL_MASS * s.len) / total;
    inertia += m * (s.mx * s.mx + s.my * s.my + (s.len * s.len) / 12);
  }
  if (inertia < 0.05) inertia = 0.05;
  return { segments, mass: WHEEL_MASS, inertia, length: total, pts, metrics: shapeMetrics(pts, segments, total) };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Computes the shape descriptors the terrain rules use. */
export function shapeMetrics(pts: number[], segments: WheelSegment[], total: number): ShapeMetrics {
  const n = pts.length / 2;
  // Radii along the stroke, sampled at segment midpoints weighted by length.
  let meanR = 0;
  let minR = Infinity;
  let maxR = 0;
  for (const sgm of segments) {
    const r = Math.sqrt(sgm.mx * sgm.mx + sgm.my * sgm.my);
    meanR += r * sgm.len;
  }
  meanR /= total;
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt(pts[i * 2]! * pts[i * 2]! + pts[i * 2 + 1]! * pts[i * 2 + 1]!);
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
  }
  const fx = pts[0]!;
  const fy = pts[1]!;
  const lx = pts[pts.length - 2]!;
  const ly = pts[pts.length - 1]!;
  const gap = Math.sqrt((fx - lx) * (fx - lx) + (fy - ly) * (fy - ly));
  const closed = clamp01(1 - (gap - 0.15) / 0.5);
  // Principal axes of the point cloud: thickness against length.
  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2]!;
    const y = pts[i * 2 + 1]!;
    cxx += x * x;
    cyy += y * y;
    cxy += x * y;
  }
  cxx /= n;
  cyy /= n;
  cxy /= n;
  const tr = cxx + cyy;
  const det = cxx * cyy - cxy * cxy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc;
  const l2 = Math.max(0, tr / 2 - disc);
  const aspect = l1 > 0 ? Math.sqrt(l2 / l1) : 1;
  // Radius peaks: points whose radius is a local maximum well above the mean.
  let peaks = 0;
  for (let i = 1; i < n - 1; i++) {
    const r0 = Math.sqrt(pts[i * 2 - 2]! ** 2 + pts[i * 2 - 1]! ** 2);
    const r1 = Math.sqrt(pts[i * 2]! ** 2 + pts[i * 2 + 1]! ** 2);
    const r2 = Math.sqrt(pts[i * 2 + 2]! ** 2 + pts[i * 2 + 3]! ** 2);
    if (r1 > r0 && r1 >= r2 && r1 - Math.min(r0, r2) > 0.2) peaks++;
  }
  // Total turning of the stroke (sum of exterior angles via cross and dot, no atan).
  let turning = 0;
  for (const [i, sg] of segments.entries()) {
    const nx = segments[i + 1];
    if (!nx) break;
    const ax = (sg.bx - sg.ax) / sg.len;
    const ay = (sg.by - sg.ay) / sg.len;
    const bx = (nx.bx - nx.ax) / nx.len;
    const by = (nx.by - nx.ay) / nx.len;
    const dot = ax * bx + ay * by;
    turning += 1 - dot; // 0 straight, 2 for a full reversal
  }
  const roundness = clamp01(closed * clamp01((minR / maxR - 0.55) / 0.4) * clamp01((aspect - 0.6) / 0.35));
  const flatness = clamp01((0.32 - aspect) / 0.25);
  const spikiness = clamp01(closed * clamp01((peaks - 2) / 4) * clamp01((maxR - meanR) / 0.25));
  const hookness = clamp01((1 - closed) * clamp01((turning - 1.2) / 1.5) * clamp01((aspect - 0.25) / 0.3));
  const ovalness = clamp01(closed * clamp01(1 - Math.abs(aspect - 0.5) / 0.2) * clamp01((minR / maxR - 0.2) / 0.3));
  return { roundness, flatness, spikiness, hookness, ovalness };
}

export const CAPSULE_R = CAPSULE_RADIUS;

/** Rough shape class, used by analytics (wheel_drawn) and bots. */
export type ShapeClass = 'round' | 'spiky' | 'flat' | 'hook' | 'oval' | 'other';

export function classifyWheel(points: WheelPoints): ShapeClass {
  const n = points.length / 2;
  let minR = Infinity;
  let maxR = 0;
  let sumR = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let turns = 0;
  for (let i = 0; i < n; i++) {
    const x = points[i * 2]!;
    const y = points[i * 2 + 1]!;
    const r = Math.sqrt(x * x + y * y);
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
    sumR += r;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (i > 0 && i < n - 1) {
      const ax = points[i * 2 - 2]!;
      const ay = points[i * 2 - 1]!;
      const bx = points[i * 2 + 2]!;
      const by = points[i * 2 + 3]!;
      const cross = (x - ax) * (by - y) - (y - ay) * (bx - x);
      if (cross < 0) turns++;
    }
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const thin = Math.min(w, h) / Math.max(w, h);
  const meanR = sumR / n;
  const first = { x: points[0]!, y: points[1]! };
  const last = { x: points[points.length - 2]!, y: points[points.length - 1]! };
  const closed = Math.sqrt((first.x - last.x) ** 2 + (first.y - last.y) ** 2) < 80;
  if (thin < 0.25) return 'flat';
  if (closed && minR > 0.8 * maxR) return 'round';
  if (closed && thin < 0.7 && minR > 0.3 * maxR) return 'oval';
  if (closed && meanR < 0.75 * maxR && n >= 8) return 'spiky';
  if (!closed && turns > 0 && n <= 12) return 'hook';
  return 'other';
}
