import type { GameConfig } from '@inkwheel/config';
import { getDb } from '@inkwheel/db';
import { ApiError, type AgeBand, type ConsentStatus } from '@inkwheel/proto';

/** Permission keys a parent sets through Kids Web Services (Privacy spec, Permissions the parent sets). */
export const CONSENT_PERMISSIONS = ['online', 'chatFriends', 'quickChat', 'purchases', 'push', 'email'] as const;
export type ConsentPermission = (typeof CONSENT_PERMISSIONS)[number];

export interface GateInput {
  ageBand: AgeBand;
  consentStatus: ConsentStatus;
  permissions: Partial<Record<ConsentPermission, boolean>>;
  country: string;
  level: number;
}

export interface Capabilities {
  /** Age not answered yet: only the tutorial and the age step. */
  needsAge: boolean;
  /** Under 18 without a granted consent: World Tour against bots only. */
  limitedMode: boolean;
  online: boolean;
  freeChatFriends: boolean;
  /** Free text in rooms, clan, regional and global channels. */
  freeChatStrangers: boolean;
  quickChatStrangers: boolean;
  findableByName: boolean;
  friendRequestsByCodeOnly: boolean;
  purchases: boolean;
  monthlySpendCapIdr: number | null;
  popupOffers: boolean;
  /** Premium (gem) shop chests: never for under-13 accounts or while the account is in limited mode. */
  gemChests: boolean;
  personalisedAds: boolean;
  profiling: boolean;
  push: boolean;
  email: boolean;
  marketingEmail: boolean;
}

export function isMinor(band: AgeBand): boolean {
  return band === 'under13' || band === '13to15' || band === '16to17';
}

export function isRegionBlocked(country: string | null, cfg: GameConfig): boolean {
  return !!country && cfg.client.blockedCountries.includes(country.toUpperCase());
}

/** One place that decides what a player may do, from age band, parent permissions and config. */
export function capabilities(p: GateInput, cfg: GameConfig): Capabilities {
  const minor = isMinor(p.ageBand);
  const needsAge = p.ageBand === 'unknown';
  const granted = p.consentStatus === 'granted';
  const limitedMode = needsAge || (minor && !granted);
  const perm = (k: ConsentPermission) => (minor ? granted && p.permissions[k] === true : true);
  const online = !limitedMode && perm('online');
  const young = p.ageBand === 'under13' || p.ageBand === '13to15';
  const cap = minor ? cfg.limits.spendMonthlyIdr[p.ageBand as 'under13' | '13to15' | '16to17'] ?? null : null;
  return {
    needsAge,
    limitedMode,
    online,
    freeChatFriends: online && (p.ageBand === '16to17' || p.ageBand === 'adult' ? true : perm('chatFriends')),
    freeChatStrangers: online && !young,
    quickChatStrangers: online && (minor ? perm('quickChat') : true),
    findableByName: online && !young,
    friendRequestsByCodeOnly: young,
    purchases: !limitedMode && perm('purchases'),
    monthlySpendCapIdr: cap,
    popupOffers: !limitedMode && p.ageBand !== 'under13',
    gemChests: !limitedMode && p.ageBand !== 'under13',
    personalisedAds: !minor && !needsAge,
    profiling: !minor && !needsAge,
    push: !limitedMode && perm('push'),
    email: !limitedMode && perm('email'),
    marketingEmail: !minor && !needsAge,
  };
}

export async function loadGateInput(playerId: string): Promise<GateInput> {
  const db = getDb();
  const row = await db
    .selectFrom('players')
    .leftJoin('consent', 'consent.player_id', 'players.id')
    .select(['players.age_band', 'players.consent_status', 'players.country', 'players.level', 'consent.permissions'])
    .where('players.id', '=', playerId)
    .executeTakeFirst();
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'player not found');
  const perms = (typeof row.permissions === 'string' ? JSON.parse(row.permissions) : row.permissions ?? {}) as GateInput['permissions'];
  return { ageBand: row.age_band as AgeBand, consentStatus: row.consent_status as ConsentStatus, permissions: perms, country: row.country as string, level: Number(row.level) };
}

/** Throws the API error the Client UI expects when a capability is off. */
export function requireCap(caps: Capabilities, what: keyof Capabilities, code: 'CONSENT_PENDING' | 'CHAT_PARENT_OFF' | 'PURCHASE_PARENT_OFF' | 'CHAT_QUICK_ONLY' | 'FORBIDDEN' = 'CONSENT_PENDING'): void {
  if (!caps[what]) throw new ApiError(403, caps.limitedMode ? 'CONSENT_PENDING' : code);
}

export function requireLevel(cfg: GameConfig, level: number, feature: keyof GameConfig['levels']['unlocks']): void {
  const need = cfg.levels.unlocks[feature];
  if (level < need) throw new ApiError(403, 'LOCKED_LEVEL', `${feature} unlocks at level ${need}`, { level: need });
}
