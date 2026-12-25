/**
 * The live config document. Every tunable number in the GDD lives here, in versioned rows in
 * PostgreSQL, cached in Valkey and fetched by clients at start-up. The schema refuses anything
 * that would change race performance per player (physics constants are not config).
 */
import { Type as T, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

const Int = (min = 0, max = 1e12) => T.Integer({ minimum: min, maximum: max });
const Num = (min = 0, max = 1e12) => T.Number({ minimum: min, maximum: max });
const BotTier = T.Union([T.Literal('rookie'), T.Literal('casual'), T.Literal('racer'), T.Literal('pro'), T.Literal('ace')]);

export const ConfigSchema = T.Object(
  {
    client: T.Object({
      minVersion: T.String(),
      flags: T.Record(T.String(), T.Boolean()),
      /** Partial switches (Live-ops spec: Partial switches). */
      switches: T.Object({
        rankedQueue: T.Boolean(),
        shopPurchases: T.Boolean(),
        realMoneyPurchases: T.Boolean(),
        friendsRooms: T.Boolean(),
        rewardedAds: T.Boolean(),
        chatRegional: T.Boolean(),
        chatGlobal: T.Boolean(),
        disabledChannels: T.Array(T.String()),
        disabledEvents: T.Array(T.String()),
      }),
      blockedCountries: T.Array(T.String({ minLength: 2, maxLength: 2 })),
      languages: T.Array(T.String()),
    }),
    race: T.Object({
      fillWindowMs: T.Object({ quick: Int(1000, 60000), ranked: Int(1000, 60000), event: Int(1000, 60000) }),
      introMs: Int(0, 10000),
      countdownMs: Int(0, 10000),
      wrapUpMs: Int(1000, 120000),
      idleHandOffMs: Int(5000, 120000),
      hiddenTabTakeoverMs: Int(1000, 60000),
      leavePenaltyLp: Int(0, 100),
      friendsRoomIdleCloseMs: Int(60000, 86400000),
      kickBanMs: Int(0, 86400000),
    }),
    /**
     * Entity config overrides. The client ships apps/client/src/game/modelManifest.json; whatever is here is deep-merged
     * over it at boot (an object merges, anything else replaces, null removes a key). Add a skin, resize a prop or point
     * a key at another model file without a client build. See docs/content-guide.md.
     */
    content: T.Object({
      entities: T.Record(T.String(), T.Unknown()),
    }),
    /**
     * Race weather (visual and physics). The server rolls or reads the weather for each race and sends the resolved
     * numbers with the room state, so everyone in a race, the server and the replay check use the same physics.
     * Ranked and World Tour are always clear, and a race in non-clear weather writes no best time.
     */
    weather: T.Object({
      enabled: T.Boolean(),
      /** Weather id (clear, rain, storm, snow, wind, fog, sandstorm, or any id the client has effects for) to its physics. */
      types: T.Record(
        T.String(),
        T.Object({
          /** Multiplies every terrain surface's friction. */
          frictionScale: Num(0.1, 2),
          /** Air drag on the wheel, newtons per m/s. */
          dragK: Num(0, 10),
          /** Steady push on the rider, newtons. Its sign is set per race by windDir. */
          windFx: Num(0, 200),
          /** Peak extra push of gusts, newtons, and the length of one gust cycle in ticks (60 per second). */
          gustFx: Num(0, 300),
          gustPeriod: Int(30, 3600),
          /** Which way the wind blows: 'random' rolls head or tail per race, 'head' always against the racers, 'tail' with them. */
          windDir: T.Union([T.Literal('random'), T.Literal('head'), T.Literal('tail')]),
        }),
      ),
      /** Quick Play odds: world id ('default' for any other) to weather id to weight. A weight of 0 never rolls. */
      worldWeights: T.Record(T.String(), T.Record(T.String(), Num(0, 1000))),
    }),
    bots: T.Object({
      tiers: T.Record(BotTier, T.Object({ reaction: T.Tuple([Num(0.05, 5), Num(0.05, 5)]), wrongShapeChance: Num(0, 1), noise: Int(0, 64) })),
      newPlayerRookieRaces: Int(0, 20),
    }),
    matchmaking: T.Object({
      ratingWindowStart: Int(0, 2000),
      ratingWindowStep: Int(0, 2000),
      ratingWindowEveryMs: Int(100, 60000),
      regions: T.Array(T.String()),
      recentTracksAvoid: Int(0, 20),
      botResultWeight: Num(0, 1),
    }),
    rewards: T.Object({
      xpFinish: Int(),
      xpPlacement: T.Array(Int(), { minItems: 8, maxItems: 8 }),
      xpFriendDaily: Int(),
      coinsPlacement: T.Array(Int(), { minItems: 8, maxItems: 8 }),
      passXpRace: Int(),
      passXpTop3: Int(),
      clanPointsRace: Int(),
      worldChestStars: T.Array(Int(1, 15), { minItems: 1, maxItems: 5 }),
      clanPointsTop3: Int(),
      clanPointsMission: Int(),
      duplicateRefundRate: Num(0, 1),
      duplicateRefundNoPrice: Int(),
      dailyGiftCoins: Int(),
      voidedRaceAsFirst: T.Boolean(),
    }),
    levels: T.Object({
      maxLevel: Int(1, 200),
      xpBase: Int(),
      xpStep: Int(),
      coinsPerLevel: Int(),
      cosmeticEvery: Int(1, 50),
      prestigeXp: Int(),
      unlocks: T.Object({ quick: Int(), ranked: Int(), tour: Int(), friends: Int(), event: Int(), clans: Int(), missions: Int(), shop: Int() }),
    }),
    missions: T.Object({
      dailyCount: Int(1, 10),
      weeklyCount: Int(1, 20),
      daily: T.Object({ coins: Int(), passXp: Int(), xp: Int() }),
      weekly: T.Object({ coins: Int(), passXp: Int(), xp: Int() }),
      freeRerollsPerDay: Int(0, 10),
      adRerollsPerDay: Int(0, 10),
      rerollCoinCost: Int(),
    }),
    pass: T.Object({
      tiers: Int(1, 200),
      xpPerTier: Int(),
      bonusTierCoins: Int(),
      opensOnDay: Int(0, 30),
      skipGems: Int(),
      skipWeeklyCap: Int(0, 100),
      goldPassGems: Int(),
      goldPassPlus10Gems: Int(),
    }),
    leagues: T.Object({
      lpByPlace: T.Array(T.Integer(), { minItems: 8, maxItems: 8 }),
      lpPerDivision: Int(1, 1000),
      protectRaces: Int(0, 20),
      legendSize: Int(1, 10000),
      seasonRewardGems: T.Record(T.String(), Int()),
      placementRaces: Int(0, 10),
    }),
    economy: T.Object({
      prices: T.Object({ common: Int(), rare: Int(), epic: Int(), rareGems: Int(), epicGems: Int(), legendaryGems: Int() }),
      chests: T.Record(T.String(), T.Object({ items: Int(0, 10), coins: T.Tuple([Int(), Int()]), odds: T.Record(T.String(), Num(0, 100)) })),
      /** Shop chests: Regular (coins) and Premium (gems), each opened once or ten at a time. Odds are shown before buying. */
      gacha: T.Object({
        enabled: T.Boolean(),
        regular: T.Object({ price: Int(), tenPrice: Int(), odds: T.Record(T.String(), Num(0, 100)), tenMin: T.String(), pity: Int(0, 1000) }),
        premium: T.Object({ price: Int(), tenPrice: Int(), odds: T.Record(T.String(), Num(0, 100)), tenMin: T.String(), pity: Int(0, 1000) }),
      }),
      dailyShopSize: Int(1, 20),
      shopWeights: T.Record(T.String(), Num(0, 1000)),
      nameChangeGems: Int(),
      noAdsGems: Int(),
      starterPack: T.Object({ enabled: T.Boolean(), gems: Int(), coins: Int(), item: T.String(), showAfterRace: Int(), hoursAvailable: Int() }),
    }),
    monetization: T.Object({
      ads: T.Object({
        enabled: T.Boolean(),
        provider: T.String(),
        rewarded: T.Object({ enabled: T.Boolean(), placements: T.Array(T.String()), dailyCap: Int(0, 100), shopFreeCoinsPerDay: Int(0, 50), shopFreeCoins: Int() }),
        interstitial: T.Object({ enabled: T.Boolean(), everyNRaces: Int(1, 50), minSecondsBetween: Int(0, 3600), skipFirstSessions: Int(0, 50), skipIfPayer: T.Boolean() }),
      }),
      donations: T.Object({
        enabled: T.Boolean(),
        /** Payment providers by priority. Saweria first. */
        providers: T.Array(T.Union([T.Literal('saweria'), T.Literal('trakteer'), T.Literal('sociabuzz')])),
        /** Share kept by the operator before conversion, percent. */
        cutPercent: Num(0, 100),
        /** Rupiah per gem after the cut (Rp1,000 donated gives 7 gems). */
        rupiahPerGem: Num(1, 1e6),
        minDonationIdr: Int(0, 1e9),
        orderCodeTtlHours: Int(1, 24 * 30),
        pageUrls: T.Record(T.String(), T.String()),
      }),
    }),
    limits: T.Object({
      spendMonthlyIdr: T.Record(T.String(), Int()),
      chatMessageMax: Int(1, 1000),
      chatMinIntervalMs: Int(0, 60000),
      chatGlobalPer10s: Int(1, 100),
      friendsMax: Int(1, 10000),
      pendingRequestsMax: Int(1, 1000),
    }),
    notifications: T.Object({ pushDailyCap: Int(0, 20), quietStart: Int(0, 23), quietEnd: Int(0, 23), pushOptInAfterRaces: Int(0, 100) }),
    chat: T.Object({ slowModeSeconds: Int(0, 3600), retentionDays: Int(1, 3650) }),
    moderation: T.Object({ strikeReviewThreshold: Int(1, 100), leaveWarnPer24h: Int(1, 100), scriptedMinMs: Int(0, 1000), reactionMinMs: Int(0, 2000) }),
    seasons: T.Object({ lengthWeeks: Int(1, 52), rankedPoolSize: Int(1, 60) }),
    experiments: T.Array(
      T.Object({
        id: T.String(),
        path: T.String(),
        variants: T.Array(T.Object({ id: T.String(), share: Int(0, 100), value: T.Unknown() }), { minItems: 2, maxItems: 4 }),
        audience: T.Object({ newPlayersOnly: T.Optional(T.Boolean()), countries: T.Optional(T.Array(T.String())), minLevel: T.Optional(Int()), maxLevel: T.Optional(Int()) }),
        startsAt: T.String(),
        endsAt: T.String(),
      }),
    ),
  },
  { additionalProperties: false },
);

export type GameConfig = Static<typeof ConfigSchema>;

export const DEFAULT_CONFIG: GameConfig = {
  client: {
    minVersion: '1.0.0',
    flags: {},
    switches: {
      rankedQueue: true,
      shopPurchases: true,
      realMoneyPurchases: true,
      friendsRooms: true,
      rewardedAds: true,
      chatRegional: true,
      chatGlobal: true,
      disabledChannels: [],
      disabledEvents: [],
    },
    // EEA (EU 27 plus Iceland, Liechtenstein, Norway) and the UK.
    blockedCountries: ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB'],
    languages: ['en', 'id'],
  },
  race: {
    fillWindowMs: { quick: 8000, ranked: 15000, event: 8000 },
    introMs: 3000,
    countdownMs: 3000,
    wrapUpMs: 20000,
    idleHandOffMs: 30000,
    hiddenTabTakeoverMs: 5000,
    leavePenaltyLp: 10,
    friendsRoomIdleCloseMs: 30 * 60 * 1000,
    kickBanMs: 10 * 60 * 1000,
  },
  content: { entities: {} },
  weather: {
    enabled: true,
    types: {
      clear: { frictionScale: 1, dragK: 0, windFx: 0, gustFx: 0, gustPeriod: 600, windDir: 'random' },
      rain: { frictionScale: 0.75, dragK: 0, windFx: 0, gustFx: 0, gustPeriod: 600, windDir: 'random' },
      storm: { frictionScale: 0.75, dragK: 0.2, windFx: 0, gustFx: 45, gustPeriod: 360, windDir: 'random' },
      snow: { frictionScale: 0.85, dragK: 0.5, windFx: 0, gustFx: 0, gustPeriod: 600, windDir: 'random' },
      wind: { frictionScale: 1, dragK: 0, windFx: 30, gustFx: 0, gustPeriod: 600, windDir: 'random' },
      fog: { frictionScale: 1, dragK: 0, windFx: 0, gustFx: 0, gustPeriod: 600, windDir: 'random' },
      sandstorm: { frictionScale: 1, dragK: 1, windFx: 25, gustFx: 0, gustPeriod: 600, windDir: 'head' },
    },
    worldWeights: {
      default: { clear: 70, rain: 15, wind: 10, fog: 5 },
      '1': { clear: 60, rain: 20, wind: 15, fog: 5 },
      '2': { clear: 40, rain: 25, storm: 15, fog: 15, wind: 5 },
      '3': { clear: 50, wind: 25, sandstorm: 15, fog: 10 },
      '4': { snow: 50, clear: 30, wind: 10, fog: 10 },
      '5': { clear: 30, sandstorm: 35, wind: 35 },
      '6': { rain: 40, fog: 25, clear: 25, storm: 10 },
      '7': { clear: 40, rain: 35, fog: 15, storm: 10 },
      '8': { clear: 70, rain: 15, wind: 10, fog: 5 },
      '9': { clear: 60, wind: 20, sandstorm: 20 },
      '10': { clear: 40, wind: 40, fog: 10, rain: 10 },
      '11': { clear: 70, fog: 20, storm: 10 },
      '12': { clear: 60, fog: 20, rain: 20 },
    },
  },
  bots: {
    tiers: {
      rookie: { reaction: [1.4, 2.0], wrongShapeChance: 0.3, noise: 22 },
      casual: { reaction: [0.9, 1.4], wrongShapeChance: 0.18, noise: 14 },
      racer: { reaction: [0.6, 0.9], wrongShapeChance: 0.1, noise: 14 },
      pro: { reaction: [0.35, 0.6], wrongShapeChance: 0.05, noise: 7 },
      ace: { reaction: [0.25, 0.35], wrongShapeChance: 0.02, noise: 3 },
    },
    newPlayerRookieRaces: 3,
  },
  matchmaking: { ratingWindowStart: 100, ratingWindowStep: 100, ratingWindowEveryMs: 2000, regions: ['sea'], recentTracksAvoid: 5, botResultWeight: 0.5 },
  rewards: {
    xpFinish: 100,
    xpPlacement: [60, 45, 30, 15, 0, 0, 0, 0],
    xpFriendDaily: 100,
    coinsPlacement: [60, 45, 35, 25, 15, 15, 15, 15],
    passXpRace: 100,
    passXpTop3: 25,
    clanPointsRace: 10,
    // World Tour: each world has 15 stars; chests open at these totals, the last holds the world set.
    worldChestStars: [5, 10, 15],
    clanPointsTop3: 5,
    clanPointsMission: 20,
    duplicateRefundRate: 0.5,
    duplicateRefundNoPrice: 400,
    dailyGiftCoins: 100,
    voidedRaceAsFirst: true,
  },
  levels: {
    maxLevel: 50,
    xpBase: 300,
    xpStep: 60,
    coinsPerLevel: 200,
    cosmeticEvery: 5,
    prestigeXp: 6000,
    unlocks: { quick: 1, ranked: 8, tour: 1, friends: 3, event: 5, clans: 10, missions: 1, shop: 1 },
  },
  missions: {
    dailyCount: 3,
    weeklyCount: 7,
    daily: { coins: 150, passXp: 150, xp: 50 },
    weekly: { coins: 300, passXp: 400, xp: 250 },
    freeRerollsPerDay: 1,
    adRerollsPerDay: 1,
    rerollCoinCost: 300,
  },
  pass: { tiers: 50, xpPerTier: 800, bonusTierCoins: 50, opensOnDay: 3, skipGems: 150, skipWeeklyCap: 10, goldPassGems: 950, goldPassPlus10Gems: 1900 },
  leagues: {
    lpByPlace: [30, 22, 15, 8, 0, -6, -12, -18],
    lpPerDivision: 100,
    protectRaces: 3,
    legendSize: 500,
    seasonRewardGems: { bronze: 20, silver: 40, gold: 80, platinum: 140, diamond: 220, master: 350, legend: 500 },
    placementRaces: 3,
  },
  economy: {
    prices: { common: 1500, rare: 4000, epic: 12000, rareGems: 100, epicGems: 300, legendaryGems: 1200 },
    chests: {
      daily: { items: 1, coins: [150, 300], odds: { common: 70, rare: 25, epic: 4.5, legendary: 0.5 } },
      world: { items: 2, coins: [300, 600], odds: { common: 55, rare: 35, epic: 9, legendary: 1 } },
      level: { items: 1, coins: [200, 400], odds: { common: 60, rare: 30, epic: 9, legendary: 1 } },
      pass: { items: 2, coins: [300, 500], odds: { common: 45, rare: 40, epic: 13, legendary: 2 } },
      prestige: { items: 3, coins: [800, 1200], odds: { common: 30, rare: 45, epic: 20, legendary: 5 } },
    },
    gacha: {
      enabled: true,
      // Regular chest: coins. A ten-open costs nine and holds at least one rare.
      regular: { price: 2000, tenPrice: 18000, odds: { common: 65, rare: 27, epic: 7, legendary: 1 }, tenMin: 'rare', pity: 0 },
      // Premium chest: gems. Never a common; a ten-open costs nine, holds at least one epic, and a legendary is guaranteed by the 40th item.
      premium: { price: 150, tenPrice: 1350, odds: { common: 0, rare: 55, epic: 37, legendary: 8 }, tenMin: 'epic', pity: 40 },
    },
    dailyShopSize: 6,
    shopWeights: { common: 50, rare: 35, epic: 15 },
    nameChangeGems: 500,
    noAdsGems: 450,
    starterPack: { enabled: true, gems: 180, coins: 5000, item: 'auto_epic_rider', showAfterRace: 5, hoursAvailable: 48 },
  },
  monetization: {
    ads: {
      enabled: false,
      provider: 'google_h5',
      rewarded: { enabled: true, placements: ['double_race_coins', 'mission_reroll', 'daily_chest_bonus', 'shop_free_coins'], dailyCap: 10, shopFreeCoinsPerDay: 5, shopFreeCoins: 100 },
      interstitial: { enabled: true, everyNRaces: 3, minSecondsBetween: 180, skipFirstSessions: 2, skipIfPayer: true },
    },
    donations: {
      enabled: true,
      providers: ['saweria'],
      cutPercent: 30,
      rupiahPerGem: 100,
      minDonationIdr: 1000,
      orderCodeTtlHours: 72,
      pageUrls: { saweria: '' },
    },
  },
  limits: {
    // GDD: 50 USD a month for players under 18, expressed in rupiah.
    spendMonthlyIdr: { under13: 800000, '13to15': 800000, '16to17': 800000 },
    chatMessageMax: 200,
    chatMinIntervalMs: 2000,
    chatGlobalPer10s: 5,
    friendsMax: 200,
    pendingRequestsMax: 50,
  },
  notifications: { pushDailyCap: 2, quietStart: 22, quietEnd: 8, pushOptInAfterRaces: 5 },
  chat: { slowModeSeconds: 30, retentionDays: 90 },
  moderation: { strikeReviewThreshold: 5, leaveWarnPer24h: 10, scriptedMinMs: 50, reactionMinMs: 120 },
  seasons: { lengthWeeks: 6, rankedPoolSize: 15 },
  experiments: [],
};

/** Paths an experiment or a config change may never touch. */
export const FORBIDDEN_EXPERIMENT_PATHS = ['race.', 'bots.tiers', 'weather.'];

export const HIGH_RISK_PATHS = [
  'economy.prices',
  'economy.chests',
  'economy.gacha',
  'pass.goldPassGems',
  'pass.goldPassPlus10Gems',
  'limits.spendMonthlyIdr',
  'race.leavePenaltyLp',
  'monetization.donations',
];

export interface ConfigCheck {
  ok: boolean;
  errors: string[];
}

/** Validates a config document against the schema and the cross-field rules. */
export function checkConfig(doc: unknown): ConfigCheck {
  const errors: string[] = [];
  for (const e of Value.Errors(ConfigSchema, doc)) errors.push(`${e.path || '/'}: ${e.message}`);
  if (errors.length) return { ok: false, errors };
  const c = doc as GameConfig;
  for (const [k, chest] of Object.entries(c.economy.chests)) {
    const sum = Object.values(chest.odds).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 100) > 0.001) errors.push(`/economy/chests/${k}/odds: must add up to 100 (got ${sum})`);
    if (chest.coins[0] > chest.coins[1]) errors.push(`/economy/chests/${k}/coins: min above max`);
  }
  for (const [k, g] of Object.entries(c.economy.gacha)) {
    if (typeof g !== 'object') continue;
    const sum = Object.values(g.odds).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 100) > 0.001) errors.push(`/economy/gacha/${k}/odds: must add up to 100 (got ${sum})`);
    if (!(g.tenMin in g.odds)) errors.push(`/economy/gacha/${k}/tenMin: not a rarity in the odds`);
  }
  for (const ex of c.experiments) {
    if (FORBIDDEN_EXPERIMENT_PATHS.some((p) => ex.path.startsWith(p))) errors.push(`/experiments/${ex.id}: may not change race performance (${ex.path})`);
    const share = ex.variants.reduce((a, v) => a + v.share, 0);
    if (share !== 100) errors.push(`/experiments/${ex.id}: variant shares must add up to 100`);
  }
  if (c.notifications.quietStart === c.notifications.quietEnd) errors.push('/notifications: quiet hours start and end are equal');
  return { ok: errors.length === 0, errors };
}

/** Top-level keys whose values differ between two configs, with high-risk flags (admin diff view). */
export function diffConfig(a: GameConfig, b: GameConfig): { path: string; before: unknown; after: unknown; highRisk: boolean }[] {
  const out: { path: string; before: unknown; after: unknown; highRisk: boolean }[] = [];
  const walk = (x: unknown, y: unknown, path: string) => {
    if (typeof x === 'object' && x && typeof y === 'object' && y && !Array.isArray(x) && !Array.isArray(y)) {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of keys) walk((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], path ? `${path}.${k}` : k);
      return;
    }
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ path, before: x, after: y, highRisk: HIGH_RISK_PATHS.some((p) => path.startsWith(p)) });
  };
  walk(a, b, '');
  return out;
}

/** XP needed to go from level n to n+1 (GDD: 300 + 60 x (n - 1)). */
export function xpForLevel(c: GameConfig, n: number): number {
  return c.levels.xpBase + c.levels.xpStep * (n - 1);
}

/** Level and progress for a total XP. */
export function levelFromXp(c: GameConfig, xp: number): { level: number; into: number; need: number; prestige: number } {
  let level = 1;
  let rest = xp;
  while (level < c.levels.maxLevel && rest >= xpForLevel(c, level)) {
    rest -= xpForLevel(c, level);
    level++;
  }
  let prestige = 0;
  if (level >= c.levels.maxLevel) {
    prestige = Math.floor(rest / c.levels.prestigeXp);
    rest = rest % c.levels.prestigeXp;
    return { level, into: rest, need: c.levels.prestigeXp, prestige };
  }
  return { level, into: rest, need: xpForLevel(c, level), prestige };
}

/** Gems for a donation: the cut is taken first, then the rupiah left buys gems (rounded down). */
export function gemsForDonation(c: GameConfig, amountIdr: number): number {
  const d = c.monetization.donations;
  const net = (amountIdr * (100 - d.cutPercent)) / 100;
  return Math.floor(net / d.rupiahPerGem + 1e-9);
}

/** Assigns an experiment variant: hash(experimentId, playerId) mod 100 mapped to the shares. */
export function experimentVariant(exId: string, playerId: string, variants: { id: string; share: number }[]): string {
  let h = 0x811c9dc5;
  const s = `${exId}:${playerId}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let bucket = h % 100;
  for (const v of variants) {
    if (bucket < v.share) return v.id;
    bucket -= v.share;
  }
  return variants[variants.length - 1]!.id;
}

/** Applies active experiments for a player (path set to the variant's value). */
export function configForPlayer(c: GameConfig, playerId: string, ctx: { level: number; country: string; isNew: boolean; now: Date }): { config: GameConfig; variants: Record<string, string> } {
  const variants: Record<string, string> = {};
  let out = c;
  for (const ex of c.experiments) {
    if (new Date(ex.startsAt) > ctx.now || new Date(ex.endsAt) <= ctx.now) continue;
    const a = ex.audience;
    if (a.newPlayersOnly && !ctx.isNew) continue;
    if (a.countries && !a.countries.includes(ctx.country)) continue;
    if (a.minLevel !== undefined && ctx.level < a.minLevel) continue;
    if (a.maxLevel !== undefined && ctx.level > a.maxLevel) continue;
    const vid = experimentVariant(ex.id, playerId, ex.variants);
    variants[ex.id] = vid;
    const v = ex.variants.find((x) => x.id === vid)!;
    if (out === c) out = structuredClone(c);
    setPath(out as unknown as Record<string, unknown>, ex.path, v.value);
  }
  return { config: out, variants };
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i]!;
    if (typeof cur[p] !== 'object' || cur[p] === null) return;
    cur = cur[p] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
}

/** The part of the config that clients receive (no internal moderation thresholds). */
export function publicConfig(c: GameConfig): Omit<GameConfig, 'moderation' | 'experiments'> {
  const { moderation: _m, experiments: _e, ...rest } = c;
  return rest;
}
