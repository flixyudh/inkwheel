/**
 * Authoring script: builds the 60 launch tracks (12 worlds x 5) from section templates, then
 * proves each one with the real simulation: Ace bots must finish, the target time comes from
 * their runs, and checkpoints are placed every 15 to 20 seconds of the Ace trace.
 *
 * Output: data/tracks/<id>.json and src/track-index.ts. Run: pnpm --filter @inkwheel/catalog gen:tracks
 * Math.sin is fine here: this runs once on the author's machine and only the numbers ship.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  Prng,
  RaceSim,
  initRapier,
  surfaceHeightAt,
  type Decoration,
  type Hint,
  type HintType,
  type Mover,
  type Piece,
  type Surface,
  type Track,
  type Zone,
} from '@inkwheel/sim';
import { TRACK_NAMES, WORLDS, type WorldDef } from '../src/worlds.js';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

type SectionKind =
  | 'flat'
  | 'hills'
  | 'stepsUp'
  | 'stepsDown'
  | 'climb'
  | 'puddle'
  | 'water'
  | 'gap'
  | 'ice'
  | 'snow'
  | 'mud'
  | 'sand'
  | 'quicksand'
  | 'wind'
  | 'bars'
  | 'bounce'
  | 'conveyor'
  | 'lift'
  | 'lava'
  | 'pistons'
  | 'gears'
  | 'pendulum'
  | 'crumble'
  | 'split'
  | 'kelp'
  | 'caramel'
  | 'clouds'
  | 'logs'
  | 'rockfall'
  | 'skijump';

class Builder {
  x = 0;
  y = 0;
  pieces: Piece[] = [];
  zones: Zone[] = [];
  movers: Mover[] = [];
  hints: Hint[] = [];
  cur: number[] = [];
  surf: Surface;
  minY = 0;
  starts: number[] = [];
  constructor(
    readonly rng: Prng,
    readonly base: Surface,
  ) {
    this.surf = base;
    this.cur = [-30, 0, 0, 0];
  }
  pt(x: number, y: number) {
    this.x = x;
    this.y = y;
    if (y < this.minY) this.minY = y;
    this.cur.push(r3(x), r3(y));
  }
  /** Ends the current ground piece and starts a new one at the current point with a surface. */
  surface(s: Surface) {
    if (this.cur.length >= 4) this.pieces.push({ pts: this.cur, surface: this.surf });
    this.cur = [r3(this.x), r3(this.y)];
    this.surf = s;
  }
  /** Ends the current piece and jumps to a new start (a gap). */
  jump(nx: number, ny: number, s: Surface = this.base) {
    if (this.cur.length >= 4) this.pieces.push({ pts: this.cur, surface: this.surf });
    this.x = nx;
    this.y = ny;
    this.cur = [r3(nx), r3(ny)];
    this.surf = s;
  }
  hint(type: HintType, at = this.x) {
    this.hints.push({ x: r3(at), type });
  }
  finish() {
    if (this.cur.length >= 4) this.pieces.push({ pts: this.cur, surface: this.surf });
    this.cur = [];
  }
  f(lo: number, hi: number) {
    return lo + (hi - lo) * this.rng.next();
  }
}

const SECTIONS: Record<SectionKind, (b: Builder, d: number) => void> = {
  flat(b) {
    b.hint('flat');
    b.pt(b.x + b.f(25, 45), b.y);
  },
  hills(b, d) {
    b.hint('hills');
    const n = 2 + Math.floor(b.f(0, 3));
    const amp = b.f(0.8, 1.6 + d);
    const wl = b.f(14, 22);
    const x0 = b.x;
    const y0 = b.y;
    for (let i = 1; i <= n * wl; i++) b.pt(x0 + i, y0 + amp * (1 - Math.cos((2 * Math.PI * i) / wl)) * 0.5);
    b.pt(b.x + 4, y0);
  },
  stepsUp(b, d) {
    b.hint('stairs');
    const n = 8 + Math.floor(b.f(0, 4 + 3 * d));
    const h = b.f(1.05, 1.15 + 0.1 * d);
    const tread = b.f(1.8, 2.4);
    for (let i = 0; i < n; i++) {
      b.pt(b.x, b.y + h);
      b.pt(b.x + tread, b.y);
    }
    b.pt(b.x + 6, b.y);
  },
  stepsDown(b) {
    b.hint('stairs');
    const n = 4 + Math.floor(b.f(0, 4));
    const h = b.f(0.35, 0.5);
    for (let i = 0; i < n; i++) {
      b.pt(b.x + b.f(1.1, 1.5), b.y);
      b.pt(b.x, b.y - h);
    }
    b.pt(b.x + 6, b.y);
  },
  climb(b, d) {
    b.hint('climb');
    const len = b.f(10, 13 + 2 * d);
    const rise = len * b.f(0.8, 0.95 + 0.05 * d);
    b.surface('stone');
    b.pt(b.x + len, b.y + rise);
    b.surface(b.base);
    b.pt(b.x + 8, b.y);
    b.pt(b.x + len * 2, b.y - rise * 0.7);
  },
  puddle(b) {
    b.hint('water');
    const x0 = b.x;
    const y0 = b.y;
    b.pt(x0 + 1.5, y0 - 0.9);
    b.pt(x0 + 9, y0 - 0.9);
    b.pt(x0 + 10.5, y0);
    b.zones.push({ kind: 'water', x0: r3(x0), x1: r3(x0 + 10.5), y0: r3(y0 - 1.2), y1: r3(y0 - 0.15) });
    b.pt(b.x + 4, y0);
  },
  water(b, d) {
    b.hint('water');
    const x0 = b.x;
    const y0 = b.y;
    const len = b.f(28, 38 + 10 * d);
    const depth = b.f(4.2, 5);
    b.surface('sand');
    b.pt(x0 + 3, y0 - depth);
    b.pt(x0 + len - 12, y0 - depth);
    b.pt(x0 + len, y0);
    b.surface(b.base);
    b.zones.push({ kind: 'water', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - depth - 0.5), y1: r3(y0 - 0.4) });
    b.pt(b.x + 6, y0);
  },
  gap(b, d) {
    b.hint('gap', b.x + 4);
    const rampLen = 7;
    b.pt(b.x + rampLen, b.y + 1.6);
    const gap = b.f(3.5, 5 + 2 * d);
    const top = b.y;
    // A light bridge across the gap that only long flat shapes rest on.
    b.pieces.push({ pts: [r3(b.x - 0.2), r3(top), r3(b.x + gap + 0.2), r3(top - 0.6)], surface: 'span' });
    b.jump(b.x + gap, b.y - 0.6);
    b.pt(b.x + 10, b.y - 0.8);
    b.pt(b.x + 6, b.y);
  },
  ice(b) {
    b.hint('ice');
    b.surface('ice');
    const y0 = b.y;
    const len = b.f(30, 45);
    for (let i = 1; i <= len; i += 3) b.pt(b.x + 3, y0 + Math.sin(i / 6) * 0.6);
    b.pt(b.x + 2, y0);
    b.surface(b.base);
    b.pt(b.x + 4, y0);
  },
  snow(b) {
    b.hint('snow');
    const x0 = b.x;
    const y0 = b.y;
    const len = b.f(20, 32);
    b.surface('snow');
    b.pt(x0 + 1, y0 - 1.0);
    b.pt(x0 + len - 1, y0 - 1.0);
    b.pt(x0 + len, y0);
    b.zones.push({ kind: 'snow', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - 1.3), y1: r3(y0) });
    b.surface(b.base);
    b.pt(b.x + 5, y0);
  },
  mud(b) {
    b.hint('mud');
    const x0 = b.x;
    const y0 = b.y;
    const len = b.f(16, 26);
    b.surface('mud');
    b.pt(x0 + 1, y0 - 0.9);
    b.pt(x0 + len - 1, y0 - 0.9);
    b.pt(x0 + len, y0);
    b.zones.push({ kind: 'mud', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - 1.2), y1: r3(y0) });
    b.surface(b.base);
    b.pt(b.x + 5, y0);
  },
  sand(b) {
    b.hint('sand');
    const x0 = b.x;
    const y0 = b.y;
    const len = b.f(22, 34);
    b.surface('sand');
    b.pt(x0 + 1, y0 - 0.8);
    for (let i = 3; i < len - 3; i += 3) b.pt(x0 + i, y0 - 0.8 + Math.sin(i / 3) * 0.2);
    b.pt(x0 + len - 1, y0 - 0.8);
    b.pt(x0 + len, y0);
    b.zones.push({ kind: 'sand', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - 1.1), y1: r3(y0) });
    b.surface(b.base);
    b.pt(b.x + 4, y0);
  },
  quicksand(b) {
    b.hint('sand');
    const x0 = b.x;
    const y0 = b.y;
    const len = b.f(12, 18);
    b.surface('sand');
    b.pt(x0 + 1.5, y0 - 1.6);
    b.pt(x0 + len - 1.5, y0 - 1.6);
    b.pt(x0 + len, y0);
    b.zones.push({ kind: 'sand', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - 2), y1: r3(y0 - 0.1) });
    b.surface(b.base);
    b.pt(b.x + 5, y0);
  },
  wind(b, d) {
    b.hint('wind');
    const len = b.f(30, 45);
    const head = b.rng.next() < 0.6 ? -1 : 1;
    b.zones.push({ kind: 'wind', x0: r3(b.x), x1: r3(b.x + len), y0: r3(b.y - 2), y1: r3(b.y + 12), fx: r3(head * b.f(25, 50 + 20 * d)), fy: 0 });
    for (let i = 0; i < len; i += 5) b.pt(b.x + 5, b.y + (i % 10 === 0 ? 0.3 : -0.3));
  },
  bars(b, d) {
    // Grab-rails over a ditch: hooks ride the rail straight across; anything else drops in and
    // climbs out the slow way.
    b.hint('rail', b.x);
    const y0 = b.y;
    const x0 = b.x;
    const span = b.f(24, 28 + 4 * d);
    b.pieces.push({ pts: [r3(x0 - 1), r3(y0), r3(x0 + span + 1), r3(y0)], surface: 'rail' });
    b.surface('stone');
    b.pt(x0 + 0.5, y0 - 4);
    b.pt(x0 + span - 1, y0 - 4);
    for (let i = 0; i < 4; i++) {
      b.pt(b.x + 1.8, b.y);
      b.pt(b.x, b.y + 1.0);
    }
    b.pt(b.x + 2, y0);
    b.surface(b.base);
    b.pt(Math.max(b.x, x0 + span + 2) + 6, y0);
  },
  bounce(b, d) {
    // A pit with jelly pads and a cliff: ovals bounce straight up; others climb tall steps.
    b.hint('bounce', b.x);
    const y0 = b.y;
    const drop = 2.5;
    const rise = 4 + 1.5 * d;
    b.pt(b.x + 3, y0 - drop);
    b.surface('bounce');
    b.pt(b.x + 7, y0 - drop);
    b.surface('candy');
    const top = y0 + rise;
    while (b.y < top - 0.01) {
      const h = Math.min(1.15, top - b.y);
      b.pt(b.x, b.y + h);
      b.pt(b.x + 1.8, b.y);
    }
    b.surface(b.base);
    b.pt(b.x + 8, top);
  },
  conveyor(b) {
    const fwd = b.rng.next() < 0.6;
    b.hint('conveyor');
    const len = b.f(15, 25);
    b.surface('conveyor');
    b.pt(b.x + len, b.y);
    b.surface(b.base);
    const last = b.pieces[b.pieces.length - 1]!;
    last.conveyor = fwd ? 7 : -4;
    b.pt(b.x + 4, b.y);
  },
  lift(b) {
    b.hint('lift', b.x + 3);
    const y0 = b.y;
    const gap = b.f(8, 12);
    b.zones.push({ kind: 'lift', x0: r3(b.x), x1: r3(b.x + gap), y0: r3(y0 - 12), y1: r3(y0 + 6), fx: 25, fy: 210 });
    b.jump(b.x + gap, y0 + 1.5);
    b.pt(b.x + 10, b.y);
  },
  lava(b, d) {
    b.hint('lava', b.x);
    b.hint('platforms', b.x + 2);
    const y0 = b.y;
    const n = 2 + Math.floor(b.f(0, 2));
    const x0 = b.x;
    const span = n * 7 + 4;
    b.zones.push({ kind: 'lava', x0: r3(x0), x1: r3(x0 + span), y0: r3(y0 - 12), y1: r3(y0 - 2.5) });
    for (let i = 0; i < n; i++) {
      const cx = x0 + 5 + i * 7;
      const period = 240 - 30 * d + i * 20;
      const amp = 1.2;
      b.movers.push({ shape: { kind: 'box', hx: 2.4, hy: 0.25 }, surface: 'metal', period: Math.round(period), keys: [0, r3(cx - amp), r3(y0 - 0.25), 0, Math.round(period / 2), r3(cx + amp), r3(y0 - 0.25), 0], visual: 'platform' });
    }
    b.jump(x0 + span, y0);
    b.pt(b.x + 8, y0);
  },
  pistons(b, d) {
    b.hint('platforms', b.x);
    const y0 = b.y;
    const n = 3 + Math.floor(b.f(0, 2));
    const x0 = b.x;
    b.pt(x0, y0 - 3);
    b.pt(x0 + n * 3.2 + 1, y0 - 3);
    b.pt(x0 + n * 3.2 + 1, y0 + 0.6 * n);
    for (let i = 0; i < n; i++) {
      const cx = x0 + 1.6 + i * 3.2;
      const top = y0 - 1.6 + i * 0.6;
      const period = 150 - 15 * d;
      const ph = Math.round((i * period) / n);
      const keys = [0, r3(cx), r3(top - 1.4), 0, Math.round(period / 2), r3(cx), r3(top + 0.6), 0].map((v, k) => (k % 4 === 0 ? (v + ph) % period : v));
      // Sort keyframes by tick after the phase shift.
      const pairs = [keys.slice(0, 4), keys.slice(4, 8)].sort((a, c) => a[0]! - c[0]!);
      b.movers.push({ shape: { kind: 'box', hx: 1.5, hy: 1.4 }, surface: 'metal', period, keys: pairs.flat(), visual: 'piston' });
    }
    b.pt(b.x + 8, b.y);
  },
  gears(b, d) {
    b.hint('gears', b.x);
    const y0 = b.y;
    const n = 2 + Math.floor(b.f(0, 2));
    for (let i = 0; i < n; i++) {
      b.pt(b.x + 6, y0);
      const cx = b.x + 3;
      const period = Math.round(360 - 60 * d);
      // A turning gear: a plate rotating one full turn each period, keyframed every quarter turn.
      const keys: number[] = [];
      for (let k = 0; k < 4; k++) keys.push(Math.round((k * period) / 4), r3(cx), r3(y0 + 0.2), r3(-(k * Math.PI) / 2));
      b.movers.push({ shape: { kind: 'box', hx: 2.6, hy: 0.35 }, surface: 'metal', period, keys, visual: 'gear' });
      b.pt(b.x + 6, y0);
    }
    b.pt(b.x + 6, y0);
  },
  pendulum(b, d) {
    b.hint('jump', b.x);
    const y0 = b.y;
    const n = 2 + Math.floor(b.f(0, 2));
    for (let i = 0; i < n; i++) {
      b.pt(b.x + 9, y0);
      const cx = b.x;
      const period = Math.round(200 - 30 * d + i * 15);
      const amp = 0.9;
      const keys: number[] = [];
      const steps = 8;
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        keys.push(Math.round(t * period), r3(cx), r3(y0 + 7), r3(amp * Math.sin(2 * Math.PI * t)));
      }
      b.movers.push({ shape: { kind: 'bar', pts: [0, 0, 0, -4.8] }, surface: 'metal', period, keys, hazard: true, visual: 'pendulum' });
    }
    b.pt(b.x + 8, y0);
  },
  crumble(b) {
    b.hint('ice');
    const y0 = b.y;
    const x0 = b.x;
    const len = b.f(18, 26);
    b.zones.push({ kind: 'water', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - 4), y1: r3(y0 - 1) });
    b.jump(x0, y0, 'ice');
    b.pt(x0 + len, y0);
    b.pieces.push({ pts: b.cur, surface: 'ice', crumbleTicks: 70 });
    b.cur = [];
    // Water bed under the thin ice.
    b.pieces.push({ pts: [r3(x0), r3(y0 - 3.5), r3(x0 + len), r3(y0 - 3.5), r3(x0 + len + 9), r3(y0)], surface: 'stone' });
    b.jump(x0 + len + 9, y0);
    b.pt(b.x + 6, y0);
  },
  split(b) {
    // High route (platform) and low route (water) that meet at the same checkpoint.
    b.hint('water', b.x + 6);
    const x0 = b.x;
    const y0 = b.y;
    const len = 34;
    b.pieces.push({ pts: [r3(x0 + 4), r3(y0 + 3), r3(x0 + len - 4), r3(y0 + 3)], surface: 'wood' });
    b.pieces.push({ pts: [r3(x0), r3(y0), r3(x0 + 4), r3(y0 + 3)], surface: 'wood' });
    b.surface('sand');
    b.pt(x0 + 3, y0 - 4.5);
    b.pt(x0 + len - 12, y0 - 4.5);
    b.pt(x0 + len, y0);
    b.zones.push({ kind: 'water', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - 3.5), y1: r3(y0 - 0.3) });
    b.surface(b.base);
    b.pt(b.x + 6, y0);
  },
  kelp(b) {
    b.hint('mud');
    const x0 = b.x;
    const y0 = b.y;
    const len = b.f(18, 26);
    b.surface('sand');
    b.pt(x0 + 3, y0 - 4.5);
    b.pt(x0 + len - 12, y0 - 4.5);
    b.pt(x0 + len, y0);
    b.zones.push({ kind: 'water', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - 3.5), y1: r3(y0 - 0.3) });
    b.zones.push({ kind: 'kelp', x0: r3(x0 + 3), x1: r3(x0 + len - 3), y0: r3(y0 - 3.5), y1: r3(y0 - 1.5) });
    b.zones.push({ kind: 'lift', x0: r3(x0 + len - 6), x1: r3(x0 + len - 2), y0: r3(y0 - 3.5), y1: r3(y0), fx: 30, fy: 160 });
    b.surface(b.base);
    b.pt(b.x + 5, y0);
  },
  caramel(b) {
    b.hint('mud');
    const x0 = b.x;
    const y0 = b.y;
    const len = b.f(14, 20);
    b.surface('caramel');
    b.pt(x0 + 1, y0 - 0.7);
    b.pt(x0 + len - 1, y0 - 0.7);
    b.pt(x0 + len, y0);
    b.zones.push({ kind: 'caramel', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - 1), y1: r3(y0) });
    b.surface(b.base);
    b.pt(b.x + 5, y0);
  },
  clouds(b, d) {
    b.hint('bounce', b.x + 2);
    const y0 = b.y;
    const n = 2 + Math.floor(b.f(0, 2));
    for (let i = 0; i < n; i++) {
      b.jump(b.x + b.f(3, 4 + d), y0, 'cloud');
      b.pt(b.x + 4, y0);
    }
    b.jump(b.x + b.f(3, 4), y0, b.base);
    b.pt(b.x + 6, y0);
  },
  logs(b) {
    b.hint('water');
    const x0 = b.x;
    const y0 = b.y;
    const len = b.f(24, 32);
    b.surface('sand');
    b.pt(x0 + 3, y0 - 4.5);
    b.pt(x0 + len - 12, y0 - 4.5);
    b.pt(x0 + len, y0);
    b.zones.push({ kind: 'water', x0: r3(x0), x1: r3(x0 + len), y0: r3(y0 - 3.5), y1: r3(y0 - 0.3) });
    for (let i = 0; i < 3; i++) {
      const cx = x0 + 6 + i * ((len - 12) / 2);
      const p = 180 + i * 30;
      b.movers.push({ shape: { kind: 'box', hx: 1.6, hy: 0.3 }, surface: 'wood', period: p, keys: [0, r3(cx), r3(y0 - 0.6), 0, Math.round(p / 2), r3(cx), r3(y0 - 1.0), 0], visual: 'log' });
    }
    b.surface(b.base);
    b.pt(b.x + 6, y0);
  },
  rockfall(b) {
    b.hint('jump', b.x + 3);
    const y0 = b.y;
    const n = 2;
    for (let i = 0; i < n; i++) {
      b.pt(b.x + 10, y0);
      const cx = b.x - 3;
      const p = 210 + i * 40;
      b.movers.push({ shape: { kind: 'box', hx: 0.7, hy: 0.7 }, surface: 'stone', period: p, keys: [0, r3(cx), r3(y0 + 14), 0, Math.round(p * 0.6), r3(cx), r3(y0 + 14), 0, Math.round(p * 0.8), r3(cx), r3(y0 + 0.75), 0, p - 1, r3(cx), r3(y0 + 0.75), 0], hazard: true, visual: 'rock' });
    }
    b.pt(b.x + 6, y0);
  },
  skijump(b) {
    b.hint('jump', b.x + 6);
    const y0 = b.y;
    b.surface('snow');
    b.pt(b.x + 12, y0 + 3);
    b.pt(b.x + 3, y0 + 3.6);
    b.jump(b.x + 8, y0 - 1, 'snow');
    b.pt(b.x + 14, y0 - 2.5);
    b.pt(b.x + 8, y0 - 2.5);
    b.surface(b.base);
  },
};

const POOLS: Record<string, SectionKind[]> = {
  meadow: ['flat', 'hills', 'stepsUp', 'stepsDown', 'puddle', 'gap'],
  harbor: ['flat', 'water', 'puddle', 'gap', 'logs', 'stepsUp'],
  canyon: ['stepsUp', 'stepsDown', 'climb', 'gap', 'rockfall', 'flat'],
  frostpeak: ['ice', 'snow', 'skijump', 'crumble', 'hills', 'stepsUp'],
  dunes: ['sand', 'quicksand', 'wind', 'stepsUp', 'hills', 'gap'],
  verdant: ['bars', 'stepsUp', 'water', 'logs', 'climb', 'flat'],
  neon: ['gap', 'conveyor', 'lift', 'stepsUp', 'flat', 'bars'],
  sugar: ['bounce', 'caramel', 'stepsUp', 'conveyor', 'water', 'hills'],
  ember: ['lava', 'pistons', 'stepsUp', 'climb', 'gap', 'flat'],
  skyhaven: ['gap', 'wind', 'clouds', 'bars', 'lift', 'hills'],
  coral: ['water', 'kelp', 'split', 'stepsUp', 'logs', 'flat'],
  clockwork: ['gears', 'pendulum', 'stepsUp', 'pistons', 'climb', 'conveyor'],
};
const ALL_KINDS = Object.keys(SECTIONS) as SectionKind[];
const BASE: Record<string, Surface> = {
  meadow: 'grass',
  harbor: 'wood',
  canyon: 'stone',
  frostpeak: 'snow',
  dunes: 'sand',
  verdant: 'grass',
  neon: 'metal',
  sugar: 'candy',
  ember: 'metal',
  skyhaven: 'grass',
  coral: 'coral',
  clockwork: 'metal',
};

function provisional(b: Builder) {
  const out: { x: number; sx: number; sy: number }[] = [];
  for (const x of b.starts) {
    if (x < 10) continue;
    let gy: number | null = null;
    // surfaceHeightAt needs a Track; scan the pieces directly.
    for (const p of [...b.pieces, { pts: b.cur, surface: b.base }]) {
      for (let i = 0; i + 3 < p.pts.length; i += 2) {
        const ax = p.pts[i]!, ay = p.pts[i + 1]!, bx = p.pts[i + 2]!, by = p.pts[i + 3]!;
        if (x < Math.min(ax, bx) || x > Math.max(ax, bx) || ax === bx) continue;
        const y = ay + ((by - ay) * (x - ax)) / (bx - ax);
        if (gy === null || y > gy) gy = y;
      }
    }
    if (gy !== null) out.push({ x: r3(x), sx: r3(x), sy: r3(gy + 1.35) });
  }
  return out;
}

function buildTrack(world: WorldDef, index: number, sectionCount: number, seed: number): Track {
  const rng = new Prng(seed);
  const base = BASE[world.key]!;
  const b = new Builder(rng, base);
  const difficulty = (world.id - 1) / 11 + index * 0.05;
  b.pt(18, 0);
  const pool = index === 4 && world.id === 12 ? ALL_KINDS : POOLS[world.key]!;
  let last: SectionKind | null = null;
  // The tutorial track teaches circle, then gear at the first steps, then circle again.
  const tutorial: SectionKind[] = ['flat', 'stepsUp', 'flat', 'hills', 'stepsUp', 'flat', 'stepsDown', 'flat', 'puddle', 'flat'];
  for (let i = 0; i < sectionCount; i++) {
    let k: SectionKind;
    if (world.id === 1 && index === 0) {
      b.starts.push(b.x);
      SECTIONS[tutorial[i % tutorial.length]!](b, 0);
      continue;
    }
    // The world's new idea appears at least every third section.
    if (i % 3 === 1) k = pool[0]!;
    else {
      do k = rng.pick(pool);
      while (k === last && pool.length > 1);
    }
    // Finales mix in sections from earlier worlds.
    if (index === 4 && i % 4 === 3 && world.id > 1) {
      const earlier = WORLDS.filter((w) => w.id < world.id);
      k = rng.pick(POOLS[rng.pick(earlier).key]!);
    }
    b.starts.push(b.x);
    SECTIONS[k](b, difficulty);
    last = k;
  }
  b.pt(b.x + 25, b.y);
  const finishX = b.x - 8;
  b.pt(b.x + 40, b.y);
  b.finish();
  const names = TRACK_NAMES[world.key]!;
  return {
    id: `w${String(world.id).padStart(2, '0')}t${index + 1}`,
    worldId: world.id,
    index,
    name: names[index]!.en,
    targetMs: 0,
    start: { x: 4, y: 1.25 },
    finishX: r3(finishX),
    killY: r3(b.minY - 10),
    pieces: b.pieces,
    zones: b.zones,
    movers: b.movers,
    // Provisional checkpoints at every section start; the final set is picked after proving.
    checkpoints: provisional(b),
    hints: b.hints.sort((a, c) => a.x - c.x),
    decorations: [],
  };
}

function decorate(track: Track, world: WorldDef, rng: Prng): Decoration[] {
  const out: Decoration[] = [];
  for (let x = 0; x < track.finishX + 40; x += 5 + rng.next() * 9) {
    const y = surfaceHeightAt(track, x) ?? 0;
    const back = rng.next() < 0.8;
    out.push({
      x: r3(x),
      y: r3(y),
      z: r3(back ? 6 + rng.next() * 22 : -(5 + rng.next() * 6)),
      model: rng.pick(world.props),
      scale: r3(0.7 + rng.next() * 0.9),
      rotY: r3(rng.next() * Math.PI * 2),
    });
  }
  return out;
}

/** Runs a field of Ace bots and returns the median finish tick and the leader's trace. */
function prove(track: Track, seed: number) {
  const seats = Array.from({ length: 4 }, () => ({ playerId: null, botTier: 'ace' as const }));
  const race = new RaceSim({ track, seats, seed, maxTicks: 60 * 400, wrapUpTicks: 60 * 120 });
  const trace: { tick: number; x: number }[] = [];
  while (!race.ended) {
    race.step();
    if (race.tick % 60 === 0) trace.push({ tick: race.tick, x: race.snapshot()[0]!.x });
  }
  const res = race.results();
  race.dispose();
  const times = res.filter((r) => r.finished).map((r) => r.finishMs!).sort((a, b) => a - b);
  return { finishedCount: times.length, median: times[Math.floor(times.length / 2)] ?? null, trace, res };
}

/** Diagnostics: each section alone, between two flats, raced by Ace bots and by each fixed shape. */
export async function evalSections() {
  await initRapier();
  const { WHEEL_LIBRARY } = await import('@inkwheel/sim');
  const cats = ['round', 'spiky', 'flat', 'hook', 'oval', 'other'] as const;
  const only = (process.env.KINDS ?? '').split(',').filter(Boolean) as SectionKind[];
  for (const kind of only.length ? only : ALL_KINDS) {
    for (const d of [0, 1]) {
      const b = new Builder(new Prng(5), 'grass');
      b.pt(18, 0);
      SECTIONS.flat(b, d);
      const SEC_START = b.x;
      SECTIONS[kind](b, d);
      const SEC_END = b.x;
      SECTIONS.flat(b, d);
      b.pt(b.x + 30, b.y);
      b.finish();
      const track: Track = { id: 'eval', worldId: 1, index: 0, name: 'eval', targetMs: 1, start: { x: 4, y: 1.25 }, finishX: b.x - 10, killY: b.minY - 10, pieces: b.pieces, zones: b.zones, movers: b.movers, checkpoints: [], hints: b.hints, decorations: [] };
      const row: string[] = [];
      const secStart = SEC_START;
      const secEnd = SEC_END;
      for (const c of cats) {
        const w = WHEEL_LIBRARY.find((l) => l.cat === c && (c !== 'spiky' || l.id === 'spiky_4'))!;
        const race = new RaceSim({ track, seats: [{ playerId: 'p' }], seed: 1, maxTicks: 60 * 90 });
        race.submitWheel(0, 0, w.points);
        let tIn = -1;
        let tOut = -1;
        while (!race.ended) {
          race.step();
          const x = race.stateOf(0).maxX;
          if (tIn < 0 && x >= secStart) tIn = race.tick;
          if (tOut < 0 && x >= secEnd) tOut = race.tick;
        }
        race.dispose();
        row.push(`${c}:${tIn >= 0 && tOut >= 0 ? ((tOut - tIn) / 60).toFixed(1) : 'DNF'}`);
      }
      console.log(kind.padEnd(10), d, row.join(' '));
    }
  }
}

async function main() {
  if (process.argv[2] === '--eval') return evalSections();
  await initRapier();
  mkdirSync(new URL('../data/tracks/', import.meta.url), { recursive: true });
  const index: { id: string; worldId: number; index: number; name: { en: string; id: string }; targetMs: number }[] = [];
  const only = process.argv[2];
  const failed: string[] = [];
  for (const world of WORLDS) {
    for (let t = 0; t < 5; t++) {
      const id = `w${String(world.id).padStart(2, '0')}t${t + 1}`;
      if (only && !id.startsWith(only)) continue;
      const file = new URL(`../data/tracks/${id}.json`, import.meta.url);
      if (!process.env.FORCE && existsSync(file)) {
        const t0 = JSON.parse(readFileSync(file, 'utf8')) as Track;
        index.push({ id, worldId: world.id, index: t, name: TRACK_NAMES[world.key]![t]!, targetMs: t0.targetMs });
        continue;
      }
      const targetS = t === 4 ? world.maxS : world.minS + ((world.maxS - world.minS) * (0.6 + 0.05 * t)) * 0.8;
      let sections = Math.max(4, Math.round(targetS / 9));
      let track: Track | null = null;
      let proof: ReturnType<typeof prove> | null = null;
      const maxAttempts = Number(process.env.ATTEMPTS ?? 60);
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const seed = world.id * 1000 + t * 37 + attempt * 7919;
        const cand = buildTrack(world, t, sections, seed);
        const p = prove(cand, seed);
        if (p.finishedCount < 2 || p.median === null) {
          const worst = p.res.filter((r) => !r.finished).map((r) => r.distance.toFixed(0)).join(',');
          console.log(id, 'attempt', attempt, 'not finishable by aces (stuck at', worst, 'of', (cand.finishX - cand.start.x).toFixed(0), '), rebuilding');
          continue;
        }
        const sec = p.median / 1000;
        if (sec < targetS * 0.85) {
          sections += Math.max(1, Math.round((targetS - sec) / 9));
          console.log(id, 'too short', sec.toFixed(1), '-> sections', sections);
          continue;
        }
        if (sec > targetS * 1.2 && sections > 4) {
          sections -= Math.max(1, Math.round((sec - targetS) / 9));
          console.log(id, 'too long', sec.toFixed(1), '-> sections', sections);
          continue;
        }
        track = cand;
        proof = p;
        break;
      }
      if (!track || !proof) {
        console.error(`FAILED ${id}: could not prove`);
        failed.push(id);
        continue;
      }
      track.targetMs = proof.median!;
      // Checkpoints every ~17 s of the leading Ace's run.
      const prov = track.checkpoints;
      const cps: typeof prov = [];
      for (let s = 17; s * 60 < proof.median! * 0.06; s += 17) {
        const sample = proof.trace.find((p) => p.tick >= s * 60);
        if (!sample) break;
        const pick = [...prov].reverse().find((c) => c.x <= sample.x && (cps.length === 0 || c.x > cps[cps.length - 1]!.x));
        if (pick) cps.push(pick);
      }
      track.checkpoints = cps;
      track.decorations = decorate(track, world, new Prng(world.id * 77 + t));
      writeFileSync(new URL(`../data/tracks/${id}.json`, import.meta.url), JSON.stringify(track));
      index.push({ id, worldId: world.id, index: t, name: TRACK_NAMES[world.key]![t]!, targetMs: track.targetMs });
      console.log(id, 'ok', (track.targetMs / 1000).toFixed(1), 's, checkpoints', cps.length, 'pieces', track.pieces.length);
    }
  }
  if (failed.length) throw new Error(`tracks not proven: ${failed.join(', ')}`);
  if (!only) {
    const src = `// Generated by scripts/gen-tracks.ts. Do not edit by hand.
export interface TrackIndexEntry { id: string; worldId: number; index: number; name: { en: string; id: string }; targetMs: number }
export const TRACK_INDEX: TrackIndexEntry[] = ${JSON.stringify(index, null, 1)};
`;
    writeFileSync(new URL('../src/track-index.ts', import.meta.url), src);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
