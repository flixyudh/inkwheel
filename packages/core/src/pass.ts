import { ITEMS } from '@inkwheel/catalog';
import type { GameConfig } from '@inkwheel/config';
import type { PassTier, RewardBundle } from '@inkwheel/proto';
import { Prng } from '@inkwheel/sim';

/**
 * Builds a season's 50 pass tiers (GDD Season pass): the free track holds 30 rewards with 300
 * gems in total, 8 cosmetics and 1 season rider; the Gold track has a reward on every tier with
 * 2 legendary sets, 12 epics, emotes, 600 gems and the season title.
 */
export function generatePassTiers(seasonNumber: number, cfg: GameConfig): PassTier[] {
  const rng = new Prng(9000 + seasonNumber);
  const n = cfg.pass.tiers;
  const seasonItems = ITEMS.filter((i) => i.season === seasonNumber);
  const legendarySets = seasonItems.filter((i) => i.rarity === 'legendary');
  const seasonExclusive = seasonItems.filter((i) => i.rarity === 'season');
  const epics = ITEMS.filter((i) => i.rarity === 'epic' && i.sources.includes('pass')).concat(ITEMS.filter((i) => i.rarity === 'epic' && i.sources.some((s) => s === 'shop' || s === 'chest'))).slice(0, 12);
  const commons = ITEMS.filter((i) => i.rarity === 'common' && !i.sources.includes('starter') && i.slot !== 'emote');
  const rares = ITEMS.filter((i) => i.rarity === 'rare' && i.sources.includes('shop'));
  const emotes = ITEMS.filter((i) => i.slot === 'emote' && (i.rarity === 'rare' || i.rarity === 'epic'));
  const seasonRider = seasonExclusive.find((i) => i.slot === 'rider') ?? seasonExclusive[0];
  const tiers: PassTier[] = Array.from({ length: n }, (_, k) => ({ tier: k + 1, free: null, gold: null }));
  // Free track: 30 rewards on a regular pattern.
  const freeTiers = Array.from({ length: n }, (_, k) => k + 1).filter((t) => t % 5 !== 2 && t % 5 !== 4).slice(0, 30);
  let gemsLeft = 300;
  let cosmetics = 0;
  freeTiers.forEach((t, idx) => {
    let r: RewardBundle;
    if (t === n && seasonRider) r = { items: [seasonRider.id] };
    else if (idx % 3 === 1 && gemsLeft > 0) {
      const g = Math.min(gemsLeft, 30);
      gemsLeft -= g;
      r = { gems: g };
    } else if (idx % 3 === 2 && cosmetics < 8) {
      cosmetics++;
      r = { items: [(cosmetics % 2 ? rng.pick(commons) : rng.pick(rares)).id] };
    } else r = { coins: 300 + 50 * Math.floor(t / 10) };
    tiers[t - 1]!.free = r;
  });
  if (gemsLeft > 0) tiers[n - 2]!.free = { gems: (tiers[n - 2]!.free?.gems ?? 0) + gemsLeft };
  // Gold track: every tier.
  const goldItems = [...legendarySets, ...epics.slice(0, 12), ...emotes.slice(0, 6), ...seasonExclusive.filter((i) => i !== seasonRider)];
  let gi = 0;
  let goldGems = 600;
  for (let t = 1; t <= n; t++) {
    let r: RewardBundle;
    if (t % 4 === 0 && goldGems > 0) {
      const g = Math.min(goldGems, 50);
      goldGems -= g;
      r = { gems: g };
    } else if (gi < goldItems.length && t % 4 !== 2) {
      r = { items: [goldItems[gi++]!.id] };
    } else r = { coins: 500 + 50 * Math.floor(t / 10) };
    tiers[t - 1]!.gold = r;
  }
  tiers[n - 1]!.gold = { ...(tiers[n - 1]!.gold ?? {}), items: [...(tiers[n - 1]!.gold?.items ?? [])], chest: 'pass' };
  return tiers;
}

export function passTierFor(passXp: number, cfg: GameConfig): { tier: number; into: number } {
  const t = Math.floor(passXp / cfg.pass.xpPerTier);
  return { tier: t, into: passXp - t * cfg.pass.xpPerTier };
}
