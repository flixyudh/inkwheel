export const ROLES = ['owner', 'admin', 'moderator', 'support', 'liveops', 'analyst'] as const;
export type Role = (typeof ROLES)[number];

/** Live-ops and admin spec, Permission matrix. */
export const PERMS = {
  viewPlayer: ['owner', 'admin', 'moderator', 'support', 'liveops', 'analyst'],
  viewPii: ['owner', 'admin', 'moderator', 'support'],
  searchByIp: ['owner', 'admin', 'moderator'],
  sanction: ['owner', 'admin', 'moderator'],
  permBan: ['owner', 'admin'],
  appeals: ['owner', 'admin', 'moderator'],
  grantUnlimited: ['owner', 'admin'],
  grantLimited: ['owner', 'admin', 'support'],
  refund: ['owner', 'admin'],
  orders: ['owner', 'admin', 'support'],
  configDraft: ['owner', 'admin', 'liveops'],
  configActivate: ['owner', 'admin', 'liveops'],
  configHighRisk: ['owner', 'admin'],
  maintenance: ['owner', 'admin', 'liveops'],
  emergency: ['owner', 'admin'],
  broadcast: ['owner', 'admin', 'liveops'],
  content: ['owner', 'admin', 'liveops'],
  staff: ['owner'],
  audit: ['owner', 'admin'],
  privacy: ['owner', 'admin', 'support'],
  reports: ['owner', 'admin', 'moderator'],
  chat: ['owner', 'admin', 'moderator'],
  chatFreeze: ['owner', 'admin'],
  clans: ['owner', 'admin', 'moderator'],
  bannedWords: ['owner', 'admin', 'moderator'],
  support: ['owner', 'admin', 'support'],
  incidents: ['owner', 'admin', 'moderator', 'support', 'liveops'],
  breach: ['owner', 'admin'],
  dashboard: ['owner', 'admin', 'moderator', 'support', 'liveops', 'analyst'],
} as const satisfies Record<string, readonly Role[]>;
export type Perm = keyof typeof PERMS;

export function can(roles: readonly string[], perm: Perm): boolean {
  return roles.some((r) => (PERMS[perm] as readonly string[]).includes(r));
}

/** The highest role a staff member holds, recorded on audit rows. */
export function primaryRole(roles: readonly string[]): Role {
  return (ROLES.find((r) => roles.includes(r)) ?? 'analyst') as Role;
}

/** Support may grant up to 500 gems and 20,000 coins per player per day (Compensation policy). */
export const SUPPORT_GRANT_LIMIT = { gems: 500, coins: 20_000 };
