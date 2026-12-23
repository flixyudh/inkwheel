import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtIdr } from '../i18n/index.js';
import { Button, Icon, Switch } from '../ui/components.js';

interface ParentView {
  displayName: string;
  ageBand: string;
  status: string;
  permissions: Record<string, boolean>;
  spendMonthlyIdr: number | null;
  keys: string[];
}

const LABELS: Record<string, string> = {
  online: 'Race online with other players',
  chatFriends: 'Free-text chat with friends they add',
  quickChat: 'Quick-chat phrases with other players',
  purchases: 'Get gems with a donation',
  push: 'Notifications on this device',
  email: 'Game emails (receipts and account news)',
};

/**
 * The parent's permission page (Privacy spec): opened from the email sent after Kids Web Services
 * checked the parent. No player session needed; the signed link is the key.
 */
export default function Parent({ params }: { params: Record<string, string> }) {
  const { t } = useTranslation();
  const token = params.t ?? '';
  const [v, setV] = useState<ParentView | null>(null);
  const [perm, setPerm] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void fetch(`/v1/parent/consent?t=${encodeURIComponent(token)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(t('parent.badLink', 'This link has expired or isn’t valid.'));
        const d = (await r.json()) as ParentView;
        setV(d);
        setPerm(Object.fromEntries(d.keys.map((k) => [k, d.permissions[k] ?? (k !== 'purchases' && k !== 'chatFriends')])));
      })
      .catch((e: Error) => setErr(e.message));
  }, [token, t]);
  const decide = async (decision: 'grant' | 'decline' | 'withdraw') => {
    setBusy(true);
    try {
      const r = await fetch('/v1/parent/consent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t: token, decision, permissions: decision === 'grant' ? perm : undefined }) });
      if (!r.ok) throw new Error(t('parent.failed', 'That didn’t work. Please try again.'));
      setDone(decision);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="screen">
      <div className="screen-inner">
        <div className="screen-body">
          <div className="row"><img src="/icon.svg" width={40} height={40} alt="" /><h1 className="headline">{t('parent.title', 'Inkwheel for your child')}</h1></div>
          {err && <div className="banner bad">{err}</div>}
          {done && (
            <div className="card pad col center">
              <Icon name={done === 'grant' ? 'check_circle' : 'info'} fill style={{ fontSize: 48, color: 'var(--c-good)' }} />
              <p className="body">{done === 'grant' ? t('parent.granted', 'Thank you. Your choices are saved, and you can change them any time from this link.') : t('parent.declined', 'Online play is off, and your child’s account and data will be deleted within 72 hours.')}</p>
            </div>
          )}
          {v && !done && (
            <>
              <div className="card pad col">
                <p className="body">{t('parent.intro', { name: v.displayName, defaultValue: '{{name}} asked to play Inkwheel, a free drawing and racing game. Choose what they can do. Everything in the game is cosmetic.' })}</p>
                <p className="label muted">{t('parent.current', { s: v.status, defaultValue: 'Current status: {{s}}' })}</p>
              </div>
              <div className="list">
                {v.keys.map((k) => (
                  <div key={k} className="li">
                    <span className="grow body">{t(`perm.${k}`, LABELS[k] ?? k)}{k === 'purchases' && v.spendMonthlyIdr ? <span className="label muted"> · {t('parent.cap', { amount: fmtIdr(v.spendMonthlyIdr), defaultValue: 'up to {{amount}} a month' })}</span> : null}</span>
                    <Switch checked={!!perm[k]} onChange={(x) => setPerm({ ...perm, [k]: x })} label={LABELS[k] ?? k} />
                  </div>
                ))}
              </div>
              <p className="label muted">{t('parent.strangers', 'Under 16, free-text chat with strangers is always off. Players can report and block anyone.')}</p>
              <div className="actions">
                <Button variant="primary" loading={busy} onClick={() => void decide('grant')}>{t('parent.save', 'Save and allow')}</Button>
                {v.status === 'granted' ? (
                  <Button variant="danger" loading={busy} onClick={() => void decide('withdraw')}>{t('parent.withdraw', 'Withdraw and delete the account')}</Button>
                ) : (
                  <Button loading={busy} onClick={() => void decide('decline')}>{t('parent.decline', 'Don’t allow')}</Button>
                )}
              </div>
              <p className="label muted"><a href="/legal/children">{t('legal.children', 'Children’s privacy')}</a> · privacy@inkwheel.yudi.page</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
