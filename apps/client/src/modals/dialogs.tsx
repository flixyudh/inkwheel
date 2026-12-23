import { useState } from 'react';
import type { SanctionSummary } from '@inkwheel/proto';
import i18n, { fmtDate, fmtNum } from '../i18n/index.js';
import { ApiFail, api, del, get, post } from '../net/api.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { Button, Field } from '../ui/components.js';
import { bootAndEnter, refreshMe, signOut } from '../app/boot.js';
import { AuthPanel } from '../screens/SignIn.js';

const t = (k: string, d: string | Record<string, unknown>) => i18n.t(k, d as never) as unknown as string;
const ui = () => useUi.getState();
const toastErr = (e: unknown) => ui().toast({ text: e instanceof ApiFail ? e.message : t('errors.UNKNOWN', 'Something went wrong. Try again.') });

export function openLinkAccount(): void {
  ui().open({
    title: t('link.title', 'Keep your progress'),
    content: (close) => (
      <AuthPanel
        context="link"
        onDone={() => {
          close();
          void bootAndEnter().catch(() => undefined);
        }}
        onCancel={close}
      />
    ),
  });
}

/** Confirms, then signs out of this device. */
export function openSignOut(): void {
  ui().open({
    title: t('auth.signout', 'Sign out'),
    body: t('auth.signoutBody', 'Sign out of this device? Your progress is saved to your account.'),
    content: (close) => (
      <div className="actions">
        <Button onClick={close}>{t('common.cancel', 'Cancel')}</Button>
        <Button variant="primary" onClick={() => void signOut()}>{t('auth.signout', 'Sign out')}</Button>
      </div>
    ),
  });
}

/** Social sign-in: a guest session links to the account (the guest's progress moves with it). */
export async function socialSignIn(provider: string): Promise<void> {
  try {
    const r = await api<{ url?: string }>('/v1/auth/sign-in/social', { method: 'POST', body: { provider, callbackURL: `${location.origin}/?linked=1`, errorCallbackURL: `${location.origin}/?linkError=1` } });
    if (r.url) location.assign(r.url);
  } catch (e) {
    toastErr(e);
  }
}

export function openAppeal(s: SanctionSummary): void {
  ui().open({
    title: t('appeal.title', 'Appeal'),
    content: (close) => <AppealForm sanctionId={s.id} close={close} />,
  });
}

function AppealForm({ sanctionId, close }: { sanctionId: string; close: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="col">
      <textarea className="input" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} aria-label={t('appeal.text', 'What happened?')} placeholder={t('appeal.text', 'What happened?')} />
      <div className="label muted">{text.length}/500</div>
      <div className="actions">
        <Button onClick={close}>{t('common.cancel', 'Cancel')}</Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={!text.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await post('/v1/appeals', { sanctionId, text: text.trim() });
              ui().toast({ text: t('appeal.sent', 'Appeal sent. We answer within 72 hours.'), kind: 'success' });
              close();
            } catch (e) {
              toastErr(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          {t('common.send', 'Send')}
        </Button>
      </div>
    </div>
  );
}

const REASONS = ['harassment', 'hate', 'sexual', 'personal_info', 'threats', 'child_safety', 'self_harm', 'spam', 'cheating', 'offensive_name', 'other'] as const;

export function openReport(target: { type: 'player' | 'message' | 'profile' | 'clan' | 'room' | 'race'; id: string; name?: string; text?: string; context?: { roomId?: string; raceId?: string; channel?: string } }): void {
  ui().open({ title: t('report.title', 'Report'), content: (close) => <ReportForm target={target} close={close} /> });
}

function ReportForm({ target, close }: { target: Parameters<typeof openReport>[0]; close: () => void }) {
  const [reason, setReason] = useState<string>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="col">
      {target.text && <div className="card inset pad body">“{target.text}”</div>}
      <div className="col" role="radiogroup">
        {REASONS.map((r) => (
          <label key={r} className="row" style={{ cursor: 'pointer' }}>
            <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} />
            <span className="body">{t(`reason.${r}`, r)}</span>
          </label>
        ))}
      </div>
      <Field label={t('report.note', 'Anything else (optional)')}>
        <textarea className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="actions">
        <Button onClick={close}>{t('common.cancel', 'Cancel')}</Button>
        <Button
          variant="danger"
          loading={busy}
          disabled={!reason}
          onClick={async () => {
            setBusy(true);
            try {
              await post('/v1/reports', { targetType: target.type, targetId: target.id, reason, note: note || undefined, context: target.context });
              ui().toast({ text: t('report.sent', 'Thanks. A moderator will look at it.'), kind: 'success' });
              close();
            } catch (e) {
              toastErr(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          {t('report.send', 'Send report')}
        </Button>
      </div>
    </div>
  );
}

export function openBlock(playerId: string, name: string, after?: () => void): void {
  ui().open({
    title: t('block.title', { name, defaultValue: 'Block {{name}}?' }),
    body: t('block.body', 'They can’t message you or join your rooms.'),
    cancel: { label: t('common.cancel', 'Cancel') },
    confirm: {
      label: t('block.confirm', 'Block'),
      danger: true,
      run: async () => {
        try {
          await post('/v1/blocks', { playerId });
          after?.();
        } catch (e) {
          toastErr(e);
        }
      },
    },
  });
}

export function openRemoveFriend(playerId: string, after?: () => void): void {
  ui().open({
    title: t('friends.remove.title', 'Remove friend?'),
    cancel: { label: t('common.cancel', 'Cancel') },
    confirm: { label: t('friends.remove.confirm', 'Remove'), danger: true, run: async () => void (await del(`/v1/friends/${playerId}`).catch(toastErr), after?.()) },
  });
}

/** Purchase confirm: preview, price and balance after; the buy is idempotent. */
export function confirmPurchase(opts: { title: string; preview?: React.ReactNode; price: number; currency: 'coins' | 'gems' | 'tickets'; balance: number; buy: () => Promise<void> }): void {
  const after = opts.balance - opts.price;
  ui().open({
    title: opts.title,
    content: (close) => (
      <div className="col">
        {opts.preview}
        <div className="row between body">
          <span>{t('shop.price', 'Price')}</span>
          <span className="mono">{fmtNum(opts.price)} {t(`common.${opts.currency}`, opts.currency)}</span>
        </div>
        <div className="row between body muted">
          <span>{t('shop.after', 'Balance after')}</span>
          <span className="mono">{fmtNum(after)}</span>
        </div>
        <div className="actions">
          <Button onClick={close}>{t('common.cancel', 'Cancel')}</Button>
          <Button variant="primary" disabled={after < 0} onClick={async () => {
            try {
              await opts.buy();
              close();
            } catch (e) {
              toastErr(e);
            }
          }}>
            {after < 0 ? t('shop.getMore', 'Get more') : t('shop.buy', 'Buy')}
          </Button>
        </div>
      </div>
    ),
  });
}

export function openChangeName(price: number, free: boolean): void {
  ui().open({ title: t('name.title', 'Change name'), content: (close) => <NameForm close={close} price={free ? 0 : price} /> });
}

function NameForm({ close, price }: { close: () => void; price: number }) {
  const [name, setName] = useState('');
  const [check, setCheck] = useState<{ ok: boolean; code?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="col">
      <Field label={t('name.label', 'New name')}>
        <input
          className="input"
          maxLength={16}
          value={name}
          onChange={async (e) => {
            const v = e.target.value;
            setName(v);
            if (v.length >= 3) {
              const r = await get<{ ok: boolean; code?: string }>(`/v1/names/check?name=${encodeURIComponent(v)}`).catch(() => null);
              setCheck(r);
            } else setCheck({ ok: false, code: 'NAME_INVALID' });
          }}
        />
      </Field>
      {check && !check.ok && <div className="body" style={{ color: 'var(--c-bad)' }}>{t(`errors.${check.code}`, '')}</div>}
      <div className="body muted">{price ? t('name.price', { gems: price, defaultValue: 'Costs {{gems}} gems' }) : t('name.free', 'Your first change is free')}</div>
      <div className="actions">
        <Button onClick={close}>{t('common.cancel', 'Cancel')}</Button>
        <Button variant="primary" loading={busy} disabled={!check?.ok} onClick={async () => {
          setBusy(true);
          try {
            await post('/v1/me/name', { name }, true);
            await refreshMe();
            close();
          } catch (e) {
            toastErr(e);
          } finally {
            setBusy(false);
          }
        }}>{t('name.change', 'Change')}</Button>
      </div>
    </div>
  );
}

export function openDeleteAccount(): void {
  ui().open({ title: t('delete.title', 'Delete account'), destructive: true, content: (close) => <DeleteForm close={close} /> });
}

function DeleteForm({ close }: { close: () => void }) {
  const [mode, setMode] = useState<'scheduled' | 'now'>('scheduled');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="col">
      <p className="body">{t('delete.body', 'We delete your progress, items, friends, messages and settings. Payment records are kept without your name for 10 years, as tax law requires.')}</p>
      <label className="row"><input type="radio" checked={mode === 'scheduled'} onChange={() => setMode('scheduled')} /> <span className="body">{t('delete.scheduled', 'Delete in 30 days (you can cancel)')}</span></label>
      <label className="row"><input type="radio" checked={mode === 'now'} onChange={() => setMode('now')} /> <span className="body">{t('delete.now', 'Delete now (within 72 hours, no undo)')}</span></label>
      <Field label={t('delete.type', 'Type DELETE to confirm')}>
        <input className="input" value={word} onChange={(e) => setWord(e.target.value)} autoCapitalize="characters" />
      </Field>
      <div className="actions">
        <Button onClick={close}>{t('common.cancel', 'Cancel')}</Button>
        <Button variant="danger" loading={busy} disabled={word !== 'DELETE'} onClick={async () => {
          setBusy(true);
          try {
            const r = await post<{ deletionScheduledAt: string }>('/v1/me/delete', { mode, confirm: 'DELETE' });
            close();
            ui().open({ title: t('delete.done', 'Deletion scheduled'), body: t('delete.doneBody', { date: fmtDate(r.deletionScheduledAt), defaultValue: 'Your account will be deleted on {{date}}.' }), cancel: { label: t('common.ok', 'OK') } });
            await refreshMe();
          } catch (e) {
            toastErr(e);
          } finally {
            setBusy(false);
          }
        }}>{t('delete.confirm', 'Delete my account')}</Button>
      </div>
    </div>
  );
}

export function openDeletionPending(date: string): void {
  ui().open({
    title: t('delete.pending.title', 'Account deletion pending'),
    body: t('delete.pending.body', { date: fmtDate(date), defaultValue: 'Deletion is scheduled for {{date}}.' }),
    cancel: { label: t('delete.pending.keep', 'Keep deleting') },
    confirm: { label: t('delete.pending.cancel', 'Cancel deletion'), run: async () => void (await post('/v1/me/delete/cancel').catch(toastErr), await refreshMe()) },
  });
}
