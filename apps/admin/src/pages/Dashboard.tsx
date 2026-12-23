import { get } from '../api.js';
import type { PageProps } from '../main.js';
import { fmt, Loading, Page, Table, useLoad } from '../ui.js';

interface Dash {
  online: number;
  racesLastMinute: number;
  racesToday: number;
  realPlayersPerRoom: number | null;
  queueWaitMs: number | null;
  revenueTodayIdr: number;
  ordersToday: number;
  openReports: Record<string, number>;
  openAppeals: number;
  openTickets: number;
  privacyRequests: { open: number; nextDue: string | null };
  ordersNeedingReview: Record<string, number>;
  configVersion: number;
  jobs: Record<string, unknown>[];
  [k: string]: unknown;
}

/** Live numbers (Live-ops spec, Dashboard), refreshed every 30 s. */
export function Dashboard({ go }: PageProps) {
  const q = useLoad(() => get<Dash>('/dashboard'));
  const d = q.data;
  return (
    <Page title="Dashboard" actions={<button onClick={() => void q.reload()}>Refresh</button>}>
      <Loading error={q.error} loading={q.loading && !d} />
      {d && (
        <>
          <div className="cards">
            <Card n={d.online} l="Players online" />
            <Card n={d.racesLastMinute} l="Races in the last minute" />
            <Card n={d.racesToday} l="Races today" />
            <Card n={d.realPlayersPerRoom === null ? '-' : d.realPlayersPerRoom.toFixed(1)} l="Real players per room (1 h)" />
            <Card n={d.queueWaitMs === null ? '-' : `${(d.queueWaitMs / 1000).toFixed(1)} s`} l="Median queue wait" />
            <Card n={`Rp ${d.revenueTodayIdr.toLocaleString('id-ID')}`} l={`Donations today (${d.ordersToday})`} />
            <Card n={Object.values(d.openReports).reduce((a, b) => a + b, 0)} l={`Open reports ${fmt(d.openReports)}`} onClick={() => go('reports')} />
            <Card n={d.openAppeals} l="Open appeals" onClick={() => go('appeals')} />
            <Card n={d.openTickets} l="Open support tickets" onClick={() => go('support')} />
            <Card n={d.privacyRequests.open} l={`Privacy requests${d.privacyRequests.nextDue ? `, next due ${fmt(d.privacyRequests.nextDue)}` : ''}`} onClick={() => go('privacy')} />
            <Card n={Object.values(d.ordersNeedingReview).reduce((a, b) => a + b, 0)} l="Donations to review" onClick={() => go('orders')} />
            <Card n={`v${d.configVersion}`} l="Active config" onClick={() => go('config')} />
          </div>
          <h2>Scheduled jobs</h2>
          <Table rows={d.jobs} cols={['name', 'last_run', 'last_ok', 'detail']} />
        </>
      )}
    </Page>
  );
}

function Card({ n, l, onClick }: { n: number | string; l: string; onClick?: () => void }) {
  return (
    <div className="card" onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined}>
      <div className="n">{n}</div>
      <div className="l">{l}</div>
    </div>
  );
}
