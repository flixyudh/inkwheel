import { post } from './api.js';
import { useSession } from '../stores/session.js';

/*
 * Rewarded ads through Google's H5 Games Ads (Ad Placement API). Only loads when the server has a
 * publisher id and the config turns ads on; under-18s and players who bought No ads never see ads.
 */
type AdBreak = (o: Record<string, unknown>) => void;
declare global {
  interface Window {
    adsbygoogle?: unknown[];
    adBreak?: AdBreak;
    adConfig?: (o: Record<string, unknown>) => void;
  }
}

let loading: Promise<boolean> | null = null;

function load(client: string): Promise<boolean> {
  if (loading) return loading;
  loading = new Promise((resolve) => {
    const s = document.createElement('script');
    s.async = true;
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
    s.crossOrigin = 'anonymous';
    s.dataset.adFrequencyHint = '30s';
    s.onload = () => {
      window.adsbygoogle = window.adsbygoogle || [];
      window.adBreak = window.adConfig = (o) => window.adsbygoogle!.push(o);
      window.adConfig({ preloadAdBreaks: 'on', sound: 'on' });
      resolve(true);
    };
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return loading;
}

export function adsPossible(): boolean {
  const s = useSession.getState();
  const me = s.me;
  if (!s.boot?.adsClient || !me) return false;
  if (me.ageBand !== 'adult') return false;
  return true;
}

/**
 * Shows a rewarded ad for a placement and claims the reward. Resolves to the server's result, or null
 * when no ad was shown or the player closed it early.
 */
export async function showRewarded<T>(placement: string, ref?: string): Promise<T | null> {
  if (!adsPossible()) return null;
  const ok = await load(useSession.getState().boot!.adsClient!);
  if (!ok || !window.adBreak) return null;
  const { token } = await post<{ token: string }>('/v1/ads/reward/start', { placement });
  const watched = await new Promise<boolean>((resolve) => {
    let viewed = false;
    window.adBreak!({
      type: 'reward',
      name: placement,
      beforeReward: (showAdFn: () => void) => showAdFn(),
      adViewed: () => (viewed = true),
      adDismissed: () => (viewed = false),
      adBreakDone: () => resolve(viewed),
    });
  });
  if (!watched) return null;
  return post<T>('/v1/ads/reward/complete', { token, ref }, true);
}
