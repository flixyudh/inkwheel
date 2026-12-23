/**
 * Authoring script: builds the 240-item launch catalog (GDD Cosmetics catalog) and writes
 * data/items.json. Items are never deleted once released, so ids are frozen in the file.
 * Run: pnpm --filter @inkwheel/catalog gen:items
 */
import { writeFileSync } from 'node:fs';
import { Prng } from '@inkwheel/sim';
import { WORLDS } from '../src/worlds.js';
import type { CatalogItem, ItemSlot, Rarity } from '../src/items-types.js';

const rng = new Prng(20261222);
const items: CatalogItem[] = [];
const PALETTE = ['#FC5929', '#2F6BFF', '#22A05B', '#F2A900', '#A855F7', '#FF6FB5', '#16A085', '#E74C3C', '#5DADE2', '#F0B429', '#1E1B2E', '#FFFFFF', '#8D6E63', '#00BCD4', '#CDDC39', '#FF9800'];
const COLOR_NAMES: Record<string, [string, string]> = {
  '#FC5929': ['Ember', 'Bara'], '#2F6BFF': ['Cobalt', 'Kobalt'], '#22A05B': ['Fern', 'Pakis'], '#F2A900': ['Honey', 'Madu'],
  '#A855F7': ['Violet', 'Ungu'], '#FF6FB5': ['Bubblegum', 'Permen Karet'], '#16A085': ['Lagoon', 'Laguna'], '#E74C3C': ['Cherry', 'Ceri'],
  '#5DADE2': ['Sky', 'Langit'], '#F0B429': ['Sunny', 'Cerah'], '#1E1B2E': ['Midnight', 'Tengah Malam'], '#FFFFFF': ['Snow', 'Salju'],
  '#8D6E63': ['Cocoa', 'Kakao'], '#00BCD4': ['Aqua', 'Akua'], '#CDDC39': ['Lime', 'Limau'], '#FF9800': ['Tangerine', 'Jeruk'],
};
const COIN: Record<Rarity, number | null> = { common: 1500, rare: 4000, epic: 12000, legendary: null, season: null };
const GEM: Record<Rarity, number | null> = { common: null, rare: 100, epic: 300, legendary: 1200, season: null };

const RIDERS = ['fox', 'cat', 'bear', 'frog', 'robot', 'penguin', 'panda', 'owl', 'bunny', 'dino', 'monkey', 'duck'];
const RIDER_NAMES: Record<string, [string, string]> = {
  fox: ['Fox', 'Rubah'], cat: ['Cat', 'Kucing'], bear: ['Bear', 'Beruang'], frog: ['Frog', 'Katak'], robot: ['Robot', 'Robot'], penguin: ['Penguin', 'Penguin'],
  panda: ['Panda', 'Panda'], owl: ['Owl', 'Burung Hantu'], bunny: ['Bunny', 'Kelinci'], dino: ['Dino', 'Dino'], monkey: ['Monkey', 'Monyet'], duck: ['Duck', 'Bebek'],
};
const BODIES = ['kart', 'buggy', 'scooter', 'bathtub', 'shoe', 'teacup', 'rocket', 'sled', 'cart', 'boat', 'barrel', 'box'];
const BODY_NAMES: Record<string, [string, string]> = {
  kart: ['Kart', 'Gokar'], buggy: ['Buggy', 'Bagi'], scooter: ['Scooter', 'Skuter'], bathtub: ['Bathtub', 'Bak Mandi'], shoe: ['Sneaker', 'Sepatu'], teacup: ['Teacup', 'Cangkir'],
  rocket: ['Rocket', 'Roket'], sled: ['Sled', 'Kereta Salju'], cart: ['Mine Cart', 'Lori'], boat: ['Boat', 'Perahu'], barrel: ['Barrel', 'Tong'], box: ['Crate', 'Peti'],
};
const INK_STYLES = ['solid', 'dashed', 'glow', 'chalk', 'marker', 'rainbow', 'pixel', 'neon'];
const TRAILS = ['dots', 'stars', 'bubbles', 'sparks', 'leaves', 'hearts', 'notes', 'smoke', 'snow', 'petals'];
const BURSTS = ['pop', 'ring', 'confetti', 'splash', 'zap', 'flower', 'puff', 'shine'];
const EMOTES = ['wave', 'cheer', 'laugh', 'thumbs', 'clap', 'dance', 'shrug', 'wow', 'sleep', 'flex', 'heart', 'cool', 'cry', 'angry', 'think'];
const POSES = ['victory', 'dab', 'bow', 'jump', 'point', 'spin'];
const FRAMES = ['round', 'ribbon', 'star', 'gear', 'wave', 'leaf'];
const BANNERS = ['stripes', 'dots', 'waves', 'checks', 'zigzag', 'stars'];

let n = 0;
function add(slot: ItemSlot, rarity: Rarity, name: [string, string], assets: Record<string, unknown>, extra: Partial<CatalogItem> = {}) {
  n++;
  const id = `${slot}_${String(n).padStart(3, '0')}`;
  const sources: CatalogItem['sources'] = extra.sources ?? (rarity === 'legendary' ? ['shop', 'pass'] : rarity === 'season' ? ['pass'] : ['shop', 'chest']);
  items.push({
    id,
    slot,
    rarity,
    set: extra.set ?? null,
    sources,
    coinPrice: sources.includes('shop') ? COIN[rarity] : null,
    gemPrice: sources.includes('shop') ? GEM[rarity] : null,
    season: extra.season ?? (rarity === 'season' || extra.set?.startsWith('s1_') ? 1 : null),
    releaseDate: '2027-01-04',
    assets,
    name: { en: name[0], id: name[1] },
    hidden: false,
  });
}

const RARITY_PLAN: Record<ItemSlot, Record<Rarity, number>> = {
  rider: { common: 6, rare: 6, epic: 4, legendary: 2, season: 1 },
  vehicle: { common: 6, rare: 6, epic: 4, legendary: 2, season: 1 },
  ink: { common: 10, rare: 9, epic: 6, legendary: 4, season: 2 },
  trail: { common: 8, rare: 7, epic: 5, legendary: 3, season: 2 },
  burst: { common: 6, rare: 5, epic: 3, legendary: 2, season: 1 },
  emote: { common: 10, rare: 8, epic: 6, legendary: 2, season: 2 },
  pose: { common: 3, rare: 3, epic: 3, legendary: 1, season: 1 },
  frame: { common: 10, rare: 9, epic: 6, legendary: 3, season: 2 },
  banner: { common: 10, rare: 9, epic: 6, legendary: 3, season: 2 },
};
const RARITIES: Rarity[] = ['common', 'rare', 'epic', 'legendary', 'season'];

// World sets: rider, vehicle, ink and trail for each of the 12 worlds (World Tour stars).
for (const w of WORLDS) {
  const set = `world_${w.key}`;
  const c = w.accent;
  const nm = w.name;
  add('rider', 'rare', [`${nm.en} Rider`, `Pembalap ${nm.id}`], { base: RIDERS[(w.id - 1) % RIDERS.length], colors: [c, '#FFFFFF'], hat: w.key }, { set, sources: ['tour'] });
  add('vehicle', 'rare', [`${nm.en} Ride`, `Kendaraan ${nm.id}`], { body: BODIES[(w.id - 1) % BODIES.length], colors: [c, '#1E1B2E'] }, { set, sources: ['tour'] });
  add('ink', 'rare', [`${nm.en} Ink`, `Tinta ${nm.id}`], { color: c, style: 'marker' }, { set, sources: ['tour'] });
  add('trail', 'rare', [`${nm.en} Trail`, `Jejak ${nm.id}`], { particle: TRAILS[(w.id - 1) % TRAILS.length], color: c }, { set, sources: ['tour'] });
}
// Season 1 legendary sets.
for (const [i, theme] of (['clockwork_carnival', 'starlight'] as const).entries()) {
  const set = `s1_${theme}`;
  const c = i === 0 ? '#C9A227' : '#7C4DFF';
  const label: [string, string] = i === 0 ? ['Carnival', 'Karnaval'] : ['Starlight', 'Cahaya Bintang'];
  add('rider', 'legendary', [`${label[0]} Rider`, `Pembalap ${label[1]}`], { base: i === 0 ? 'robot' : 'owl', colors: [c, '#FFFFFF'], hat: theme, animated: true }, { set, sources: ['pass', 'featured'] });
  add('vehicle', 'legendary', [`${label[0]} Ride`, `Kendaraan ${label[1]}`], { body: i === 0 ? 'teacup' : 'rocket', colors: [c, '#FFFFFF'], animated: true }, { set, sources: ['pass', 'featured'] });
  add('ink', 'legendary', [`${label[0]} Ink`, `Tinta ${label[1]}`], { color: c, style: i === 0 ? 'rainbow' : 'glow', animated: true }, { set, sources: ['pass', 'featured'] });
  add('trail', 'legendary', [`${label[0]} Trail`, `Jejak ${label[1]}`], { particle: i === 0 ? 'notes' : 'stars', color: c }, { set, sources: ['pass', 'featured'] });
}
// Fill each slot to its launch count with generated variations.
const COUNTS: Record<ItemSlot, number> = { rider: 24, vehicle: 24, ink: 40, trail: 30, burst: 20, emote: 30, pose: 12, frame: 30, banner: 30 };
for (const slot of Object.keys(COUNTS) as ItemSlot[]) {
  const have = items.filter((i) => i.slot === slot);
  const plan = { ...RARITY_PLAN[slot] };
  for (const it of have) plan[it.rarity] = Math.max(0, plan[it.rarity] - 1);
  const planned = RARITIES.reduce((a, r) => a + plan[r], 0);
  const deficit = COUNTS[slot] - have.length - planned;
  if (deficit > 0) {
    plan.common += Math.ceil(deficit / 2);
    plan.rare += Math.floor(deficit / 2);
  }
  let k = 0;
  for (const rarity of RARITIES) {
    for (let j = 0; j < plan[rarity] && items.filter((i) => i.slot === slot).length < COUNTS[slot]; j++) {
      k++;
      const col = PALETTE[(k * 5 + slot.length) % PALETTE.length]!;
      const cn = COLOR_NAMES[col]!;
      const anim = rarity === 'epic' || rarity === 'legendary' || rarity === 'season';
      const seasonTag = rarity === 'season' ? ' S1' : '';
      switch (slot) {
        case 'rider': {
          const base = RIDERS[(k + 3) % RIDERS.length]!;
          add(slot, rarity, [`${cn[0]} ${RIDER_NAMES[base]![0]}${seasonTag}`, `${RIDER_NAMES[base]![1]} ${cn[1]}${seasonTag}`], { base, colors: [col, PALETTE[(k + 7) % PALETTE.length]], hat: rng.pick(['none', 'cap', 'helmet', 'crown', 'beanie', 'headband']), animated: anim });
          break;
        }
        case 'vehicle': {
          const body = BODIES[(k + 5) % BODIES.length]!;
          add(slot, rarity, [`${cn[0]} ${BODY_NAMES[body]![0]}${seasonTag}`, `${BODY_NAMES[body]![1]} ${cn[1]}${seasonTag}`], { body, colors: [col, '#1E1B2E'], animated: anim });
          break;
        }
        case 'ink': {
          const style = anim ? rng.pick(['glow', 'rainbow', 'neon']) : rng.pick(['solid', 'dashed', 'chalk', 'marker', 'pixel']);
          add(slot, rarity, [`${cn[0]} ${style[0]!.toUpperCase()}${style.slice(1)} Ink${seasonTag}`, `Tinta ${style} ${cn[1]}${seasonTag}`], { color: col, style, animated: anim });
          break;
        }
        case 'trail': {
          const particle = TRAILS[k % TRAILS.length]!;
          add(slot, rarity, [`${cn[0]} ${particle[0]!.toUpperCase()}${particle.slice(1)}${seasonTag}`, `Jejak ${particle} ${cn[1]}${seasonTag}`], { particle, color: col, density: anim ? 2 : 1 });
          break;
        }
        case 'burst': {
          const effect = BURSTS[k % BURSTS.length]!;
          add(slot, rarity, [`${cn[0]} ${effect[0]!.toUpperCase()}${effect.slice(1)}${seasonTag}`, `Ledakan ${effect} ${cn[1]}${seasonTag}`], { effect, color: col, sound: `burst_${effect}` });
          break;
        }
        case 'emote': {
          const anim2 = EMOTES[k % EMOTES.length]!;
          add(slot, rarity, [`${anim2[0]!.toUpperCase()}${anim2.slice(1)}${k > EMOTES.length ? ' II' : ''}${seasonTag}`, `Emote ${anim2}${k > EMOTES.length ? ' II' : ''}${seasonTag}`], { anim: anim2, sound: `emote_${anim2}`, icon: anim2 });
          break;
        }
        case 'pose': {
          const p = POSES[k % POSES.length]!;
          add(slot, rarity, [`${p[0]!.toUpperCase()}${p.slice(1)}${k > POSES.length ? ' II' : ''}${seasonTag}`, `Pose ${p}${k > POSES.length ? ' II' : ''}${seasonTag}`], { anim: p });
          break;
        }
        case 'frame': {
          const f = FRAMES[k % FRAMES.length]!;
          add(slot, rarity, [`${cn[0]} ${f[0]!.toUpperCase()}${f.slice(1)} Frame${seasonTag}`, `Bingkai ${f} ${cn[1]}${seasonTag}`], { style: f, color: col, glow: anim });
          break;
        }
        case 'banner': {
          const b = BANNERS[k % BANNERS.length]!;
          add(slot, rarity, [`${cn[0]} ${b[0]!.toUpperCase()}${b.slice(1)} Banner${seasonTag}`, `Spanduk ${b} ${cn[1]}${seasonTag}`], { pattern: b, colors: [col, PALETTE[(k + 3) % PALETTE.length]], animated: anim });
          break;
        }
      }
    }
  }
}
// Starter items: three starter riders, a starter vehicle and the four free emotes are free (source: level).
const starters = ['rider', 'rider', 'rider', 'vehicle', 'ink', 'emote', 'emote', 'emote', 'emote', 'pose', 'frame', 'banner', 'trail', 'burst'] as const;
const seen: Record<string, number> = {};
for (const s of starters) {
  const pool = items.filter((i) => i.slot === s && i.rarity === 'common' && !i.sources.includes('starter'));
  const idx = seen[s] ?? 0;
  seen[s] = idx + 1;
  const it = pool[idx]!;
  it.sources = ['starter'];
  it.coinPrice = null;
  it.gemPrice = null;
}
// League inks: one league-coloured ink per Ranked league, given as a season reward by peak league
// (GDD Ranked leagues). Converted from the last generic inks so item ids stay stable.
const LEAGUE_INKS: [string, string, string, string][] = [
  ['bronze', '#B87333', 'Bronze League Ink', 'Tinta Liga Perunggu'],
  ['silver', '#A8B2BD', 'Silver League Ink', 'Tinta Liga Perak'],
  ['gold', '#E0B43A', 'Gold League Ink', 'Tinta Liga Emas'],
  ['platinum', '#7FD1C7', 'Platinum League Ink', 'Tinta Liga Platinum'],
  ['diamond', '#5BC0F8', 'Diamond League Ink', 'Tinta Liga Berlian'],
  ['master', '#9B5DE5', 'Master League Ink', 'Tinta Liga Master'],
  ['legend', '#FC5929', 'Legend League Ink', 'Tinta Liga Legenda'],
];
const leaguePool = items.filter((i) => i.slot === 'ink' && i.set === null && (i.rarity === 'rare' || i.rarity === 'epic') && i.sources.includes('shop')).slice(-LEAGUE_INKS.length);
LEAGUE_INKS.forEach(([league, color, en, idn], k) => {
  const it = leaguePool[k]!;
  it.set = `league_${league}`;
  it.sources = ['league'];
  it.coinPrice = null;
  it.gemPrice = null;
  it.rarity = league === 'legend' || league === 'master' ? 'epic' : 'rare';
  it.assets = { color, style: league === 'legend' ? 'glow' : 'marker', animated: league === 'legend' || league === 'master' };
  it.name = { en, id: idn };
});
// Clan cosmetics (GDD Clans): a clan-only banner for the weekly goal's top tier, and the clan
// league season rewards (a banner and an emblem frame for every member).
const CLAN_ITEMS: [ItemSlot, string, string, string, string][] = [
  ['banner', 'clan_goal', '#004F45', 'Clan Goal Banner', 'Spanduk Target Klan'],
  ['banner', 'clan_league', '#FC5929', 'Clan League Banner', 'Spanduk Liga Klan'],
  ['frame', 'clan_league', '#FC5929', 'Clan League Frame', 'Bingkai Liga Klan'],
];
for (const [slot, set, color, en, idn] of CLAN_ITEMS) {
  const it = items.filter((i) => i.slot === slot && i.set === null && i.rarity === 'rare' && i.sources.includes('shop')).slice(-1)[0]!;
  it.set = set;
  it.sources = ['league'];
  it.coinPrice = null;
  it.gemPrice = null;
  it.assets = { ...(it.assets as Record<string, unknown>), color, pattern: set };
  it.name = { en, id: idn };
}
const bySlot: Record<string, number> = {};
const byRarity: Record<string, number> = {};
for (const it of items) {
  bySlot[it.slot] = (bySlot[it.slot] ?? 0) + 1;
  byRarity[it.rarity] = (byRarity[it.rarity] ?? 0) + 1;
}
if (items.length !== 240) throw new Error(`expected 240 items, got ${items.length}: ${JSON.stringify(bySlot)}`);
writeFileSync(new URL('../data/items.json', import.meta.url), JSON.stringify(items, null, 1));
console.log('items', items.length, bySlot, byRarity);
