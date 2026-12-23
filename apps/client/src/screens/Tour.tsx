import { TRACK_INDEX, WORLDS } from '@inkwheel/catalog';
import type { TourResponse } from '@inkwheel/proto';
import { useTranslation } from 'react-i18next';
import { itemName } from '../i18n/index.js';
import { useApi } from '../net/hooks.js';
import { useNav } from '../stores/nav.js';
import { Bar, ErrorInline, Icon, Skeleton } from '../ui/components.js';
import { BottomNav, TopBar } from '../ui/shell.js';

/** World Tour map: 12 worlds, stars per world and the world chests. */
export default function Tour() {
  const { t } = useTranslation();
  const push = useNav((s) => s.push);
  const q = useApi<TourResponse & { unlocked: number[] }>('/v1/tour');
  return (
    <div className="home tabpage tourpage">
      <TopBar />
      <div className="screen-body">
        <h1 className="headline">{t('tour.title', 'World Tour')}</h1>
        {q.isLoading && <Skeleton kind="card" n={4} />}
        {q.isError && <ErrorInline message={t('errors.load', 'Could not load. Check your connection.')} onRetry={() => void q.refetch()} />}
        {q.data &&
          WORLDS.map((w) => {
            const open = q.data.unlocked.includes(w.id);
            const max = TRACK_INDEX.filter((x) => x.worldId === w.id).length * 3;
            const ch = q.data.worldChests[w.id];
            const next = ch && ch.claimed < ch.thresholds.length ? ch.thresholds[ch.claimed]! : null;
            return (
              <button key={w.id} className="card pad row" style={{ textAlign: 'left', cursor: open ? 'pointer' : 'default', background: open ? `linear-gradient(135deg, ${w.sky[1]}, ${w.sky[0]})` : undefined, opacity: open ? 1 : 0.7 }} disabled={!open} onClick={() => push(`/tour/${w.id}`)}>
                <span className="display" style={{ fontSize: 28, width: 40, color: w.accent }}>{w.id}</span>
                <span className="col tight grow">
                  <span className="title">{itemName(w.name)}</span>
                  {open ? (
                    <>
                      <span className="row label"><Icon name="star" fill style={{ color: 'var(--c-coin)', fontSize: 16 }} /> {ch?.stars ?? 0} / {max}{next !== null && ch && ch.stars >= next && <span className="chip" style={{ background: 'var(--c-accent)', color: '#fff' }}>{t('tour.chestReady', 'Chest ready')}</span>}</span>
                      <Bar value={ch?.stars ?? 0} max={max} label={t('tour.stars', 'Stars')} />
                    </>
                  ) : (
                    <span className="label muted">{t('tour.unlocksAt', { n: w.unlockLevel, defaultValue: 'Unlocks at level {{n}}' })} · {itemName(w.teaches)}</span>
                  )}
                </span>
                <Icon name={open ? 'chevron_right' : 'lock'} />
              </button>
            );
          })}
      </div>
      <BottomNav />
    </div>
  );
}
