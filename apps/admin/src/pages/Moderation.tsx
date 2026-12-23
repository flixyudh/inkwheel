import { useState } from 'react';
import { can, get } from '../api.js';
import type { PageProps } from '../main.js';
import { Act, fmt, Json, Loading, Page, Table, useLoad } from '../ui.js';

type Row = Record<string, unknown>;
const REASONS = ['spam', 'harassment', 'hate', 'sexual', 'personal_info', 'threats', 'child_safety', 'offensive_name', 'cheating', 'win_trading', 'leaving', 'ban_evasion', 'payment_fraud', 'other'];
const ACTIONS = ['none', 'warning', 'mute', 'ranked_ban', 'name_reset', 'clan_disband', 'temp_ban', 'perm_ban', 'delete_message', 'escalate'];

/** Report queue: urgent first. Claim a report to work on it (others see it is taken). */
export function Reports({ go }: PageProps) {
  const [status, setStatus] = useState('open');
  const r = useLoad(() => get<Row[]>(`/reports?status=${status}`), [status]);
  return (
    <Page title="Reports" actions={<select value={status} onChange={(e) => setStatus(e.target.value)}>{['open', 'resolved'].map((s) => <option key={s}>{s}</option>)}</select>}>
      <p className="muted">Urgent reports are checked Monday to Friday, 9 AM to 5 PM Jakarta time.</p>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={[['priority', (x) => <span className={`pill ${x.priority === 'urgent' ? 'bad' : x.priority === 'high' ? 'warn' : ''}`}>{String(x.priority)}</span>], 'reason', 'target_type', 'target_name', 'merged', 'status', 'created_at']} onRow={(x) => go(`report/${String(x.id)}`)} />
    </Page>
  );
}

export function ReportDetail({ me, params, go }: PageProps) {
  const id = params[0] ?? '';
  const r = useLoad(() => get<{ report: Row; merged: Row[]; reporter: Row | null; target: { summary: Row; history: Row[]; messages: Row[] } | null; suggestion: { offence: string; prior: number; step: Row } | null; preserved: Row[] }>(`/reports/${id}`), [id]);
  const d = r.data;
  const reload = () => void r.reload();
  return (
    <Page title="Report" actions={<button onClick={() => go('reports')}>Back</button>}>
      <Loading error={r.error} loading={r.loading && !d} />
      {d && (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            <Act label="Claim" path={`/reports/${id}/claim`} needReason={false} after={reload} />
            {can(me, 'reports') && (
              <Act label="Decide" path={`/reports/${id}/decide`} after={() => go('reports')} fields={[
                { name: 'action', label: 'Action', type: 'select', options: ACTIONS, value: d.suggestion ? String(d.suggestion.step.action ?? 'warning') : 'none' },
                { name: 'reasonCode', label: 'Reason code', type: 'select', options: REASONS, value: d.suggestion?.offence ?? 'other' },
                { name: 'offence', label: 'Offence ladder', type: 'select', options: REASONS, value: d.suggestion?.offence ?? 'other' },
                { name: 'durationHours', label: 'Hours (mute, ranked ban, temp ban)', type: 'number', value: d.suggestion?.step.hours ? String(d.suggestion.step.hours) : '' },
                { name: 'messageIds', label: 'Message ids to delete (comma separated)' },
                { name: 'note', label: 'Note to the player (optional)' },
              ]} body={(v) => ({ action: v.action, reasonCode: v.reasonCode, offence: v.offence, durationHours: v.durationHours ? Number(v.durationHours) : undefined, messageIds: v.messageIds ? v.messageIds.split(',').map((x) => x.trim()).filter(Boolean) : undefined, note: v.note || undefined })} />
            )}
            {d.target?.summary && <button onClick={() => go(`player/${String(d.target!.summary.id)}`)}>Open player</button>}
          </div>
          {d.suggestion && <p>Suggested by the ladder: <b>{fmt(d.suggestion.step)}</b> (offence {d.suggestion.offence}, {d.suggestion.prior} before)</p>}
          <div className="split">
            <div><h2>Report</h2><Json value={{ ...d.report, merged: d.merged.length }} /></div>
            <div><h2>Reported player</h2><Json value={d.target?.summary ?? null} /></div>
          </div>
          <h2>Their recent messages</h2>
          <Table rows={d.target?.messages ?? []} cols={['created_at', 'channel', 'body', 'quick_id', 'deleted_by', 'id']} />
          <h2>Their sanction history</h2>
          <Table rows={d.target?.history ?? []} cols={['kind', 'reason', 'starts_at', 'ends_at', 'revoked_at']} />
          <h2>Preserved evidence</h2>
          <Json value={d.preserved} />
          <h2>Merged reports</h2>
          <Table rows={d.merged} cols={['reason', 'note', 'created_at']} />
        </>
      )}
    </Page>
  );
}

export function Sanctions({ me, go }: PageProps) {
  const [active, setActive] = useState('true');
  const r = useLoad(() => get<Row[]>(`/sanctions?active=${active}`), [active]);
  return (
    <Page title="Sanctions" actions={<select value={active} onChange={(e) => setActive(e.target.value)}><option value="true">Active</option><option value="false">All</option></select>}>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['display_name', 'kind', 'reason', 'starts_at', 'ends_at', 'revoked_at', ['', (x) => (
        <span className="row">
          <button onClick={() => go(`player/${String(x.player_id)}`)}>Player</button>
          {!x.revoked_at && can(me, 'sanction') && <Act label="End" path={`/sanctions/${String(x.id)}/end`} after={() => void r.reload()} />}
        </span>
      )]]} />
    </Page>
  );
}

/** Permanent bans need a second person (or, with one staff member, a wait). */
export function PendingSanctions({ me }: PageProps) {
  const r = useLoad(() => get<Row[]>('/pending-sanctions'));
  return (
    <Page title="Perm-ban approvals">
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['display_name', 'kind', 'reason', 'note', 'requested_by', 'created_at', ['', (x) => (can(me, 'permBan') ? (
        <span className="row">
          <Act label="Approve" path={`/pending-sanctions/${String(x.id)}/decide`} body={() => ({ approve: true })} danger after={() => void r.reload()} />
          <Act label="Reject" path={`/pending-sanctions/${String(x.id)}/decide`} body={() => ({ approve: false })} after={() => void r.reload()} />
        </span>
      ) : null)]]} />
    </Page>
  );
}

export function Appeals({ go }: PageProps) {
  const r = useLoad(() => get<Row[]>('/appeals'));
  return (
    <Page title="Appeals">
      <p className="muted">A different moderator from the one who issued the sanction decides. With one staff member, wait 24 hours after the sanction first.</p>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['display_name', 'kind', 'reason', 'text', 'status', 'created_at', ['', (x) => (x.status === 'open' ? (
        <span className="row">
          <button onClick={() => go(`player/${String(x.player_id)}`)}>Player</button>
          <Act label="Overturn" path={`/appeals/${String(x.id)}/decide`} fields={[{ name: 'note', label: 'Message to the player' }]} body={(v) => ({ overturn: true, note: v.note })} after={() => void r.reload()} />
          <Act label="Uphold" path={`/appeals/${String(x.id)}/decide`} fields={[{ name: 'note', label: 'Message to the player' }]} body={(v) => ({ overturn: false, note: v.note })} after={() => void r.reload()} />
        </span>
      ) : null)]]} />
    </Page>
  );
}

export function Chat({ me }: PageProps) {
  const [f, setF] = useState({ channel: '', player: '', text: '' });
  const [q, setQ] = useState('');
  const r = useLoad(() => get<Row[]>(`/chat?${q}`), [q]);
  const fr = useLoad(() => get<Row[]>('/chat/freezes'));
  return (
    <Page title="Chat" actions={can(me, 'chat') ? <Act label="Freeze a channel" path="/chat/freeze" after={() => void fr.reload()} fields={[{ name: 'channel', label: 'Channel (global, region:ID, clan:…)', required: true }, { name: 'mode', label: 'Mode', type: 'select', options: ['slow', 'readonly', 'off'] }, { name: 'minutes', label: 'Minutes', type: 'number', value: '30' }]} body={(v) => ({ channel: v.channel, mode: v.mode, minutes: Number(v.minutes || 30) })} /> : null}>
      <form className="row" onSubmit={(e) => (e.preventDefault(), setQ(new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v))).toString()))}>
        <input placeholder="Channel" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })} />
        <input placeholder="Player id" value={f.player} onChange={(e) => setF({ ...f, player: e.target.value })} />
        <input placeholder="Text contains" value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
        <button className="primary" type="submit">Search</button>
      </form>
      <h2>Freezes</h2>
      <Table rows={fr.data ?? []} cols={['channel', 'mode', 'until']} empty="No channel is frozen." />
      <h2>Messages</h2>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['created_at', 'channel', 'display_name', ['body', (x) => (x.body ? String(x.body) : x.quick_id ? `Quick chat #${String(x.quick_id)}` : '')], 'quick_id', 'deleted_by', ['', (x) => (!x.deleted_by ? <Act label="Delete" path={`/chat/${String(x.id)}/delete`} danger after={() => void r.reload()} /> : null)]]} />
    </Page>
  );
}

export function Clans() {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const r = useLoad(() => get<Row[]>(`/clans?q=${encodeURIComponent(term)}`), [term]);
  const c = useLoad(() => (open ? get<Row>(`/clans/${open}`) : Promise.resolve(null)), [open]);
  return (
    <Page title="Clans">
      <form className="row" onSubmit={(e) => (e.preventDefault(), setTerm(q))}><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or tag" /><button className="primary" type="submit">Search</button></form>
      <Table rows={r.data ?? []} cols={['name', 'tag', 'level', 'members', 'created_at']} onRow={(x) => setOpen(String(x.id))} />
      {open && c.data && (
        <>
          <div className="row" style={{ margin: '12px 0' }}>
            <Act label="Reset name" path={`/clans/${open}/action`} body={() => ({ action: 'rename' })} after={() => void c.reload()} />
            <Act label="Remove member" path={`/clans/${open}/action`} fields={[{ name: 'playerId', label: 'Player id', required: true }]} body={(v) => ({ action: 'remove_member', playerId: v.playerId })} after={() => void c.reload()} />
            <Act label="Transfer leader" path={`/clans/${open}/action`} fields={[{ name: 'playerId', label: 'New leader player id', required: true }]} body={(v) => ({ action: 'transfer', playerId: v.playerId })} after={() => void c.reload()} />
            <Act label="Disband" path={`/clans/${open}/action`} body={() => ({ action: 'disband' })} danger after={() => (setOpen(null), void r.reload())} />
          </div>
          <Json value={c.data} />
        </>
      )}
    </Page>
  );
}

export function BannedWords() {
  const r = useLoad(() => get<Row[]>('/banned-words'));
  const [test, setTest] = useState('');
  const [result, setResult] = useState<unknown>(null);
  const [lang, setLang] = useState('all');
  const rows = (r.data ?? []).filter((x) => lang === 'all' || x.lang === lang);
  return (
    <Page title="Banned words" actions={<Act label="Add word" path="/banned-words" after={() => void r.reload()} fields={[{ name: 'lang', label: 'Language', type: 'select', options: ['en', 'id', 'any'] }, { name: 'word', label: 'Word', required: true }, { name: 'match', label: 'Match', type: 'select', options: ['contains', 'whole'] }]} />}>
      <p className="muted">Names and clan names with these words are refused at creation. English seed: LDNOOBW (CC BY 4.0). Indonesian: import a list with pnpm --filter @inkwheel/db import:banned-words.</p>
      <div className="row">
        <input value={test} onChange={(e) => setTest(e.target.value)} placeholder="Test a name or message" style={{ minWidth: 280 }} />
        <button onClick={async () => setResult(await (await import('../api.js')).post('/banned-words/test', { text: test }))}>Test</button>
        <select value={lang} onChange={(e) => setLang(e.target.value)}>{['all', 'en', 'id', 'any'].map((l) => <option key={l}>{l}</option>)}</select>
      </div>
      {result !== null && <Json value={result} />}
      <Loading error={r.error} loading={r.loading} />
      <Table rows={rows} cols={['lang', 'word', 'match', ['', (x) => <Act label="Remove" path="/banned-words" body={() => ({ lang: x.lang, word: x.word, remove: true })} after={() => void r.reload()} />]]} />
    </Page>
  );
}
