import { ITEMS } from '@inkwheel/catalog';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ItemArt, SNAPSHOT_SLOTS } from '../src/locker/art.js';
import { BURSTS, GLYPHS } from '../src/locker/glyphs.js';
import { collectionOf } from '../src/locker/util.js';

/** Markup with React's generated ids removed, so two renders of the same art compare equal. */
const markup = (id: string) => renderToStaticMarkup(createElement(ItemArt, { id, size: 96 })).replace(/ id="[^"]*"/g, '').replace(/url\(#[^)]*\)/g, 'url(#x)').replace(/clip-path="[^"]*"/g, '');

describe('locker item art', () => {
  it('draws every vector item and gives no two items the same picture', () => {
    const seen = new Map<string, string>();
    for (const it of ITEMS) {
      if (SNAPSHOT_SLOTS.has(it.slot)) continue;
      const m = markup(it.id);
      expect(m.length, it.id).toBeGreaterThan(200);
      const prior = seen.get(m);
      expect(prior, `${it.id} (${it.name.en}) looks the same as ${prior}`).toBeUndefined();
      seen.set(m, it.id);
    }
    expect(seen.size).toBe(ITEMS.filter((i) => !SNAPSHOT_SLOTS.has(i.slot)).length);
  });

  it('gives every rider and vehicle its own model or colours (they are drawn from the real 3D model)', () => {
    for (const slot of ['rider', 'vehicle']) {
      const sigs = new Set<string>();
      const list = ITEMS.filter((i) => i.slot === slot);
      for (const it of list) {
        const { animated: _a, ...rest } = it.assets as Record<string, unknown>;
        sigs.add(JSON.stringify(rest));
      }
      expect(sigs.size, slot).toBe(list.length);
    }
  });

  it('has a shape for every trail particle and an effect for every burst', () => {
    for (const it of ITEMS) {
      const a = it.assets as Record<string, string>;
      if (it.slot === 'trail') expect(GLYPHS[a.particle!], it.id).toBeTruthy();
      if (it.slot === 'burst') expect(BURSTS[a.effect!], it.id).toBeTruthy();
    }
  });

  it('names a collection for set items', () => {
    const rider = ITEMS.find((i) => i.set === 'world_meadow')!;
    expect(collectionOf(rider)).toBe('Meadow Run');
    expect(collectionOf(ITEMS.find((i) => !i.set)!)).toBeNull();
  });
});
