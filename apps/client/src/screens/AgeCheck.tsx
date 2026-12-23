import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDate } from '../i18n/index.js';
import { ApiFail, post } from '../net/api.js';
import { useApi } from '../net/hooks.js';
import { refreshMe } from '../app/boot.js';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { Button, Field, Icon, Screen } from '../ui/components.js';

interface ConsentView {
  status: string;
  ageBand: string;
  permissions: Record<string, boolean>;
  requestedAt: string | null;
  canResendAt: string | null;
  decidedAt: string | null;
  kwsReady: boolean;
}

/**
 * Age check and parent consent (Privacy spec): a neutral birth month and year, asked once. Every
 * under-18 needs a parent's yes through Kids Web Services before online features open.
 */
export default function AgeCheck() {
  const me = useSession((s) => s.me)!;
  // Nothing to ask a player who needs no consent (an adult): leave this screen instead of showing a parent panel.
  const done = me.ageBand !== 'unknown' && me.consentStatus === 'not_needed';
  useEffect(() => {
    if (done) useNav.getState().reset();
  }, [done]);
  if (me.ageBand === 'unknown') return <AgeForm />;
  if (done) return null;
  return <ConsentPanel />;
}

function AgeForm() {
  const { t, i18n } = useTranslation();
  const [y, setY] = useState('');
  const [m, setM] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = new Date().getFullYear();
  const months = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(i18n.language === 'id' ? 'id-ID' : 'en-US', { month: 'long' }).format(new Date(2000, i, 1)));
  return (
    <div className="screen">
      <div className="screen-inner">
        <div className="screen-body center col" style={{ justifyContent: 'center' }}>
          <Icon name="cake" fill style={{ fontSize: 56, color: 'var(--c-accent)' }} />
          <h1 className="headline">{t('age.title', 'When were you born?')}</h1>
          <p className="body muted center">{t('age.why', 'We ask once so Inkwheel can follow the rules for your age.')}</p>
          <div className="row" style={{ width: '100%', maxWidth: 360 }}>
            <Field label={t('age.month', 'Month')}>
              <select className="input" value={m} onChange={(e) => setM(e.target.value)}>
                <option value="" disabled>{t('age.month', 'Month')}</option>
                {months.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
              </select>
            </Field>
            <Field label={t('age.year', 'Year')}>
              <select className="input" value={y} onChange={(e) => setY(e.target.value)}>
                <option value="" disabled>{t('age.year', 'Year')}</option>
                {Array.from({ length: 100 }, (_, i) => now - i).map((yr) => <option key={yr} value={yr}>{yr}</option>)}
              </select>
            </Field>
          </div>
          {err && <p className="label" style={{ color: 'var(--c-bad)' }}>{err}</p>}
          <Button variant="primary" size="l" disabled={!y || !m} loading={busy} onClick={async () => {
            setBusy(true);
            setErr(null);
            try {
              await post('/v1/me/age', { year: Number(y), month: Number(m) });
              await refreshMe();
            } catch (e) {
              setErr(e instanceof ApiFail ? e.message : String(e));
            } finally {
              setBusy(false);
            }
          }}>{t('common.continue', 'Continue')}</Button>
          <button className="btn ghost s" onClick={() => useNav.getState().push('/legal/children')}>{t('legal.children', 'Children’s privacy')}</button>
        </div>
      </div>
    </div>
  );
}

function ConsentPanel() {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const q = useApi<ConsentView>('/v1/me/consent');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [devRef, setDevRef] = useState<string | null>(null);
  const c = q.data;
  const okEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  return (
    <Screen title={t('settings.parent', 'Parent permissions')}>
      {me.consentStatus === 'granted' ? (
        <div className="card pad col">
          <span className="title">{t('consent.grantedTitle', 'A parent said yes')}</span>
          {c && (
            <ul className="body">
              {Object.entries(c.permissions).map(([k, v]) => <li key={k}>{v ? '✓' : '✗'} {t(`perm.${k}`, k)}</li>)}
            </ul>
          )}
          <p className="label muted">{t('consent.change', 'A parent can change this from the link in their email.')}</p>
        </div>
      ) : (
        <div className="card pad col">
          <span className="title">{t('consent.needTitle', 'Ask a parent to say yes')}</span>
          <p className="body">{t('consent.needBody', 'Until a parent agrees, you can race against bots in World Tour. Online races, chat and purchases open after their yes.')}</p>
          {c && !c.kwsReady ? (
            <p className="banner">{t('consent.notReady', 'Parent sign-up isn’t set up on this server yet, so online play stays off for now.')}</p>
          ) : (
            <>
              <Field label={t('consent.parentEmail', 'Your parent’s email')}>
                <input className="input" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <p className="label muted">{t('consent.kws', 'We send it to Kids Web Services by Epic Games, who check it’s really a parent. We don’t keep the address.')}</p>
              <Button variant="primary" disabled={!okEmail || (!!c?.canResendAt && new Date(c.canResendAt) > new Date())} loading={busy} onClick={async () => {
                setBusy(true);
                try {
                  const r = await post<{ ok: boolean; mocked?: boolean; ref?: string }>('/v1/me/consent/request', { parentEmail: email });
                  setMsg(t('consent.sent', 'Sent! Ask your parent to check their email.'));
                  if (r.mocked && r.ref) setDevRef(r.ref);
                  void q.refetch();
                } catch (e) {
                  setMsg((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}>{c?.requestedAt ? t('consent.resend', 'Send again') : t('consent.send', 'Send')}</Button>
              {c?.canResendAt && new Date(c.canResendAt) > new Date() && <p className="label muted">{t('consent.again', { date: fmtDate(c.canResendAt), defaultValue: 'You can send again on {{date}}.' })}</p>}
            </>
          )}
          {msg && <p className="label">{msg}</p>}
          {devRef && (
            <Button size="s" onClick={async () => {
              // Test servers only (KWS_MOCK): acts as the parent passing verification.
              const r = await post<{ parentLink: string }>('/v1/dev/kws/verify', { ref: devRef, parentEmail: email });
              const u = new URL(r.parentLink, location.origin);
              location.assign(u.pathname + u.search);
            }}>{t('consent.devVerify', 'Test server: continue as the parent')}</Button>
          )}
        </div>
      )}
      <Button onClick={() => useNav.getState().reset()}>{t('nav.home', 'Home')}</Button>
    </Screen>
  );
}
