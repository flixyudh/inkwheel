import { beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_CIRCLE,
  RaceSim,
  WHEEL_LIBRARY,
  decodeInputLog,
  encodeInputLog,
  initRapier,
  replayRace,
  strokeToWheel,
  validateWheel,
  dsin,
  dcos,
  datan2,
  type WheelPoints,
} from '../src/index.js';
import { makeTrack } from './fixtures.js';

beforeAll(async () => {
  await initRapier();
});

const lib = (id: string): WheelPoints => WHEEL_LIBRARY.find((w) => w.id === id)!.points;

function timeFor(track: ReturnType<typeof makeTrack>, wheel: WheelPoints): number {
  const race = new RaceSim({ track, seats: [{ playerId: 'p1' }], seed: 1, maxTicks: 60 * 120 });
  race.submitWheel(0, 0, wheel);
  race.runToEnd();
  const r = race.results()[0]!;
  race.dispose();
  return r.finishMs ?? 1e9 - r.distance;
}

describe('deterministic maths', () => {
  it('matches Math within tolerance', () => {
    for (let a = -10; a <= 10; a += 0.37) {
      expect(Math.abs(dsin(a) - Math.sin(a))).toBeLessThan(1e-9);
      expect(Math.abs(dcos(a) - Math.cos(a))).toBeLessThan(1e-9);
    }
    for (const [y, x] of [[1, 2], [-1, 2], [3, -1], [-2, -2], [0, -1], [5, 0]] as const) {
      expect(Math.abs(datan2(y, x) - Math.atan2(y, x))).toBeLessThan(1e-7);
    }
  });
});

describe('stroke pipeline', () => {
  it('turns a drawn circle into at most 32 points with 1 m reach', () => {
    const raw = [];
    for (let i = 0; i <= 100; i++) raw.push({ x: 150 + 100 * Math.cos((i / 100) * Math.PI * 2), y: 150 + 100 * Math.sin((i / 100) * Math.PI * 2) });
    const r = strokeToWheel(raw, 300, 300);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.points.length / 2).toBeLessThanOrEqual(32);
    expect(validateWheel(r.points).ok).toBe(true);
  });
  it('ignores a stray tap', () => {
    expect(strokeToWheel([{ x: 10, y: 10 }, { x: 14, y: 12 }], 300, 300).ok).toBe(false);
  });
  it('rejects impossible wheels', () => {
    expect(validateWheel(new Array(70).fill(0)).ok).toBe(false);
    expect(validateWheel([0, 0, 900, 0]).ok).toBe(false);
    expect(validateWheel([0, 0, 1, 1]).ok).toBe(false);
    expect(validateWheel(DEFAULT_CIRCLE).ok).toBe(true);
    for (const w of WHEEL_LIBRARY) expect(validateWheel(w.points).ok, w.id).toBe(true);
  });
  it('round-trips input logs', () => {
    const log = [{ tick: 0, points: DEFAULT_CIRCLE }, { tick: 120, points: lib('spiky_3') }];
    expect(decodeInputLog(encodeInputLog(log))).toEqual(log);
  });
});

describe('shapes matter', () => {
  it('a circle finishes a flat track', () => {
    const t = timeFor(makeTrack(['flat', 'flat']), lib('round_0'));
    expect(t).toBeLessThan(60000);
  });
  it('a circle beats a gear on flat road', () => {
    const track = makeTrack(['flat', 'flat', 'flat']);
    expect(timeFor(track, lib('round_0'))).toBeLessThan(timeFor(track, lib('spiky_4')));
  });
  it('a gear beats a circle on stairs', () => {
    const track = makeTrack(['stairs', 'stairs']);
    expect(timeFor(track, lib('spiky_4'))).toBeLessThan(timeFor(track, lib('round_0')));
  });
  it('a plank beats a circle through water', () => {
    const track = makeTrack(['water', 'water']);
    expect(timeFor(track, lib('flat_1'))).toBeLessThan(timeFor(track, lib('round_0')));
  });
});

describe('determinism and replay', () => {
  it('two runs of the same bot race give identical hashes and results; replay matches', () => {
    const track = makeTrack(['flat', 'stairs', 'water', 'flat']);
    track.hints = [
      { x: 40, type: 'stairs' },
      { x: 60, type: 'flat' },
      { x: 70, type: 'water' },
      { x: 110, type: 'flat' },
    ];
    const seats = [
      { playerId: null, botTier: 'pro' as const },
      { playerId: null, botTier: 'rookie' as const },
      { playerId: null, botTier: 'ace' as const },
      { playerId: null, botTier: 'casual' as const },
    ];
    const run = () => {
      const race = new RaceSim({ track, seats, seed: 42, maxTicks: 60 * 90 });
      const hashes: number[] = [];
      while (!race.ended) {
        race.step();
        if (race.tick % 60 === 0) hashes.push(...race.seats.map((_, i) => race.hashOf(i)));
      }
      const res = race.results();
      const logs = race.inputLogs();
      race.dispose();
      return { hashes, res, logs };
    };
    const a = run();
    const b = run();
    expect(a.hashes).toEqual(b.hashes);
    expect(a.res).toEqual(b.res);
    const replayed = replayRace(track, seats, a.logs, 42, { maxTicks: 60 * 90 });
    expect(replayed.map((r) => [r.seat, r.place, r.finishMs, r.distance])).toEqual(a.res.map((r) => [r.seat, r.place, r.finishMs, r.distance]));
  });
});

describe('weather physics', () => {
  const flat = () => makeTrack(['flat'], 200);
  const withWeather = (w: NonNullable<ReturnType<typeof makeTrack>['weather']>) => ({ ...flat(), weather: w });

  it('a tailwind speeds a flat run up and a headwind slows it down', () => {
    const base = timeFor(flat(), DEFAULT_CIRCLE);
    const tail = timeFor(withWeather({ id: 'wind', windFx: 40 }), DEFAULT_CIRCLE);
    const head = timeFor(withWeather({ id: 'wind', windFx: -40 }), DEFAULT_CIRCLE);
    expect(tail).toBeLessThan(base);
    expect(head).toBeGreaterThan(base);
  });

  it('air drag slows the run', () => {
    expect(timeFor(withWeather({ id: 'sandstorm', dragK: 3 }), DEFAULT_CIRCLE)).toBeGreaterThan(timeFor(flat(), DEFAULT_CIRCLE));
  });

  it('low friction (rain) costs a gear time on stairs', () => {
    const stairs = makeTrack(['flat', 'stairs', 'flat']);
    const gear = lib('spiky_4');
    expect(timeFor({ ...stairs, weather: { id: 'rain', frictionScale: 0.4 } }, gear)).toBeGreaterThanOrEqual(timeFor(stairs, gear));
  });

  it('gusts are deterministic: two runs give the same finish', () => {
    const w = withWeather({ id: 'storm', gustFx: 60, gustPeriod: 240, windFx: 5 });
    expect(timeFor(w, DEFAULT_CIRCLE)).toBe(timeFor(w, DEFAULT_CIRCLE));
  });
});
