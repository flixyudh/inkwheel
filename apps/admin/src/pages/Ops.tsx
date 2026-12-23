import { useState } from 'react';
import { get } from '../api.js';
import type { PageProps } from '../main.js';
import { Act, Json, Loading, Page, Table, useLoad } from '../ui.js';

type Row = Record<string, unknown>;
const bi = (v: Record<string, string>, k: string) => ({ en: v[`${k}En`] ?? '', id: v[`${k}Id`] ?? '' });

/** Support tickets from the in-game form and support@ email; reply goes to the player's inbox and email. */
export function Support({ go }: PageProps) {
  const [status, setStatus] = useState('open');
  const [open, setOpen] = useState<string | null>(null);
  const r = useLoad(() => get<Row[]>(`/support?status=${status}`), [status]);
  const t = useLoad(() => (open ? get<{ ticket: Row; messages: Row[] }>(`/support/${open}`) : Promise.resolve(null)), [open]);
  return (
    <Page title="Support tickets" actions={<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="closed">Closed</option></select>}>
      <p className="muted">Reply within 2 working days. Safety tickets first.</p>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['created_at', 'topic', 'display_name', 'status', 'channel']} onRow={(x) => setOpen(String(x.id))} />
      {open && t.data && (
        <>
          <div className="row" style={{ margin: '12px 0' }}>
            <Act label="Reply" path={`/support/${open}/reply`} needReason={false} fields={[{ name: 'body', label: 'Reply to the player', type: 'textarea', required: true }, { name: 'close', label: 'Close the ticket', type: 'checkbox' }]} body={(v) => ({ body: v.body, close: v.close === 'true' })} after={() => (void t.reload(), void r.reload())} />
            {typeof t.data.ticket.player_id === 'string' && <button onClick={() => go(`player/${String(t.data!.ticket.player_id)}`)}>Player</button>}
          </div>
          <Table rows={t.data.messages} cols={['created_at', 'author', 'body']} />
        </>
      )}
    </Page>
  );
}

/** Privacy requests: due within 30 days (PDP Law 3x24 hours for some); the export and deletion run by themselves. */
export function Privacy({ go }: PageProps) {
  const [openOnly, setOpenOnly] = useState(true);
  const r = useLoad(() => get<Row[]>(`/privacy-requests?open=${openOnly}`), [openOnly]);
  return (
    <Page title="Privacy requests" actions={<label className="row"><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} /> Open only</label>}>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['kind', 'channel', 'received_at', 'due_at', 'completed_at', 'note', ['', (x) => (
        <span className="row">
          {typeof x.player_id === 'string' && <button onClick={() => go(`player/${String(x.player_id)}`)}>Player</button>}
          {!x.completed_at && <Act label="Mark done" path={`/privacy-requests/${String(x.id)}/complete`} fields={[{ name: 'note', label: 'What was done' }]} after={() => void r.reload()} />}
        </span>
      )]]} />
    </Page>
  );
}

/** Incidents: what players see (the Home banner) and what was done. */
export function Incidents() {
  const r = useLoad(() => get<Row[]>('/incidents'));
  return (
    <Page title="Incidents" actions={
      <Act label="Open incident" path="/incidents" after={() => void r.reload()} fields={[
        { name: 'symptom', label: 'What players see', required: true },
        { name: 'note', label: 'Notes', type: 'textarea' },
        { name: 'bannerEn', label: 'Home banner (English, optional)' },
        { name: 'bannerId', label: 'Home banner (Indonesian, optional)' },
      ]} body={(v) => ({ symptom: v.symptom, note: v.note, banner: v.bannerEn ? bi(v, 'banner') : null })} />
    }>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['created_at', 'symptom', 'status', 'closed_at', ['', (x) => (!x.closed_at ? (
        <span className="row">
          <Act label="Update" path="/incidents" fields={[{ name: 'note', label: 'Note', type: 'textarea' }, { name: 'bannerEn', label: 'Banner (English, empty = remove)' }, { name: 'bannerId', label: 'Banner (Indonesian)' }]} body={(v) => ({ id: x.id, note: v.note, banner: v.bannerEn ? bi(v, 'banner') : null })} after={() => void r.reload()} />
          <Act label="Close" path="/incidents" body={() => ({ id: x.id, close: true, banner: null })} after={() => void r.reload()} />
        </span>
      ) : null)]]} />
    </Page>
  );
}

/** Breach register: every personal-data breach, notifiable or not (PDP Law: notify within 3x24 hours). */
export function Breaches() {
  const r = useLoad(() => get<Row[]>('/breaches'));
  const fields = [
    { name: 'detectedAt', label: 'Detected', type: 'datetime-local' as const, required: true },
    { name: 'summary', label: 'What happened', type: 'textarea' as const, required: true },
    { name: 'dataKinds', label: 'Kinds of data (comma separated)' },
    { name: 'playersAffected', label: 'Players affected', type: 'number' as const },
    { name: 'countries', label: 'Countries (comma separated codes)' },
    { name: 'notifiable', label: 'Must be notified', type: 'checkbox' as const },
    { name: 'actions', label: 'Actions taken', type: 'textarea' as const },
  ];
  const body = (v: Record<string, string>) => ({ detectedAt: new Date(v.detectedAt!).toISOString(), summary: v.summary, dataKinds: v.dataKinds ? v.dataKinds.split(',').map((x) => x.trim()) : [], playersAffected: v.playersAffected ? Number(v.playersAffected) : undefined, countries: v.countries ? v.countries.split(',').map((x) => x.trim().toUpperCase()) : [], notifiable: v.notifiable === 'true', actions: v.actions });
  return (
    <Page title="Breach register" actions={<Act label="Record breach" path="/breaches" fields={fields} body={body} after={() => void r.reload()} />}>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['detected_at', 'summary', 'players_affected', 'notifiable', 'actions', 'notified']} />
    </Page>
  );
}

export function Audit() {
  const [f, setF] = useState({ staff: '', action: '', target: '' });
  const [q, setQ] = useState('');
  const r = useLoad(() => get<Row[]>(`/audit?${q}`), [q]);
  return (
    <Page title="Audit log">
      <form className="row" onSubmit={(e) => (e.preventDefault(), setQ(new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v))).toString()))}>
        <input placeholder="Staff id" value={f.staff} onChange={(e) => setF({ ...f, staff: e.target.value })} />
        <input placeholder="Action (for example sanction.issue)" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} />
        <input placeholder="Target id" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} />
        <button className="primary" type="submit">Filter</button>
      </form>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['created_at', 'staff_name', 'action', 'target_type', 'target_id', 'reason', 'ip', ['detail', (x) => <details><summary>view</summary><Json value={{ before: x.before, after: x.after }} /></details>]]} />
    </Page>
  );
}

const ROLES = ['admin', 'moderator', 'support', 'liveops', 'analyst'];

export function Staff() {
  const r = useLoad(() => get<Row[]>('/staff'));
  return (
    <Page title="Staff" actions={
      <span className="row">
        <Act label="Add staff" path="/staff" after={() => void r.reload()} fields={[
          { name: 'email', label: 'Email', required: true },
          { name: 'name', label: 'Name', required: true },
          { name: 'roles', label: `Roles (comma separated: ${ROLES.join(', ')})`, required: true },
          { name: 'tempPassword', label: 'Temporary password (12+ characters, a letter and a digit)', required: true },
        ]} body={(v) => ({ email: v.email, name: v.name, roles: v.roles!.split(',').map((x) => x.trim()), tempPassword: v.tempPassword })} />
        <Act label="Sign everyone out" path="/staff/revoke-all-sessions" danger after={() => void r.reload()} />
      </span>
    }>
      <p className="muted">New staff set up two-step sign-in the first time they sign in, and must change the temporary password.</p>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['name', 'email', ['roles', (x) => (x.roles as string[]).join(', ')], ['2FA', (x) => (x.twoFactor ? 'on' : 'not set')], 'created_at', 'disabled_at', ['', (x) => ((x.roles as string[]).includes('owner') ? null : (
        <span className="row">
          <Act label="Roles" method="PATCH" path={`/staff/${String(x.id)}`} fields={[{ name: 'roles', label: 'Roles (comma separated)', value: (x.roles as string[]).join(','), required: true }]} body={(v) => ({ roles: v.roles!.split(',').map((s) => s.trim()) })} after={() => void r.reload()} />
          <Act label="Reset 2FA" method="PATCH" path={`/staff/${String(x.id)}`} body={() => ({ resetTwoFactor: true })} after={() => void r.reload()} />
          <Act label={x.disabled_at ? 'Enable' : 'Disable'} method="PATCH" path={`/staff/${String(x.id)}`} body={() => ({ disabled: !x.disabled_at })} danger={!x.disabled_at} after={() => void r.reload()} />
        </span>
      ))]]} />
    </Page>
  );
}
