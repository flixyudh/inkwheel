import type { Badges, BootResponse, Me, Wallet } from '@inkwheel/proto';
import { create } from 'zustand';

export type AppState = 'boot' | 'session' | 'config' | 'banned' | 'maintenance' | 'update' | 'region' | 'consentDeclined' | 'loading' | 'ready' | 'replaced' | 'signin';

interface SessionState {
  app: AppState;
  boot: BootResponse | null;
  me: Me | null;
  badges: Badges;
  online: boolean;
  realtime: 'connecting' | 'open' | 'closed';
  racesThisSession: number;
  set(p: Partial<SessionState>): void;
  setMe(me: Me): void;
  setWallet(w: Wallet): void;
}

export const useSession = create<SessionState>((set) => ({
  app: 'boot',
  boot: null,
  me: null,
  badges: { inbox: 0, social: 0, pass: 0, missions: 0, shop: 0 },
  online: navigator.onLine,
  realtime: 'closed',
  racesThisSession: 0,
  set: (p) => set(p),
  setMe: (me) => set({ me, badges: me.badges }),
  setWallet: (w) => set((s) => (s.me ? { me: { ...s.me, wallet: w } } : {})),
}));

/** Local device settings (not synced): graphics, audio, controls, motion and colour-blind mode. */
export interface DeviceSettings {
  quality: 'auto' | 'low' | 'medium' | 'high';
  fpsCap: 30 | 60;
  shadows: boolean;
  particles: boolean;
  master: number;
  music: number;
  effects: number;
  emoteVoice: number;
  leftHanded: boolean;
  padSize: 'S' | 'M' | 'L';
  haptics: boolean;
  reduceMotion: boolean;
  colorBlind: 'off' | 'protanopia' | 'deuteranopia' | 'tritanopia';
  lastMode: 'quick' | 'ranked' | 'tour' | 'friends' | 'event';
  pushPromptAt: number;
  offerClosed: Record<string, { count: number; until: number }>;
}

const DEFAULTS: DeviceSettings = {
  quality: 'auto',
  fpsCap: 60,
  shadows: true,
  particles: true,
  master: 80,
  music: 60,
  effects: 80,
  emoteVoice: 80,
  leftHanded: false,
  padSize: 'M',
  haptics: true,
  reduceMotion: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  colorBlind: 'off',
  lastMode: 'quick',
  pushPromptAt: 0,
  offerClosed: {},
};

function load(): DeviceSettings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem('iw.device.settings') ?? '{}') as Partial<DeviceSettings>) };
  } catch {
    return DEFAULTS;
  }
}

interface DeviceStore extends DeviceSettings {
  update(p: Partial<DeviceSettings>): void;
}

export const useDevice = create<DeviceStore>((set, get) => ({
  ...load(),
  update: (p) => {
    set(p);
    const { update: _u, ...rest } = { ...get(), ...p };
    localStorage.setItem('iw.device.settings', JSON.stringify(rest));
    document.documentElement.classList.toggle('reduce-motion', !!rest.reduceMotion);
  },
}));
