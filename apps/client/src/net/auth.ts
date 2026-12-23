import i18n from '../i18n/index.js';
import { CLIENT_VERSION, deviceId, getToken, setToken } from './api.js';

/** Errors from the auth endpoints, mapped to one line of player-facing copy. */
export class AuthFail extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(authCopy(code, status));
  }
}

const COPY: Record<string, [string, string]> = {
  INVALID_EMAIL_OR_PASSWORD: ['auth.err.credentials', 'That email and password do not match.'],
  EMAIL_NOT_VERIFIED: ['auth.err.unverified', 'Confirm your email first. We just sent you a new link.'],
  USER_ALREADY_EXISTS: ['auth.err.exists', 'An account with this email already exists. Try signing in.'],
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: ['auth.err.exists', 'An account with this email already exists. Try signing in.'],
  INVALID_EMAIL: ['auth.err.email', 'Enter a valid email address.'],
  PASSWORD_TOO_SHORT: ['auth.err.short', 'Use at least 10 characters.'],
  PASSWORD_TOO_LONG: ['auth.err.long', 'That password is too long.'],
  AGE_TOO_YOUNG: ['auth.err.age', 'Email accounts are for players 13 and older. You can keep playing as a guest.'],
  BIRTHDATE_REQUIRED: ['auth.err.birth', 'Choose your birth month and year.'],
  INVALID_TOKEN: ['auth.err.token', 'This link has expired or was already used. Request a new one.'],
  TOO_MANY_REQUESTS: ['auth.err.rate', 'Too many tries. Wait a minute and try again.'],
};

export function authCopy(code: string, status = 0): string {
  const hit = COPY[code] ?? (status === 429 ? COPY.TOO_MANY_REQUESTS : undefined);
  return hit ? (i18n.t(hit[0], hit[1]) as unknown as string) : (i18n.t('errors.UNKNOWN', 'Something went wrong. Try again.') as unknown as string);
}

/** POSTs JSON to a Better Auth endpoint. A new session token in the response is stored; a guest token on the request links the guest. */
export async function authCall<T = Record<string, unknown>>(path: string, body: unknown): Promise<T> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-client-version': CLIENT_VERSION,
    'x-device-id': deviceId(),
    'accept-language': i18n.language,
  };
  const tok = getToken();
  if (tok) headers.authorization = `Bearer ${tok}`;
  let res: Response;
  try {
    res = await fetch(`/v1/auth${path}`, { method: 'POST', headers, body: JSON.stringify(body), credentials: 'include' });
  } catch {
    throw new AuthFail(0, navigator.onLine ? 'NETWORK_TIMEOUT' : 'NETWORK_OFFLINE');
  }
  const fresh = res.headers.get('set-auth-token');
  if (fresh) setToken(fresh);
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const code = String(data.code ?? (data.error as { code?: string } | undefined)?.code ?? data.message ?? 'UNKNOWN');
    throw new AuthFail(res.status, code);
  }
  return data as T;
}
