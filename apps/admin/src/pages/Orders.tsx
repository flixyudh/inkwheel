import { useState } from 'react';
import { can, get } from '../api.js';
import type { PageProps } from '../main.js';
import { Act, Json, Loading, Page, Table, useLoad } from '../ui.js';

type Row = Record<string, unknown>;

/**
 * Donations (Saweria first). Ones without a valid order code, or held by a check, wait here for a
 * person: grant them to the right player, or mark them refunded after refunding on Saweria.
 */
export function Orders({ me, go }: PageProps) {
  const [status, setStatus] = useState('unmatched');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const r = useLoad(() => get<Row[]>(`/orders?${status === 'all' ? '' : `status=${status}`}${term ? `&q=${encodeURIComponent(term)}` : ''}`), [status, term]);
  const o = useLoad(() => (open ? get<Row>(`/orders/${open}`) : Promise.resolve(null)), [open]);
  return (
    <Page title="Orders" actions={
      <span className="row">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>{['unmatched', 'held', 'paid', 'granted', 'refunded', 'failed', 'all'].map((s) => <option key={s}>{s}</option>)}</select>
        <form onSubmit={(e) => (e.preventDefault(), setTerm(q))}><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Donor, message or code" /></form>
      </span>
    }>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['created_at', 'provider', ['Amount', (x) => `Rp ${Number(x.amount_minor ?? 0) / 100}`], 'gems', 'status', 'hold_reason', 'display_name', 'provider_ref']} onRow={(x) => setOpen(String(x.id))} />
      {open && o.data && (
        <>
          <div className="row" style={{ margin: '12px 0' }}>
            {can(me, 'grantUnlimited') && <Act label="Grant gems to a player" path={`/orders/${open}/grant`} fields={[{ name: 'playerId', label: 'Player id (leave empty if the order already has one)' }]} body={(v) => ({ playerId: v.playerId || undefined })} after={() => (void o.reload(), void r.reload())} />}
            <Act label="Mark refunded" path={`/orders/${open}/refund`} danger confirm={<p>Refund the donation on Saweria first. This takes the gems back (the balance can go below zero).</p>} after={() => (void o.reload(), void r.reload())} />
            <Act label="Resend receipt" path={`/orders/${open}/resend-receipt`} after={() => void o.reload()} />
            {typeof (o.data.order as Row | undefined)?.player_id === 'string' && <button onClick={() => go(`player/${String((o.data!.order as Row).player_id)}`)}>Player</button>}
          </div>
          <Json value={o.data} />
        </>
      )}
    </Page>
  );
}
