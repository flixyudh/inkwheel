import type { ReactNode } from 'react';
import { create } from 'zustand';

export interface Toast {
  id: string;
  text: string;
  kind?: 'info' | 'success' | 'social';
  action?: { label: string; run: () => void };
  onTap?: () => void;
}

export interface DialogSpec {
  id: string;
  title: string;
  body?: ReactNode;
  confirm?: { label: string; danger?: boolean; run: () => void | Promise<void> };
  cancel?: { label: string; run?: () => void };
  destructive?: boolean;
  content?: (close: () => void) => ReactNode;
}

interface UiState {
  toasts: Toast[];
  dialogs: DialogSpec[];
  toast(t: Omit<Toast, 'id'>): void;
  dropToast(id: string): void;
  open(d: Omit<DialogSpec, 'id'> & { id?: string }): string;
  close(id: string): void;
}

export const useUi = create<UiState>((set, get) => ({
  toasts: [],
  dialogs: [],
  toast: (t) => {
    // At most one shown, with a queue of 3.
    const q = [...get().toasts, { ...t, id: crypto.randomUUID() }].slice(-4);
    set({ toasts: q });
  },
  dropToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  open: (d) => {
    const id = d.id ?? crypto.randomUUID();
    set({ dialogs: [...get().dialogs.filter((x) => x.id !== id), { ...d, id }] });
    return id;
  },
  close: (id) => set({ dialogs: get().dialogs.filter((d) => d.id !== id) }),
}));
