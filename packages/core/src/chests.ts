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
