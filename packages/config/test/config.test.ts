import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, checkConfig, gemsForDonation, levelFromXp, xpForLevel, experimentVariant, diffConfig } from '../src/index.js';

describe('config', () => {
  it('defaults pass the schema and cross checks', () => {
    const r = checkConfig(DEFAULT_CONFIG);
    expect(r.errors).toEqual([]);
  });
  it('refuses unknown keys and bad odds', () => {
    expect(checkConfig({ ...DEFAULT_CONFIG, extra: 1 }).ok).toBe(false);
    const bad = structuredClone(DEFAULT_CONFIG);
    bad.economy.chests.daily!.odds.common = 10;
    expect(checkConfig(bad).ok).toBe(false);
  });
  it('refuses experiments on race physics', () => {
    const bad = structuredClone(DEFAULT_CONFIG);
    bad.experiments.push({ id: 'x', path: 'race.wrapUpMs', variants: [{ id: 'a', share: 50, value: 1 }, { id: 'b', share: 50, value: 2 }], audience: {}, startsAt: '2026-01-01', endsAt: '2027-01-01' });
    expect(checkConfig(bad).ok).toBe(false);
  });
  it('Saweria: Rp1,000 gives 7 gems after the 30% cut', () => {
    expect(gemsForDonation(DEFAULT_CONFIG, 1000)).toBe(7);
    expect(gemsForDonation(DEFAULT_CONFIG, 100)).toBe(0);
    expect(gemsForDonation(DEFAULT_CONFIG, 135715)).toBe(950);
  });
  it('level curve matches the GDD (about 39,000 XP to level 33)', () => {
    expect(xpForLevel(DEFAULT_CONFIG, 1)).toBe(300);
    let total = 0;
    for (let n = 1; n < 33; n++) total += xpForLevel(DEFAULT_CONFIG, n);
    expect(total).toBeGreaterThan(35000);
    expect(total).toBeLessThan(42000);
    expect(levelFromXp(DEFAULT_CONFIG, total).level).toBe(33);
  });
  it('experiment variants are stable', () => {
    const v = [{ id: 'a', share: 50 }, { id: 'b', share: 50 }];
    expect(experimentVariant('e1', 'p1', v)).toBe(experimentVariant('e1', 'p1', v));
  });
  it('diff flags high-risk keys', () => {
    const b = structuredClone(DEFAULT_CONFIG);
    b.economy.prices.rare = 5000;
    const d = diffConfig(DEFAULT_CONFIG, b);
    expect(d).toHaveLength(1);
    expect(d[0]!.highRisk).toBe(true);
  });
});
