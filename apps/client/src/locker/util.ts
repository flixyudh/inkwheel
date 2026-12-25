import { ITEMS_BY_ID, WORLDS, type CatalogItem } from '@inkwheel/catalog';

export const INK = '#181C1B';

/** A stable pseudo-random number in [0, 1) for an item and a salt, so variants of the same asset still look different. */
export function rnd(id: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
function parse(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const n = m ? parseInt(m[1]!, 16) : 0x888888;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const out = (r: number, g: number, b: number) => `#${[r, g, b].map((c) => clamp(c).toString(16).padStart(2, '0')).join('')}`;
/** Blends `a` toward `b` by t (0..1). */
export function mix(a: string, b: string, t: number): string {
  const x = parse(a);
  const y = parse(b);
  return out(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}
export const lighten = (c: string, t: number) => mix(c, '#FFFFFF', t);
export const darken = (c: string, t: number) => mix(c, '#101413', t);
/** Rotates a colour's hue by `deg` (keeps it vivid): used to give a variant its own accent. */
export function hueShift(hex: string, deg: number): string {
  const [r, g, b] = parse(hex).map((v) => v / 255) as [number, number, number];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  let h = 0;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + deg + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [rr, gg, bb] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return out((rr + m) * 255, (gg + m) * 255, (bb + m) * 255);
}

export function assetsOf(it: CatalogItem | undefined): Record<string, unknown> {
  return (it?.assets ?? {}) as Record<string, unknown>;
}

/** The collection an item belongs to ("Meadow Run Set"), or null for loose items. */
export function collectionOf(it: CatalogItem, lang: 'en' | 'id' = 'en'): string | null {
  if (!it.set) return null;
  if (it.set.startsWith('world_')) {
    const w = WORLDS.find((x) => x.key === it.set!.slice(6));
    return w ? w.name[lang] : null;
  }
  if (it.set.startsWith('league_')) return it.set.slice(7).replace(/^./, (c) => c.toUpperCase()) + ' League';
  if (it.set === 's1_starlight') return 'Starlight';
  if (it.set === 's1_clockwork_carnival') return 'Clockwork Carnival';
  if (it.set === 'clan_league') return 'Clan League';
  if (it.set === 'clan_goal') return 'Clan Goal';
  return null;
}

export const itemOf = (id: string) => ITEMS_BY_ID.get(id);

/** A pale studio tint for the tile behind an item, taken from its own colour. */
export function itemTint(it: CatalogItem | undefined): string {
  const a = assetsOf(it);
  const col = ((a.colors as string[] | undefined)?.[0] ?? (a.color as string | undefined) ?? '#B0BEC5') as string;
  return mix(col, '#FFFFFF', 0.84);
}
