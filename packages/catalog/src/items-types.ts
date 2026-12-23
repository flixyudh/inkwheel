export type ItemSlot = 'rider' | 'vehicle' | 'ink' | 'trail' | 'burst' | 'emote' | 'pose' | 'frame' | 'banner';
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary' | 'season';
export type ItemSource = 'shop' | 'chest' | 'pass' | 'league' | 'event' | 'level' | 'tour' | 'featured' | 'starter';

export const ITEM_SLOTS: ItemSlot[] = ['rider', 'vehicle', 'ink', 'trail', 'burst', 'emote', 'pose', 'frame', 'banner'];

export interface CatalogItem {
  id: string;
  slot: ItemSlot;
  rarity: Rarity;
  set: string | null;
  sources: ItemSource[];
  coinPrice: number | null;
  gemPrice: number | null;
  season: number | null;
  releaseDate: string;
  /** Parameters for the client's procedural models, materials and effects. */
  assets: Record<string, unknown>;
  name: { en: string; id: string };
  hidden: boolean;
}
