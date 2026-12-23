import type { ClientToRt, RtToClient } from '@inkwheel/proto';
import { useChat } from '../stores/chat.js';
import { usePopups } from '../stores/popups.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { getToken } from './api.js';
import { queryClient } from './query.js';

type Handler = (m: RtToClient) => void;

/**
 * The one extra socket for chat, presence and inbox pushes. Reconnects with backoff 0.5, 1, 2, 4 s,
 * then every 8 s, without limit, while the tab is visible; the browser's online event retries at once.
 */
class Realtime {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private subs = new Set<string>();
  private handlers = new Set<Handler>();
  private stopped = true;
  private ping: ReturnType<typeof setInterval> | null = null;

  start(): void {
    this.stopped = false;
    this.connect();
    window.addEventListener('online', () => this.retryNow());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && (!this.ws || this.ws.readyState > 1)) this.retryNow();
    });
  }

  stop(): void {
    this.stopped = true;
    this.ws?.close();
    this.ws = null;
  }

  on(h: Handler): () => void {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }

  send(m: ClientToRt): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  subscribe(channel: string): void {
    this.subs.add(channel);
    this.send({ t: 'chat.subscribe', d: { channel } });
  }

  unsubscribe(channel: string): void {
    this.subs.delete(channel);
    this.send({ t: 'chat.unsubscribe', d: { channel } });
  }

  private retryNow(): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.attempt = 0;
    this.connect();
  }

  private connect(): void {
    const token = getToken();
    if (!token || this.stopped) return;
    useSession.getState().set({ realtime: 'connecting' });
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/rt`);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', d: { token } }));
    ws.onmessage = (e) => {
      let m: RtToClient;
      try {
        m = JSON.parse(String(e.data)) as RtToClient;
      } catch {
        return;
      }
      if (m.t === 'hello') {
        this.attempt = 0;
        useSession.getState().set({ realtime: 'open' });
        for (const c of this.subs) this.send({ t: 'chat.subscribe', d: { channel: c } });
        if (this.ping) clearInterval(this.ping);
        this.ping = setInterval(() => this.send({ t: 'ping' }), 25_000);
      }
      dispatch(m);
      for (const h of this.handlers) h(m);
    };
    ws.onclose = (e) => {
      if (this.ping) clearInterval(this.ping);
      useSession.getState().set({ realtime: 'closed' });
      if (this.ws !== ws) return;
      this.ws = null;
      if (e.code === 4403) return; // banned or kicked: the app shell shows the notice
      if (this.stopped) return;
      const delays = [500, 1000, 2000, 4000];
      const d = delays[this.attempt] ?? 8000;
      this.attempt++;
      if (document.visibilityState === 'visible') this.timer = setTimeout(() => this.connect(), d);
    };
  }
}

export const rt = new Realtime();

/** Refreshes every cached GET whose path starts with the prefix. */
function invalidate(prefix: string): void {
  void queryClient.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && (q.queryKey[0] as string).startsWith(prefix) });
}

/** Routes server pushes into the stores. */
function dispatch(m: RtToClient): void {
  const s = useSession.getState();
  switch (m.t) {
    case 'wallet':
      s.setWallet(m.d);
      break;
    case 'badges':
      s.set({ badges: m.d });
      break;
    case 'inbox.new':
      invalidate('/v1/inbox');
      break;
    case 'chat.message':
      if (m.d.clientMsgId) useChat.getState().confirm(m.d.channel, m.d.clientMsgId, m.d);
      else useChat.getState().add(m.d.channel, m.d);
      break;
    case 'chat.deleted':
      useChat.getState().remove(m.d.channel, m.d.id);
      break;
    case 'chat.error':
      useChat.getState().setError(useChat.getState().active ?? 'global', { code: m.d.code, until: m.d.until });
      break;
    case 'presence.update':
      invalidate('/v1/friends');
      break;
    case 'friend.update':
      invalidate('/v1/friends');
      break;
    case 'clan.update':
      invalidate('/v1/clans');
      void import('../app/boot.js').then((b) => b.refreshMe()).catch(() => undefined);
      break;
    case 'order.granted':
      invalidate('/v1/orders');
      usePopups.getState().push({ id: `order:${m.d.orderId}`, kind: 'receipt', priority: 1, payload: m.d, source: 'server' });
      window.dispatchEvent(new CustomEvent('iw:order', { detail: m.d }));
      break;
    case 'order.failed':
      window.dispatchEvent(new CustomEvent('iw:order', { detail: { ...m.d, failed: true } }));
      break;
    case 'maintenance':
      usePopups.getState().push({ id: `maint:${m.d.startsAt}:${m.d.active}`, kind: 'maintenance', priority: 0, payload: m.d, source: 'server' });
      if (m.d.active) window.dispatchEvent(new CustomEvent('iw:maintenance', { detail: m.d }));
      break;
    case 'sanction':
      usePopups.getState().push({ id: `sanction:${m.d.id}`, kind: 'sanction', priority: 0, payload: m.d, source: 'server' });
      break;
    case 'session.replaced':
      s.set({ app: 'replaced' });
      rt.stop();
      break;
    case 'config.changed':
      window.dispatchEvent(new CustomEvent('iw:config'));
      break;
    case 'consent.changed':
      void import('../app/boot.js').then((b) => b.refreshMe()).catch(() => undefined);
      usePopups.getState().push({ id: `consent:${m.d.status}`, kind: 'consent', priority: 0, payload: m.d, source: 'server' });
      break;
    case 'popup':
      usePopups.getState().push({ id: m.d.id, kind: m.d.kind, priority: m.d.priority, payload: m.d.payload, source: 'server' });
      break;
    case 'invite.room':
      usePopups.getState().push({ id: `invite:${m.d.roomCode}`, kind: 'room_invite', priority: 2, payload: m.d, source: 'server', expiresAt: Date.now() + 120_000, onExpire: 'to_inbox' });
      useUi.getState().toast({ text: `${m.d.from.name}`, kind: 'social' });
      break;
    case 'invite.party':
      usePopups.getState().push({ id: `party:${m.d.partyId}`, kind: 'party_invite', priority: 2, payload: m.d, source: 'server', expiresAt: Date.now() + 120_000 });
      break;
    case 'party.update':
      invalidate('/v1/parties');
      break;
    case 'party.queue':
      window.dispatchEvent(new CustomEvent('iw:partyqueue', { detail: m.d }));
      break;
    default:
      break;
  }
}
