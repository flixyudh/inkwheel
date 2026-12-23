import type { ChatMessageDto } from '@inkwheel/proto';
import { create } from 'zustand';

export interface ChatLine extends ChatMessageDto {
  pending?: boolean;
  clientMsgId?: string;
}

interface ChatState {
  channels: Record<string, ChatLine[]>;
  unread: Record<string, number>;
  error: Record<string, { code: string; until?: string }>;
  active: string | null;
  add(channel: string, m: ChatLine): void;
  setHistory(channel: string, list: ChatLine[]): void;
  remove(channel: string, id: string): void;
  confirm(channel: string, clientMsgId: string, m: ChatLine): void;
  setError(channel: string, e: { code: string; until?: string } | null): void;
  setActive(c: string | null): void;
}

export const useChat = create<ChatState>((set, get) => ({
  channels: {},
  unread: {},
  error: {},
  active: null,
  add: (channel, m) => {
    const cur = get().channels[channel] ?? [];
    if (m.id && cur.some((x) => x.id === m.id)) return;
    set({
      channels: { ...get().channels, [channel]: [...cur, m].slice(-200) },
      unread: get().active === channel ? get().unread : { ...get().unread, [channel]: (get().unread[channel] ?? 0) + 1 },
    });
  },
  setHistory: (channel, list) => set({ channels: { ...get().channels, [channel]: list.slice(-200) } }),
  remove: (channel, id) => set({ channels: { ...get().channels, [channel]: (get().channels[channel] ?? []).filter((m) => m.id !== id) } }),
  confirm: (channel, clientMsgId, m) => {
    const cur = get().channels[channel] ?? [];
    const i = cur.findIndex((x) => x.clientMsgId === clientMsgId);
    if (i < 0) return get().add(channel, m);
    const next = [...cur];
    next[i] = { ...m, clientMsgId };
    set({ channels: { ...get().channels, [channel]: next } });
  },
  setError: (channel, e) => {
    const err = { ...get().error };
    if (e) err[channel] = e;
    else delete err[channel];
    set({ error: err });
  },
  setActive: (c) => set({ active: c, unread: c ? { ...get().unread, [c]: 0 } : get().unread }),
}));
