import type { BootResponse, Me } from '@inkwheel/proto';
import { ApiFail, api, get, getToken, post, setToken } from '../net/api.js';
import { applyOverrides } from '../game/modelLib.js';
import { rt } from '../net/realtime.js';
import { setLang } from '../i18n/index.js';
import { useSession } from '../stores/session.js';
import { usePopups } from '../stores/popups.js';

/**
 * Start-up (Client UI spec, App states): session, then one boot request that decides whether the
 * player can play (version, maintenance, bans, region), then the player and the realtime socket.
 */
export async function bootApp(): Promise<void> {
  const s = useSession.getState();
  s.set({ app: 'session' });
  if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  const params = new URLSearchParams(location.search);
  // Back from a social sign-in: the browser holds the session cookie; swap it for a token.
  // A confirmation or password-reset link opens the sign-in screen; it never swaps a guest's token on its own.
  const authLink = params.has('verified') || params.has('reset');
  if (!authLink && (params.has('linked') || !getToken())) {
    try {
      const r = await api<{ token: string }>('/v1/session/token', { noAuth: true, retries: 0 });
      setToken(r.token);
    } catch {
      /* no cookie session */
    }
    if (params.has('linked')) {
      params.delete('linked');
      history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : ''));
    }
  }
  s.set({ app: 'config' });
  let boot: BootResponse;
  try {
    boot = await get<BootResponse>('/v1/boot');
  } catch (e) {
    if (e instanceof ApiFail && e.code === 'CLIENT_OUTDATED') return void s.set({ app: 'update' });
    if (e instanceof ApiFail && e.code === 'REGION_BLOCKED') return void s.set({ app: 'region' });
    throw e;
  }
  s.set({ boot });
  if (boot.regionBlocked) return void s.set({ app: 'region' });
  if (authLink || !getToken()) {
    // No session yet (or an email link): the player chooses to sign in, create an account or play as a guest.
    s.set({ app: 'signin' });
    return;
  }
  if (boot.banned) return void s.set({ app: 'banned' });
  if (boot.consentDeclined) return void s.set({ app: 'consentDeclined' });
  if (boot.maintenance?.active) return void s.set({ app: 'maintenance' });
  s.set({ app: 'loading' });
  const me = await get<Me>('/v1/me');
  s.setMe(me);
  // The birth date typed on the sign-up form becomes the player's age, once.
  const pending = sessionStorage.getItem('iw.pendingAge');
  if (pending && me.ageBand === 'unknown') {
    try {
      const a = JSON.parse(pending) as { y: number; m: number };
      await post('/v1/me/age', { year: a.y, month: a.m });
      s.setMe(await get<Me>('/v1/me'));
    } catch {
      /* the age screen asks instead */
    }
  }
  sessionStorage.removeItem('iw.pendingAge');
  // Entity config from the server (new skins, resized props) without a client build; a failure keeps the bundled config.
  try {
    applyOverrides((await get<{ config: { content?: { entities?: Record<string, unknown> } } }>('/v1/config')).config.content?.entities);
  } catch {
    /* bundled config */
  }
  if (me.language === 'en' || me.language === 'id') setLang(me.language);
  for (const sc of boot.sanctions) if (sc.kind !== 'temp_ban' && sc.kind !== 'perm_ban') usePopups.getState().push({ id: `sanction:${sc.id}`, kind: 'sanction', priority: 0, payload: sc, source: 'server' });
  rt.start();
}

/** Boots and lands on Home; used after the sign-in screen, where main.tsx's first-launch loop is already done. */
export async function bootAndEnter(): Promise<void> {
  await bootApp();
  const st = useSession.getState();
  if (st.app === 'loading') st.set({ app: 'ready' });
}

/** Re-reads the player after changes the server pushes (consent, clan, purchases). */
export async function refreshMe(): Promise<Me> {
  const me = await get<Me>('/v1/me');
  useSession.getState().setMe(me);
  return me;
}

/** Starts a guest session on this device, then boots. */
export async function startGuest(): Promise<void> {
  const g = await api<{ token: string; playerId: string }>('/v1/auth/guest', { method: 'POST', body: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, retries: 0 });
  setToken(g.token);
  await bootAndEnter();
}

/** Signs out of this device: ends the server session, forgets the token and returns to the sign-in screen. */
export async function signOut(): Promise<void> {
  try {
    await api('/v1/auth/sign-out', { method: 'POST', body: {}, retries: 0 });
  } catch {
    /* the local token goes either way */
  }
  rt.stop();
  setToken(null);
  sessionStorage.removeItem('iw.pendingAge');
  history.replaceState(null, '', '/');
  location.reload();
}
