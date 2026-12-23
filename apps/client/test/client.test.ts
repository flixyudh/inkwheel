import { describe, expect, it } from 'vitest';
import { validateWheel, strokeToWheel, StrokeCapture } from '@inkwheel/sim/light';
import en from '../src/i18n/en.json';
import id from '../src/i18n/id.json';
import { PRESETS } from '../src/hud/presets.js';

function flat(o: Record<string, unknown>, p = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object') Object.assign(out, flat(v as Record<string, unknown>, `${p}${k}.`));
    else out[`${p}${k}`] = String(v);
  }
  return out;
}

describe('client', () => {
  it('ships starter wheels the server accepts', () => {
    for (const p of PRESETS) expect(validateWheel(p.points), p.key).toEqual({ ok: true });
  });

  it('turns a drawn circle into a valid wheel', () => {
    const cap = new StrokeCapture();
    for (let a = 0; a <= Math.PI * 2; a += 0.05) cap.add({ x: 150 + Math.cos(a) * 80, y: 100 + Math.sin(a) * 80 });
    const r = strokeToWheel(cap.points, 300, 200);
    expect(r.ok).toBe(true);
    if (r.ok) expect(validateWheel(r.points)).toEqual({ ok: true });
  });

  it('ignores a tap that is too short', () => {
    expect(strokeToWheel([{ x: 10, y: 10 }, { x: 12, y: 11 }], 300, 200).ok).toBe(false);
  });

  it('has every English string in Indonesian too, with the same placeholders', () => {
    const e = flat(en);
    const i = flat(id);
    expect(Object.keys(i).sort()).toEqual(Object.keys(e).sort());
    for (const [k, v] of Object.entries(e)) {
      const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join(',');
      expect(ph(i[k]!), k).toBe(ph(v));
    }
  });
});
