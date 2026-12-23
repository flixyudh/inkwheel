import { DEFAULT_CIRCLE, type WheelPoints } from '@inkwheel/sim/light';

/** The three starter wheels on the HUD slots until the player saves their own. */
function gear(): WheelPoints {
  const out: number[] = [];
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = i % 2 === 0 ? 256 : 196;
    out.push(Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r));
  }
  return out;
}

export const PRESETS: { key: string; points: WheelPoints }[] = [
  { key: 'circle', points: DEFAULT_CIRCLE },
  { key: 'gear', points: gear() },
  { key: 'plank', points: [-256, 0, -128, 0, 0, 0, 128, 0, 256, 0] },
];
