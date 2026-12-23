import { usePopups } from '../stores/popups.js';
import { useDevice, useSession } from '../stores/session.js';
import { isIosNotInstalled } from '../net/push.js';

/**
 * Client-side pop-up triggers (Client UI spec, Pop-up queue): the push opt-in after the 3rd race of a
 * session at most once every 14 days, and the link-account nudge for guests after level 5.
 */
export function maybePushPrompt(): void {
  const s = useSession.getState();
  const d = useDevice.getState();
  const me = s.me;
  if (!me || !s.boot?.vapidPublicKey) return;
  if (typeof Notification !== 'undefined' && Notification.permission !== 'default' && !isIosNotInstalled()) {
    /* already answered */
  } else if (s.racesThisSession >= 3 && Date.now() - d.pushPromptAt > 14 * 86400_000) {
    d.update({ pushPromptAt: Date.now() });
    usePopups.getState().push({ id: 'push_optin', kind: 'push_optin', priority: 3, payload: {} });
  }
  if (me.isGuest && me.level >= 5 && !sessionStorage.getItem('iw.linkNudge')) {
    sessionStorage.setItem('iw.linkNudge', '1');
    usePopups.getState().push({ id: 'link_account', kind: 'link_account', priority: 3, payload: {} });
  }
}

/** The privacy prompt shows on the first Home visit after the tutorial race, for adults (Privacy spec). */
export function maybePrivacyPrompt(): void {
  const me = useSession.getState().me;
  if (!me || !me.tutorialDone || me.settings.privacyChoiceAt || me.ageBand !== 'adult') return;
  usePopups.getState().push({ id: 'privacy_choice', kind: 'privacy_choice', priority: 0, payload: {} });
}
