import type { Rarity } from './items-types.js';

/** Chest kinds and their shown drop odds (percent). Live values are overridable in config.economy.chests. */
export interface ChestDef {
  id: string;
  items: number;
  coins: [number, number];
  odds: Record<Exclude<Rarity, 'season'>, number>;
}

export const CHESTS: Record<string, ChestDef> = {
  daily: { id: 'daily', items: 1, coins: [150, 300], odds: { common: 70, rare: 25, epic: 4.5, legendary: 0.5 } },
  world: { id: 'world', items: 2, coins: [300, 600], odds: { common: 55, rare: 35, epic: 9, legendary: 1 } },
  level: { id: 'level', items: 1, coins: [200, 400], odds: { common: 60, rare: 30, epic: 9, legendary: 1 } },
  pass: { id: 'pass', items: 2, coins: [300, 500], odds: { common: 45, rare: 40, epic: 13, legendary: 2 } },
  prestige: { id: 'prestige', items: 3, coins: [800, 1200], odds: { common: 30, rare: 45, epic: 20, legendary: 5 } },
};
