import type { ErrorCode } from '@inkwheel/proto';
import i18n from '../i18n/index.js';

export const CLIENT_VERSION = '1.0.0';
const TOKEN_KEY = 'iw.token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(t: string | null): void {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}
export function deviceId(): string {
  let d = localStorage.getItem('iw.device');
  if (!d) {
    d = crypto.randomUUID();
    localStorage.setItem('iw.device', d);
  }
  return d;
}

export class ApiFail extends Error {
  constructor(
    public status: number,
    public code: ErrorCode | 'UNKNOWN' | string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** One line of copy for every server error code (Client UI spec, Error and empty-state copy). */
export function errorCopy(code: string, vars: Record<string, string> = {}): string {
  const key = `errors.${code}`;
  return i18n.exists(key) ? i18n.t(key, vars) : i18n.t('errors.UNKNOWN');
}

type Opts = { method?: string; body?: unknown; idempotent?: boolean; retries?: number; signal?: AbortSignal; noAuth?: boolean };
type Listener = (code: string, err: ApiFail) => void;
const listeners = new Set<Listener>();
/** Session-level failures (expired, replaced, outdated, banned) are handled by the app shell. */
export function onApiError(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Every network call goes through here: adds the session token and client version, retries idempotent
 * calls 3 times with backoff (0.5 s, 1 s, 2 s) and maps errors to the copy catalog.
 */
export async function api<T>(path: string, o: Opts = {}): Promise<T> {
  const method = o.method ?? (o.body === undefined ? 'GET' : 'POST');
  const idem = o.idempotent ?? method === 'GET';
  const key = method !== 'GET' && o.idempotent ? crypto.randomUUID() : null;
  const retries = o.retries ?? (idem ? 3 : 0);
  let attempt = 0;
  for (;;) {
    const headers: Record<string, string> = { 'x-client-version': CLIENT_VERSION, 'x-time-zone': Intl.DateTimeFormat().resolvedOptions().timeZone, 'x-device-id': deviceId(), 'accept-language': i18n.language };
    const tok = getToken();
    if (tok && !o.noAuth) headers.authorization = `Bearer ${tok}`;
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    if (key) headers['idempotency-key'] = key;
    let res: Response;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      o.signal?.addEventListener('abort', () => ctl.abort());
      res = await fetch(path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), credentials: 'include', signal: ctl.signal });
      clearTimeout(timer);
    } catch (e) {
      if (o.signal?.aborted) throw e;
      if (attempt < retries) {
        await sleep(500 * 2 ** attempt++);
        continue;
      }
      throw new ApiFail(0, navigator.onLine ? 'NETWORK_TIMEOUT' : 'NETWORK_OFFLINE', errorCopy(navigator.onLine ? 'NETWORK_TIMEOUT' : 'NETWORK_OFFLINE'));
    }
    const fresh = res.headers.get('set-auth-token');
    if (fresh) setToken(fresh);
    if (res.ok) {
      if (res.status === 204) return undefined as T;
      const ct = res.headers.get('content-type') ?? '';
      return (ct.includes('json') ? await res.json() : await res.text()) as T;
    }
    let body: { error?: { code?: string; message?: string; details?: Record<string, unknown> } } = {};
    try {
      body = await res.json();
    } catch {
      /* not JSON */
    }
    const code = body.error?.code ?? (res.status === 426 ? 'CLIENT_OUTDATED' : res.status === 401 ? 'SESSION_EXPIRED' : 'UNKNOWN');
    if (res.status >= 500 && idem && attempt < retries) {
      await sleep(500 * 2 ** attempt++);
      continue;
    }
    if (res.status === 429 && idem && attempt < retries) {
      await sleep(Number(body.error?.details?.retryAfterMs ?? 1000));
      attempt++;
      continue;
    }
    const err = new ApiFail(res.status, code, errorCopy(code), body.error?.details);
    for (const l of listeners) l(code, err);
    throw err;
  }
}

export const get = <T>(p: string) => api<T>(p);
export const post = <T>(p: string, body: unknown = {}, idempotent = false) => api<T>(p, { method: 'POST', body, idempotent });
export const put = <T>(p: string, body: unknown) => api<T>(p, { method: 'PUT', body, idempotent: true });
export const patch = <T>(p: string, body: unknown) => api<T>(p, { method: 'PATCH', body });
export const del = <T>(p: string) => api<T>(p, { method: 'DELETE' });
