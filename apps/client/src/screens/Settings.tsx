import type { PlayerSettings } from '@inkwheel/proto';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CLIENT_VERSION, patch, post } from '../net/api.js';
import { enablePush, isIosNotInstalled } from '../net/push.js';
import { refreshMe } from '../app/boot.js';
import i18next, { setLang } from '../i18n/index.js';
import { useNav } from '../stores/nav.js';
import { useDevice, useSession, type DeviceSettings } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { useApi } from '../net/hooks.js';
import { Button, Icon, Screen, Switch } from '../ui/components.js';
import { openChangeName, openDeleteAccount, openDeletionPending, openLinkAccount, openSignOut } from '../modals/dialogs.js';
import { useGameConfig } from '../net/config.js';
import { world } from '../game/engine.js';

const PUSH_KINDS = ['friends', 'clan', 'rewards', 'season_end', 'events'] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="col">
      <h2 className="title" style={{ marginTop: 8 }}>{title}</h2>
      <div className="list">{children}</div>
    </section>
  );
}
function Row({ label, sub, children }: { label: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="li">
      <span className="col tight grow">
        <span className="body">{label}</span>
        {sub && <span className="label muted">{sub}</span>}
      </span>
      {children}
    </div>
  );
}
function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="mode-seg" role="radiogroup" aria-label={label} style={{ minWidth: 160 }}>
      {options.map((o) => (
        <button key={String(o.v)} role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)} style={{ minHeight: 36, fontSize: 12 }}>{o.l}</button>
      ))}
    </div>
  );
}

/** Settings (Stitch 13): controls, display, audio, language, notifications, chat, privacy, account. */
export default function Settings() {
  const { t, i18n } = useTranslation();
  const me = useSession((s) => s.me)!;
  const boot = useSession((s) => s.boot);
  const dev = useDevice();
  const push = useNav((s) => s.push);
  const cfg = useGameConfig();
  const [pushState, setPushState] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  const set = async (p: Partial<PlayerSettings> & { language?: 'en' | 'id' }) => {
    try {
      await patch('/v1/me/settings', p);
      await refreshMe();
    } catch (e) {
      useUi.getState().toast({ text: (e as Error).message });
    }
  };
  const d = (p: Partial<DeviceSettings>) => dev.update(p);
  const s = me.settings;
  const young = me.ageBand !== 'adult';

  return (
    <Screen title={t('nav.settings', 'Settings')}>
      <Section title={t('settings.controls', 'Controls & display')}>
        <Row label={t('settings.leftHanded', 'Left-handed pad')}><Switch checked={dev.leftHanded} onChange={(v) => d({ leftHanded: v })} label={t('settings.leftHanded', 'Left-handed pad')} /></Row>
        <Row label={t('settings.padSize', 'Pad size')}><Seg label={t('settings.padSize', 'Pad size')} value={dev.padSize} onChange={(v) => d({ padSize: v })} options={[{ v: 'S', l: 'S' }, { v: 'M', l: 'M' }, { v: 'L', l: 'L' }]} /></Row>
        <Row label={t('settings.haptics', 'Vibration')}><Switch checked={dev.haptics} onChange={(v) => d({ haptics: v })} label={t('settings.haptics', 'Vibration')} /></Row>
        <Row label={t('settings.quality', 'Graphics quality')} sub={dev.quality === 'auto' ? t('settings.auto', { q: t(`settings.q.${world.autoPreset}`, world.autoPreset), defaultValue: 'Auto ({{q}})' }) : undefined}>
          <Seg label={t('settings.quality', 'Graphics quality')} value={dev.quality} onChange={(v) => d({ quality: v })} options={[{ v: 'auto', l: t('settings.q.auto', 'Auto') }, { v: 'low', l: t('settings.q.low', 'Low') }, { v: 'medium', l: t('settings.q.medium', 'Med') }, { v: 'high', l: t('settings.q.high', 'High') }]} />
        </Row>
        <Row label={t('settings.fps', 'Frame rate')}><Seg label={t('settings.fps', 'Frame rate')} value={dev.fpsCap} onChange={(v) => d({ fpsCap: v })} options={[{ v: 30, l: '30' }, { v: 60, l: '60' }]} /></Row>
        <Row label={t('settings.shadows', 'Shadows')}><Switch checked={dev.shadows} onChange={(v) => d({ shadows: v })} label={t('settings.shadows', 'Shadows')} /></Row>
        <Row label={t('settings.particles', 'Particles')}><Switch checked={dev.particles} onChange={(v) => d({ particles: v })} label={t('settings.particles', 'Particles')} /></Row>
      </Section>

      <Section title={t('settings.audioLang', 'Audio & language')}>
        {(['master', 'music', 'effects', 'emoteVoice'] as const).map((k) => (
          <Row key={k} label={t(`settings.vol.${k}`, { master: 'Master volume', music: 'Music', effects: 'Sound effects', emoteVoice: 'Emote voices' }[k])}>
            <input type="range" min={0} max={100} value={dev[k]} onChange={(e) => d({ [k]: Number(e.target.value) } as Partial<DeviceSettings>)} aria-label={k} style={{ width: 140 }} />
          </Row>
        ))}
        <Row label={t('settings.language', 'Language')}>
          <Seg label={t('settings.language', 'Language')} value={i18n.language === 'id' ? 'id' : 'en'} onChange={(v) => (setLang(v), void set({ language: v }))} options={[{ v: 'en', l: 'English' }, { v: 'id', l: 'Indonesia' }]} />
        </Row>
      </Section>

      <Section title={t('settings.access', 'Accessibility')}>
        <Row label={t('settings.reduceMotion', 'Reduce motion')}><Switch checked={dev.reduceMotion} onChange={(v) => d({ reduceMotion: v })} label={t('settings.reduceMotion', 'Reduce motion')} /></Row>
        <Row label={t('settings.colorBlind', 'Colour-blind mode')}>
          <select className="input" value={dev.colorBlind} onChange={(e) => d({ colorBlind: e.target.value as DeviceSettings['colorBlind'] })} aria-label={t('settings.colorBlind', 'Colour-blind mode')}>
            <option value="off">{t('settings.off', 'Off')}</option>
            <option value="protanopia">Protanopia</option>
            <option value="deuteranopia">Deuteranopia</option>
            <option value="tritanopia">Tritanopia</option>
          </select>
        </Row>
      </Section>

      <Section title={t('settings.notifications', 'Notifications')}>
        {boot?.vapidPublicKey ? (
          <Row label={t('settings.push', 'Push notifications')} sub={isIosNotInstalled() ? t('settings.iosHint', 'On iPhone, add Inkwheel to your Home Screen first.') : pushState === 'denied' ? t('settings.pushDenied', 'Blocked in your browser settings.') : undefined}>
            {pushState === 'granted' ? <Icon name="check_circle" fill style={{ color: 'var(--c-good)' }} /> : <Button size="s" disabled={pushState === 'denied'} onClick={async () => {
              const ok = await enablePush();
              setPushState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
              if (ok && !s.pushKinds.length) await set({ pushKinds: [...PUSH_KINDS] });
            }}>{t('settings.turnOn', 'Turn on')}</Button>}
          </Row>
        ) : (
          <Row label={t('settings.push', 'Push notifications')} sub={t('settings.pushOff', 'Not available on this server yet.')} />
        )}
        {pushState === 'granted' && PUSH_KINDS.map((k) => (
          <Row key={k} label={t(`settings.pushKind.${k}`, { friends: 'Friend requests and invites', clan: 'Clan', rewards: 'Rewards and gifts', season_end: 'Season ending', events: 'Events' }[k])}>
            <Switch checked={s.pushKinds.includes(k)} onChange={(v) => void set({ pushKinds: v ? [...s.pushKinds, k] : s.pushKinds.filter((x) => x !== k) })} label={k} />
          </Row>
        ))}
        <Row label={t('settings.quiet', 'Quiet hours')} sub={t('settings.quietSub', 'No pushes between these hours')}>
          <select className="input" value={s.quietStart} onChange={(e) => void set({ quietStart: Number(e.target.value) })} aria-label={t('settings.quietFrom', 'From')}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select>
          <select className="input" value={s.quietEnd} onChange={(e) => void set({ quietEnd: Number(e.target.value) })} aria-label={t('settings.quietTo', 'To')}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select>
        </Row>
        {me.email && !young && (
          <Row label={t('settings.emailNews', 'News and offers by email')}><Switch checked={s.emailOptins.includes('marketing')} onChange={(v) => void set({ emailOptins: v ? [...s.emailOptins, 'marketing'] : s.emailOptins.filter((x) => x !== 'marketing') })} label="email" /></Row>
        )}
      </Section>

      <Section title={t('settings.chatPrivacy', 'Chat & privacy')}>
        <Row label={t('settings.chatRegional', 'Regional chat')}><Switch checked={s.chatRegional} onChange={(v) => void set({ chatRegional: v })} label="regional" /></Row>
        <Row label={t('settings.chatGlobal', 'Global chat')}><Switch checked={s.chatGlobal} onChange={(v) => void set({ chatGlobal: v })} label="global" /></Row>
        <Row label={t('settings.dms', 'Messages from friends')}><Switch checked={s.dmPolicy === 'friends'} onChange={(v) => void set({ dmPolicy: v ? 'friends' : 'nobody' })} label="dm" /></Row>
        {!young && <Row label={t('settings.adsPersonal', 'Personalised ads')}><Switch checked={s.adsPersonalised} onChange={(v) => void set({ adsPersonalised: v })} label="ads" /></Row>}
        <Row label={t('settings.analytics', 'Share usage data to improve Inkwheel')}><Switch checked={!s.analyticsOptOut} onChange={(v) => void set({ analyticsOptOut: !v })} label="analytics" /></Row>
        <Row label={t('settings.blocked', 'Blocked players')}><Button size="s" onClick={() => openBlocked()}>{t('common.view', 'View')}</Button></Row>
        {young && <Row label={t('settings.parent', 'Parent permissions')} sub={t(`consentStatus.${me.consentStatus}`, me.consentStatus)}><Button size="s" onClick={() => push('/age')}>{t('common.view', 'View')}</Button></Row>}
      </Section>

      <Section title={t('settings.account', 'Account')}>
        {me.isGuest ? (
          <Row label={t('link.body', 'Link an account to keep your progress on any device.')}>
            <Button size="s" variant="primary" onClick={() => openLinkAccount()}>{t('auth.linkBtn', 'Sign in or create account')}</Button>
          </Row>
        ) : (
          <>
            <Row label={t('settings.linked', 'Linked with')} sub={[...me.linkedProviders, me.email].filter(Boolean).join(' · ')} />
            <Row label={t('auth.signout', 'Sign out')} sub={t('auth.signoutSub', 'You can sign back in any time. Your progress stays on your account.')}>
              <Button size="s" onClick={() => openSignOut()}>{t('auth.signout', 'Sign out')}</Button>
            </Row>
          </>
        )}
        <Row label={t('name.title', 'Change name')} sub={me.displayName}><Button size="s" onClick={() => openChangeName(cfg?.economy.nameChangeGems ?? 500, me.nameChanges === 0)}>{t('common.change', 'Change')}</Button></Row>
        <Row label={t('settings.export', 'Download my data')} sub={t('settings.exportSub', 'We email a link when it’s ready, within 30 days (usually minutes).')}>
          <Button size="s" onClick={async () => {
            try {
              await post('/v1/me/export', {});
              useUi.getState().toast({ text: t('settings.exportQueued', 'We’re preparing your data. Check your inbox soon.'), kind: 'success' });
            } catch (e) {
              useUi.getState().toast({ text: (e as Error).message });
            }
          }}>{t('settings.request', 'Request')}</Button>
        </Row>
        {me.deletionScheduledAt ? (
          <Row label={t('delete.pending.title', 'Account deletion pending')}><Button size="s" onClick={() => openDeletionPending(me.deletionScheduledAt!)}>{t('common.view', 'View')}</Button></Row>
        ) : (
          <Row label={t('delete.title', 'Delete account')}><Button size="s" variant="danger" onClick={() => openDeleteAccount()}>{t('common.delete', 'Delete')}</Button></Row>
        )}
      </Section>

      <Section title={t('settings.help', 'Help & legal')}>
        <button className="li click" onClick={() => push('/support')}><Icon name="support_agent" /><span className="grow" style={{ textAlign: 'left' }}>{t('settings.support', 'Help and support')}</span><Icon name="chevron_right" /></button>
        {(['privacy', 'terms', 'children', 'cookies', 'credits'] as const).map((doc) => (
          <button key={doc} className="li click" onClick={() => push(`/legal/${doc}`)}><Icon name="description" /><span className="grow" style={{ textAlign: 'left' }}>{t(`legal.${doc}`, { privacy: 'Privacy policy', terms: 'Terms of service', children: 'Children’s privacy', cookies: 'Cookies and storage', credits: 'Credits and licences' }[doc])}</span><Icon name="chevron_right" /></button>
        ))}
      </Section>
      <p className="label muted center">Inkwheel {CLIENT_VERSION} · {t('settings.operator', 'Operated by Yudi Iswandi, Indonesia')}</p>
    </Screen>
  );
}

function openBlocked(): void {
  useUi.getState().open({ title: i18next.t('settings.blocked', 'Blocked players'), content: (close) => <Blocked close={close} /> });
}

function Blocked({ close }: { close: () => void }) {
  const { t } = useTranslation();
  const q = useApi<{ items: { id: string; displayName: string }[] }>('/v1/blocks');
  return (
    <div className="col">
      <div className="list">
        {(q.data?.items ?? []).map((b) => (
          <div key={b.id} className="li">
            <span className="grow">{b.displayName}</span>
            <Button size="s" onClick={async () => {
              const { del } = await import('../net/api.js');
              await del(`/v1/blocks/${b.id}`);
              void q.refetch();
            }}>{t('block.unblock', 'Unblock')}</Button>
          </div>
        ))}
        {q.data && !q.data.items.length && <div className="li label muted">{t('block.none', 'You haven’t blocked anyone.')}</div>}
      </div>
      <Button onClick={close}>{t('common.close', 'Close')}</Button>
    </div>
  );
}
