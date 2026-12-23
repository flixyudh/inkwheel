import { BOT_LOOKAHEAD, TICK_HZ, WHEEL_REACH_Q } from './constants.js';
import { WHEEL_LIBRARY, type LibraryWheel, type WheelCategory } from './library.js';
import { Prng } from './prng.js';
import type { WheelPoints } from './stroke.js';
import { hintsAhead, type HintType, type Track } from './track.js';

export type BotTier = 'rookie' | 'casual' | 'racer' | 'pro' | 'ace';
export const BOT_TIERS: readonly BotTier[] = ['rookie', 'casual', 'racer', 'pro', 'ace'];

export interface BotTierParams {
  /** Reaction delay range in seconds. */
  reaction: [number, number];
  wrongShapeChance: number;
  /** Shape noise amplitude in grid units (1/256 m). */
  noise: number;
}

/** GDD bot table. Live values come from config (`bots.tiers`); these are the defaults. */
export const DEFAULT_BOT_TIERS: Record<BotTier, BotTierParams> = {
  rookie: { reaction: [1.4, 2.0], wrongShapeChance: 0.3, noise: 22 },
  casual: { reaction: [0.9, 1.4], wrongShapeChance: 0.18, noise: 14 },
  racer: { reaction: [0.6, 0.9], wrongShapeChance: 0.1, noise: 14 },
  pro: { reaction: [0.35, 0.6], wrongShapeChance: 0.05, noise: 7 },
  ace: { reaction: [0.25, 0.35], wrongShapeChance: 0.02, noise: 3 },
};

/**
 * Weighted shape choice per obstacle type. Weights come from the section evaluation in
 * packages/catalog (scripts/gen-tracks.ts --eval): the fastest shapes through each section.
 */
export const HINT_SHAPES: Record<HintType, Partial<Record<WheelCategory, number>>> = {
  flat: { round: 10 },
  hills: { round: 9, spiky: 1 },
  jump: { round: 9, spiky: 1 },
  stairs: { spiky: 6, other: 5, flat: 1 },
  climb: { round: 8, spiky: 2 },
  water: { flat: 6, spiky: 5 },
  gap: { round: 8, spiky: 2 },
  ice: { round: 8, spiky: 2 },
  snow: { round: 8, spiky: 2 },
  mud: { round: 7, spiky: 3 },
  sand: { round: 7, spiky: 3 },
  wind: { round: 10 },
  rail: { round: 6, spiky: 3, hook: 1 },
  bounce: { spiky: 6, other: 4 },
  conveyor: { round: 9, spiky: 1 },
  lift: { round: 9, spiky: 1 },
  lava: { round: 9, other: 1 },
  platforms: { round: 5, spiky: 5 },
  gears: { other: 6, oval: 4 },
};

const BY_CAT: Record<WheelCategory, LibraryWheel[]> = {
  round: [],
  spiky: [],
  flat: [],
  hook: [],
  oval: [],
  other: [],
};
for (const w of WHEEL_LIBRARY) BY_CAT[w.cat].push(w);
const CATS: WheelCategory[] = ['round', 'spiky', 'flat', 'hook', 'oval', 'other'];

function pickWeighted(rng: Prng, weights: Partial<Record<WheelCategory, number>>): WheelCategory {
  let total = 0;
  for (const c of CATS) total += weights[c] ?? 0;
  let r = rng.next() * total;
  for (const c of CATS) {
    r -= weights[c] ?? 0;
    if (r < 0) return c;
  }
  return 'round';
}

/** Adds hand-like noise and re-normalises the reach to exactly 1.0 m. Integer-safe and deterministic. */
export function noisyWheel(rng: Prng, base: WheelPoints, noise: number): WheelPoints {
  if (noise <= 0) return base.slice();
  const pts: number[] = [];
  for (let i = 0; i < base.length; i++) pts.push(base[i]! + rng.int(-noise, noise));
  let far = 0;
  for (let i = 0; i < pts.length; i += 2) {
    const r = Math.sqrt(pts[i]! * pts[i]! + pts[i + 1]! * pts[i + 1]!);
    if (r > far) far = r;
  }
  const out: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    let v = Math.round((pts[i]! * WHEEL_REACH_Q) / far);
    if (v > WHEEL_REACH_Q) v = WHEEL_REACH_Q;
    if (v < -WHEEL_REACH_Q) v = -WHEEL_REACH_Q;
    out.push(v);
  }
  return out;
}

export interface BotDecision {
  tick: number;
  points: WheelPoints;
  cat: WheelCategory;
}

/**
 * A bot "draws" by the same rules as a person: it reads the next 30 m, picks a shape from the
 * 40-wheel library, waits its tier's reaction delay and sometimes picks the wrong shape.
 */
export class BotBrain {
  readonly tier: BotTier;
  private readonly params: BotTierParams;
  private readonly rng: Prng;
  private currentCat: WheelCategory | null = null;
  private pending: BotDecision | null = null;
  private lastHintX = -Infinity;

  constructor(tier: BotTier, seed: number, params?: BotTierParams) {
    this.tier = tier;
    this.params = params ?? DEFAULT_BOT_TIERS[tier];
    this.rng = new Prng(seed);
  }

  private reactionTicks(): number {
    const [lo, hi] = this.params.reaction;
    const sec = lo + (hi - lo) * this.rng.next();
    return Math.round(sec * TICK_HZ);
  }

  private choose(want: WheelCategory): BotDecision['points'] {
    let cat = want;
    if (this.rng.next() < this.params.wrongShapeChance) {
      const others = CATS.filter((c) => c !== want);
      cat = this.rng.pick(others);
    }
    const base = this.rng.pick(BY_CAT[cat]);
    this.pendingCat = cat;
    return noisyWheel(this.rng, base.points, this.params.noise);
  }
  private pendingCat: WheelCategory = 'round';

  /** First wheel, drawn during the intro. */
  firstWheel(track: Track, startTick: number): BotDecision {
    const hint = hintsAhead(track, track.start.x, BOT_LOOKAHEAD)[0];
    const want = pickWeighted(this.rng, HINT_SHAPES[hint?.type ?? 'flat']);
    const points = this.choose(want);
    this.currentCat = this.pendingCat;
    return { tick: startTick + this.reactionTicks(), points, cat: this.pendingCat };
  }

  /**
   * Called every 6 ticks with the racer's x. Returns a wheel when one is due this tick.
   */
  think(track: Track, x: number, tick: number): BotDecision | null {
    if (this.pending && tick >= this.pending.tick) {
      const d = this.pending;
      this.pending = null;
      this.currentCat = d.cat;
      return d;
    }
    if (this.pending) return null;
    const ahead = hintsAhead(track, x, BOT_LOOKAHEAD);
    for (const h of ahead) {
      if (h.x <= this.lastHintX) continue;
      // React when the obstacle is close enough that the reaction delay lands just before it.
      this.lastHintX = h.x;
      const want = pickWeighted(this.rng, HINT_SHAPES[h.type]);
      if (want === this.currentCat) return null;
      const points = this.choose(want);
      this.pending = { tick: tick + this.reactionTicks(), points, cat: this.pendingCat };
      return null;
    }
    return null;
  }
}

/** Picks a spread of bot tiers around a room's average rating (GDD: a spread, not 7 copies). */
export function tiersForRating(avgRating: number, count: number, rng: Prng): BotTier[] {
  const centre = avgRating < 1300 ? 1 : avgRating < 1550 ? 2 : avgRating < 1800 ? 3 : 4;
  const out: BotTier[] = [];
  for (let i = 0; i < count; i++) {
    const r = rng.next();
    const off = r < 0.2 ? -1 : r > 0.8 ? 1 : 0;
    let idx = centre + off;
    if (idx < 0) idx = 0;
    if (idx > 4) idx = 4;
    out.push(BOT_TIERS[idx]!);
  }
  return out;
}

/** Bot tier closest to a player's rating, used when a bot takes over a dropped seat. */
export function tierForRating(rating: number): BotTier {
  if (rating < 1150) return 'rookie';
  if (rating < 1400) return 'casual';
  if (rating < 1650) return 'racer';
  if (rating < 1900) return 'pro';
  return 'ace';
}
