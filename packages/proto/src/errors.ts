/** Error codes shared by server and client (Client UI spec copy catalog). */
export const ERROR_CODES = [
  'NETWORK_OFFLINE', 'NETWORK_TIMEOUT', 'SESSION_EXPIRED', 'SESSION_REPLACED', 'MAINTENANCE', 'CLIENT_OUTDATED',
  'BANNED', 'RANKED_BANNED', 'SEASON_ROLLOVER', 'CHAT_MUTED', 'CHAT_RATE_LIMIT', 'DM_NOT_ALLOWED', 'ROOM_NOT_FOUND', 'ROOM_FULL',
  'ROOM_LOCKED', 'ROOM_KICKED', 'QUEUE_FAILED', 'RACE_ENDED', 'NAME_TAKEN', 'NAME_INVALID', 'NAME_BANNED_WORD',
  'NOT_ENOUGH_COINS', 'NOT_ENOUGH_GEMS', 'PURCHASE_FAILED', 'PURCHASE_PENDING', 'PURCHASE_LIMIT',
  'PURCHASE_NEEDS_ACCOUNT', 'PARENT_CONSENT_NEEDED', 'AD_NOT_AVAILABLE', 'REWARD_EXPIRED', 'UNKNOWN',
  'REGION_BLOCKED', 'CONSENT_PENDING', 'CONSENT_DECLINED', 'CHAT_QUICK_ONLY', 'CHAT_PARENT_OFF',
  'PURCHASE_PARENT_OFF', 'TICKET_SENT', 'NOT_FOUND', 'FORBIDDEN', 'VALIDATION', 'RATE_LIMITED', 'CONFLICT',
  'LOCKED_LEVEL', 'ALREADY_OWNED', 'NOT_OWNED', 'ALREADY_CLAIMED', 'NOT_READY', 'LIMIT_REACHED', 'FEATURE_OFF',
  'FRIENDS_FULL', 'BLOCKED', 'CLAN_FULL', 'ALREADY_IN_CLAN', 'NOT_IN_CLAN', 'CLAN_ROLE', 'COUNTRY_CHANGE_TOO_SOON',
  'AGE_ALREADY_SET', 'APPEAL_EXISTS', 'APPEAL_WINDOW_CLOSED', 'PASS_LOCKED', 'SKIP_CAP', 'IDEMPOTENCY_CONFLICT',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; details?: Record<string, unknown> };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
  }
}
