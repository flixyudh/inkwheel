import itemsJson from '../data/items.json' with { type: 'json' };
import type { CatalogItem } from './items-types.js';

export * from './worlds.js';
export * from './items-types.js';
export * from './missions.js';
export * from './quickchat.js';
export * from './botnames.js';
export * from './chests.js';
export * from './track-index.js';

export const ITEMS: readonly CatalogItem[] = itemsJson as CatalogItem[];
export const ITEMS_BY_ID: ReadonlyMap<string, CatalogItem> = new Map(ITEMS.map((i) => [i.id, i]));
export const STARTER_ITEMS: readonly string[] = ITEMS.filter((i) => i.sources.includes('starter')).map((i) => i.id);
