import i18n from '../i18n/index.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { post } from './api.js';

function b64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function isIosNotInstalled(): boolean {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

/** Push opt-in: the browser prompt, then the subscription goes to the server (VAPID). */
export async function enablePush(): Promise<boolean> {
  const t = i18n.t.bind(i18n);
  const key = useSession.getState().boot?.vapidPublicKey;
  if (isIosNotInstalled()) {
    useUi.getState().open({ title: t('push.ios.title', 'Add Inkwheel to your Home Screen'), body: t('push.ios.body', '1. Tap Share. 2. Tap Add to Home Screen. 3. Open Inkwheel from the new icon and turn on notifications in Settings.'), cancel: { label: t('common.ok', 'OK') } });
    return false;
  }
  if (!key || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    useUi.getState().toast({ text: t('push.unsupported', 'This browser cannot show notifications.') });
    return false;
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    useUi.getState().toast({ text: t('push.blocked', 'Notifications are blocked. You can allow them in your browser’s site settings.') });
    return false;
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }));
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await post('/v1/push/subscribe', { endpoint: j.endpoint, keys: j.keys });
  useUi.getState().toast({ text: t('push.on', 'Notifications are on.'), kind: 'success' });
  return true;
}
