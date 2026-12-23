import type { ComponentType } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SanctionSummary } from '@inkwheel/proto';
import { fmtDate, fmtIdr, fmtNum, fmtTime } from '../i18n/index.js';
import { patch, post } from '../net/api.js';
import { game } from '../net/game.js';
import { useNav } from '../stores/nav.js';
import { useDevice } from '../stores/session.js';
import { Button, Icon, ItemThumb, Switch } from '../ui/components.js';
import { openAppeal, openLinkAccount } from '../modals/dialogs.js';
import { enablePush } from '../net/push.js';
import { startRoom } from '../screens/play.js';

type Close = (reason: 'x' | 'action') => void;
interface PopupDef {
  component: ComponentType<{ payload: unknown; close: Close }>;
  analytics: string;
}

function Head({ icon, title, tone }: { icon: string; title: string; tone?: string }) {
  return (
    <div className="row">
      <Icon name={icon} fill style={{ fontSize: 32, color: tone ?? 'var(--c-primary)' }} />
      <h2 className="grow">{title}</h2>
    </div>
  );
}

function Maintenance({ payload, close }: { payload: unknown; close: Close }) {
  const { t, i18n } = useTranslation();
  const p = payload as { startsAt: string; endsAt: string; message: Record<string, string>; active: boolean };
  return (
    <>
      <Head icon="construction" title={t('popup.maintenance.title', 'Inkwheel is getting an update')} tone="var(--c-warn)" />
      <p className="body">{p.message[i18n.language] ?? p.message.en}</p>
      <p className="body muted">{p.active ? t('errors.MAINTENANCE', { time: fmtTime(p.endsAt) }) : t('popup.maintenance.scheduled', { time: fmtTime(p.startsAt), defaultValue: 'Starting at {{time}}. Races already running will finish.' })}</p>
      <Button variant="primary" onClick={() => close('action')}>{t('common.ok', 'OK')}</Button>
    </>
  );
}

function Sanction({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const s = payload as SanctionSummary;
  return (
    <>
      <Head icon="gavel" title={t(`sanction.${s.kind}`, s.kind)} tone="var(--c-bad)" />
      <p className="body">{t('popup.sanction.reason', { reason: t(`reason.${s.reason}`, s.reason), defaultValue: 'Reason: {{reason}}' })}</p>
      {s.endsAt && <p className="body muted">{t('popup.sanction.until', { date: `${fmtDate(s.endsAt)} ${fmtTime(s.endsAt)}`, defaultValue: 'Until {{date}}' })}</p>}
      <div className="actions">
        {s.canAppeal && <Button onClick={() => (close('action'), openAppeal(s))}>{t('popup.sanction.appeal', 'Appeal')}</Button>}
        <Button variant="primary" onClick={() => close('action')}>{t('common.ok', 'OK')}</Button>
      </div>
    </>
  );
}

function Consent({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const p = payload as { status: string; permissions: Record<string, boolean> };
  if (p.status !== 'granted') {
    return (
      <>
        <Head icon="family_restroom" title={t('consent.declined.title', 'A parent said no to online play')} tone="var(--c-bad)" />
        <p className="body">{t('consent.declined.body', 'Your account will be removed. Thanks for racing with us.')}</p>
        <Button onClick={() => (close('action'), location.reload())}>{t('common.ok', 'OK')}</Button>
      </>
    );
  }
  return (
    <>
      <Head icon="verified" title={t('consent.granted.title', 'A parent said yes')} tone="var(--c-good)" />
      <p className="body">{t('consent.granted.body', 'Here is what they turned on:')}</p>
      <ul className="body">
        {Object.entries(p.permissions).map(([k, v]) => (
          <li key={k}>
            {v ? '✓' : '✗'} {t(`perm.${k}`, k)}
          </li>
        ))}
      </ul>
      <Button variant="primary" onClick={() => close('action')}>{t('common.ok', 'OK')}</Button>
    </>
  );
}

function Receipt({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const p = payload as { orderId: string; gems: number; amountIdr: number };
  return (
    <>
      <Head icon="diamond" title={t('popup.receipt.title', 'Thank you!')} tone="var(--c-gem)" />
      <p className="display" style={{ textAlign: 'center' }}>+{fmtNum(p.gems)}</p>
      <p className="body muted" style={{ textAlign: 'center' }}>{t('popup.receipt.body', { amount: fmtIdr(p.amountIdr), defaultValue: 'Your donation of {{amount}} became gems.' })}</p>
      <p className="label muted" style={{ textAlign: 'center' }}>{t('popup.receipt.order', { id: p.orderId.slice(0, 8), defaultValue: 'Order {{id}}' })}</p>
      <Button variant="primary" onClick={() => close('action')}>{t('common.ok', 'OK')}</Button>
    </>
  );
}

function LevelUp({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const p = payload as { from: number; to: number; rewards?: { coins?: number; gems?: number; items?: string[] } };
  return (
    <>
      <Head icon="military_tech" title={t('popup.level.title', { level: p.to, defaultValue: 'Level {{level}}!' })} tone="var(--c-accent)" />
      <div className="row wrap center">
        {!!p.rewards?.coins && <span className="pill">+{fmtNum(p.rewards.coins)} {t('common.coins', 'coins')}</span>}
        {!!p.rewards?.gems && <span className="pill">+{fmtNum(p.rewards.gems)} {t('common.gems', 'gems')}</span>}
        {p.rewards?.items?.map((i) => <ItemThumb key={i} id={i} size={56} />)}
      </div>
      <Button variant="primary" onClick={() => close('action')}>{t('common.great', 'Great')}</Button>
    </>
  );
}

function League({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const p = payload as { promoted: boolean; league: string; division: number };
  return (
    <>
      <Head icon={p.promoted ? 'trending_up' : 'trending_down'} title={p.promoted ? t('popup.league.up', 'Promoted!') : t('popup.league.down', 'Dropped a division')} tone={p.promoted ? 'var(--c-good)' : 'var(--c-warn)'} />
      <p className="headline" style={{ textAlign: 'center' }}>{t(`league.${p.league}`, p.league)} {p.league === 'master' || p.league === 'legend' ? '' : ['I', 'II', 'III'][p.division - 1]}</p>
      <Button variant="primary" onClick={() => close('action')}>{t('common.ok', 'OK')}</Button>
    </>
  );
}

function RoomInvite({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const p = payload as { from: { name: string }; roomCode: string };
  return (
    <>
      <Head icon="sports_score" title={t('popup.invite.title', { name: p.from.name, defaultValue: '{{name}} invited you to race' })} />
      <div className="actions">
        <Button onClick={() => close('x')}>{t('common.notNow', 'Not now')}</Button>
        <Button variant="primary" onClick={() => (close('action'), void startRoom(() => game.joinFriends(p.roomCode), 'friends'))}>{t('common.join', 'Join')}</Button>
      </div>
    </>
  );
}

function PartyInvite({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const p = payload as { from: { name: string }; partyId: string };
  return (
    <>
      <Head icon="group_add" title={t('popup.party.title', { name: p.from.name, defaultValue: '{{name}} wants you in their party' })} />
      <div className="actions">
        <Button onClick={() => close('x')}>{t('common.notNow', 'Not now')}</Button>
        <Button variant="primary" onClick={() => (close('action'), void post(`/v1/parties/${p.partyId}/join`))}>{t('common.join', 'Join')}</Button>
      </div>
    </>
  );
}

function PushOptIn({ close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  return (
    <>
      <Head icon="notifications_active" title={t('push.optin.title', 'Get a ping?')} />
      <p className="body">{t('push.optin.body', 'Get a ping when friends invite you to a race. Two a day at most.')}</p>
      <div className="actions">
        <Button onClick={() => (useDevice.getState().update({ pushPromptAt: Date.now() }), close('x'))}>{t('common.notNow', 'Not now')}</Button>
        <Button variant="primary" onClick={() => (close('action'), void enablePush())}>{t('push.optin.on', 'Turn on')}</Button>
      </div>
    </>
  );
}

function LinkPrompt({ close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  return (
    <>
      <Head icon="link" title={t('link.title', 'Keep your progress')} />
      <p className="body">{t('link.body', 'Link an account to keep your progress on any device.')}</p>
      <div className="actions">
        <Button onClick={() => close('x')}>{t('common.notNow', 'Not now')}</Button>
        <Button variant="primary" onClick={() => (close('action'), openLinkAccount())}>{t('link.cta', 'Link account')}</Button>
      </div>
    </>
  );
}

function Feature({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const p = payload as { feature: string; route?: string; world?: string };
  return (
    <>
      <Head icon="lock_open" title={t(`unlock.${p.feature}.title`, { world: p.world, defaultValue: t('unlock.generic', 'Something new is open') })} tone="var(--c-good)" />
      <p className="body">{t(`unlock.${p.feature}.body`, { world: p.world, defaultValue: '' })}</p>
      <div className="actions">
        <Button onClick={() => close('x')}>{t('common.later', 'Later')}</Button>
        {p.route && <Button variant="primary" onClick={() => (close('action'), useNav.getState().push(p.route!))}>{t('common.open', 'Open')}</Button>}
      </div>
    </>
  );
}

function Offer({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const p = payload as { title?: string; item?: string; gems?: number; coins?: number; price?: number };
  return (
    <>
      <Head icon="local_offer" title={p.title ?? t('offer.starter.title', 'Starter pack')} tone="var(--c-accent)" />
      <div className="row center wrap">
        {p.item && <ItemThumb id={p.item} size={72} />}
        {!!p.coins && <span className="pill">+{fmtNum(p.coins)}</span>}
      </div>
      <div className="actions">
        <Button onClick={() => close('x')}>{t('common.noThanks', 'No thanks')}</Button>
        <Button variant="primary" onClick={() => (close('action'), useNav.getState().push('/shop', { tab: 'gems' }))}>{p.price ? `${fmtNum(p.price)} 💎` : t('common.see', 'See it')}</Button>
      </div>
    </>
  );
}

function Generic({ payload, close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const p = (payload ?? {}) as { title?: string; body?: string };
  return (
    <>
      <h2>{p.title ?? t('common.news', 'News')}</h2>
      {p.body && <p className="body">{p.body}</p>}
      <Button variant="primary" onClick={() => close('action')}>{t('common.ok', 'OK')}</Button>
    </>
  );
}


/** Privacy prompt (Privacy spec): two equal buttons and a Choose link; nothing pre-ticked. Adults only. */
function PrivacyChoice({ close }: { payload: unknown; close: Close }) {
  const { t } = useTranslation();
  const [choose, setChoose] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [ads, setAds] = useState(false);
  const save = async (a: boolean, p: boolean) => {
    await patch('/v1/me/settings', { privacyChoice: { analytics: a, personalisedAds: p, textVersion: PRIVACY_TEXT_VERSION } }).catch(() => undefined);
    void import('../app/boot.js').then((b) => b.refreshMe());
    close('action');
  };
  return (
    <>
      <Head icon="shield_person" title={t('privacy.title', 'Your privacy choices')} />
      <p className="body">{t('privacy.body', 'Inkwheel needs some storage to run. With your OK we also measure how the game is played, and show ads picked for you. You can change this any time in Settings.')}</p>
      {choose && (
        <div className="list">
          <div className="li"><span className="grow body">{t('privacy.analytics', 'Measure how I play to improve Inkwheel')}</span><Switch checked={analytics} onChange={setAnalytics} label={t('privacy.analytics', 'Measure how I play to improve Inkwheel')} /></div>
          <div className="li"><span className="grow body">{t('privacy.ads', 'Ads picked for me')}</span><Switch checked={ads} onChange={setAds} label={t('privacy.ads', 'Ads picked for me')} /></div>
        </div>
      )}
      <div className="actions">
        {choose ? (
          <Button variant="primary" onClick={() => void save(analytics, ads)}>{t('privacy.save', 'Save my choices')}</Button>
        ) : (
          <>
            <Button onClick={() => void save(false, false)}>{t('privacy.necessary', 'Only necessary')}</Button>
            <Button onClick={() => void save(true, true)}>{t('privacy.acceptAll', 'Accept all')}</Button>
          </>
        )}
      </div>
      {!choose && <button className="btn ghost s" onClick={() => setChoose(true)}>{t('privacy.choose', 'Choose')}</button>}
      <button className="btn ghost s" onClick={() => (close('action'), useNav.getState().push('/legal/privacy'))}>{t('legal.privacy', 'Privacy policy')}</button>
    </>
  );
}

export const PRIVACY_TEXT_VERSION = '2026-12-22';

export const POPUPS: Record<string, PopupDef> = {
  privacy_choice: { component: PrivacyChoice, analytics: 'popup_privacy_choice' },
  maintenance: { component: Maintenance, analytics: 'popup_maintenance' },
  sanction: { component: Sanction, analytics: 'popup_sanction' },
  consent: { component: Consent, analytics: 'popup_consent' },
  receipt: { component: Receipt, analytics: 'popup_receipt' },
  level_up: { component: LevelUp, analytics: 'popup_level_up' },
  league_change: { component: League, analytics: 'popup_league' },
  room_invite: { component: RoomInvite, analytics: 'popup_room_invite' },
  party_invite: { component: PartyInvite, analytics: 'popup_party_invite' },
  push_optin: { component: PushOptIn, analytics: 'popup_push_optin' },
  link_account: { component: LinkPrompt, analytics: 'popup_link_account' },
  feature: { component: Feature, analytics: 'popup_feature' },
  starter_offer: { component: Offer, analytics: 'popup_starter_offer' },
  featured_offer: { component: Offer, analytics: 'popup_featured_offer' },
  announcement: { component: Generic, analytics: 'popup_announcement' },
};
