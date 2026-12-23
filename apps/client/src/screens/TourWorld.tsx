import { TRACK_INDEX, WORLDS } from '@inkwheel/catalog';
import type { TourResponse } from '@inkwheel/proto';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtRaceMs, itemName } from '../i18n/index.js';
import { useApi, refresh } from '../net/hooks.js';
import { post } from '../net/api.js';
import { refreshMe } from '../app/boot.js';
import { Bar, Button, Icon, Screen, Skeleton } from '../ui/components.js';
import { showReward } from '../modals/reward.js';
import { playTour } from './play.js';

/** One world (Stitch 04): five tracks with stars and best times, and the world chest. */
export default function TourWorld({ params }: { params: Record<string, string> }) {
  const { t } = useTranslation();
  const id = Number(params.worldId);
  const w = WORLDS.find((x) => x.id === id);
  const q = useApi<TourResponse & { unlocked: number[] }>('/v1/tour');
  const [busy, setBusy] = useState<string | null>(null);
  if (!w) return <Screen title="?">{null}</Screen>;
  const tracks = TRACK_INDEX.filter((x) => x.worldId === id).sort((a, b) => a.index - b.index);
  const stars = q.data?.stars ?? {};
  const ch = q.data?.worldChests[id];
  const next = ch && ch.claimed < ch.thresholds.length ? ch.thresholds[ch.claimed]! : null;
  // Every track of an unlocked world is open (the race server checks the world, not the order).
  const isOpen = (_i: number) => true;
  const claim = async () => {
    setBusy('chest');
    try {
      const r = await post<{ chest: { coins: number; items: string[] } }>(`/v1/tour/chests/${id}/claim`, {}, true);
      showReward(t('tour.chest', 'World chest'), { coins: r.chest.coins, items: r.chest.items });
      refresh('/v1/tour', '/v1/inventory');
      await refreshMe();
    } finally {
      setBusy(null);
    }
  };
  return (
    <Screen title={itemName(w.name)}>
      <div className="label muted">{t('tour.worldOf', { n: id, defaultValue: 'World {{n}} of 12' })} · {itemName(w.teaches)}</div>
      {ch && (
        <div className="card pad col">
          <div className="row between">
            <span className="row title"><Icon name="star" fill style={{ color: 'var(--c-coin)' }} /> {ch.stars} / {tracks.length * 3}</span>
            {next !== null ? <span className="label">{t('tour.chestAt', { n: next, defaultValue: 'World chest at {{n}} stars' })}</span> : <span className="label">{t('tour.allChests', 'All chests opened')}</span>}
          </div>
          {next !== null && <Bar value={ch.stars} max={next} tone="accent" />}
          {next !== null && (ch.stars >= next ? <Button variant="primary" icon="redeem" loading={busy === 'chest'} onClick={() => void claim()}>{t('tour.open', 'Open chest')}</Button> : <span className="label muted">{t('tour.moreStars', { n: next - ch.stars, defaultValue: '{{n}} more stars' })}</span>)}
        </div>
      )}
      {q.isLoading && <Skeleton kind="card" n={5} />}
      <div className="list">
        {tracks.map((tr, i) => {
          const s = stars[tr.id];
          const open = isOpen(i);
          return (
            <div key={tr.id} className="li">
              <span className="display" style={{ width: 24 }}>{tr.index}</span>
              <span className="col tight grow">
                <span className="title">{itemName(tr.name)}{tr.index === 5 && <span className="chip" style={{ marginLeft: 6 }}>{t('tour.finale', 'Finale')}</span>}</span>
                <span className="label muted">{t('tour.target', 'Target')} {fmtRaceMs(tr.targetMs)}{s?.bestMs ? ` · ${t('tour.best', 'Best')} ${fmtRaceMs(s.bestMs)}` : ''}</span>
              </span>
              <span className="row" aria-label={t('results.stars', { n: s?.stars ?? 0, defaultValue: '{{n}} stars' })}>
                {[1, 2, 3].map((k) => <Icon key={k} name="star" fill={k <= (s?.stars ?? 0)} style={{ fontSize: 18, color: k <= (s?.stars ?? 0) ? 'var(--c-coin)' : 'var(--c-surface-top)' }} />)}
              </span>
              <Button size="s" variant={open ? 'secondary' : 'default'} disabled={!open} reason={t('tour.lockedTrack', 'Get a star on the track before')} loading={busy === tr.id} onClick={async () => {
                setBusy(tr.id);
                await playTour(tr.id, 3);
                setBusy(null);
              }}>
                {open ? t('tour.race', 'Race') : <Icon name="lock" />}
              </Button>
            </div>
          );
        })}
      </div>
    </Screen>
  );
}
