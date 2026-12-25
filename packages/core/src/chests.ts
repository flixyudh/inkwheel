import { ITEMS } from '@inkwheel/catalog';
import type { GameConfig } from '@inkwheel/config';
import { randomInt } from 'node:crypto';

/** Opens a chest with the odds shown to the player. Server-side randomness only. */
export function rollChest(cfg: GameConfig, kind: string, owned: Set<string>): { coins: number; items: string[] } {
  const def = cfg.economy.chests[kind];
  if (!def) return { coins: 0, items: [] };
  const coins = def.coins[0] + randomInt(def.coins[1] - def.coins[0] + 1);
  const items: string[] = [];
  for (let i = 0; i < def.items; i++) {
    const r = randomInt(10000) / 100;
    let acc = 0;
    let rarity = 'common';
    for (const [k, p] of Object.entries(def.odds)) {
      acc += p;
      if (r < acc) {
        rarity = k;
        break;
      }
    }
    const pool = ITEMS.filter((it) => it.rarity === rarity && !it.hidden && (it.sources.includes('chest') || it.sources.includes('shop')) && !items.includes(it.id));
    const fresh = pool.filter((p) => !owned.has(p.id));
    const from = fresh.length ? fresh : pool;
    if (from.length) items.push(from[randomInt(from.length)]!.id);
  }
  return { coins, items };
}

const RARITY_ORDER = ['common', 'rare', 'epic', 'legendary'];

export type GachaKind = 'regular' | 'premium';

/**
 * Opens `count` shop chests with the odds the player was shown. Server-side randomness only.
 * A ten-open holds at least one item of `tenMin` or better; a pity counter (premium) forces a legendary
 * once `pity` items have passed without one. Returns the items in the order they are revealed and the new counter.
 */
export function rollGacha(cfg: GameConfig, kind: GachaKind, count: number, owned: Set<string>, opensSinceLegendary: number): { items: string[]; opens: number } {
  const g = cfg.economy.gacha[kind];
  const items: string[] = [];
  let opens = opensSinceLegendary;
  const rank = (r: string) => RARITY_ORDER.indexOf(r);
  const pickRarity = (floor: number): string => {
    // Odds below the floor are folded into the floor so the shown odds stay the relative weights.
    const entries = Object.entries(g.odds).filter(([r]) => rank(r) >= floor);
    const total = entries.reduce((a, [, p]) => a + p, 0);
    const r = (randomInt(1_000_000) / 1_000_000) * total;
    let acc = 0;
    for (const [k, p] of entries) {
      acc += p;
      if (r < acc) return k;
    }
    return entries.at(-1)?.[0] ?? 'common';
  };
  const pickItem = (rarity: string): string | null => {
    const pool = ITEMS.filter((it) => it.rarity === rarity && !it.hidden && (it.sources.includes('chest') || it.sources.includes('shop')));
    const unique = pool.filter((p) => !items.includes(p.id));
    const fresh = unique.filter((p) => !owned.has(p.id));
    const from = fresh.length ? fresh : unique.length ? unique : pool;
    return from.length ? from[randomInt(from.length)]!.id : null;
  };
  const rarityOf = (id: string) => ITEMS.find((i) => i.id === id)?.rarity ?? 'common';
  const rolled: string[] = [];
  for (let i = 0; i < count; i++) {
    const pityHit = g.pity > 0 && opens + 1 >= g.pity;
    const r = pityHit ? 'legendary' : pickRarity(0);
    const id = pickItem(r);
    if (id) {
      items.push(id);
      rolled.push(r);
    }
    opens = r === 'legendary' ? 0 : opens + 1;
  }
  if (count >= 10 && g.tenMin && !rolled.some((r) => rank(r) >= rank(g.tenMin))) {
    // Lift the last item to the guaranteed rarity.
    const lift = pickItem(pickRarity(rank(g.tenMin)));
    if (lift) {
      items[items.length - 1] = lift;
      if (rarityOf(lift) === 'legendary') opens = 0;
    }
  }
  return { items, opens };
}
