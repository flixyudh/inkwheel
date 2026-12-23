import { useState } from 'react';
import { can, get } from '../api.js';
import type { PageProps } from '../main.js';
import { Act, fmt, Json, Loading, Page, Table, useLoad } from '../ui.js';

/** Player search by name, id, friend code or (with permission) email. */
export function Players({ go }: PageProps) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const r = useLoad(() => (term ? get<Record<string, unknown>[]>(`/players?q=${encodeURIComponent(term)}`) : Promise.resolve([])), [term]);
  return (
    <Page title="Players">
      <form className="row" onSubmit={(e) => (e.preventDefault(), setTerm(q.trim()))}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, player id, friend code or email" style={{ minWidth: 320 }} />
        <button className="primary" type="submit">Search</button>
      </form>
      <Loading error={r.error} loading={r.loading && !!term} />
      <Table rows={r.data ?? []} cols={['display_name', 'id', 'friend_code', 'level', 'country', 'status', 'last_seen_at']} onRow={(p) => go(`player/${String(p.id)}`)} empty={term ? 'No players found.' : 'Search to see players.'} />
    </Page>
  );
}

const SANCTION_KINDS = ['warning', 'mute', 'ranked_ban', 'name_reset', 'temp_ban', 'perm_ban'];

export function PlayerDetail({ me, params, go }: PageProps) {
  const id = params[0] ?? '';
  const r = useLoad(() => get<Record<string, unknown>>(`/players/${id}`), [id]);
  const [tab, setTab] = useState('summary');
  const [ledger, setLedger] = useState<Record<string, unknown>[] | null>(null);
  const d = r.data as Record<string, Record<string, unknown> | Record<string, unknown>[] | null> | null;
  const reload = () => void r.reload();
  const s = (d?.summary ?? {}) as Record<string, unknown>;
  return (
    <Page title={`Player ${String(s.display_name ?? id)}`} actions={<button onClick={() => go('players')}>Back</button>}>
      <Loading error={r.error} loading={r.loading && !d} />
      {d && (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            {can(me, 'sanction') && (
              <Act label="Sanction" path={`/players/${id}/sanctions`} after={reload} fields={[
                { name: 'kind', label: 'Sanction', type: 'select', options: SANCTION_KINDS },
                { name: 'offence', label: 'Offence (see guidelines)', type: 'select', options: ['spam', 'harassment', 'hate', 'sexual', 'personal_info', 'threats', 'child_safety', 'offensive_name', 'cheating', 'win_trading', 'leaving', 'ban_evasion', 'payment_fraud', 'other'] },
                { name: 'durationHours', label: 'Hours (mute, ranked ban, temp ban)', type: 'number' },
                { name: 'note', label: 'Note to the player (optional)' },
              ]} body={(v) => ({ kind: v.kind, offence: v.offence, durationHours: v.durationHours ? Number(v.durationHours) : undefined, note: v.note || undefined })} />
            )}
            {can(me, 'sanction') && <Act label="Reset name" path={`/players/${id}/reset-name`} after={reload} />}
            {can(me, 'grantLimited') && (
              <Act label="Grant" path={`/players/${id}/grant`} after={reload} fields={[
                { name: 'coins', label: 'Coins', type: 'number' },
                { name: 'gems', label: 'Gems', type: 'number' },
                { name: 'items', label: 'Item ids (comma separated)' },
                { name: 'message', label: 'Send an inbox message', type: 'checkbox', value: 'true' },
              ]} body={(v) => ({ coins: v.coins ? Number(v.coins) : undefined, gems: v.gems ? Number(v.gems) : undefined, items: v.items ? v.items.split(',').map((x) => x.trim()).filter(Boolean) : undefined, message: v.message === 'true' })} />
            )}
            {can(me, 'grantUnlimited') && <Act label="Remove items" path={`/players/${id}/remove-items`} after={reload} fields={[{ name: 'items', label: 'Item ids (comma separated)', required: true }]} body={(v) => ({ items: (v.items ?? '').split(',').map((x) => x.trim()).filter(Boolean) })} danger />}
            {can(me, 'grantUnlimited') && (
              <Act label="Fix progress" path={`/players/${id}/fix-progress`} after={reload} fields={[
                { name: 'kind', label: 'What', type: 'select', options: ['league', 'pass', 'tour'] },
                { name: 'trackId', label: 'Track id (tour only)' },
                { name: 'set', label: 'Values as JSON, for example {"lp": 40}', type: 'textarea', required: true },
              ]} body={(v) => ({ kind: v.kind, trackId: v.trackId || undefined, set: JSON.parse(v.set || '{}') as unknown })} />
            )}
            {can(me, 'privacy') && <Act label="Sign out everywhere" path={`/players/${id}/revoke-sessions`} after={reload} />}
            {can(me, 'privacy') && <Act label="Change country" path={`/players/${id}/country`} after={reload} fields={[{ name: 'country', label: 'Two-letter code', required: true }]} body={(v) => ({ country: (v.country ?? '').toUpperCase() })} />}
            {can(me, 'privacy') && <Act label="Export data" path={`/players/${id}/privacy/export`} after={reload} />}
            {can(me, 'privacy') && <Act label="Delete account" path={`/players/${id}/privacy/delete`} after={reload} danger fields={[{ name: 'mode', label: 'When', type: 'select', options: ['scheduled', 'now'] }]} />}
            {can(me, 'privacy') && <Act label="Cancel deletion" path={`/players/${id}/privacy/cancel-delete`} after={reload} />}
            {can(me, 'privacy') && <Act label="Log privacy request" path={`/players/${id}/privacy/request`} after={reload} fields={[{ name: 'kind', label: 'Kind', type: 'select', options: ['access', 'correction', 'withdraw', 'restrict', 'object', 'deletion', 'other'] }, { name: 'note', label: 'Note' }]} />}
            {can(me, 'maintenance') && <Act label="Allow during maintenance" path="/maintenance-allowlist" body={() => ({ playerId: id })} />}
          </div>
          <div className="row" style={{ marginBottom: 12 }}>
            {['summary', 'account', 'wallet', 'inventory', 'orders', 'races', 'progression', 'social', 'chat', 'reports', 'sanctions', 'privacy', 'ledger'].map((t) => (
              <button key={t} className={tab === t ? 'primary' : ''} onClick={async () => {
                setTab(t);
                if (t === 'ledger' && !ledger) setLedger(await get<Record<string, unknown>[]>(`/players/${id}/ledger`));
              }}>{t}</button>
            ))}
          </div>
          {tab === 'summary' && <Table rows={Object.entries(s).map(([k, v]) => ({ id: k, field: k, value: fmt(v) }))} cols={['field', 'value']} />}
          {tab === 'sanctions' && Array.isArray(d.sanctions) && (
            <Table rows={d.sanctions} cols={['kind', 'reason', 'starts_at', 'ends_at', 'revoked_at', ['', (x) => (!x.revoked_at && can(me, 'sanction') ? <Act label="End" path={`/sanctions/${String(x.id)}/end`} after={reload} /> : null)]]} />
          )}
          {tab === 'ledger' && <Table rows={ledger ?? []} cols={['created_at', 'currency', 'delta', 'balance_after', 'reason', 'ref']} />}
          {tab !== 'summary' && tab !== 'sanctions' && tab !== 'ledger' && <Json value={d[tab]} />}
        </>
      )}
    </Page>
  );
}
