import { create } from 'zustand';
import { useDevice } from './session.js';

/** One queue for every pop-up the game shows on its own (Client UI spec, Pop-up queue). */
export type PopupPriority = 0 | 1 | 2 | 3 | 4;

export interface PopupItem {
  id: string;
  kind: string;
  priority: PopupPriority;
  createdAt: number;
  expiresAt?: number;
  payload: unknown;
  source: 'client' | 'server';
  onExpire?: 'drop' | 'to_inbox';
}

interface PopupQueueState {
  items: PopupItem[];
  showing: PopupItem | null;
  shownThisSession: Record<string, number>;
  closedThisSession: Set<string>;
  /** Where the player is: pop-ups P1 to P4 never show during races, room fill or purchases. */
  context: 'home' | 'results' | 'menu' | 'race' | 'room' | 'purchase';
  push(item: Omit<PopupItem, 'createdAt' | 'source'> & { source?: PopupItem['source']; createdAt?: number }): void;
  next(): void;
  dismiss(id: string, reason: 'x' | 'action' | 'expired'): void;
  setContext(c: PopupQueueState['context']): void;
}

export const OFFER_KINDS = new Set(['starter_offer', 'featured_offer', 'ad_offer']);

export const usePopups = create<PopupQueueState>((set, get) => ({
  items: [],
  showing: null,
  shownThisSession: {},
  closedThisSession: new Set(),
  context: 'menu',
  push: (item) => {
    const s = get();
    if (s.items.some((i) => i.id === item.id) || s.showing?.id === item.id || s.closedThisSession.has(item.id)) return;
    const full: PopupItem = { createdAt: Date.now(), source: 'client', ...item };
    set({ items: [...s.items, full] });
    // System pop-ups never wait.
    if (full.priority === 0) get().next();
  },
  next: () => {
    const s = get();
    if (s.showing) return;
    const now = Date.now();
    let items = s.items.filter((i) => !i.expiresAt || i.expiresAt > now);
    const inBlocked = s.context === 'race' || s.context === 'room' || s.context === 'purchase';
    const offersShown = Object.entries(s.shownThisSession).filter(([k]) => OFFER_KINDS.has(k)).reduce((a, [, n]) => a + n, 0);
    const races = Number(sessionStorage.getItem('iw.races') ?? 0);
    const dev = useDevice.getState();
    const eligible = items
      .filter((i) => i.priority === 0 || (!inBlocked && (s.context === 'home' || s.context === 'results' || i.priority <= 2)))
      .filter((i) => i.priority !== 4 || (offersShown === 0 && races >= 3 && !((dev.offerClosed[i.kind]?.until ?? 0) > now)))
      .filter((i) => i.priority !== 3 || !Object.keys(s.shownThisSession).some((k) => k.startsWith('p3:')))
      .sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt);
    const pick = eligible[0];
    if (!pick) {
      set({ items });
      return;
    }
    items = items.filter((i) => i !== pick);
    const shown = { ...s.shownThisSession, [pick.kind]: (s.shownThisSession[pick.kind] ?? 0) + 1 };
    if (pick.priority === 3) shown[`p3:${pick.kind}`] = 1;
    set({ items, showing: pick, shownThisSession: shown });
  },
  dismiss: (id, reason) => {
    const s = get();
    if (s.showing?.id !== id) return;
    const closed = new Set(s.closedThisSession);
    if (reason === 'x') {
      closed.add(id);
      if (OFFER_KINDS.has(s.showing.kind)) {
        // An offer closed 3 times is hidden for 7 days.
        const dev = useDevice.getState();
        const cur = dev.offerClosed[s.showing.kind] ?? { count: 0, until: 0 };
        const count = cur.count + 1;
        dev.update({ offerClosed: { ...dev.offerClosed, [s.showing.kind]: { count: count >= 3 ? 0 : count, until: count >= 3 ? Date.now() + 7 * 86400000 : cur.until } } });
      }
    }
    set({ showing: null, closedThisSession: closed });
    setTimeout(() => get().next(), 1000);
  },
  setContext: (c) => {
    set({ context: c });
    if (c === 'home' || c === 'results') get().next();
  },
}));
