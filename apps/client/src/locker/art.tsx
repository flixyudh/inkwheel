import type { CatalogItem } from '@inkwheel/catalog';
import { useId, type ReactElement, type ReactNode } from 'react';
import { ALL_GLYPHS } from './glyphs.js';
import { INK, assetsOf, darken, hueShift, itemOf, lighten, mix, rnd } from './util.js';
import { Snap3D } from './snap3d.js';

/*
 * Card and stage art for the cosmetics that are not 3D models: ink, trail, burst, emote, pose, frame and banner.
 * Every piece is drawn from the item's own data (colour, style, shape) plus a seed taken from its id, so two items
 * that share an asset still differ. Everything is vector, on a 100 x 100 grid, with the game's dark outline.
 */

const W = 2.6; // outline weight
const PALETTE = ['#FC5929', '#0284C7', '#16A34A', '#A855F7', '#F59E0B', '#E11D48', '#0D9488', '#FF6FB5'];

function G({ glyph, x, y, size, fill, stroke = INK, rot = 0, opacity = 1 }: { glyph: string; x: number; y: number; size: number; fill: string; stroke?: string; rot?: number; opacity?: number }): ReactElement | null {
  const g = ALL_GLYPHS[glyph];
  if (!g) return null;
  const k = size / 24;
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot}) scale(${k}) translate(-12 -12)`} opacity={opacity}>
      {g.line ? (
        <>
          <path d={g.d} fill="none" stroke={stroke} strokeWidth={5.2} strokeLinecap="round" />
          <path d={g.d} fill="none" stroke={fill} strokeWidth={2.6} strokeLinecap="round" />
        </>
      ) : (
        <>
          <path d={g.d} fill={fill} stroke={stroke} strokeWidth={1.7 / 1} strokeLinejoin="round" fillRule="evenodd" />
          {g.shine && <path d="M7 10a6 6 0 0 1 4-4" fill="none" stroke="#FFFFFF" strokeWidth={1.8} strokeLinecap="round" opacity={0.9} />}
        </>
      )}
    </g>
  );
}

// ---------------------------------------------------------------- ink
function InkArt({ it }: { it: CatalogItem }) {
  const a = assetsOf(it);
  const c = (a.color as string) ?? '#181C1B';
  const style = (a.style as string) ?? 'marker';
  const s = rnd(it.id, 1);
  const f = useId();
  const d = `M12 ${66 + s * 8} C 26 ${18 + s * 14}, 42 ${14 + s * 10}, 50 52 S 76 ${90 - s * 6}, 89 ${26 + s * 12}`;
  const star = <G glyph="sparks" x={20 + rnd(it.id, 2) * 60} y={14 + rnd(it.id, 3) * 14} size={13} fill={lighten(c, 0.55)} />;
  const base = (w: number, col: string, extra: Record<string, string | number> = {}) => <path d={d} fill="none" stroke={col} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" {...extra} />;
  let body: ReactNode;
  switch (style) {
    case 'rainbow': {
      const cols = ['#FF4D4D', '#FF9F1C', '#FFD93B', '#3DDC84', '#3B82F6'];
      body = (
        <>
          {base(30, INK)}
          {cols.map((col, i) => (
            <g key={col} transform={`translate(0 ${(i - 2) * 5.2})`}>{base(5.6, col, { strokeLinecap: 'butt' })}</g>
          ))}
        </>
      );
      break;
    }
    case 'glow':
      body = (
        <>
          <filter id={f} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5" /></filter>
          {base(24, c, { filter: `url(#${f})`, opacity: 0.65 })}
          {base(14, INK)}
          {base(9, c)}
          {base(3, lighten(c, 0.7))}
        </>
      );
      break;
    case 'neon':
      body = (
        <>
          <filter id={f} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="4" /></filter>
          {base(22, c, { filter: `url(#${f})`, opacity: 0.8 })}
          {base(12, darken(c, 0.55))}
          {base(5, lighten(c, 0.8))}
        </>
      );
      break;
    case 'pixel':
      body = (
        <>
          {base(13, INK, { strokeLinecap: 'butt', strokeDasharray: '8 2.5' })}
          {base(9, c, { strokeLinecap: 'butt', strokeDasharray: '8 2.5' })}
        </>
      );
      break;
    case 'dashed':
      body = (
        <>
          {base(15, INK, { strokeDasharray: '11 9' })}
          {base(10, c, { strokeDasharray: '11 9' })}
        </>
      );
      break;
    case 'solid':
      body = (
        <>
          {base(17, INK, { strokeLinecap: 'butt' })}
          {base(13, c, { strokeLinecap: 'butt' })}
          {base(3, lighten(c, 0.4), { strokeLinecap: 'butt', transform: 'translate(-1.5 -3)', opacity: 0.8 })}
        </>
      );
      break;
    default:
      body = (
        <>
          {base(16, INK)}
          {base(11, c)}
          {base(2.6, '#FFFFFF', { opacity: 0.55, transform: 'translate(-1 -3)' })}
          <g transform="translate(89 38) rotate(-30)"><rect x="-4" y="-16" width="9" height="16" rx="3" fill={darken(c, 0.35)} stroke={INK} strokeWidth={2} /><rect x="-3" y="-4" width="7" height="6" rx="2" fill={c} stroke={INK} strokeWidth={2} /></g>
        </>
      );
  }
  return <>{body}{star}</>;
}

// ---------------------------------------------------------------- trail
function TrailArt({ it }: { it: CatalogItem }) {
  const a = assetsOf(it);
  const c = (a.color as string) ?? '#FFFFFF';
  const glyph = (a.particle as string) ?? 'dots';
  const s = rnd(it.id, 4);
  const n = 7;
  const pieces = Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return { x: 12 + t * 76, y: 64 - Math.sin(t * 3.2 + s * 2) * 17 - t * 12 + (rnd(it.id, 10 + i) - 0.5) * 9, size: 11 + t * 13, rot: (rnd(it.id, 20 + i) - 0.5) * 70, o: 0.5 + t * 0.5, col: i % 2 ? lighten(c, 0.32) : c };
  });
  return (
    <>
      <path d={`M8 ${70 + s * 4} Q 40 ${44 - s * 8}, 92 ${30 + s * 6}`} fill="none" stroke={lighten(c, 0.6)} strokeWidth={5} strokeLinecap="round" strokeDasharray="1 9" opacity={0.8} />
      {pieces.map((p, i) => <G key={i} glyph={glyph} x={p.x} y={p.y} size={p.size} fill={p.col} rot={p.rot} opacity={p.o} />)}
    </>
  );
}

// ---------------------------------------------------------------- burst
function BurstArt({ it }: { it: CatalogItem }) {
  const a = assetsOf(it);
  const c = (a.color as string) ?? '#FFFFFF';
  const e = (a.effect as string) ?? 'pop';
  const acc = hueShift(c, 35 + rnd(it.id, 5) * 70);
  const cx = 50;
  const cy = 52;
  const rot = rnd(it.id, 6) * 40;
  const radial = (n: number, r: number, fn: (x: number, y: number, ang: number, i: number) => ReactNode) => Array.from({ length: n }, (_, i) => {
    const ang = (i / n) * Math.PI * 2 + (rot * Math.PI) / 180;
    return fn(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, (ang * 180) / Math.PI, i);
  });
  switch (e) {
    case 'ring':
      return (
        <>
          <circle cx={cx} cy={cy} r={31} fill="none" stroke={INK} strokeWidth={13} />
          <circle cx={cx} cy={cy} r={31} fill="none" stroke={c} strokeWidth={8} />
          <circle cx={cx} cy={cy} r={16} fill="none" stroke={INK} strokeWidth={9} />
          <circle cx={cx} cy={cy} r={16} fill="none" stroke={acc} strokeWidth={5} />
          {radial(10, 43, (x, y, _g, i) => <circle key={i} cx={x} cy={y} r={2.8} fill={i % 2 ? c : acc} stroke={INK} strokeWidth={1.4} />)}
        </>
      );
    case 'confetti': {
      const cols = [c, acc, lighten(c, 0.45), '#FFD93B', '#FF6FB5', '#4ADE80'];
      return <>{radial(16, 18 + rnd(it.id, 7) * 4, (x, y, ang, i) => {
        const k = 1 + (i % 3) * 0.55;
        const px = cx + (x - cx) * k;
        const py = cy + (y - cy) * k;
        return <rect key={i} x={px - 5} y={py - 2.8} width={10} height={5.6} rx={1} fill={cols[i % cols.length]} stroke={INK} strokeWidth={1.6} transform={`rotate(${ang + 60 * i} ${px} ${py})`} />;
      })}</>;
    }
    case 'splash':
      return (
        <>
          <ellipse cx={cx} cy={76} rx={30} ry={8} fill={c} stroke={INK} strokeWidth={W} />
          {[-62, -38, -14, 14, 38, 62].map((deg, i) => {
            const r = 14 + (i % 2) * 9;
            const ang = ((-90 + deg) * Math.PI) / 180;
            return <G key={i} glyph="drop" x={cx + Math.cos(ang) * (26 + r)} y={72 + Math.sin(ang) * (26 + r)} size={14 + (i % 2) * 6} fill={i % 2 ? acc : c} rot={deg} />;
          })}
          <G glyph="drop" x={cx} y={44} size={22} fill={lighten(c, 0.3)} />
        </>
      );
    case 'zap':
      return (
        <>
          {radial(8, 36, (x, y, ang, i) => <line key={i} x1={cx + (x - cx) * 0.7} y1={cy + (y - cy) * 0.7} x2={x} y2={y} stroke={i % 2 ? acc : c} strokeWidth={4} strokeLinecap="round" />)}
          <G glyph="bolt" x={cx} y={cy} size={64} fill={c} />
          <G glyph="bolt" x={cx - 1} y={cy - 1} size={30} fill={lighten(c, 0.65)} stroke="none" />
        </>
      );
    case 'flower':
      return (
        <>
          {radial(8, 0, (_x, _y, ang, i) => <g key={i} transform={`translate(${cx} ${cy}) rotate(${ang + 90}) translate(0 -17)`}><G glyph="petals" x={0} y={0} size={30} fill={i % 2 ? c : lighten(c, 0.25)} /></g>)}
          <circle cx={cx} cy={cy} r={11} fill={acc} stroke={INK} strokeWidth={W} />
          <circle cx={cx - 3} cy={cy - 3} r={3} fill="#FFFFFF" opacity={0.7} />
        </>
      );
    case 'puff': {
      const puffs: [number, number, number][] = [[32, 60, 17], [50, 48, 22], [68, 60, 17], [42, 70, 15], [60, 72, 14]];
      return (
        <>
          {puffs.map(([x, y, r], i) => <circle key={`o${i}`} cx={x} cy={y} r={r + 2} fill={INK} />)}
          {puffs.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill={i % 2 ? lighten(c, 0.35) : c} />)}
          <circle cx={44} cy={42} r={6} fill="#FFFFFF" opacity={0.5} />
          {radial(5, 40, (x, y, _g, i) => <circle key={`s${i}`} cx={x} cy={y - 6} r={3} fill={acc} stroke={INK} strokeWidth={1.4} />)}
        </>
      );
    }
    case 'shine':
      return (
        <>
          {radial(8, 38, (x, y, ang, i) => <line key={i} x1={cx + (x - cx) * 0.55} y1={cy + (y - cy) * 0.55} x2={x} y2={y} stroke={i % 2 ? acc : c} strokeWidth={i % 2 ? 3 : 5} strokeLinecap="round" />)}
          <G glyph="sparks" x={cx} y={cy} size={56} fill={c} rot={rot} />
          <G glyph="sparks" x={cx} y={cy} size={24} fill="#FFFFFF" stroke="none" rot={rot} />
          <G glyph="stars" x={78} y={24} size={14} fill={acc} />
          <G glyph="stars" x={22} y={76} size={11} fill={acc} />
        </>
      );
    default: {
      const pts = Array.from({ length: 24 }, (_, i) => {
        const ang = (i / 24) * Math.PI * 2 + (rot * Math.PI) / 180;
        const r = i % 2 ? 26 : 41;
        return `${(cx + Math.cos(ang) * r).toFixed(1)},${(cy + Math.sin(ang) * r).toFixed(1)}`;
      }).join(' ');
      return (
        <>
          <polygon points={pts} fill={c} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
          <circle cx={cx} cy={cy} r={15} fill={acc} stroke={INK} strokeWidth={W} />
          <circle cx={cx - 4} cy={cy - 4} r={4} fill="#FFFFFF" opacity={0.75} />
          {radial(6, 47, (x, y, _g, i) => <circle key={i} cx={x} cy={y} r={2.4} fill={acc} stroke={INK} strokeWidth={1.2} />)}
        </>
      );
    }
  }
}

// ---------------------------------------------------------------- emote
const FACES = ['#FFD93B', '#FFB74D', '#81D4FA', '#F8BBD0', '#C5E1A5', '#CE93D8'];
const arc = (x1: number, y1: number, x2: number, y2: number, bend: number) => `M${x1} ${y1} Q ${(x1 + x2) / 2} ${(y1 + y2) / 2 + bend} ${x2} ${y2}`;
const Eye = ({ x, y, r = 4.2 }: { x: number; y: number; r?: number }) => (
  <>
    <circle cx={x} cy={y} r={r} fill={INK} />
    <circle cx={x - r * 0.3} cy={y - r * 0.35} r={r * 0.32} fill="#FFFFFF" />
  </>
);
const Line = ({ d, w = 3.4, c = INK }: { d: string; w?: number; c?: string }) => <path d={d} fill="none" stroke={c} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />;

function EmoteArt({ it }: { it: CatalogItem }) {
  const a = assetsOf(it);
  const anim = (a.anim as string) ?? 'cheer';
  const face = FACES[Math.floor(rnd(it.id, 8) * FACES.length)]!;
  const skin = anim === 'angry' ? mix('#EF5350', face, 0.25) : face;
  const dark = darken(skin, 0.3);
  const Face = ({ cy = 54, r = 34 }: { cy?: number; r?: number }) => (
    <>
      <circle cx={50} cy={cy} r={r} fill={skin} stroke={INK} strokeWidth={W} />
      <ellipse cx={40} cy={cy - 12} rx={9} ry={5} fill="#FFFFFF" opacity={0.35} />
    </>
  );
  const hand = (x: number, y: number, rot: number, k = 1) => (
    <g transform={`translate(${x} ${y}) rotate(${rot}) scale(${k})`}>
      <rect x={-14} y={-6} width={28} height={30} rx={10} fill={skin} stroke={INK} strokeWidth={W} />
      <rect x={-5} y={-30} width={10} height={32} rx={5} fill={skin} stroke={INK} strokeWidth={W} />
      <rect x={-17} y={-24} width={10} height={26} rx={5} fill={skin} stroke={INK} strokeWidth={W} />
      <rect x={7} y={-24} width={10} height={26} rx={5} fill={skin} stroke={INK} strokeWidth={W} />
    </g>
  );
  switch (anim) {
    case 'cheer':
      return <><Face /><Line d={arc(32, 46, 42, 46, -8)} /><Line d={arc(58, 46, 68, 46, -8)} /><path d="M32 60 Q50 86 68 60z" fill="#7B1E1E" stroke={INK} strokeWidth={W} strokeLinejoin="round" /><path d="M38 68 Q50 78 62 68" fill="#FF8A80" /><G glyph="confetti" x={14} y={22} size={14} fill="#FF6FB5" rot={25} /><G glyph="confetti" x={86} y={20} size={14} fill="#4ADE80" rot={-30} /><G glyph="stars" x={84} y={46} size={13} fill="#FFFFFF" /><G glyph="stars" x={14} y={48} size={12} fill="#FFFFFF" /></>;
    case 'laugh':
      return <><Face /><Line d="M31 42 L42 47 L31 52" /><Line d="M69 42 L58 47 L69 52" /><path d="M30 58 Q50 92 70 58z" fill="#7B1E1E" stroke={INK} strokeWidth={W} strokeLinejoin="round" /><path d="M38 74 Q50 68 62 74 Q50 84 38 74z" fill="#FF8A80" /><path d="M24 54 q-5 8 0 12 q5-4 0-12z" fill="#4FC3F7" stroke={INK} strokeWidth={1.6} /><path d="M76 54 q5 8 0 12 q-5-4 0-12z" fill="#4FC3F7" stroke={INK} strokeWidth={1.6} /></>;
    case 'thumbs':
      return <><rect x={18} y={52} width={14} height={34} rx={4} fill={darken(skin, 0.1)} stroke={INK} strokeWidth={W} transform="rotate(0)" /><rect x={30} y={46} width={46} height={40} rx={13} fill={skin} stroke={INK} strokeWidth={W} /><rect x={43} y={20} width={15} height={34} rx={7.5} fill={skin} stroke={INK} strokeWidth={W} transform="rotate(8 50 40)" /><Line d="M40 62 H68 M40 72 H68" w={2.4} c={dark} /><G glyph="sparks" x={72} y={22} size={14} fill="#FFFFFF" /></>;
    case 'clap':
      return <>{hand(36, 64, 28, 0.82)}{hand(64, 64, -28, 0.82)}<Line d="M50 14 V26 M30 20 L36 30 M70 20 L64 30" w={3.4} c={INK} /></>;
    case 'dance':
      return <><g transform="rotate(-12 50 54)"><Face /><Line d="M31 46 Q37 40 43 46" /><Line d="M57 46 Q63 40 69 46" /><path d="M34 62 Q50 78 66 62" fill="#7B1E1E" stroke={INK} strokeWidth={W} strokeLinejoin="round" /></g><G glyph="notes" x={16} y={26} size={18} fill="#FF6FB5" rot={-10} /><G glyph="notes" x={86} y={36} size={16} fill="#4ADE80" rot={12} /><G glyph="notes" x={80} y={84} size={13} fill="#3B82F6" /></>;
    case 'shrug':
      return <><Face /><Eye x={40} y={50} /><Eye x={60} y={50} /><Line d="M33 40 L45 43" /><Line d="M55 43 L67 38" /><Line d="M40 70 H60" /><circle cx={12} cy={58} r={8} fill={skin} stroke={INK} strokeWidth={W} /><circle cx={88} cy={58} r={8} fill={skin} stroke={INK} strokeWidth={W} /></>;
    case 'wow':
      return <><Face /><circle cx={38} cy={48} r={7.5} fill="#FFFFFF" stroke={INK} strokeWidth={2.2} /><circle cx={62} cy={48} r={7.5} fill="#FFFFFF" stroke={INK} strokeWidth={2.2} /><circle cx={38} cy={48} r={3.2} fill={INK} /><circle cx={62} cy={48} r={3.2} fill={INK} /><Line d="M28 34 Q38 28 46 34 M54 34 Q62 28 72 34" /><ellipse cx={50} cy={72} rx={7} ry={9} fill="#7B1E1E" stroke={INK} strokeWidth={W} /><Line d="M86 20 L80 32 M92 36 L80 38" w={3} /></>;
    case 'sleep':
      return <><Face /><Line d="M31 52 Q38 58 45 52" /><Line d="M55 52 Q62 58 69 52" /><ellipse cx={50} cy={70} rx={5} ry={3.5} fill="#7B1E1E" stroke={INK} strokeWidth={2} /><Line d="M66 16 H80 L66 32 H80" w={3.6} /><Line d="M80 4 H88 L80 14 H88" w={2.6} /></>;
    case 'flex':
      return <><path d="M14 80 Q12 40 38 36 Q40 20 56 22 Q72 24 66 42 Q84 40 86 60 Q86 82 62 82z" fill={skin} stroke={INK} strokeWidth={W} strokeLinejoin="round" /><path d="M40 50 Q52 38 62 52" fill="none" stroke={dark} strokeWidth={3} strokeLinecap="round" /><rect x={8} y={72} width={26} height={16} rx={5} fill={mix(skin, '#0284C7', 0.7)} stroke={INK} strokeWidth={W} /><G glyph="sparks" x={80} y={20} size={16} fill="#FFFFFF" /><G glyph="sparks" x={20} y={26} size={11} fill="#FFFFFF" /></>;
    case 'heart':
      return <><Face /><G glyph="hearts" x={38} y={48} size={17} fill="#E11D48" /><G glyph="hearts" x={62} y={48} size={17} fill="#E11D48" /><path d="M34 63 Q50 80 66 63" fill="#7B1E1E" stroke={INK} strokeWidth={W} strokeLinejoin="round" /><G glyph="hearts" x={82} y={22} size={13} fill="#FF6FB5" rot={14} /></>;
    case 'cool':
      return <><Face /><rect x={26} y={40} width={21} height={14} rx={4} fill={INK} /><rect x={53} y={40} width={21} height={14} rx={4} fill={INK} /><Line d="M47 44 H53" w={3} /><path d="M29 43 l6 0" stroke="#FFFFFF" strokeWidth={2} opacity={0.7} /><Line d="M38 68 Q52 78 64 64" /></>;
    case 'cry':
      return <><Face /><Line d="M31 46 Q38 40 45 46" /><Line d="M55 46 Q62 40 69 46" /><Line d="M38 74 Q50 64 62 74" /><path d="M36 50 q-4 14 0 26 q5-10 0-26z" fill="#4FC3F7" stroke={INK} strokeWidth={1.8} /><path d="M64 50 q4 14 0 26 q-5-10 0-26z" fill="#4FC3F7" stroke={INK} strokeWidth={1.8} /></>;
    case 'angry':
      return <><Face /><Line d="M28 38 L44 46" w={4.4} /><Line d="M72 38 L56 46" w={4.4} /><Eye x={38} y={52} r={3.6} /><Eye x={62} y={52} r={3.6} /><Line d="M36 74 Q50 62 64 74" /><G glyph="smoke" x={20} y={22} size={14} fill="#FFFFFF" /><G glyph="smoke" x={82} y={22} size={14} fill="#FFFFFF" /></>;
    case 'think':
      return <><Face /><Eye x={40} y={46} r={3.6} /><Eye x={62} y={46} r={3.6} /><Line d="M30 36 L44 38" /><Line d="M56 34 Q64 28 72 36" /><Line d="M42 70 Q52 66 62 70" /><rect x={48} y={76} width={24} height={14} rx={7} fill={skin} stroke={INK} strokeWidth={W} /><circle cx={82} cy={26} r={5} fill="#FFFFFF" stroke={INK} strokeWidth={2} /><circle cx={90} cy={12} r={7} fill="#FFFFFF" stroke={INK} strokeWidth={2} /></>;
    default:
      return <>{hand(50, 62, -10, 1)}<Line d="M16 30 Q22 22 30 28 M84 30 Q78 22 70 28" w={3.4} /><Line d="M12 42 Q20 30 30 38 M88 42 Q80 30 70 38" w={3} /></>;
  }
}

// ---------------------------------------------------------------- pose
function PoseArt({ it }: { it: CatalogItem }) {
  const a = assetsOf(it);
  const anim = (a.anim as string) ?? 'jump';
  const suit = PALETTE[Math.floor(rnd(it.id, 9) * PALETTE.length)]!;
  const skin = '#FFE0B2';
  const second = / II|S\d/.test(it.name.en);
  const limb = (d: string) => (
    <>
      <path d={d} fill="none" stroke={INK} strokeWidth={11.5} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} fill="none" stroke={suit} strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
  const head = (x: number, y: number) => (
    <>
      <circle cx={x} cy={y} r={11} fill={skin} stroke={INK} strokeWidth={W} />
      <circle cx={x - 3.5} cy={y - 1} r={1.6} fill={INK} />
      <circle cx={x + 3.5} cy={y - 1} r={1.6} fill={INK} />
    </>
  );
  const torso = (x1: number, y1: number, x2: number, y2: number) => limb(`M${x1} ${y1} L${x2} ${y2}`);
  const shadow = <ellipse cx={50} cy={90} rx={22} ry={4} fill={INK} opacity={0.18} />;
  let fig: ReactNode;
  switch (anim) {
    case 'dab':
      fig = <>{shadow}{limb('M46 56 L40 88 M54 56 L60 88')}{torso(50, 36, 50, 60)}{limb('M54 42 L76 22')}{limb('M46 42 L40 32 L50 28')}{head(46, 26)}</>;
      break;
    case 'bow':
      fig = <>{shadow}{limb('M36 62 L30 88 M44 62 L46 88')}{torso(40, 62, 64, 46)}{limb('M62 48 L74 66')}{head(74, 44)}</>;
      break;
    case 'point':
      fig = <>{shadow}{limb('M44 60 L40 88 M56 60 L60 88')}{torso(50, 34, 50, 62)}{limb('M52 40 L84 34')}{limb('M48 40 L40 56')}{head(50, 24)}<G glyph="sparks" x={90} y={30} size={14} fill="#FFD93B" /></>;
      break;
    case 'spin':
      fig = <><circle cx={50} cy={50} r={38} fill="none" stroke={suit} strokeWidth={4} strokeDasharray="14 9" strokeLinecap="round" opacity={0.7} /><path d="M82 30 l8 -4 -2 9z" fill={suit} stroke={INK} strokeWidth={1.6} />{limb('M46 62 L42 84 M54 62 L58 84')}{torso(50, 36, 50, 64)}{limb('M52 42 L72 50 M48 42 L28 50')}{head(50, 26)}</>;
      break;
    case 'victory':
      fig = <>{shadow}{limb('M44 60 L38 88 M56 60 L62 88')}{torso(50, 36, 50, 62)}{limb('M54 40 L72 16 M46 40 L28 16')}{head(50, 26)}<G glyph="stars" x={50} y={9} size={13} fill="#FFD93B" /><G glyph="confetti" x={18} y={40} size={11} fill="#FF6FB5" rot={20} /><G glyph="confetti" x={84} y={46} size={11} fill="#4ADE80" rot={-25} /></>;
      break;
    default:
      fig = <><ellipse cx={50} cy={90} rx={14} ry={3} fill={INK} opacity={0.14} />{limb('M46 58 L34 68 M54 58 L66 68')}{torso(50, 32, 50, 58)}{limb('M54 38 L72 18 M46 38 L28 18')}{head(50, 22)}<Line d="M20 84 V92 M80 84 V92 M50 94 V100" w={3} c={suit} /></>;
  }
  return <>{fig}{second && <G glyph="stars" x={86} y={86} size={12} fill="#FFD93B" />}</>;
}

// ---------------------------------------------------------------- frame
function cog(r: number, teeth: number, depth: number): string {
  const pts: string[] = [];
  for (let i = 0; i < teeth * 2; i++) {
    const ang = (i / (teeth * 2)) * Math.PI * 2;
    const rr = i % 2 ? r : r + depth;
    const a2 = ang + (i % 2 ? 0.05 : -0.05);
    pts.push(`${(50 + Math.cos(a2) * rr).toFixed(1)},${(50 + Math.sin(a2) * rr).toFixed(1)}`);
  }
  return pts.join(' ');
}

function FrameArt({ it }: { it: CatalogItem }) {
  const a = assetsOf(it);
  const c = (a.color as string) ?? '#181C1B';
  const style = (a.style as string) ?? 'round';
  const glow = !!a.glow;
  const acc = hueShift(lighten(c, 0.2), 20 + rnd(it.id, 11) * 40);
  const f = useId();
  const ring = (r: number, w: number, col: string, extra: Record<string, string | number> = {}) => <circle cx={50} cy={50} r={r} fill="none" stroke={col} strokeWidth={w} {...extra} />;
  const around = (n: number, r: number, fn: (x: number, y: number, ang: number, i: number) => ReactNode) => Array.from({ length: n }, (_, i) => {
    const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
    return fn(50 + Math.cos(ang) * r, 50 + Math.sin(ang) * r, (ang * 180) / Math.PI + 90, i);
  });
  let deco: ReactNode;
  switch (style) {
    case 'ribbon':
      deco = <>{ring(34, 11, INK)}{ring(34, 7, c)}<path d="M50 86 L36 98 L40 84z M50 86 L64 98 L60 84z" fill={acc} stroke={INK} strokeWidth={2} strokeLinejoin="round" /><circle cx={50} cy={85} r={6} fill={c} stroke={INK} strokeWidth={2.2} /></>;
      break;
    case 'star':
      deco = <>{ring(33, 7, INK)}{ring(33, 3.6, c)}{around(8, 36, (x, y, _g, i) => <G key={i} glyph="stars" x={x} y={y} size={i % 2 ? 11 : 15} fill={i % 2 ? acc : c} />)}</>;
      break;
    case 'gear':
      deco = <><polygon points={cog(33, 12, 6)} fill={c} stroke={INK} strokeWidth={W} strokeLinejoin="round" /><circle cx={50} cy={50} r={29} fill={darken(c, 0.15)} stroke={INK} strokeWidth={2} /></>;
      break;
    case 'wave': {
      const d = Array.from({ length: 121 }, (_, i) => {
        const th = (i / 120) * Math.PI * 2;
        const r = 34 + Math.sin(th * 10) * 3.4;
        return `${i ? 'L' : 'M'}${(50 + Math.cos(th) * r).toFixed(1)} ${(50 + Math.sin(th) * r).toFixed(1)}`;
      }).join('');
      deco = <><path d={`${d}Z`} fill="none" stroke={INK} strokeWidth={11} strokeLinejoin="round" /><path d={`${d}Z`} fill="none" stroke={c} strokeWidth={7} strokeLinejoin="round" /><path d={`${d}Z`} fill="none" stroke={lighten(c, 0.5)} strokeWidth={1.6} strokeDasharray="2 5" /></>;
      break;
    }
    case 'leaf':
      deco = <>{ring(33, 5, darken(c, 0.2), { stroke: INK })}{ring(33, 3, darken(c, 0.2))}{around(10, 35, (x, y, ang, i) => <G key={i} glyph="leaves" x={x} y={y} size={17} fill={i % 2 ? c : lighten(c, 0.3)} rot={ang - 45} />)}</>;
      break;
    default:
      deco = <>{ring(34, 12, INK)}{ring(34, 8, c)}{ring(34, 1.6, lighten(c, 0.6), { strokeDasharray: '1 6', strokeLinecap: 'round' })}{around(8, 34, (x, y, _g, i) => <circle key={i} cx={x} cy={y} r={3.6} fill={acc} stroke={INK} strokeWidth={1.6} />)}</>;
  }
  return (
    <>
      {glow && (
        <>
          <filter id={f} x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="5" /></filter>
          <circle cx={50} cy={50} r={40} fill="none" stroke={c} strokeWidth={10} filter={`url(#${f})`} opacity={0.85} />
        </>
      )}
      <circle cx={50} cy={50} r={29} fill="#E3EDE9" stroke={INK} strokeWidth={2} />
      <circle cx={50} cy={44} r={9} fill="#9DB3AB" />
      <path d="M32 74 Q50 52 68 74 A29 29 0 0 1 32 74z" fill="#9DB3AB" />
      {deco}
    </>
  );
}

// ---------------------------------------------------------------- banner
function BannerArt({ it }: { it: CatalogItem }) {
  const a = assetsOf(it);
  const cols = (a.colors as string[] | undefined) ?? [(a.color as string) ?? '#FFFFFF', '#181C1B'];
  const c0 = cols[0]!;
  const c1 = cols[1] ?? INK;
  const pattern = (a.pattern as string) ?? 'dots';
  const id = useId();
  const clip = `bn${id}`;
  const x0 = 8;
  const y0 = 26;
  const w = 84;
  const h = 48;
  const off = rnd(it.id, 12) * 8;
  let fill: ReactNode;
  switch (pattern) {
    case 'dots':
      fill = Array.from({ length: 4 * 8 }, (_, i) => <circle key={i} cx={x0 + 6 + (i % 8) * 11 + ((Math.floor(i / 8) % 2) * 5.5) + off * 0.3} cy={y0 + 6 + Math.floor(i / 8) * 12} r={3.4} fill={c1} />);
      break;
    case 'waves':
      fill = [0, 1, 2, 3].map((r) => <path key={r} d={`M${x0 - 6} ${y0 + 8 + r * 12 + off * 0.3} q 7 -8 14 0 t 14 0 t 14 0 t 14 0 t 14 0 t 14 0 t 14 0`} fill="none" stroke={c1} strokeWidth={3.4} strokeLinecap="round" />);
      break;
    case 'checks':
      fill = Array.from({ length: 5 * 9 }, (_, i) => ((i % 9) + Math.floor(i / 9)) % 2 ? <rect key={i} x={x0 + (i % 9) * 10 - off * 0.4} y={y0 + Math.floor(i / 9) * 10} width={10} height={10} fill={c1} /> : null);
      break;
    case 'zigzag':
      fill = [0, 1, 2, 3].map((r) => <path key={r} d={`M${x0 - 4} ${y0 + 8 + r * 12} ${Array.from({ length: 12 }, (_, i) => `l 7 ${i % 2 ? 6 : -6}`).join(' ')}`} fill="none" stroke={c1} strokeWidth={3.4} strokeLinejoin="round" />);
      break;
    case 'stars':
      fill = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => <G key={i} glyph="stars" x={x0 + 8 + (i % 4) * 22 + (Math.floor(i / 4) % 2) * 11} y={y0 + 12 + Math.floor(i / 4) * 24} size={13 + off * 0.3} fill={c1} stroke="none" rot={off * 4} />);
      break;
    case 'stripes':
      fill = Array.from({ length: 9 }, (_, i) => <rect key={i} x={x0 - 14 + i * 14 + off} y={y0 - 10} width={7} height={80} fill={c1} transform={`rotate(24 ${x0 + i * 14} ${y0 + 24})`} />);
      break;
    case 'clan_goal':
      fill = <><G glyph="stars" x={50} y={50} size={34} fill={c1} /><path d="M18 62 H82" stroke={c1} strokeWidth={3} strokeDasharray="4 4" /></>;
      break;
    default:
      fill = <><path d="M50 32 L68 38 V52 Q68 64 50 70 Q32 64 32 52 V38z" fill={c1} stroke={INK} strokeWidth={2.2} /><G glyph="stars" x={50} y={50} size={16} fill={c0} stroke="none" /></>;
  }
  return (
    <>
      <path d={`M${x0 - 4} ${y0 + 8} h8 v${h - 4} h-8 l5 -${(h - 4) / 2}z`} fill={darken(c0, 0.25)} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
      <path d={`M${x0 + w + 4} ${y0 + 8} h-8 v${h - 4} h8 l-5 -${(h - 4) / 2}z`} fill={darken(c0, 0.25)} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
      <clipPath id={clip}><rect x={x0} y={y0} width={w} height={h} rx={5} /></clipPath>
      <rect x={x0} y={y0} width={w} height={h} rx={5} fill={c0} />
      <g clipPath={`url(#${clip})`}>{fill}</g>
      <rect x={x0} y={y0} width={w} height={h} rx={5} fill="none" stroke={INK} strokeWidth={W} />
      <rect x={x0 + 3} y={y0 + 3} width={w - 6} height={5} rx={2.5} fill="#FFFFFF" opacity={0.28} />
    </>
  );
}

// ---------------------------------------------------------------- public
/** Slots drawn in 3D (a snapshot of the real model); every other slot is the vector art above. */
export const SNAPSHOT_SLOTS = new Set(['rider', 'vehicle']);

/** The art for one item, square, at any size. */
export function ItemArt({ id, size = 72 }: { id: string; size?: number }) {
  const it = itemOf(id);
  if (!it) return <svg width={size} height={size} viewBox="0 0 100 100" />;
  if (SNAPSHOT_SLOTS.has(it.slot)) return <Snap3D id={id} size={size} />;
  let inner: ReactNode;
  switch (it.slot) {
    case 'ink': inner = <InkArt it={it} />; break;
    case 'trail': inner = <TrailArt it={it} />; break;
    case 'burst': inner = <BurstArt it={it} />; break;
    case 'emote': inner = <EmoteArt it={it} />; break;
    case 'pose': inner = <PoseArt it={it} />; break;
    case 'frame': inner = <FrameArt it={it} />; break;
    default: inner = <BannerArt it={it} />;
  }
  return <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={it.name.en} style={{ display: 'block', overflow: 'visible' }}>{inner}</svg>;
}
