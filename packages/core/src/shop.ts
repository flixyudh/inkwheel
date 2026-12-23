import { ITEMS, type CatalogItem } from '@inkwheel/catalog';
import type { GameConfig } from '@inkwheel/config';
import { getDb } from '@inkwheel/db';
import { Prng, hashString } from '@inkwheel/sim';

/** Items with admin overrides applied (prices, hidden). */
export async function catalogItems(): Promise<CatalogItem[]> {
  const rows = await getDb().selectFrom('catalog_overrides').selectAll().execute();
  if (!rows.length) return [...ITEMS];
  const ov = new Map(rows.map((r) => [r.item_id as string, (typeof r.data === 'string' ? JSON.parse(r.data) : r.data) as Partial<CatalogItem>]));
  return ITEMS.map((i) => (ov.has(i.id) ? { ...i, ...ov.get(i.id)!, id: i.id } : i));
}

export function priceOf(item: CatalogItem, cfg: GameConfig): { coinPrice: number | null; gemPrice: number | null } {
  const p = cfg.economy.prices;
  const coin = item.coinPrice ?? (item.rarity === 'common' ? p.common : item.rarity === 'rare' ? p.rare : item.rarity === 'epic' ? p.epic : null);
  const gem = item.gemPrice ?? (item.rarity === 'rare' ? p.rareGems : item.rarity === 'epic' ? p.epicGems : item.rarity === 'legendary' ? p.legendaryGems : null);
  return { coinPrice: coin, gemPrice: gem };
}

/** The daily shop: same six items all day for a player, picked by rarity weights, owned items skipped. */
export function dailyShop(playerId: string, day: string, items: CatalogItem[], owned: Set<string>, cfg: GameConfig): CatalogItem[] {
  const rng = new Prng(hashString(`${playerId}:${day}:shop`));
  const pool = items.filter((i) => !i.hidden && i.sources.includes('shop') && !owned.has(i.id) && ['common', 'rare', 'epic'].includes(i.rarity));
  const out: CatalogItem[] = [];
  const w = cfg.economy.shopWeights as Record<string, number>;
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  let guard = 0;
  while (out.length < cfg.economy.dailyShopSize && pool.length && guard++ < 500) {
    let r = rng.next() * total;
    let rarity = 'common';
    for (const [k, v] of Object.entries(w)) {
      if ((r -= v) < 0) {
        rarity = k;
        break;
      }
    }
    const cands = pool.filter((p) => p.rarity === rarity && !out.includes(p));
    const from = cands.length ? cands : pool.filter((p) => !out.includes(p));
    if (!from.length) break;
    out.push(from[Math.floor(rng.next() * from.length)]!);
  }
  return out;
}

