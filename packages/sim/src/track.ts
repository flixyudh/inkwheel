/**
 * Track data. A track is a 2D side view: x runs forward, y runs up, units are metres.
 * Every angle is stored as a number in the data (never computed with Math.sin or Math.cos).
 */

export type Surface =
  | 'road'
  | 'grass'
  | 'wood'
  | 'stone'
  | 'metal'
  | 'ice'
  | 'snow'
  | 'mud'
  | 'sand'
  | 'bounce'
  | 'conveyor'
  | 'rail'
  | 'glass'
  | 'cloud'
  | 'candy'
  | 'caramel'
  | 'coral'
  /** Light bridge that only long flat shapes rest on. */
  | 'span';

export interface SurfaceProps {
  friction: number;
  restitution: number;
}

/** Friction and restitution per surface (GDD Terrain behaviour). Wheels have friction 1.0. */
export const SURFACES: Record<Surface, SurfaceProps> = {
  road: { friction: 0.9, restitution: 0 },
  grass: { friction: 0.85, restitution: 0 },
  wood: { friction: 0.85, restitution: 0 },
  stone: { friction: 0.9, restitution: 0 },
  metal: { friction: 0.75, restitution: 0 },
  ice: { friction: 0.05, restitution: 0 },
  snow: { friction: 0.6, restitution: 0 },
  mud: { friction: 0.9, restitution: 0 },
  sand: { friction: 0.9, restitution: 0 },
  bounce: { friction: 0.9, restitution: 1.4 },
  conveyor: { friction: 0.9, restitution: 0 },
  rail: { friction: 1.0, restitution: 0 },
  glass: { friction: 0.6, restitution: 0 },
  cloud: { friction: 0.7, restitution: 0.6 },
  candy: { friction: 0.9, restitution: 0 },
  caramel: { friction: 1.0, restitution: 0 },
  coral: { friction: 0.85, restitution: 0 },
  span: { friction: 0.9, restitution: 0 },
};

/** A static chain of segments: ground, a platform, a bar. */
export interface Piece {
  /** x, y pairs. */
  pts: number[];
  surface: Surface;
  /** Surface speed along +x for conveyors and rails, m/s (negative runs backwards). */
  conveyor?: number;
  /** Breaks this many ticks after a wheel first touches it (cracking ice). */
  crumbleTicks?: number;
}

export type ZoneKind = 'water' | 'mud' | 'sand' | 'snow' | 'kelp' | 'caramel' | 'wind' | 'lift' | 'lava';

/** An axis-aligned area that applies a force rule. */
export interface Zone {
  kind: ZoneKind;
  x0: number;
  x1: number;
  y0: number;
  /** For water and drag zones, y1 is the surface. */
  y1: number;
  /** Wind and lift force on the vehicle, newtons. */
  fx?: number;
  fy?: number;
}

export type MoverShape = { kind: 'box'; hx: number; hy: number } | { kind: 'bar'; pts: number[] };

/** A kinematic body that follows keyframes: [tick, x, y, angle] repeating every `period` ticks. */
export interface Mover {
  shape: MoverShape;
  surface: Surface;
  period: number;
  /** Flat list of [tick, x, y, angle] tuples, tick in [0, period). */
  keys: number[];
  /** Touching it is a fall (pistons with spikes, swinging hazards). */
  hazard?: boolean;
  visual: 'platform' | 'piston' | 'gear' | 'pendulum' | 'log' | 'crate' | 'rock';
}

export type HintType =
  | 'flat'
  | 'hills'
  | 'stairs'
  | 'climb'
  | 'water'
  | 'gap'
  | 'ice'
  | 'snow'
  | 'mud'
  | 'sand'
  | 'wind'
  | 'rail'
  | 'bounce'
  | 'conveyor'
  | 'lift'
  | 'lava'
  | 'platforms'
  | 'gears'
  | 'jump';

export interface Hint {
  x: number;
  type: HintType;
}

export interface Checkpoint {
  x: number;
  /** Respawn point for the axle. */
  sx: number;
  sy: number;
}

export interface Decoration {
  x: number;
  y: number;
  /** Depth into the screen (z in 3D), metres. Racer lanes sit at 0 to 4. */
  z: number;
  model: string;
  scale: number;
  rotY: number;
}

/**
 * The physics of a race's weather. The server resolves it from the live config and sends it with the room state,
 * so every racer, the server and the replay check run the same numbers. All fields are optional (clear weather has none).
 */
export interface WeatherPhysics {
  id: string;
  /** Multiplies every terrain surface's friction (rain 0.75). */
  frictionScale?: number;
  /** Air drag on the wheel, newtons per m/s of speed. */
  dragK?: number;
  /** Steady push on the rider along x, newtons (negative is a headwind). */
  windFx?: number;
  /** Peak extra push of the gusts, newtons, and the time of one gust cycle in ticks. */
  gustFx?: number;
  gustPeriod?: number;
}

export interface Track {
  id: string;
  worldId: number;
  index: number;
  name: string;
  /** Target time for a good racer, ms. */
  targetMs: number;
  start: { x: number; y: number };
  finishX: number;
  killY: number;
  pieces: Piece[];
  zones: Zone[];
  movers: Mover[];
  checkpoints: Checkpoint[];
  hints: Hint[];
  decorations: Decoration[];
  /** Physics twists set by events. */
  gravityScale?: number;
  surfaceOverride?: Surface;
  /** The race's weather physics (same for every racer). */
  weather?: WeatherPhysics;
}

/** Interpolates a mover's keyframes at a tick. */
export function moverPose(m: Mover, tick: number): { x: number; y: number; a: number } {
  const t = ((tick % m.period) + m.period) % m.period;
  const k = m.keys;
  const n = k.length / 4;
  let i = 0;
  while (i < n - 1 && k[(i + 1) * 4]! <= t) i++;
  const t0 = k[i * 4]!;
  const x0 = k[i * 4 + 1]!;
  const y0 = k[i * 4 + 2]!;
  const a0 = k[i * 4 + 3]!;
  const j = i + 1 < n ? i + 1 : 0;
  const t1 = j === 0 ? m.period : k[j * 4]!;
  const x1 = k[j * 4 + 1]!;
  const y1 = k[j * 4 + 2]!;
  const a1 = k[j * 4 + 3]!;
  const span = t1 - t0;
  const f = span > 0 ? (t - t0) / span : 0;
  return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, a: a0 + (a1 - a0) * f };
}

/** Highest ground or platform surface at x, or null. Used for respawn and wheel lift. */
export function surfaceHeightAt(track: Track, x: number, belowY = Infinity): number | null {
  let best: number | null = null;
  for (const p of track.pieces) {
    const pts = p.pts;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i]!;
      const ay = pts[i + 1]!;
      const bx = pts[i + 2]!;
      const by = pts[i + 3]!;
      const lo = ax < bx ? ax : bx;
      const hi = ax < bx ? bx : ax;
      if (x < lo || x > hi) continue;
      const y = bx === ax ? (ay > by ? ay : by) : ay + ((by - ay) * (x - ax)) / (bx - ax);
      if (y <= belowY && (best === null || y > best)) best = y;
    }
  }
  return best;
}

/** Next hints in front of x, up to `range` metres ahead. */
export function hintsAhead(track: Track, x: number, range: number): Hint[] {
  const out: Hint[] = [];
  for (const h of track.hints) if (h.x >= x - 2 && h.x <= x + range) out.push(h);
  return out;
}
