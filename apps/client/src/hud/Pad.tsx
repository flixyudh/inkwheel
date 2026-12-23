import { StrokeCapture, strokeToWheel, type WheelPoints } from '@inkwheel/sim/light';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDevice } from '../stores/session.js';

/**
 * The drawing pad (GDD, Drawing): one stroke, lifted to apply. The stroke is resampled and
 * simplified to at most 32 points; a stroke that is too short is ignored with a hint.
 */
export function Pad({ ink, onWheel, cooldownMs, disabled, last }: { ink: string; onWheel: (p: WheelPoints) => void; cooldownMs: () => number; disabled?: boolean; last: WheelPoints | null }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLCanvasElement>(null);
  const cap = useRef(new StrokeCapture());
  const drawing = useRef(false);
  const [hint, setHint] = useState<string | null>(null);
  const padSize = useDevice((s) => s.padSize);
  const haptics = useDevice((s) => s.haptics);

  const paint = () => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = c.clientWidth;
    const h = c.clientHeight;
    g.clearRect(0, 0, w, h);
    // The last applied wheel, faint, so the player sees what is on now.
    if (last && !drawing.current) {
      const s = Math.min(w, h) * 0.36;
      g.strokeStyle = 'rgba(24,28,27,0.18)';
      g.lineWidth = 6;
      g.lineCap = g.lineJoin = 'round';
      g.beginPath();
      for (let i = 0; i < last.length; i += 2) {
        const x = w / 2 + (last[i]! / 256) * s;
        const y = h / 2 - (last[i + 1]! / 256) * s;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    const pts = cap.current.points;
    if (pts.length > 1) {
      g.strokeStyle = ink;
      g.lineWidth = 8;
      g.lineCap = g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(pts[0]!.x, pts[0]!.y);
      for (const p of pts) g.lineTo(p.x, p.y);
      g.stroke();
    }
  };

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      c.width = c.clientWidth * dpr;
      c.height = c.clientHeight * dpr;
      paint();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(c);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(paint);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const finish = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const c = ref.current!;
    const res = strokeToWheel(cap.current.points, c.clientWidth, c.clientHeight);
    cap.current.clear();
    if (!res.ok) {
      setHint(t('race.tooShort', 'Draw a bigger shape'));
      setTimeout(() => setHint(null), 1500);
      paint();
      return;
    }
    if (haptics) navigator.vibrate?.(15);
    onWheel(res.points);
    paint();
  };

  const left = cooldownMs();
  return (
    <div className={`pad pad-${padSize}`}>
      <canvas
        ref={ref}
        aria-label={t('race.pad', 'Drawing pad: draw one line, lift to apply')}
        role="img"
        style={{ touchAction: 'none', opacity: disabled ? 0.5 : 1 }}
        onPointerDown={(e) => {
          if (disabled) return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drawing.current = true;
          cap.current.clear();
          cap.current.add(pos(e));
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          for (const ce of (e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent])) {
            const r = ref.current!.getBoundingClientRect();
            cap.current.add({ x: ce.clientX - r.left, y: ce.clientY - r.top });
          }
          paint();
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
      {!drawing.current && <span className="pad-hint label">{hint ?? (left > 0 ? '' : t('race.drawHere', 'Draw here · lift to apply'))}</span>}
      {left > 0 && <span className="pad-cool" style={{ ['--p' as string]: left / 250 }} />}
    </div>
  );
}
