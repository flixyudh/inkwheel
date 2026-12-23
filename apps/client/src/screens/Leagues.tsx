import type { LeaderboardEntry, LeagueState } from '@inkwheel/proto';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtNum } from '../i18n/index.js';
import { useApi } from '../net/hooks.js';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { Bar, Button, Icon, Screen, Skeleton, Tabs } from '../ui/components.js';
import { quickPlay } from './play.js';

const ROMAN = ['I', 'II', 'III'];
const COLORS: Record<string, string> = { bronze: '#B07A4A', silver: '#9AA5AE', gold: '#F59E0B', platinum: '#4FB3BF', diamond: '#0284C7', master: '#A855F7', legend: '#FC5929' };

/** Leagues (Stitch 10): your league, LP to the next division, season rewards and the leaderboard. */
export default function Leagues() {
  const { t } = useTranslation();
  const me = useSession((s) => s.me)!;
  const [scope, setScope] = useState<'region' | 'friends'>('region');
  const s = useApi<LeagueState>('/v1/leagues/me');
  const lb = useApi<{ items: (LeaderboardEntry & { league: string; division: number })[] }>(`/v1/leagues/leaderboard?scope=${scope}`);
  const l = s.data;
  return (
    <Screen title={t('nav.leagues', 'Leagues')}>
      {!l ? (
        <Skeleton kind="card" n={2} />
      ) : !l.unlocked ? (
        <div className="card pad">{t('home.rankedLocked', 'Ranked opens at level 8')}</div>
      ) : (
        <div className="card pad col center">
          <Icon name="emoji_events" fill style={{ fontSize: 64, color: COLORS[l.league] }} />
          <span className="headline">{l.placement ? t('league.placement', 'Placement races') : `${t(`league.${l.league}`, l.league)} ${l.league === 'legend' || l.league === 'master' ? '' : ROMAN[l.division - 1] ?? ''}`}</span>
          {l.placement ? (
            <span className="label">{t('league.placementLeft', { n: Math.max(0, 5 - l.races), defaultValue: '{{n}} placement races left' })}</span>
          ) : (
            <>
              <Bar value={l.lp} max={100} tone="accent" label="LP" />
              <span className="label">{fmtNum(l.lp)} / 100 LP</span>
            </>
          )}
          {l.protectRaces > 0 && <span className="chip">{t('league.protected', { n: l.protectRaces, defaultValue: 'Demotion shield: {{n}} races' })}</span>}
          <span className="label muted">{t('league.peak', 'Season peak')}: {t(`league.${l.peak}`, l.peak)} · {t('league.reward', { gems: l.rewards[l.peak] ?? 0, defaultValue: '{{gems}} gems + league ink at season end' })}</span>
        </div>
      )}
      <Tabs tabs={[{ id: 'region', label: t('league.region', 'My region') }, { id: 'friends', label: t('league.friends', 'Friends') }]} value={scope} onChange={setScope} />
      <div className="list">
        {(lb.data?.items ?? []).map((e) => (
          <button key={e.playerId} className="li click" onClick={() => useNav.getState().push(`/player/${e.playerId}`)} style={e.playerId === me.id ? { background: 'var(--c-surface-low)' } : undefined}>
            <span className="display" style={{ width: 36 }}>{e.rank}</span>
            <span className="grow" style={{ textAlign: 'left' }}><b>{e.name}</b>{e.clanTag ? ` [${e.clanTag}]` : ''}</span>
            <span className="label" style={{ color: COLORS[e.league] }}>{t(`league.${e.league}`, e.league)}</span>
            <span className="mono label">{fmtNum(e.value)} LP</span>
          </button>
        ))}
        {lb.data && !lb.data.items.length && <div className="li label muted">{t('league.empty', 'No one here yet this season.')}</div>}
      </div>
      {l?.unlocked && <Button variant="primary" size="l" block onClick={() => void quickPlay('ranked')}>{t('league.play', 'Play Ranked')}</Button>}
    </Screen>
  );
}
