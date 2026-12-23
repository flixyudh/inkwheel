import qrcode from 'qrcode-generator';
import './styles.css';
import { StrictMode, useEffect, useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminFail, can, get, post, setUnauthorizedHandler, type Me } from './api.js';
import { DialogHost, ToastHost } from './ui.js';
import { Dashboard } from './pages/Dashboard.js';
import { PlayerDetail, Players } from './pages/Players.js';
import { Appeals, BannedWords, Chat, Clans, PendingSanctions, ReportDetail, Reports, Sanctions } from './pages/Moderation.js';
import { Orders } from './pages/Orders.js';
import { Broadcasts, Catalog, Config, Events, Maintenance, Offers, Seasons } from './pages/LiveOps.js';
import { Audit, Breaches, Incidents, Privacy, Staff, Support } from './pages/Ops.js';

export interface PageProps {
  me: Me;
  params: string[];
  go: (path: string) => void;
}

const MENU: [string, string, string, ComponentType<PageProps>][] = [
  ['Overview', 'dashboard', 'dashboard', Dashboard],
  ['Players', 'players', 'viewPlayer', Players],
  ['Moderation', 'reports', 'reports', Reports],
  ['Moderation', 'sanctions', 'sanction', Sanctions],
  ['Moderation', 'pending', 'sanction', PendingSanctions],
  ['Moderation', 'appeals', 'appeals', Appeals],
  ['Moderation', 'chat', 'chat', Chat],
  ['Moderation', 'clans', 'clans', Clans],
  ['Moderation', 'words', 'bannedWords', BannedWords],
  ['Payments', 'orders', 'orders', Orders],
  ['Live-ops', 'config', 'configDraft', Config],
  ['Live-ops', 'catalog', 'content', Catalog],
  ['Live-ops', 'offers', 'content', Offers],
  ['Live-ops', 'seasons', 'content', Seasons],
  ['Live-ops', 'events', 'content', Events],
  ['Live-ops', 'broadcasts', 'broadcast', Broadcasts],
  ['Live-ops', 'maintenance', 'maintenance', Maintenance],
  ['Support', 'support', 'support', Support],
  ['Support', 'privacy', 'privacy', Privacy],
  ['Support', 'incidents', 'incidents', Incidents],
  ['Owner', 'breaches', 'breach', Breaches],
  ['Owner', 'audit', 'audit', Audit],
  ['Owner', 'staff', 'staff', Staff],
];
const LABEL: Record<string, string> = { dashboard: 'Dashboard', players: 'Players', reports: 'Reports', sanctions: 'Sanctions', pending: 'Perm-ban approvals', appeals: 'Appeals', chat: 'Chat', clans: 'Clans', words: 'Banned words', orders: 'Orders', config: 'Game config', catalog: 'Catalog', offers: 'Featured offers', seasons: 'Seasons & pass', events: 'Events', broadcasts: 'Broadcasts', maintenance: 'Maintenance', support: 'Support tickets', privacy: 'Privacy requests', incidents: 'Incidents', breaches: 'Breach register', audit: 'Audit log', staff: 'Staff' };

function useHash(): [string[], (p: string) => void] {
  const read = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [h, setH] = useState(read);
  useEffect(() => {
    const on = () => setH(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [h, (p: string) => (location.hash = `#/${p}`)];
}

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [hash, go] = useHash();
  useEffect(() => {
    setUnauthorizedHandler(() => setMe(null));
    void get<Me>('/auth/me').then(setMe).catch(() => setMe(null));
  }, []);
  if (me === undefined) return <div className="login muted">Loading…</div>;
  if (!me) return <Login onIn={setMe} />;
  if (me.mustChangePassword) return <ChangePassword onDone={() => void get<Me>('/auth/me').then(setMe)} />;
  const [key = 'dashboard', ...params] = hash;
  const special: Record<string, ComponentType<PageProps>> = { player: PlayerDetail, report: ReportDetail };
  const entry = MENU.find((m) => m[1] === key);
  const Page = special[key] ?? (entry && can(me, entry[2]) ? entry[3] : Dashboard);
  let grp = '';
  return (
    <div className="shell">
      <nav className="side" aria-label="Admin">
        <div className="brand">Inkwheel admin</div>
        {MENU.filter((m) => can(me, m[2])).map(([g, k]) => {
          const head = g !== grp ? <div className="grp">{(grp = g)}</div> : null;
          return (
            <div key={k}>
              {head}
              <a href={`#/${k}`} className={key === k ? 'on' : ''}>{LABEL[k]}</a>
            </div>
          );
        })}
        <div className="grp">{me.name} · {me.roles.join(', ')}</div>
        <a href="#/" onClick={async (e) => {
          e.preventDefault();
          await post('/auth/logout').catch(() => undefined);
          setMe(null);
        }}>Sign out</a>
      </nav>
      <main>
        {me.solo && <div className="pill warn" style={{ marginBottom: 12 }}>Solo mode: you are the only staff member, so second-person checks use a wait instead.</div>}
        <Page me={me} params={params} go={go} />
      </main>
    </div>
  );
}

/** Draws the otpauth link as a QR code in the browser (nothing is sent anywhere). */
function Qr({ text }: { text: string }) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const cells: string[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) cells.push(`M${c + 4} ${r + 4}h1v1h-1z`);
  return (
    <svg viewBox={`0 0 ${n + 8} ${n + 8}`} width={220} height={220} role="img" aria-label="QR code for your authenticator app" style={{ background: '#fff', borderRadius: 8 }}>
      <path d={cells.join('')} fill="#000" />
    </svg>
  );
}

function Login({ onIn }: { onIn: (m: Me) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [enrol, setEnrol] = useState<{ token: string; secret: string; otpauthUrl: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setErr(null);
    try {
      if (enrol) {
        await post('/auth/enrol', { token: enrol.token, code });
      } else {
        const r = await post<{ needCode?: boolean; enrol?: { token: string; secret: string; otpauthUrl: string }; ok?: boolean }>('/auth/login', { email, password, code: code || undefined });
        if (r.enrol) return setEnrol(r.enrol);
        if (r.needCode) return setNeedCode(true);
      }
      onIn(await get<Me>('/auth/me'));
    } catch (e) {
      setErr(e instanceof AdminFail ? e.message : String(e));
    }
  };
  return (
    <form className="login" onSubmit={(e) => (e.preventDefault(), void submit())}>
      <h1>Inkwheel admin</h1>
      {!enrol && (
        <>
          <label className="field"><span>Email</span><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="field"><span>Password</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        </>
      )}
      {enrol && (
        <div className="field">
          <span>Set up two-step sign-in</span>
          <p className="muted">Scan the QR code with an authenticator app (Google Authenticator, 1Password, Aegis), then type the 6-digit code.</p>
          <Qr text={enrol.otpauthUrl} />
          <p className="muted">Scan it with your phone. Can't scan? Type this key in instead:</p>
          <code style={{ wordBreak: 'break-all' }}>{enrol.secret}</code>
          <a href={enrol.otpauthUrl}>Open in authenticator app</a>
        </div>
      )}
      {(needCode || enrol) && <label className="field"><span>6-digit code</span><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>}
      {err && <div className="err">{err}</div>}
      <button className="primary" type="submit">{enrol ? 'Finish set-up' : 'Sign in'}</button>
      <p className="muted">Sessions end after 30 minutes idle or 12 hours.</p>
    </form>
  );
}

function ChangePassword({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [cur, setCur] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className="login" onSubmit={async (e) => {
      e.preventDefault();
      setErr(null);
      if (pw !== pw2) return setErr('The two passwords differ.');
      try {
        await post('/auth/password', { current: cur, next: pw });
        onDone();
      } catch (x) {
        setErr((x as Error).message);
      }
    }}>
      <h1>Choose a new password</h1>
      <p className="muted">At least 12 characters with a letter and a digit.</p>
      <label className="field"><span>Current password</span><input type="password" value={cur} onChange={(e) => setCur(e.target.value)} /></label>
      <label className="field"><span>New password</span><input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
      <label className="field"><span>New password again</span><input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
      {err && <div className="err">{err}</div>}
      <button className="primary" type="submit">Save</button>
    </form>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <DialogHost />
    <ToastHost />
  </StrictMode>,
);
