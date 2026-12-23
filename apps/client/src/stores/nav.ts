import { create } from 'zustand';

/** Navigation is a stack of routes with Home at the bottom (Client UI spec, Navigation). */
export interface Route {
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
}

const MAX = 5;

export function parse(url: string): Route {
  const u = new URL(url, location.origin);
  return { path: u.pathname.replace(/\/+$/, '') || '/', params: {}, query: Object.fromEntries(u.searchParams) };
}

function href(r: Route): string {
  const q = new URLSearchParams(r.query).toString();
  return r.path + (q ? `?${q}` : '');
}

interface NavState {
  stack: Route[];
  blocked: string | null;
  push(path: string, query?: Record<string, string>): void;
  replace(path: string, query?: Record<string, string>): void;
  reset(path?: string): void;
  back(): void;
  block(reason: string | null): void;
  top(): Route;
}

const HOME: Route = { path: '/', params: {}, query: {} };

export const useNav = create<NavState>((set, get) => ({
  stack: [HOME],
  blocked: null,
  top: () => get().stack[get().stack.length - 1]!,
  push: (path, query = {}) => {
    if (get().blocked) return;
    const r = { path, params: {}, query };
    let stack = [...get().stack, r];
    // At most 5 screens: pushing a 6th drops the one above Home.
    if (stack.length > MAX) stack = [stack[0]!, ...stack.slice(2)];
    set({ stack });
    history.pushState({ depth: stack.length }, '', href(r));
  },
  replace: (path, query = {}) => {
    const r = { path, params: {}, query };
    const stack = [...get().stack.slice(0, -1), r];
    if (stack.length === 0) stack.push(r);
    set({ stack });
    history.replaceState({ depth: stack.length }, '', href(r));
  },
  reset: (path) => {
    const stack = path && path !== '/' ? [HOME, { path, params: {}, query: {} }] : [HOME];
    set({ stack });
    history.replaceState({ depth: stack.length }, '', href(stack[stack.length - 1]!));
  },
  back: () => {
    const { stack, blocked } = get();
    if (blocked) return;
    if (stack.length <= 1) return; // On Home, Back does nothing.
    const next = stack.slice(0, -1);
    set({ stack: next });
    history.replaceState({ depth: next.length }, '', href(next[next.length - 1]!));
  },
  block: (reason) => set({ blocked: reason }),
}));

/** Matches '/tour/:worldId' style patterns. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/').filter(Boolean);
  const b = path.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.startsWith(':')) out[a[i]!.slice(1)] = decodeURIComponent(b[i]!);
    else if (a[i] !== b[i]) return null;
  }
  return out;
}
