import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AppState } from '../stores/session.js';
import { useSession } from '../stores/session.js';
import { fmtDate, fmtTime } from '../i18n/index.js';
import { Button, Icon } from '../ui/components.js';
import { bootAndEnter } from '../app/boot.js';
import { openAppeal, openLinkAccount } from '../modals/dialogs.js';
import { post } from '../net/api.js';

/** Full-screen states that replace the game (Client UI spec, App states). */
export function SystemScreen({ state }: { state: AppState | 'loading' }) {
  const { t, i18n } = useTranslation();
  const boot = useSession((s) => s.boot);
  const online = useSession((s) => s.online);
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await bootAndEnter();
    } catch {
      /* stays on this screen */
    } finally {
      setBusy(false);
    }
  };

  // Maintenance: check again every 60 s, and when the end time passes.
  useEffect(() => {
    if (state !== 'maintenance') return;
    const id = setInterval(() => void retry(), 60_000);
    return () => clearInterval(id);
  }, [state]);

  let icon = 'hourglass_top';
  let title = '';
  let body: React.ReactNode = null;
  let actions: React.ReactNode = null;
  switch (state) {
    case 'boot':
    case 'session':
    case 'config':
    case 'loading':
      return (
        <div className="system center col" role="status" aria-live="polite">
          <img src="/icon.svg" width={96} height={96} alt="" />
          <h1 className="display">Inkwheel</h1>
          <div className="spinner" />
          <p className="body muted">{!online ? t('system.offline', 'You’re offline. Inkwheel needs a connection.') : t('system.loading', 'Loading…')}</p>
          {!online && <Button onClick={() => void retry()} loading={busy}>{t('common.retry', 'Try again')}</Button>}
          <p className="label muted" style={{ position: 'absolute', bottom: 'calc(16px + var(--safe-bottom))', left: 16, right: 16 }}>
            {t('system.agree', 'By playing you agree to the')} <a href="/legal/terms">{t('legal.terms', 'Terms of service')}</a> · <a href="/legal/privacy">{t('legal.privacy', 'Privacy policy')}</a>
          </p>
        </div>
      );
    case 'maintenance': {
      const m = boot?.maintenance;
      icon = 'construction';
      title = t('system.maintenance.title', 'Inkwheel is getting an update');
      body = (
        <>
          {m?.message && <p className="body">{m.message[i18n.language] ?? m.message.en}</p>}
          {m?.endsAt && <p className="body muted">{t('system.maintenance.back', { time: fmtTime(m.endsAt), defaultValue: 'Back at about {{time}}.' })}</p>}
        </>
      );
      actions = <Button onClick={() => void retry()} loading={busy}>{t('common.retry', 'Try again')}</Button>;
      break;
    }
    case 'banned': {
      const b = boot?.banned;
      icon = 'block';
      title = b?.kind === 'perm_ban' ? t('system.banned.perm', 'This account is banned') : t('system.banned.temp', 'This account is suspended');
      body = (
        <>
          {b && <p className="body">{t('popup.sanction.reason', { reason: t(`reason.${b.reason}`, b.reason), defaultValue: 'Reason: {{reason}}' })}</p>}
          {b?.endsAt && <p className="body muted">{t('popup.sanction.until', { date: `${fmtDate(b.endsAt)} ${fmtTime(b.endsAt)}`, defaultValue: 'Until {{date}}' })}</p>}
          <p className="body muted">{t('system.banned.support', 'Questions? support@inkwheel.yudi.page')}</p>
        </>
      );
      actions = b?.canAppeal ? <Button variant="primary" onClick={() => openAppeal(b)}>{t('popup.sanction.appeal', 'Appeal')}</Button> : null;
      break;
    }
    case 'update':
      icon = 'system_update';
      title = t('system.update.title', 'A new version is ready');
      body = <p className="body">{t('system.update.body', 'Reload to get the latest Inkwheel.')}</p>;
      actions = <Button variant="primary" onClick={() => location.reload()}>{t('system.update.reload', 'Reload')}</Button>;
      break;
    case 'region':
      icon = 'public_off';
      title = t('system.region.title', 'Inkwheel isn’t available where you are');
      body = <p className="body">{t('system.region.body', 'We can’t offer Inkwheel in your country or region yet.')}</p>;
      break;
    case 'consentDeclined':
      icon = 'family_restroom';
      title = t('system.consent.title', 'Online play is off');
      body = <p className="body">{t('system.consent.body', 'A parent declined or withdrew permission, so this account is being deleted.')}</p>;
      break;
    case 'replaced':
      icon = 'devices';
      title = t('system.replaced.title', 'You opened Inkwheel somewhere else');
      body = <p className="body">{t('system.replaced.body', 'Inkwheel runs in one place at a time.')}</p>;
      actions = <Button variant="primary" onClick={() => location.reload()}>{t('system.replaced.here', 'Play here')}</Button>;
      break;
    default:
      break;
  }
  return (
    <div className="system center col" role="alert">
      <Icon name={icon} fill style={{ fontSize: 64, color: 'var(--c-primary)' }} />
      <h1 className="headline">{title}</h1>
      {body}
      <div className="actions">{actions}</div>
      {state === 'banned' && boot?.banned && <LinkHint />}
    </div>
  );
}

function LinkHint() {
  return null;
}

// Kept for the router: these imports keep the dialogs module in the system chunk.
void openLinkAccount;
void post;
