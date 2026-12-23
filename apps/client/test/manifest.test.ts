import { describe, expect, it } from 'vitest';
import manifest from '../src/game/modelManifest.json';
import { merge } from '../src/game/modelLib.js';

describe('entity config overrides', () => {
  it('adds a skin to a rider without touching its model', () => {
    const out = merge(manifest, { riders: { fox: { skins: { ice: { tint: '#9FD8FF' } } } } }) as typeof manifest;
    expect((out.riders.fox as { skins: Record<string, unknown> }).skins.ice).toEqual({ tint: '#9FD8FF' });
    expect(out.riders.fox.m).toBe(manifest.riders.fox.m);
  });
  it('replaces a value and removes a key with null', () => {
    const out = merge(manifest, { props: { bush: { h: 9 }, fern: null } }) as typeof manifest;
    expect(out.props.bush.h).toBe(9);
    expect('fern' in out.props).toBe(false);
  });
  it('every manifest model reference has a pack/name shape', () => {
    const refs: string[] = [];
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) k === 'm' ? refs.push(...[x].flat() as string[]) : walk(x);
    };
    walk(manifest);
    expect(refs.length).toBeGreaterThan(50);
    for (const r of refs) expect(r).toMatch(/^[a-z-]+\/[A-Za-z0-9_-]+$/);
  });
});
