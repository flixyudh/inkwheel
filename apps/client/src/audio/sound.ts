import { useDevice } from '../stores/session.js';

/*
 * Sound made in code with Web Audio (no audio files): short effects and a light generative music loop
 * per world. Volumes come from Settings (master, music, effects); the context starts on the first tap.
 */
let ctx: AudioContext | null = null;
let musicGain: GainNode | null = null;
let fxGain: GainNode | null = null;
let musicTimer: ReturnType<typeof setInterval> | null = null;

function ac(): AudioContext | null {
  if (ctx) return ctx;
  const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!C) return null;
  ctx = new C();
  musicGain = ctx.createGain();
  fxGain = ctx.createGain();
  musicGain.connect(ctx.destination);
  fxGain.connect(ctx.destination);
  applyVolumes();
  useDevice.subscribe(applyVolumes);
  return ctx;
}

function applyVolumes(): void {
  if (!ctx || !musicGain || !fxGain) return;
  const d = useDevice.getState();
  const m = d.master / 100;
  musicGain.gain.setTargetAtTime((d.music / 100) * m * 0.18, ctx.currentTime, 0.05);
  fxGain.gain.setTargetAtTime((d.effects / 100) * m * 0.5, ctx.currentTime, 0.02);
}

/** Browsers start audio only after a user gesture. */
export function unlockAudio(): void {
  const c = ac();
  if (c && c.state === 'suspended') void c.resume();
}

function tone(freq: number, dur: number, type: OscillatorType = 'sine', when = 0, gain = 1, to?: GainNode | null): void {
  const c = ac();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t0 = c.currentTime + when;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g);
  g.connect(to ?? fxGain!);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

export type Sfx = 'tick' | 'go' | 'apply' | 'finish' | 'win' | 'coin' | 'tap' | 'error';

export function sfx(kind: Sfx): void {
  if (!ac()) return;
  switch (kind) {
    case 'tick':
      tone(660, 0.15, 'square', 0, 0.4);
      break;
    case 'go':
      tone(990, 0.35, 'square', 0, 0.5);
      break;
    case 'apply':
      tone(520, 0.08, 'triangle', 0, 0.5);
      tone(780, 0.1, 'triangle', 0.05, 0.4);
      break;
    case 'finish':
      [523, 659, 784].forEach((f, i) => tone(f, 0.25, 'triangle', i * 0.1, 0.5));
      break;
    case 'win':
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, 'triangle', i * 0.12, 0.55));
      break;
    case 'coin':
      tone(1320, 0.08, 'square', 0, 0.3);
      tone(1760, 0.12, 'square', 0.06, 0.3);
      break;
    case 'tap':
      tone(440, 0.04, 'sine', 0, 0.2);
      break;
    case 'error':
      tone(200, 0.2, 'sawtooth', 0, 0.3);
      break;
  }
}

const SCALES: Record<string, number[]> = {
  bright: [0, 2, 4, 7, 9],
  minor: [0, 3, 5, 7, 10],
  dorian: [0, 2, 3, 7, 9],
};
const WORLD_MOOD: Record<string, { root: number; scale: keyof typeof SCALES; bpm: number }> = {
  menu: { root: 60, scale: 'bright', bpm: 90 },
  meadow: { root: 62, scale: 'bright', bpm: 110 },
  harbor: { root: 60, scale: 'dorian', bpm: 104 },
  canyon: { root: 57, scale: 'minor', bpm: 112 },
  frost: { root: 64, scale: 'bright', bpm: 96 },
  dunes: { root: 59, scale: 'dorian', bpm: 108 },
  verdant: { root: 62, scale: 'dorian', bpm: 100 },
  neon: { root: 57, scale: 'minor', bpm: 124 },
  sugar: { root: 65, scale: 'bright', bpm: 118 },
  ember: { root: 55, scale: 'minor', bpm: 120 },
  sky: { root: 67, scale: 'bright', bpm: 100 },
  coral: { root: 60, scale: 'dorian', bpm: 94 },
  clockwork: { root: 58, scale: 'minor', bpm: 116 },
};

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

/** Starts a looping arpeggio with a bass note for a world (or 'menu'); stops any other. */
export function music(key: string | null): void {
  if (musicTimer) clearInterval(musicTimer);
  musicTimer = null;
  if (!key || !ac()) return;
  const mood = WORLD_MOOD[key] ?? WORLD_MOOD.menu!;
  const sc = SCALES[mood.scale]!;
  const step = 60 / mood.bpm / 2;
  let i = 0;
  let seed = key.split('').reduce((a, ch) => a + ch.charCodeAt(0), 0);
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pattern = Array.from({ length: 16 }, () => sc[Math.floor(rnd() * sc.length)]! + (rnd() > 0.7 ? 12 : 0));
  musicTimer = setInterval(() => {
    if (document.hidden) return;
    const n = pattern[i % 16]!;
    if (i % 2 === 0 || rnd() > 0.5) tone(midi(mood.root + n), step * 0.9, 'triangle', 0, 0.35, musicGain);
    if (i % 8 === 0) tone(midi(mood.root - 12 + sc[(i / 8) % 2 === 0 ? 0 : 3]!), step * 6, 'sine', 0, 0.5, musicGain);
    i++;
  }, step * 1000);
}
