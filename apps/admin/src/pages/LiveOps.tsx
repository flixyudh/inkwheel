import { useState } from 'react';
import { can, get, post, put } from '../api.js';
import type { PageProps } from '../main.js';
import { Act, ask, fmt, Json, Loading, Page, Table, toast, useLoad } from '../ui.js';

type Row = Record<string, unknown>;
const toIso = (local: string) => (local ? new Date(local).toISOString() : undefined);
const bi = (v: Record<string, string>, k: string) => ({ en: v[`${k}En`] ?? '', id: v[`${k}Id`] ?? '' });

/**
 * Game config: every change is a draft, checked, reviewed (a second person, or a 60-second hold when
 * alone), approved (high-risk keys need an Admin) and then activated. Activating an older version rolls back.
 */
export function Config({ me }: PageProps) {
  const list = useLoad(() => get<{ active: { version: number; config: unknown }; versions: Row[] }>('/config'));
  const loaded = useLoad(() => get<{ service: string; version: number }[]>('/config-loaded'));
  const [open, setOpen] = useState<number | null>(null);
  const v = useLoad(() => (open ? get<Row>(`/config/${open}`) : Promise.resolve(null)), [open]);
  const [text, setText] = useState('');
  const reload = () => (void list.reload(), void v.reload(), void loaded.reload());
  return (
    <Page title="Game config" actions={
      <Act label="New draft from active" path="/config/drafts" fields={[{ name: 'note', label: 'What will change' }]} body={(x) => ({ note: x.note })} after={(r) => (reload(), setOpen((r as { version: number }).version))} />
    }>
      <Loading error={list.error} loading={list.loading} />
      {list.data && <p>Active version: <b>v{list.data.active.version}</b></p>}
      <h2>Which version each server has loaded</h2>
      <Table rows={(loaded.data ?? []).map((x) => ({ ...x, id: x.service, ok: list.data && x.version === list.data.active.version ? 'yes' : 'NO' }))} cols={['service', 'version', 'ok']} empty="No servers reported yet." />
      <h2>Versions</h2>
      <Table rows={list.data?.versions ?? []} cols={['version', 'status', 'note', 'author', 'reviewed_by', 'approver', 'created_at', 'activated_at']} onRow={(x) => (setOpen(Number(x.version)), setText(''))} />
      {open && v.data && (
        <>
          <h2>Version {open} <span className="pill">{String(v.data.status)}</span> {v.data.highRisk ? <span className="pill bad">high risk</span> : null}</h2>
          <div className="row" style={{ marginBottom: 8 }}>
            {v.data.status === 'draft' && (
              <>
                <button onClick={() => setText(JSON.stringify(v.data!.data, null, 2))}>Edit JSON</button>
                <Act label="Send for review" path={`/config/drafts/${open}/review`} after={reload} />
                <Act label="Approve" path={`/config/drafts/${open}/approve`} after={reload} />
              </>
            )}
            {(v.data.status === 'approved' || v.data.status === 'retired' || v.data.status === 'active') && can(me, 'configActivate') && (
              <Act label={v.data.status === 'retired' ? 'Roll back to this version' : 'Activate'} path={`/config/${open}/activate`} danger after={reload} />
            )}
          </div>
          {text && (
            <>
              <textarea rows={24} value={text} onChange={(e) => setText(e.target.value)} />
              <div className="row">
                <button className="primary" onClick={async () => {
                  let data: unknown;
                  try {
                    data = JSON.parse(text);
                  } catch {
                    return toast('That is not valid JSON.');
                  }
                  const a = await ask('Save draft', { fields: [{ name: 'note', label: 'Note' }], needReason: false });
                  if (!a) return;
                  try {
                    await put(`/config/drafts/${open}`, { data, note: a.note });
                    setText('');
                    reload();
                    toast('Draft saved');
                  } catch (e) {
                    toast((e as Error).message);
                  }
                }}>Save draft</button>
                <button onClick={() => setText('')}>Close editor</button>
              </div>
            </>
          )}
          <h2>Check</h2>
          <Json value={v.data.check} />
          <h2>Changes against the active version</h2>
          <Table rows={((v.data.diff as Row[]) ?? []).map((d, i) => ({ ...d, id: i }) as Row)} cols={['path', ['from', (d) => fmt(d.from)], ['to', (d) => fmt(d.to)], ['high risk', (d) => (d.highRisk ? 'yes' : '')]]} empty="No changes." />
        </>
      )}
    </Page>
  );
}

export function Catalog() {
  const r = useLoad(() => get<Row[]>('/catalog'));
  const [q, setQ] = useState('');
  const rows = (r.data ?? []).filter((x) => !q || JSON.stringify(x).toLowerCase().includes(q.toLowerCase()));
  const [day, setDay] = useState('');
  const shop = useLoad(() => (day !== '' ? get<Row>(`/shop/preview?date=${day}`) : Promise.resolve(null)), [day]);
  return (
    <Page title="Catalog" actions={<input placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} />}>
      <div className="row"><span>Daily shop preview for</span><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></div>
      {shop.data && <Table rows={(shop.data.items as Row[]) ?? []} cols={['id', ['name', (x) => fmt((x.name as Row)?.en)], 'rarity', 'slot', 'coinPrice', 'gemPrice']} />}
      <h2>Items ({rows.length})</h2>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={rows} cols={['id', ['name', (x) => fmt((x.name as Row)?.en)], 'slot', 'rarity', 'set', ['sources', (x) => fmt(x.sources)], 'coinPrice', 'gemPrice', ['hidden', (x) => (x.hidden ? 'yes' : '')], ['', (x) => (x.overridden ? <span className="pill warn">override</span> : null)], ['', (x) => (
        <Act label="Edit" method="PUT" path={`/catalog/${String(x.id)}`} after={() => void r.reload()} fields={[
          { name: 'coinPrice', label: 'Coin price (empty = not for coins)', type: 'number', value: x.coinPrice === null ? '' : String(x.coinPrice) },
          { name: 'gemPrice', label: 'Gem price (empty = not for gems)', type: 'number', value: x.gemPrice === null ? '' : String(x.gemPrice) },
          { name: 'hidden', label: 'Hidden', type: 'checkbox', value: String(!!x.hidden) },
          { name: 'nameEn', label: 'Name (English)', value: String((x.name as Row)?.en ?? '') },
          { name: 'nameId', label: 'Name (Indonesian)', value: String((x.name as Row)?.id ?? '') },
        ]} body={(v) => ({ coinPrice: v.coinPrice === '' ? null : Number(v.coinPrice), gemPrice: v.gemPrice === '' ? null : Number(v.gemPrice), hidden: v.hidden === 'true', name: bi(v, 'name') })} />
      )]]} />
    </Page>
  );
}

const offerFields = (x?: Row) => [
  { name: 'id', label: 'Offer id (letters and _)', required: true, value: String(x?.id ?? '') },
  { name: 'nameEn', label: 'Name (English)', required: true, value: String((x?.name as Row)?.en ?? '') },
  { name: 'nameId', label: 'Name (Indonesian)', required: true, value: String((x?.name as Row)?.id ?? '') },
  { name: 'items', label: 'Item ids (comma separated)', required: true, value: ((x?.items as string[]) ?? []).join(',') },
  { name: 'gemPrice', label: 'Gem price', type: 'number' as const, required: true, value: String(x?.gem_price ?? '') },
  { name: 'startsAt', label: 'Starts', type: 'datetime-local' as const, required: true },
  { name: 'endsAt', label: 'Ends', type: 'datetime-local' as const, required: true },
  { name: 'perPlayerLimit', label: 'Per player limit', type: 'number' as const, value: String(x?.per_player_limit ?? 1) },
];

export function Offers() {
  const r = useLoad(() => get<Row[]>('/offers'));
  const save = (v: Record<string, string>) => ({ name: bi(v, 'name'), items: v.items!.split(',').map((s) => s.trim()).filter(Boolean), gemPrice: Number(v.gemPrice), startsAt: toIso(v.startsAt!), endsAt: toIso(v.endsAt!), perPlayerLimit: Number(v.perPlayerLimit || 1) });
  return (
    <Page title="Featured offers" actions={<NewOffer onDone={() => void r.reload()} save={save} />}>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['id', ['name', (x) => fmt((x.name as Row)?.en)], ['items', (x) => fmt(x.items)], 'gem_price', 'starts_at', 'ends_at', 'per_player_limit', 'hidden', ['', (x) => (
        <span className="row">
          <Act label="Hide" method="PUT" path={`/offers/${String(x.id)}`} body={() => ({ name: x.name, items: x.items, gemPrice: x.gem_price, startsAt: x.starts_at, endsAt: x.ends_at, perPlayerLimit: x.per_player_limit, hidden: true })} after={() => void r.reload()} />
        </span>
      )]]} />
    </Page>
  );
}

function NewOffer({ onDone, save }: { onDone: () => void; save: (v: Record<string, string>) => unknown }) {
  return (
    <button className="primary" onClick={async () => {
      const v = await ask('New featured offer', { fields: offerFields() });
      if (!v) return;
      try {
        await put(`/offers/${encodeURIComponent(v.id!)}`, { ...(save(v) as object), reason: v.reason });
        onDone();
      } catch (e) {
        toast((e as Error).message);
      }
    }}>New offer</button>
  );
}

export function Seasons() {
  const r = useLoad(() => get<Row[]>('/seasons'));
  const [open, setOpen] = useState<number | null>(null);
  const s = useLoad(() => (open ? get<Row>(`/seasons/${open}`) : Promise.resolve(null)), [open]);
  return (
    <Page title="Seasons & pass" actions={
      <Act label="Schedule season" path="/seasons" after={() => void r.reload()} fields={[
        { name: 'number', label: 'Number', type: 'number', required: true },
        { name: 'theme', label: 'Theme name', required: true },
        { name: 'startsAt', label: 'Starts (empty = when the current one ends)', type: 'datetime-local' },
        { name: 'weeks', label: 'Length in weeks', type: 'number', value: '8' },
        { name: 'rankedPool', label: 'Ranked track ids (comma separated, empty = automatic)' },
      ]} body={(v) => ({ number: Number(v.number), theme: v.theme, startsAt: toIso(v.startsAt ?? ''), weeks: Number(v.weeks || 8), rankedPool: v.rankedPool ? v.rankedPool.split(',').map((x) => x.trim()) : undefined })} />
    }>
      <p className="muted">The pass uses the default 50-tier layout unless you set one. Season rollover runs by itself 4 minutes after the end.</p>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['number', 'theme', 'status', 'starts_at', 'ends_at', ['pool', (x) => ((x.ranked_pool as string[]) ?? []).length]]} onRow={(x) => setOpen(Number(x.number))} />
      {s.data && <Json value={s.data} />}
    </Page>
  );
}

export function Events() {
  const r = useLoad(() => get<Row[]>('/events'));
  return (
    <Page title="Events" actions={
      <Act label="New event" path="/events" after={() => void r.reload()} fields={[
        { name: 'kind', label: 'Kind', type: 'select', options: ['twist', 'featured', 'clan_weekend'] },
        { name: 'nameEn', label: 'Name (English)', required: true },
        { name: 'nameId', label: 'Name (Indonesian)', required: true },
        { name: 'startsAt', label: 'Starts', type: 'datetime-local', required: true },
        { name: 'endsAt', label: 'Ends', type: 'datetime-local', required: true },
        { name: 'tracks', label: 'Track ids (comma separated)', required: true },
        { name: 'gravityScale', label: 'Gravity scale (empty = normal, 0.5 to 1.5)', type: 'number' },
        { name: 'surface', label: 'Surface everywhere (empty = normal)', type: 'select', options: ['', 'ice', 'snow', 'mud', 'sand'] },
        { name: 'theme', label: 'Look', type: 'select', options: ['', 'night'] },
        { name: 'weather', label: 'Weather (empty = none; random = rolled per race). Changes physics for everyone', type: 'select', options: ['', 'random', 'rain', 'storm', 'snow', 'wind', 'fog', 'sandstorm'] },
        { name: 'shop', label: 'Ticket shop as JSON, for example [{"itemId":"ink_010","tickets":40}]', type: 'textarea' },
      ]} body={(v) => ({
        kind: v.kind,
        name: bi(v, 'name'),
        startsAt: toIso(v.startsAt!),
        endsAt: toIso(v.endsAt!),
        tracks: v.tracks!.split(',').map((x) => x.trim()).filter(Boolean),
        twist: { ...(v.gravityScale ? { gravityScale: Number(v.gravityScale) } : {}), ...(v.surface ? { surface: v.surface } : {}), ...(v.theme ? { theme: v.theme } : {}), ...(v.weather ? { weather: v.weather } : {}) },
        shop: v.shop ? (JSON.parse(v.shop) as unknown) : undefined,
      })} />
    }>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['kind', ['name', (x) => fmt((x.name as Row)?.en)], 'starts_at', 'ends_at', ['tracks', (x) => fmt(x.tracks)], ['twist', (x) => fmt(x.twist)], 'status', ['', (x) => (x.status !== 'cancelled' && x.status !== 'ended' ? <Act label="Cancel" path={`/events/${String(x.id)}/cancel`} danger after={() => void r.reload()} /> : null)]]} />
    </Page>
  );
}

const AUDIENCE_HELP = 'Audience as JSON, for example {"all":true} or {"countries":["ID"],"minLevel":5,"payers":false}';

export function Broadcasts() {
  const r = useLoad(() => get<Row[]>('/broadcasts'));
  return (
    <Page title="Broadcasts" actions={
      <span className="row">
        <button onClick={async () => {
          const v = await ask('Preview audience', { fields: [{ name: 'audience', label: AUDIENCE_HELP, type: 'textarea', value: '{"all":true}' }], needReason: false });
          if (!v) return;
          try {
            const res = await post('/broadcasts/preview', { audience: JSON.parse(v.audience!) as unknown });
            toast(`Audience: ${fmt(res)}`);
          } catch (e) {
            toast((e as Error).message);
          }
        }}>Preview audience</button>
        <Act label="New broadcast" path="/broadcasts" after={() => void r.reload()} fields={[
          { name: 'type', label: 'Type', type: 'select', options: ['announcement', 'compensation', 'celebration', 'offer'] },
          { name: 'titleEn', label: 'Title (English)', required: true },
          { name: 'titleId', label: 'Title (Indonesian)', required: true },
          { name: 'bodyEn', label: 'Text (English)', type: 'textarea', required: true },
          { name: 'bodyId', label: 'Text (Indonesian)', type: 'textarea', required: true },
          { name: 'audience', label: AUDIENCE_HELP, type: 'textarea', value: '{"all":true}' },
          { name: 'channels', label: 'Channels (comma separated: inbox, push, email)', value: 'inbox' },
          { name: 'rewards', label: 'Rewards as JSON, for example {"coins":500} (optional)' },
          { name: 'startsAt', label: 'Send at (empty = now)', type: 'datetime-local' },
          { name: 'endsAt', label: 'Expires', type: 'datetime-local' },
        ]} body={(v) => ({ type: v.type, title: bi(v, 'title'), body: bi(v, 'body'), audience: JSON.parse(v.audience || '{"all":true}') as unknown, channels: (v.channels || 'inbox').split(',').map((x) => x.trim()), rewards: v.rewards ? (JSON.parse(v.rewards) as unknown) : undefined, startsAt: toIso(v.startsAt ?? ''), expiresAt: toIso(v.endsAt ?? '') })} />
        <Act label="Compensation" path="/compensation" after={() => void r.reload()} fields={[
          { name: 'scope', label: 'Who', type: 'select', options: ['active24h', 'race'] },
          { name: 'raceId', label: 'Race id (when Who is race)' },
          { name: 'coins', label: 'Coins', type: 'number' },
          { name: 'gems', label: 'Gems', type: 'number' },
          { name: 'titleEn', label: 'Title (English)', required: true },
          { name: 'titleId', label: 'Title (Indonesian)', required: true },
          { name: 'bodyEn', label: 'Text (English)', type: 'textarea', required: true },
          { name: 'bodyId', label: 'Text (Indonesian)', type: 'textarea', required: true },
        ]} body={(v) => ({ scope: v.scope, raceId: v.raceId || undefined, rewards: { coins: v.coins ? Number(v.coins) : undefined, gems: v.gems ? Number(v.gems) : undefined }, title: bi(v, 'title'), body: bi(v, 'body') })} />
      </span>
    }>
      <Loading error={r.error} loading={r.loading} />
      <Table rows={r.data ?? []} cols={['type', ['title', (x) => fmt((x.title as Row)?.en)], ['audience', (x) => fmt(x.audience)], ['rewards', (x) => fmt(x.rewards)], 'starts_at', 'expires_at', ['status', (x) => (new Date(String(x.expires_at)) <= new Date() ? 'ended' : new Date(String(x.starts_at)) > new Date() ? 'scheduled' : 'live')], ['', (x) => (new Date(String(x.expires_at)) > new Date() ? <Act label="Cancel" path={`/broadcasts/${String(x.id)}/cancel`} danger after={() => void r.reload()} /> : null)]]} />
    </Page>
  );
}

export function Maintenance({ me }: PageProps) {
  const r = useLoad(() => get<{ current: Row | null; windows: Row[] }>('/maintenance'));
  const allow = useLoad(() => get<Row[]>('/maintenance-allowlist'));
  const reload = () => (void r.reload(), void allow.reload());
  return (
    <Page title="Maintenance" actions={
      <Act label="Schedule" path="/maintenance" after={reload} fields={[
        { name: 'startsAt', label: 'Starts (at least 24 hours ahead unless emergency)', type: 'datetime-local' },
        { name: 'endsAt', label: 'Ends', type: 'datetime-local', required: true },
        { name: 'messageEn', label: 'Message (English)', required: true },
        { name: 'messageId', label: 'Message (Indonesian)', required: true },
        ...(can(me, 'maintenance') ? [{ name: 'emergency', label: 'Emergency (starts now, Admin only)', type: 'checkbox' as const }] : []),
      ]} body={(v) => ({ startsAt: toIso(v.startsAt ?? ''), endsAt: toIso(v.endsAt!), message: bi(v, 'message'), emergency: v.emergency === 'true' })} />
    }>
      <Loading error={r.error} loading={r.loading} />
      {r.data?.current ? <p className="pill bad">Now: {fmt(r.data.current)}</p> : <p className="muted">No maintenance running.</p>}
      <Table rows={r.data?.windows ?? []} cols={['starts_at', 'ends_at', ['message', (x) => fmt((x.message as Row)?.en)], 'status', 'emergency', ['', (x) => (
        <span className="row">
          {x.status === 'scheduled' && <Act label="Start now" path={`/maintenance/${String(x.id)}/start-now`} danger after={reload} />}
          {(x.status === 'scheduled' || x.status === 'active') && <Act label="Extend" path={`/maintenance/${String(x.id)}/extend`} fields={[{ name: 'endsAt', label: 'New end', type: 'datetime-local', required: true }]} body={(v) => ({ endsAt: toIso(v.endsAt!) })} after={reload} />}
          {x.status === 'active' && <Act label="End" path={`/maintenance/${String(x.id)}/end`} after={reload} />}
          {x.status === 'scheduled' && <Act label="Cancel" path={`/maintenance/${String(x.id)}/cancel`} after={reload} />}
        </span>
      )]]} />
      <h2>Players allowed in during maintenance (testers)</h2>
      <Table rows={allow.data ?? []} cols={['display_name', 'id', 'created_at', ['', (x) => <Act label="Remove" path="/maintenance-allowlist" body={() => ({ playerId: x.id, remove: true })} after={reload} />]]} empty="Nobody. Add testers from a player's page." />
    </Page>
  );
}
