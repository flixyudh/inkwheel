import { ITEMS_BY_ID } from '@inkwheel/catalog';
import type { LeagueState, MissionsResponse, PassResponse } from '@inkwheel/proto';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDate, fmtNum, fmtTime, itemName } from '../i18n/index.js';
import { useApi } from '../net/hooks.js';
import { useNav } from '../stores/nav.js';
import { useDevice, useSession } from '../stores/session.js';
import { showMenu } from '../game/scenes.js';
import { Bar, Button, Icon } from '../ui/components.js';
import { BottomNav, TopBar } from '../ui/shell.js';
import { playTour, quickPlay, rejoinActive } from './play.js';
import { openDeletionPending } from '../modals/dialogs.js';
import { maybePrivacyPrompt, maybePushPrompt } from '../popups/triggers.js';

type QuickMode = 'quick' | 'ranked' | 'tour';

/** Home (Stitch 01): the rider on the turntable, missions, the pass and Race Now. */
export default function Home() {
  const { t, i18n } = useTranslation();
  const me = useSession((s) => s.me)!;
  const boot = useSession((s) => s.boot);
  const push = useNav((s) => s.push);
  const lastMode = useDevice((s) => s.lastMode);
  const [mode, setMode] = useState<QuickMode>(lastMode === 'ranked' || lastMode === 'tour' ? lastMode : 'quick');
  const [busy, setBusy] = useState(false);
  const missions = useApi<MissionsResponse>('/v1/missions');
  const pass = useApi<PassResponse>('/v1/pass');
  const league = useApi<LeagueState>('/v1/leagues/me');
  const inv = useApi<{ items: { itemId: string }[] }>('/v1/inventory');

  useEffect(() => {
    showMenu(me.loadout);
  }, [me.loadout]);
  useEffect(() => {
    maybePrivacyPrompt();
    maybePushPrompt();
  }, [me.tutorialDone]);

  const ink = me.loadout.ink ? ITEMS_BY_ID.get(me.loadout.ink) : undefined;
  const rider = me.loadout.rider ? ITEMS_BY_ID.get(me.loadout.rider) : undefined;
  const vehicle = me.loadout.vehicle ? ITEMS_BY_ID.get(me.loadout.vehicle) : undefined;
  const daily = missions.data?.daily ?? [];
  const done = daily.filter((m) => m.progress >= m.target).length;
  const nextMission = daily.find((m) => m.progress < m.target) ?? daily[0];
  const rankedLocked = league.data && !league.data.unlocked;

  const go = async () => {
    setBusy(true);
    try {
      // The first race is the tutorial: Meadow Run track 1 with hints.
      if (!me.tutorialDone) await playTour('w01t1', 1);
      else if (mode === 'tour') push('/tour');
      else await quickPlay(mode);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="home">
      <TopBar />
      {boot?.banner && (
        <div className="banner bad" role="status" style={{ margin: '0 12px' }}>
          <Icon name="info" />
          {boot.banner[i18n.language] ?? boot.banner.en}
        </div>
      )}
      {boot?.activeRace && (
        <div className="banner info" style={{ margin: '0 12px' }}>
          <Icon name="sports_score" />
          <span className="grow">{t('home.activeRace', 'Your race is still running.')}</span>
          <Button size="s" variant="primary" onClick={() => void rejoinActive()}>{t('home.rejoin', 'Rejoin')}</Button>
        </div>
      )}
      {me.deletionScheduledAt && (
        <button className="banner bad" style={{ margin: '0 12px' }} onClick={() => openDeletionPending(me.deletionScheduledAt!)}>
          <Icon name="delete" />
          {t('home.deletion', { date: fmtDate(me.deletionScheduledAt), defaultValue: 'Account deletion on {{date}}. Tap to cancel.' })}
        </button>
      )}
      {boot?.maintenance && !boot.maintenance.active && boot.maintenance.startsAt && (
        <div className="banner" style={{ margin: '0 12px' }}>
          <Icon name="construction" />
          {t('home.maintenanceSoon', { time: fmtTime(boot.maintenance.startsAt), defaultValue: 'Update at {{time}}. Races already running will finish.' })}
        </div>
      )}
      {me.consentStatus === 'pending' && (
        <button className="banner info" style={{ margin: '0 12px' }} onClick={() => push('/age')}>
          <Icon name="family_restroom" />
          {t('home.consentPending', 'Waiting for a parent to say yes. Some features are off until then.')}
        </button>
      )}
      <div className="stage">
        <div className="card loadout-card">
          <div className="row">
            <Icon name="brush" style={{ color: (ink?.assets as { color?: string })?.color ?? 'var(--c-ink)' }} />
            <span className="title">{itemName(ink?.name) || t('home.defaultInk', 'Basic ink')}</span>
          </div>
          {league.data && !league.data.placement && league.data.unlocked && <span className="chip">{t(`league.${league.data.league}`, league.data.league)} {['I', 'II', 'III'][league.data.division - 1] ?? ''}</span>}
          <div className="label muted">{[itemName(rider?.name), itemName(vehicle?.name)].filter(Boolean).join(' · ')}</div>
          {inv.data && <div className="label muted">{t('home.unlocked', { n: inv.data.items.length, total: ITEMS_BY_ID.size, defaultValue: 'All-cosmetic loadout · {{n}}/{{total}} unlocked' })}</div>}
          <Button size="s" icon="checkroom" onClick={() => push('/locker')} style={{ marginTop: 8 }}>{t('nav.locker', 'Locker')}</Button>
        </div>
      </div>
      <section className="panel">
        <div className="two">
          <button className="card mini" onClick={() => push('/missions')}>
            <div className="row between">
              <span className="title">{t('nav.missions', 'Missions')}</span>
              <span className="chip">{done}/{daily.length || 3}</span>
            </div>
            <span className="label muted">{nextMission ? itemName(nextMission.text) : t('common.loading', 'Loading…')}</span>
          </button>
          <button className="card mini" onClick={() => push('/pass')}>
            <div className="row between">
              <span className="title">{t('nav.pass', 'Season Pass')}</span>
              {pass.data && <span className="chip">T{pass.data.tier}</span>}
            </div>
            {pass.data && <Bar value={pass.data.xpIntoTier} max={pass.data.xpPerTier} tone="accent" label={t('nav.pass', 'Season Pass')} />}
            {pass.data && <span className="label muted">{fmtNum(pass.data.xpIntoTier)} / {fmtNum(pass.data.xpPerTier)} {t('pass.xp', 'Pass XP')}</span>}
          </button>
        </div>
        <div className="mode-seg" role="group" aria-label={t('home.mode', 'Mode')}>
          {(['quick', 'ranked', 'tour'] as const).map((m) => (
            <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)} disabled={m === 'ranked' && !!rankedLocked} title={m === 'ranked' && rankedLocked ? t('home.rankedLocked', 'Ranked opens at level 8') : undefined}>
              {m === 'ranked' && rankedLocked && <Icon name="lock" style={{ fontSize: 16 }} />} {t(`mode.${m}`, m[0]!.toUpperCase() + m.slice(1))}
            </button>
          ))}
          <button aria-label={t('home.moreModes', 'More modes')} onClick={() => push('/play')} style={{ flex: '0 0 48px' }}>
            <Icon name="more_horiz" />
          </button>
        </div>
        <p className="label muted center">{t(`home.modeHint.${mode}`, mode === 'quick' ? '8 racers, bots fill empty seats' : mode === 'ranked' ? 'Win LP and climb the leagues' : '60 tracks across 12 worlds')}</p>
        <Button variant="primary" size="xl" icon="play_arrow" block loading={busy} onClick={() => void go()}>
          {me.tutorialDone ? t('home.raceNow', 'Race Now') : t('home.firstRace', 'Start your first race')}
        </Button>
      </section>
      <BottomNav />
    </div>
  );
}
