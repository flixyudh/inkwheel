import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AdminFail, post } from './api.js';

/** Loads a GET and re-runs it on demand. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void run();
  }, [run]);
  return { data, error, loading, reload: run, setData };
}

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="page">
      <header className="page-head">
        <h1>{title}</h1>
        <div className="row">{actions}</div>
      </header>
      {children}
    </section>
  );
}

export function Loading({ error, loading }: { error: string | null; loading: boolean }) {
  if (error) return <div className="err">{error}</div>;
  if (loading) return <div className="muted">Loading…</div>;
  return null;
}

export function fmt(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v).toLocaleString();
  if (v instanceof Date) return v.toLocaleString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** A plain table; columns are keys of the rows, or [label, render] pairs. */
export function Table<R extends Record<string, unknown>>({ rows, cols, onRow, empty = 'Nothing here.' }: { rows: R[]; cols: (keyof R | [string, (r: R) => ReactNode])[]; onRow?: (r: R) => void; empty?: string }) {
  if (!rows.length) return <div className="muted">{empty}</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>{cols.map((c, i) => <th key={i}>{Array.isArray(c) ? c[0] : String(c)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={(r.id as string) ?? i} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? 'click' : undefined}>
              {cols.map((c, j) => <td key={j}>{Array.isArray(c) ? c[1](r) : fmt(r[c])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Json({ value }: { value: unknown }) {
  return <pre className="json">{JSON.stringify(value, null, 2)}</pre>;
}

type DialogState = { title: string; body?: ReactNode; fields?: FieldSpec[]; needReason?: boolean; danger?: boolean; resolve: (v: Record<string, string> | null) => void } | null;
let openDialog: ((d: DialogState) => void) | null = null;

export interface FieldSpec {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'textarea' | 'select' | 'datetime-local' | 'checkbox';
  options?: string[];
  value?: string;
  required?: boolean;
}

/** Asks for fields (and a reason, which every write needs for the audit log). Resolves null on cancel. */
export function ask(title: string, opts: { body?: ReactNode; fields?: FieldSpec[]; needReason?: boolean; danger?: boolean } = {}): Promise<Record<string, string> | null> {
  return new Promise((resolve) => openDialog?.({ title, ...opts, needReason: opts.needReason ?? true, resolve }));
}

export function DialogHost() {
  const [d, setD] = useState<DialogState>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  useEffect(() => {
    openDialog = (x) => {
      setD(x);
      setVals(Object.fromEntries((x?.fields ?? []).map((f) => [f.name, f.value ?? (f.type === 'select' ? f.options?.[0] ?? '' : '')])));
    };
  }, []);
  if (!d) return null;
  const done = (v: Record<string, string> | null) => {
    d.resolve(v);
    setD(null);
  };
  const missing = (d.fields ?? []).some((f) => f.required && !vals[f.name]) || (d.needReason && (vals.reason ?? '').trim().length < 3);
  return (
    <div className="scrim" onKeyDown={(e) => e.key === 'Escape' && done(null)}>
      <form className="dialog" onSubmit={(e) => (e.preventDefault(), !missing && done(vals))}>
        <h2>{d.title}</h2>
        {d.body}
        {(d.fields ?? []).map((f) => (
          <label key={f.name} className="field">
            <span>{f.label}{f.required ? ' *' : ''}</span>
            {f.type === 'textarea' ? (
              <textarea value={vals[f.name] ?? ''} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} rows={6} />
            ) : f.type === 'select' ? (
              <select value={vals[f.name] ?? ''} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })}>{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
            ) : f.type === 'checkbox' ? (
              <input type="checkbox" checked={vals[f.name] === 'true'} onChange={(e) => setVals({ ...vals, [f.name]: String(e.target.checked) })} />
            ) : (
              <input type={f.type ?? 'text'} value={vals[f.name] ?? ''} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} />
            )}
          </label>
        ))}
        {d.needReason && (
          <label className="field">
            <span>Reason (kept in the audit log) *</span>
            <input autoFocus value={vals.reason ?? ''} onChange={(e) => setVals({ ...vals, reason: e.target.value })} />
          </label>
        )}
        <div className="row end">
          <button type="button" onClick={() => done(null)}>Cancel</button>
          <button type="submit" className={d.danger ? 'danger' : 'primary'} disabled={missing}>Confirm</button>
        </div>
      </form>
    </div>
  );
}

let toastSet: ((s: string | null) => void) | null = null;
export function toast(s: string): void {
  toastSet?.(s);
}
export function ToastHost() {
  const [s, setS] = useState<string | null>(null);
  useEffect(() => {
    toastSet = setS;
  }, []);
  useEffect(() => {
    if (!s) return;
    const t = setTimeout(() => setS(null), 4000);
    return () => clearTimeout(t);
  }, [s]);
  return s ? <div className="toast" role="status">{s}</div> : null;
}

/** A button that asks (fields + reason), posts, shows the result and calls after(). */
export function Act({ label, path, method = 'POST', fields, body, danger, after, needReason = true, confirm }: { label: string; path: string; method?: 'POST' | 'PUT' | 'PATCH'; fields?: FieldSpec[]; body?: (v: Record<string, string>) => unknown; danger?: boolean; after?: (r: unknown) => void; needReason?: boolean; confirm?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className={danger ? 'danger' : ''} disabled={busy} onClick={async () => {
      const v = await ask(label, { fields, needReason, danger, body: confirm });
      if (!v) return;
      setBusy(true);
      try {
        const payload = { ...(body ? (body(v) as object) : v), ...(needReason ? { reason: v.reason } : {}) };
        const { call } = await import('./api.js');
        const r = await call(method, path, payload);
        toast(`${label}: done`);
        after?.(r);
      } catch (e) {
        toast(e instanceof AdminFail ? `${e.code}: ${e.message}` : String(e));
      } finally {
        setBusy(false);
      }
    }}>{busy ? '…' : label}</button>
  );
}

export { post };
