import { Type as T, type Static } from '@sinclair/typebox';

/* ------------------------------------------------------------------ *
 * Shared shapes for the HTTP API (/v1). Request bodies have TypeBox
 * schemas (validated by Fastify, unknown fields rejected); responses
 * are plain TypeScript types shared with the client.
 * ------------------------------------------------------------------ */

export type AgeBand = 'unknown' | 'under13' | '13to15' | '16to17' | 'adult';
export type ConsentStatus = 'not_needed' | 'pending' | 'granted' | 'denied' | 'revoked' | 'lapsed';
export type Mode = 'quick' | 'ranked' | 'tour' | 'friends' | 'event';
export type League = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'master' | 'legend';

export interface SanctionSummary {
  id: string;
  kind: 'warning' | 'mute' | 'ranked_ban' | 'name_reset' | 'clan_disband' | 'temp_ban' | 'perm_ban' | 'purchase_block';
  reason: string;
  startsAt: string;
  endsAt: string | null;
  canAppeal: boolean;
}

export interface BootResponse {
  minClientVersion: string;
  serverTime: string;
  maintenance: { active: boolean; startsAt?: string; endsAt?: string; message?: Record<string, string> } | null;
  regionBlocked: boolean;
  country: string | null;
  sanctions: SanctionSummary[];
  banned: SanctionSummary | null;
  consentDeclined: boolean;
  flags: Record<string, boolean>;
  configVersion: number;
  activeRace: { raceId: string; roomId: string } | null;
  deletionScheduledAt: string | null;
  vapidPublicKey: string | null;
  /** Ad network publisher id when ads are set up on this server. */
  adsClient: string | null;
  authProviders: string[];
  /** Status line shown on Home during an incident players can see (Live-ops spec, Incident runbooks). */
  banner: Record<string, string> | null;
}

export interface Loadout {
  rider: string | null;
  vehicle: string | null;
  ink: string | null;
  trail: string | null;
  burst: string | null;
  emotes: string[];
  pose: string | null;
  frame: string | null;
  banner: string | null;
}

export interface Wallet {
  coins: number;
  gems: number;
  eventTickets: Record<string, number>;
}

export interface Me {
  id: string;
  displayName: string;
  nameChanges: number;
  friendCode: string;
  country: string;
  language: string;
  timeZone: string;
  ageBand: AgeBand;
  consentStatus: ConsentStatus;
  consentPermissions: Record<string, boolean>;
  level: number;
  xp: number;
  xpIntoLevel: number;
  xpForLevel: number;
  prestige: number;
  isGuest: boolean;
  linkedProviders: string[];
  email: string | null;
  wallet: Wallet;
  loadout: Loadout;
  stats: { races: number; wins: number; podiums: number };
  tutorialDone: boolean;
  daysSinceFirstSession: number;
  sessions: number;
  noAds: boolean;
  isPayer: boolean;
  createdAt: string;
  status: string;
  deletionScheduledAt: string | null;
  settings: PlayerSettings;
  clan: { id: string; name: string; tag: string; role: string } | null;
  badges: Badges;
  variants: Record<string, string>;
}

export interface PlayerSettings {
  chatRegional: boolean;
  chatGlobal: boolean;
  dmPolicy: 'friends' | 'nobody';
  pushKinds: string[];
  emailOptins: string[];
  quietStart: number;
  quietEnd: number;
  adsPersonalised: boolean;
  analyticsOptOut: boolean;
  privacyChoiceAt: string | null;
  client: Record<string, unknown>;
}

export interface Badges {
  inbox: number;
  social: number;
  pass: number;
  missions: number;
  shop: number;
}

export const SettingsPatch = T.Object(
  {
    chatRegional: T.Optional(T.Boolean()),
    chatGlobal: T.Optional(T.Boolean()),
    dmPolicy: T.Optional(T.Union([T.Literal('friends'), T.Literal('nobody')])),
    pushKinds: T.Optional(T.Array(T.String({ maxLength: 40 }), { maxItems: 20 })),
    emailOptins: T.Optional(T.Array(T.String({ maxLength: 40 }), { maxItems: 10 })),
    quietStart: T.Optional(T.Integer({ minimum: 0, maximum: 23 })),
    quietEnd: T.Optional(T.Integer({ minimum: 0, maximum: 23 })),
    adsPersonalised: T.Optional(T.Boolean()),
    analyticsOptOut: T.Optional(T.Boolean()),
    privacyChoice: T.Optional(T.Object({ analytics: T.Boolean(), personalisedAds: T.Boolean(), textVersion: T.String({ maxLength: 20 }) }, { additionalProperties: false })),
    language: T.Optional(T.Union([T.Literal('en'), T.Literal('id')])),
    timeZone: T.Optional(T.String({ maxLength: 64 })),
    client: T.Optional(T.Record(T.String(), T.Unknown())),
    tutorialDone: T.Optional(T.Boolean()),
  },
  { additionalProperties: false },
);
export type SettingsPatch = Static<typeof SettingsPatch>;

export const NameBody = T.Object({ name: T.String({ minLength: 1, maxLength: 32 }) }, { additionalProperties: false });
export const CountryBody = T.Object({ country: T.String({ minLength: 2, maxLength: 2 }) }, { additionalProperties: false });
export const AgeBody = T.Object({ year: T.Integer({ minimum: 1900, maximum: 2100 }), month: T.Integer({ minimum: 1, maximum: 12 }) }, { additionalProperties: false });
export const ConsentRequestBody = T.Object({ parentEmail: T.String({ format: 'email', maxLength: 254 }) }, { additionalProperties: false });
export const DeleteBody = T.Object({ mode: T.Union([T.Literal('scheduled'), T.Literal('now')]), confirm: T.Literal('DELETE') }, { additionalProperties: false });
export const LoadoutBody = T.Object(
  {
    rider: T.Optional(T.String()),
    vehicle: T.Optional(T.String()),
    ink: T.Optional(T.String()),
    trail: T.Optional(T.String()),
    burst: T.Optional(T.String()),
    emotes: T.Optional(T.Array(T.String(), { maxItems: 4 })),
    pose: T.Optional(T.String()),
    frame: T.Optional(T.String()),
    banner: T.Optional(T.String()),
  },
  { additionalProperties: false },
);
export const ShopBuyBody = T.Object(
  {
    kind: T.Union([T.Literal('item'), T.Literal('offer'), T.Literal('gold_pass'), T.Literal('gold_pass_plus'), T.Literal('no_ads'), T.Literal('starter'), T.Literal('event_item'), T.Literal('chest_regular'), T.Literal('chest_premium')]),
    count: T.Optional(T.Union([T.Literal(1), T.Literal(10)])),
    id: T.Optional(T.String({ maxLength: 64 })),
    currency: T.Optional(T.Union([T.Literal('coins'), T.Literal('gems'), T.Literal('tickets')])),
  },
  { additionalProperties: false },
);
export const DonationCodeBody = T.Object({ provider: T.Union([T.Literal('saweria'), T.Literal('trakteer'), T.Literal('sociabuzz')]) }, { additionalProperties: false });
export const AdStartBody = T.Object({ placement: T.String({ maxLength: 40 }) }, { additionalProperties: false });
export const AdCompleteBody = T.Object({ token: T.String({ maxLength: 80 }), ref: T.Optional(T.String({ maxLength: 80 })) }, { additionalProperties: false });
export const PassClaimBody = T.Object({ tier: T.Optional(T.Integer({ minimum: 1, maximum: 500 })), track: T.Optional(T.Union([T.Literal('free'), T.Literal('gold')])), all: T.Optional(T.Boolean()) }, { additionalProperties: false });
export const PassSkipBody = T.Object({ tiers: T.Integer({ minimum: 1, maximum: 10 }) }, { additionalProperties: false });
export const FriendRequestBody = T.Object({ playerId: T.Optional(T.String()), friendCode: T.Optional(T.String({ maxLength: 8 })) }, { additionalProperties: false });
export const BlockBody = T.Object({ playerId: T.String() }, { additionalProperties: false });
export const PartyInviteBody = T.Object({ playerId: T.String() }, { additionalProperties: false });
export const ClanCreateBody = T.Object(
  {
    name: T.String({ minLength: 3, maxLength: 20 }),
    tag: T.String({ minLength: 2, maxLength: 4, pattern: '^[A-Za-z0-9]+$' }),
    description: T.String({ maxLength: 200 }),
    emblem: T.Object({ shape: T.Integer({ minimum: 0, maximum: 15 }), symbol: T.Integer({ minimum: 0, maximum: 31 }), color: T.Integer({ minimum: 0, maximum: 15 }) }, { additionalProperties: false }),
    joinRule: T.Union([T.Literal('open'), T.Literal('request'), T.Literal('invite')]),
    minLevel: T.Integer({ minimum: 10, maximum: 50 }),
  },
  { additionalProperties: false },
);
export const ClanPatchBody = T.Partial(ClanCreateBody, { additionalProperties: false });
export const ClanRoleBody = T.Object({ role: T.Union([T.Literal('officer'), T.Literal('member'), T.Literal('leader')]) }, { additionalProperties: false });
export const ReportBody = T.Object(
  {
    targetType: T.Union([T.Literal('player'), T.Literal('message'), T.Literal('profile'), T.Literal('clan'), T.Literal('room'), T.Literal('race')]),
    targetId: T.String({ maxLength: 80 }),
    reason: T.Union([T.Literal('cheating'), T.Literal('harassment'), T.Literal('hate'), T.Literal('sexual'), T.Literal('personal_info'), T.Literal('spam'), T.Literal('child_safety'), T.Literal('threats'), T.Literal('self_harm'), T.Literal('offensive_name'), T.Literal('other')]),
    note: T.Optional(T.String({ maxLength: 300 })),
    context: T.Optional(T.Object({ roomId: T.Optional(T.String()), raceId: T.Optional(T.String()), channel: T.Optional(T.String()) })),
  },
  { additionalProperties: false },
);
export const AppealBody = T.Object({ sanctionId: T.String(), text: T.String({ minLength: 1, maxLength: 500 }) }, { additionalProperties: false });
export const TicketBody = T.Object(
  {
    topic: T.Union([T.Literal('payment'), T.Literal('account'), T.Literal('race'), T.Literal('bug'), T.Literal('safety'), T.Literal('privacy'), T.Literal('other')]),
    body: T.String({ minLength: 1, maxLength: 1000 }),
    raceId: T.Optional(T.String()),
  },
  { additionalProperties: false },
);
export const PushSubscribeBody = T.Object({ endpoint: T.String({ maxLength: 1000 }), keys: T.Object({ p256dh: T.String({ maxLength: 200 }), auth: T.String({ maxLength: 100 }) }) }, { additionalProperties: false });
export const AnalyticsBatchBody = T.Object(
  {
    events: T.Array(T.Object({ name: T.String({ maxLength: 60 }), props: T.Optional(T.Record(T.String(), T.Unknown())), ts: T.String({ maxLength: 40 }) }, { additionalProperties: false }), { maxItems: 200 }),
  },
  { additionalProperties: false },
);
export const TourRaceBody = T.Object({ trackId: T.String({ pattern: '^w\\d{2}t[1-5]$' }) }, { additionalProperties: false });

export interface CatalogResponse {
  items: CatalogItemDto[];
  sets: Record<string, string[]>;
  version: string;
}
export interface CatalogItemDto {
  id: string;
  slot: string;
  rarity: string;
  set: string | null;
  sources: string[];
  coinPrice: number | null;
  gemPrice: number | null;
  season: number | null;
  assets: Record<string, unknown>;
  name: { en: string; id: string };
  hidden: boolean;
}

export interface InventoryEntry {
  itemId: string;
  source: string;
  isNew: boolean;
  acquiredAt: string;
}

export interface ShopResponse {
  daily: { itemId: string; coinPrice: number | null; gemPrice: number | null; owned: boolean }[];
  refreshAt: string;
  featured: { id: string; name: Record<string, string>; items: string[]; gemPrice: number; endsAt: string; bought: number; limit: number }[];
  gems: {
    goldPass: number;
    goldPassPlus: number;
    noAds: number;
    starter: { gems: number; coins: number; item: string; availableUntil: string | null; bought: boolean } | null;
  };
  donation: { enabled: boolean; providers: { id: string; pageUrl: string }[]; cutPercent: number; rupiahPerGem: number; minIdr: number };
  freeCoins: { left: number; amount: number };
  /** Shop chests with their shown odds. `opens` is how many items have passed since the last legendary (the pity counter). */
  chests: { enabled: boolean; kinds: { kind: 'regular' | 'premium'; currency: 'coins' | 'gems'; price: number; tenPrice: number; odds: Record<string, number>; tenMin: string; pity: number; opens: number; available: boolean }[] };
  event: { id: string; tickets: number; items: { itemId: string; price: number; owned: boolean }[] } | null;
}

export interface DonationCode {
  code: string;
  provider: string;
  pageUrl: string;
  expiresAt: string;
  gemsPer1000: number;
  minIdr: number;
}

export interface MissionDto {
  id: string;
  slot: string;
  period: 'daily' | 'weekly';
  templateId: string;
  text: { en: string; id: string };
  progress: number;
  target: number;
  claimed: boolean;
  rewards: { coins: number; passXp: number; xp: number };
}
export interface MissionsResponse {
  daily: MissionDto[];
  weekly: MissionDto[];
  dailyResetAt: string;
  weeklyResetAt: string;
  rerollsLeft: number;
  adRerollsLeft: number;
  dailyChest: { ready: boolean; claimed: boolean };
  dailyGift: { claimed: boolean; coins: number };
}

export interface RewardBundle {
  coins?: number;
  gems?: number;
  xp?: number;
  passXp?: number;
  items?: string[];
  tickets?: Record<string, number>;
  chest?: string;
}

export interface PassTier {
  tier: number;
  free: RewardBundle | null;
  gold: RewardBundle | null;
}
export interface PassResponse {
  seasonId: number;
  seasonNumber: number;
  theme: string;
  endsAt: string;
  open: boolean;
  opensInDays: number;
  passXp: number;
  tier: number;
  xpIntoTier: number;
  xpPerTier: number;
  gold: boolean;
  claimedFree: number[];
  claimedGold: number[];
  tiers: PassTier[];
  skipsLeftThisWeek: number;
  skipGems: number;
  goldPassGems: number;
  goldPassPlusGems: number;
}

export interface LeagueState {
  seasonId: number;
  league: League;
  division: number;
  lp: number;
  peak: League;
  protectRaces: number;
  races: number;
  placement: boolean;
  unlocked: boolean;
  rankedBannedUntil: string | null;
  rewards: Record<string, number>;
  leavePenalty: number;
}

export interface LeaderboardEntry {
  rank: number;
  playerId: string;
  name: string;
  value: number;
  frame: string | null;
  clanTag: string | null;
}

export interface PublicProfile {
  id: string;
  /** Code of the Friends room this friend is in, when you can join it. */
  roomCode: string | null;
  displayName: string;
  level: number;
  prestige: number;
  loadout: Loadout;
  league: { league: League; division: number } | null;
  clan: { id: string; name: string; tag: string } | null;
  stats: { races: number; wins: number; podiums: number; stars: number };
  bestTimes: { trackId: string; ms: number }[];
  badges: string[];
  isFriend: boolean;
  blocked: boolean;
  canMessage: boolean;
  friendRequestPending: 'none' | 'sent' | 'received';
}

export interface FriendDto {
  id: string;
  displayName: string;
  level: number;
  frame: string | null;
  rider: string | null;
  presence: { state: 'offline' | 'menu' | 'queue' | 'race' | 'room'; roomId?: string; joinable?: boolean };
  favourite: boolean;
  unread: number;
}

export interface FriendsResponse {
  friendCode: string;
  friends: FriendDto[];
  incoming: { id: string; displayName: string; level: number; createdAt: string }[];
  outgoing: { id: string; displayName: string; createdAt: string }[];
}

export interface ClanDto {
  id: string;
  name: string;
  tag: string;
  description: string;
  emblem: { shape: number; symbol: number; color: number };
  joinRule: 'open' | 'request' | 'invite';
  minLevel: number;
  level: number;
  points: number;
  weeklyPoints: number;
  weeklyGoal: { tiers: number[]; rewards: RewardBundle[] };
  country: string | null;
  members: { id: string; displayName: string; role: string; weeklyPoints: number; level: number; presence: string }[];
  memberCount: number;
  myRole: string | null;
  pending: { id: string; displayName: string; level: number }[];
}

export interface ChatMessageDto {
  id: string;
  channel: string;
  from: { id: string; name: string; frame: string | null; clanTag?: string | null };
  body?: string;
  quickId?: number;
  ts: string;
}

export interface InboxItem {
  id: string;
  type: 'reward' | 'receipt' | 'announcement' | 'social' | 'moderation' | 'support';
  titleKey: string;
  bodyKey: string;
  title?: Record<string, string>;
  body?: Record<string, string>;
  params: Record<string, unknown>;
  rewards: RewardBundle | null;
  action: { kind: 'friend_request' | 'clan_invite' | 'room_invite'; ref: string } | null;
  readAt: string | null;
  claimedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  broadcast?: boolean;
}

export interface RaceResultDto {
  raceId: string;
  mode: Mode;
  trackId: string;
  endedAt: string;
  entries: {
    slot: number;
    playerId: string | null;
    name: string;
    isBot: boolean;
    place: number;
    finishMs: number | null;
    distance: number;
    leftRace: boolean;
    awayMs: number;
    loadout: Partial<Loadout>;
    lpDelta: number | null;
  }[];
  me: {
    slot: number;
    rewards: { xp: number; coins: number; passXp: number; lp: number | null; stars: number | null; tickets: number; clanPoints: number };
    missionsProgressed: { id: string; text: { en: string; id: string }; progress: number; target: number; completed: boolean }[];
    levelUp: { from: number; to: number; rewards: RewardBundle } | null;
    league: { before: { league: League; division: number; lp: number }; after: { league: League; division: number; lp: number }; promoted: boolean; demoted: boolean } | null;
    leftRace: boolean;
    away: boolean;
    bestTime: boolean;
    doubleCoinsAvailable: boolean;
  } | null;
}

export interface TourResponse {
  stars: Record<string, { stars: number; bestMs: number | null }>;
  worldChests: Record<number, { stars: number; claimed: number; thresholds: number[] }>;
}
