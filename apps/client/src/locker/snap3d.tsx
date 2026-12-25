import { useEffect, useState } from 'react';
import { itemOf, assetsOf, lighten } from './util.js';
import { onSnapshot, requestSnapshot, snapshotOf } from './studio.js';

/** A still of a rider or vehicle model. While it is being drawn, a soft coloured blob holds the place. */
export function Snap3D({ id, size }: { id: string; size: number }) {
  const [url, setUrl] = useState<string | null>(() => snapshotOf(id));
  useEffect(() => {
    let alive = true;
    setUrl(snapshotOf(id));
    if (!snapshotOf(id)) void requestSnapshot(id).then((u) => alive && u && setUrl(u));
    const off = onSnapshot(() => alive && setUrl((cur) => cur ?? snapshotOf(id)));
    return () => {
      alive = false;
      off();
    };
  }, [id]);
  const it = itemOf(id);
  const c = ((assetsOf(it).colors as string[] | undefined) ?? ['#B0BEC5'])[0]!;
  if (!url) {
    return (
      <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={it?.name.en} className="snap-wait">
        <ellipse cx={50} cy={82} rx={26} ry={6} fill="#181C1B" opacity={0.12} />
        <circle cx={50} cy={50} r={26} fill={lighten(c, 0.55)} />
      </svg>
    );
  }
  return <img src={url} width={size} height={size} alt={it?.name.en ?? ''} draggable={false} style={{ display: 'block', objectFit: 'contain' }} />;
}
