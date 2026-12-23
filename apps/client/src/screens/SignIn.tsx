import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { socialSignIn } from '../modals/dialogs.js';
import { authCall, AuthFail } from '../net/auth.js';
import { useSession } from '../stores/session.js';
import { Button, Field, Icon } from '../ui/components.js';

type Mode = 'choose' | 'login' | 'register' | 'forgot' | 'sent' | 'reset';

/** Where a sign-in came from: the first-launch screen (can play as a guest) or a guest linking an account in Settings. */
export interface SignInProps {
  context: 'first' | 'link';
  onDone: () => void;
  onGuest?: () => void;
  onCancel?: () => void;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Sign in, create an account, reset a password, or continue as a guest. Email accounts are for players 13 and older. */
export function AuthPanel({ context, onDone, onGuest, onCancel }: SignInProps) {
  const { t, i18n } = useTranslation();
  const providers = useSession((s) => s.boot?.authProviders ?? []).filter((p) => p === 'google' || p === 'discord');
  const q = new URLSearchParams(location.search);
  const resetToken = q.get('reset') ? q.get('token') : null;
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : q.get('verified') ? 'login' : 'choose');
  const [notice, setNotice] = useState<string | null>(q.get('verified') ? t('auth.verified', 'Email confirmed. Sign in to continue.') : null);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [y, setY] = useState('');
  const [m, setM] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sentKind, setSentKind] = useState<'verify' | 'reset'>('verify');
  const now = new Date().getFullYear();
  const months = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(i18n.language === 'id' ? 'id-ID' : 'en-US', { month: 'long' }).format(new Date(2000, i, 1)));

  const go = (next: Mode) => {
    setMode(next);
    setErr(null);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof AuthFail ? e.message : t('errors.UNKNOWN', 'Something went wrong. Try again.'));
      if (e instanceof AuthFail && e.code === 'EMAIL_NOT_VERIFIED') {
        setSentKind('verify');
        setMode('sent');
      }
    } finally {
      setBusy(false);
    }
  };
  const validEmail = EMAIL.test(email.trim());
  const origin = location.origin;

  const login = () =>
    run(async () => {
      await authCall('/sign-in/email', { email: email.trim(), password: pw });
      history.replaceState(null, '', location.pathname);
      onDone();
    });
  const register = () =>
    run(async () => {
      await authCall('/sign-up/email', { email: email.trim(), password: pw, name: email.split('@')[0]!.slice(0, 32), birthYear: Number(y), birthMonth: Number(m), callbackURL: `${origin}/?verified=1` });
      sessionStorage.setItem('iw.pendingAge', JSON.stringify({ y: Number(y), m: Number(m) }));
      setSentKind('verify');
      setMode('sent');
    });
  const forgot = () =>
    run(async () => {
      await authCall('/request-password-reset', { email: email.trim(), redirectTo: `${origin}/?reset=1` });
      setSentKind('reset');
      setMode('sent');
    });
  const reset = () =>
    run(async () => {
      await authCall('/reset-password', { newPassword: pw, token: resetToken });
      history.replaceState(null, '', location.pathname);
      setNotice(t('auth.resetDone', 'Password changed. Sign in with the new one.'));
      setPw('');
      setMode('login');
    });
  const resend = () =>
    run(async () => {
      await authCall('/send-verification-email', { email: email.trim(), callbackURL: `${origin}/?verified=1` });
      setNotice(t('auth.resent', 'Sent again. Check your inbox.'));
    });

  const emailField = (
    <Field label={t('auth.email', 'Email')}>
      <input className="input" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} />
    </Field>
  );
  const pwField = (label: string, newPw = false) => (
    <Field label={label}>
      <input className="input" type="password" autoComplete={newPw ? 'new-password' : 'current-password'} value={pw} onChange={(e) => setPw(e.target.value)} maxLength={128} />
    </Field>
  );
  const status = (
    <>
      {notice && <p className="label" role="status" style={{ color: 'var(--c-good)' }}>{notice}</p>}
      {err && <p className="label" role="alert" style={{ color: 'var(--c-bad)' }}>{err}</p>}
    </>
  );

  return (
    <div className="col authpanel">
      {mode === 'choose' && (
        <>
          <p className="body muted center">{context === 'link' ? t('link.body', 'Link an account to keep your progress on any device.') : t('auth.tagline', 'Draw a wheel. Win the race.')}</p>
          <Button variant="primary" size="l" block onClick={() => go('register')} icon="person_add">{t('auth.create', 'Create account')}</Button>
          <Button size="l" block onClick={() => go('login')} icon="login">{t('auth.signin', 'Sign in')}</Button>
          {providers.map((p) => (
            <Button key={p} block onClick={() => void socialSignIn(p)}>{t(`link.with.${p}`, `Continue with ${p[0]!.toUpperCase()}${p.slice(1)}`)}</Button>
          ))}
          {onGuest && <Button variant="ghost" block onClick={onGuest}>{t('auth.guest', 'Play as guest')}</Button>}
          {onCancel && <Button variant="ghost" block onClick={onCancel}>{t('common.notNow', 'Not now')}</Button>}
          {context === 'first' && <p className="label muted center">{t('auth.guestNote', 'Guests can link an account later and keep their progress.')}</p>}
        </>
      )}
      {mode === 'login' && (
        <form className="col" onSubmit={(e) => { e.preventDefault(); if (validEmail && pw) void login(); }}>
          <h2 className="headline">{t('auth.signin', 'Sign in')}</h2>
          {status}
          {emailField}
          {pwField(t('auth.password', 'Password'))}
          <Button variant="primary" size="l" block loading={busy} disabled={!validEmail || !pw} onClick={() => void login()}>{t('auth.signin', 'Sign in')}</Button>
          <button type="button" className="linkbtn" onClick={() => go('forgot')}>{t('auth.forgot', 'Forgot your password?')}</button>
          <button type="button" className="linkbtn" onClick={() => go('register')}>{t('auth.noAccount', 'New here? Create an account')}</button>
          <Button variant="ghost" onClick={() => go('choose')}>{t('common.back', 'Back')}</Button>
        </form>
      )}
      {mode === 'register' && (
        <form className="col" onSubmit={(e) => { e.preventDefault(); }}>
          <h2 className="headline">{t('auth.create', 'Create account')}</h2>
          <p className="label muted">{t('auth.ageRule', 'Email accounts are for players 13 and older. Under-18s need a parent’s OK for online features.')}</p>
          {status}
          {emailField}
          {pwField(t('auth.newPassword', 'Password (10 or more characters)'), true)}
          <div className="row">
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
          <p className="label muted">{t('auth.terms', 'By creating an account you agree to the Terms and Privacy policy.')} <a href="/legal/terms">{t('legal.terms', 'Terms of service')}</a> · <a href="/legal/privacy">{t('legal.privacy', 'Privacy policy')}</a></p>
          <Button variant="primary" size="l" block loading={busy} disabled={!validEmail || pw.length < 10 || !y || !m} reason={t('auth.fillAll', 'Fill in every field')} onClick={() => void register()}>{t('auth.create', 'Create account')}</Button>
          <button type="button" className="linkbtn" onClick={() => go('login')}>{t('auth.haveAccount', 'Already have an account? Sign in')}</button>
          <Button variant="ghost" onClick={() => go('choose')}>{t('common.back', 'Back')}</Button>
        </form>
      )}
      {mode === 'forgot' && (
        <form className="col" onSubmit={(e) => { e.preventDefault(); if (validEmail) void forgot(); }}>
          <h2 className="headline">{t('auth.forgotTitle', 'Reset your password')}</h2>
          <p className="label muted">{t('auth.forgotBody', 'We will email you a link to choose a new password.')}</p>
          {status}
          {emailField}
          <Button variant="primary" size="l" block loading={busy} disabled={!validEmail} onClick={() => void forgot()}>{t('auth.sendLink', 'Send link')}</Button>
          <Button variant="ghost" onClick={() => go('login')}>{t('common.back', 'Back')}</Button>
        </form>
      )}
      {mode === 'sent' && (
        <div className="col center">
          <Icon name="mark_email_read" fill style={{ fontSize: 56, color: 'var(--c-accent)' }} />
          <h2 className="headline">{t('auth.checkInbox', 'Check your inbox')}</h2>
          <p className="body muted center">
            {sentKind === 'verify'
              ? t('auth.sentVerify', { email: email.trim(), defaultValue: 'We sent a confirmation link to {{email}}. Open it, then come back here and sign in.' })
              : t('auth.sentReset', { email: email.trim(), defaultValue: 'If {{email}} has an account, a reset link is on its way.' })}
          </p>
          {status}
          {sentKind === 'verify' && <Button block loading={busy} onClick={() => void resend()}>{t('auth.resend', 'Send the link again')}</Button>}
          <Button variant="primary" block onClick={() => go('login')}>{t('auth.signin', 'Sign in')}</Button>
        </div>
      )}
      {mode === 'reset' && (
        <form className="col" onSubmit={(e) => { e.preventDefault(); if (pw.length >= 10) void reset(); }}>
          <h2 className="headline">{t('auth.resetTitle', 'Choose a new password')}</h2>
          {status}
          {pwField(t('auth.newPassword', 'Password (10 or more characters)'), true)}
          <Button variant="primary" size="l" block loading={busy} disabled={pw.length < 10} onClick={() => void reset()}>{t('auth.resetSave', 'Save password')}</Button>
        </form>
      )}
    </div>
  );
}

/** The first-launch screen: sign in, create an account, or just play. */
export default function SignIn({ onDone, onGuest }: { onDone: () => void; onGuest: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="signin">
      <div className="signin-card card pad">
        <div className="col center">
          <img src="/icon.svg" width={72} height={72} alt="" />
          <h1 className="display">{t('app.name', 'Inkwheel')}</h1>
        </div>
        <AuthPanel context="first" onDone={onDone} onGuest={onGuest} />
      </div>
    </div>
  );
}
