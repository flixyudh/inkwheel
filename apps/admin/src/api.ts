/** Admin API client: same-origin cookie session, x-admin header on writes (CSRF guard). */
export class AdminFail extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(f: () => void): void {
  onUnauthorized = f;
}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/admin/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(method !== 'GET' ? { 'x-admin': '1' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  const j = text ? (JSON.parse(text) as unknown) : null;
  if (!r.ok) {
    const e = (j as { error?: { code: string; message: string } } | null)?.error;
    if (r.status === 401 && e?.code !== 'BAD_CREDENTIALS' && e?.code !== 'BAD_CODE') onUnauthorized?.();
    throw new AdminFail(r.status, e?.code ?? 'ERROR', e?.message ?? `HTTP ${r.status}`);
  }
  return j as T;
}

export const get = <T>(p: string) => call<T>('GET', p);
export const post = <T>(p: string, b: unknown = {}) => call<T>('POST', p, b);
export const put = <T>(p: string, b: unknown) => call<T>('PUT', p, b);
export const patch = <T>(p: string, b: unknown) => call<T>('PATCH', p, b);

export interface Me {
  id: string;
  email: string;
  name: string;
  roles: string[];
  solo: boolean;
  mustChangePassword: boolean;
}

/** Same matrix as the server (services/admin/src/roles.ts); the server checks every call anyway. */
const PERMS: Record<string, string[]> = {
  viewPii: ['owner', 'admin', 'moderator', 'support'],
  sanction: ['owner', 'admin', 'moderator'],
  permBan: ['owner', 'admin'],
  appeals: ['owner', 'admin', 'moderator'],
  grantUnlimited: ['owner', 'admin'],
  grantLimited: ['owner', 'admin', 'support'],
  orders: ['owner', 'admin', 'support'],
  configDraft: ['owner', 'admin', 'liveops'],
  configActivate: ['owner', 'admin', 'liveops'],
  maintenance: ['owner', 'admin', 'liveops'],
  broadcast: ['owner', 'admin', 'liveops'],
  content: ['owner', 'admin', 'liveops'],
  staff: ['owner'],
  audit: ['owner', 'admin'],
  privacy: ['owner', 'admin', 'support'],
  reports: ['owner', 'admin', 'moderator'],
  chat: ['owner', 'admin', 'moderator'],
  clans: ['owner', 'admin', 'moderator'],
  bannedWords: ['owner', 'admin', 'moderator'],
  support: ['owner', 'admin', 'support'],
  incidents: ['owner', 'admin', 'moderator', 'support', 'liveops'],
  breach: ['owner', 'admin'],
  dashboard: ['owner', 'admin', 'moderator', 'support', 'liveops', 'analyst'],
  viewPlayer: ['owner', 'admin', 'moderator', 'support', 'liveops', 'analyst'],
};
export function can(me: Me | null, perm: string): boolean {
  return !!me && me.roles.some((r) => PERMS[perm]?.includes(r));
}
