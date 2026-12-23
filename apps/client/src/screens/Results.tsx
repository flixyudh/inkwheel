import { TRACK_INDEX, WORLDS } from '@inkwheel/catalog';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtNum, fmtRaceMs, itemName } from '../i18n/index.js';
import { useRace } from '../stores/race.js';
import { useSession } from '../stores/session.js';
import { usePopups } from '../stores/popups.js';
import { useNav } from '../stores/nav.js';
import { useUi } from '../stores/ui.js';
import { patch } from '../net/api.js';
import { adsPossible, showRewarded } from '../net/ads.js';
import { refreshMe } from '../app/boot.js';
import { Button, Confetti, Icon } from '../ui/components.js';
import { RoomChat } from '../hud/RoomChat.js';
import { openBlock, openReport } from '../modals/dialogs.js';
import { leaveRoom, raceAgain } from './play.js';

/** Results (Stitch 03): place, time, rewards, standings, and Race Again. */
export default function Results() {
  const { t } = useTranslation();
  const r = useRace((s) => s.results);
  const room = useRace((s) => s.room);
  const me = useSession((s) => s.me)!;
  const [busy, setBusy] = useState(false);
  const [doubled, setDoubled] = useState(false);

  // Level-up and league changes are pop-ups; the first race marks the tutorial done.
  useEffect(() => {
    if (!r?.me) return;
    const p = usePopups.getState();
    if (r.me.levelUp) p.push({ id: `level:${r.raceId}`, kind: 'level_up', priority: 1, payload: r.me.levelUp });
    if (r.me.levelUp) {
      // Features that open at the new level (GDD, Progression): Ranked at 8, clans at 10, new worlds.
      const { from, to } = r.me.levelUp;
      const opens = (lvl: number) => from < lvl && to >= lvl;
      if (opens(8)) p.push({ id: 'feature:ranked', kind: 'feature', priority: 2, payload: { feature: 'ranked', route: '/leagues' } });
      if (opens(10)) p.push({ id: 'feature:clans', kind: 'feature', priority: 2, payload: { feature: 'clans', route: '/clan' } });
      for (const w of WORLDS) if (w.unlockLevel > 1 && opens(w.unlockLevel)) p.push({ id: `feature:world${w.id}`, kind: 'feature', priority: 2, payload: { feature: 'world', route: `/tour/${w.id}`, world: itemName(w.name) } });
    }
    if (r.me.league && (r.me.league.promoted || r.me.league.demoted)) p.push({ id: `league:${r.raceId}`, kind: 'league_change', priority: 1, payload: r.me.league });
    if (!me.tutorialDone) void patch('/v1/me/settings', { tutorialDone: true }).then(() => refreshMe());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r?.raceId]);

  if (!r) {
    return (
      <div className="screen">
        <div className="system center col">
          <div className="spinner" />
          <p className="body">{t('results.waiting', 'Waiting for the results…')}</p>
          <Button onClick={() => void leaveRoom()}>{t('nav.home', 'Home')}</Button>
        </div>
      </div>
    );
  }
  const track = TRACK_INDEX.find((x) => x.id === r.trackId);
  const world = track ? WORLDS.find((w) => w.id === track.worldId) : undefined;
  const mine = r.me ? r.entries.find((e) => e.slot === r.me!.slot) : undefined;
  const winner = r.entries.find((e) => e.place === 1);
  const rw = r.me?.rewards;
  const stars = rw?.stars ?? null;

  const double = async () => {
    setBusy(true);
    try {
      const res = await showRewarded<{ coins: number }>('double_race_coins', r.raceId);
      if (res) {
        setDoubled(true);
        await refreshMe();
        useUi.getState().toast({ text: t('results.doubled', { n: fmtNum(res.coins), defaultValue: '+{{n}} coins' }), kind: 'success' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen">
      {mine && mine.place <= 3 && !r.me?.leftRace && <Confetti />}
      <div className="screen-inner">
        <div className="screen-body">
          <div className="label muted center">{world && track ? `${itemName(world.name)} · ${itemName(track.name)}` : ''}</div>
          {mine && (
            <div className="center col">
              <h1 className="display" style={{ fontSize: 40 }}>{r.me?.leftRace ? t('results.left', 'You left the race') : t(`results.place${Math.min(mine.place, 4)}`, { n: mine.place, defaultValue: mine.place === 1 ? '1st Place!' : mine.place === 2 ? '2nd Place!' : mine.place === 3 ? '3rd Place!' : '{{n}}th Place' })}</h1>
              {rw?.lp !== null && rw?.lp !== undefined && <span className={`pill ${rw.lp >= 0 ? 'primary' : 'accent'}`}>{rw.lp >= 0 ? '+' : ''}{rw.lp} LP</span>}
              <span className="headline mono">{fmtRaceMs(mine.finishMs)}</span>
              {r.me?.bestTime && <span className="chip">{t('results.best', 'New best time!')}</span>}
              {stars !== null && (
                <span className="row" aria-label={t('results.stars', { n: stars, defaultValue: '{{n}} stars' })}>
                  {[1, 2, 3].map((i) => <Icon key={i} name="star" fill={i <= stars} style={{ fontSize: 36, color: i <= stars ? 'var(--c-coin)' : 'var(--c-surface-top)' }} />)}
                </span>
              )}
              {r.me?.away && <p className="label muted">{t('results.away', 'A bot drove for part of this race.')}</p>}
            </div>
          )}
          {rw && (
            <div className="grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
              <Reward icon="monetization_on" color="var(--c-coin)" value={rw.coins * (doubled ? 2 : 1)} label={t('common.coins', 'Coins')} />
              <Reward icon="bolt" color="var(--c-primary)" value={rw.xp} label={t('results.xp', 'Player XP')} />
              <Reward icon="workspace_premium" color="var(--c-accent)" value={rw.passXp} label={t('pass.xp', 'Pass XP')} />
              {rw.tickets > 0 && <Reward icon="confirmation_number" color="var(--c-accent)" value={rw.tickets} label={t('common.tickets', 'Tickets')} />}
              {rw.clanPoints > 0 && <Reward icon="shield" color="var(--c-primary)" value={rw.clanPoints} label={t('results.clanPoints', 'Clan points')} />}
            </div>
          )}
          {!!r.me?.missionsProgressed.length && (
            <div className="card pad col">
              <span className="title">{t('nav.missions', 'Missions')}</span>
              {r.me.missionsProgressed.map((m) => (
                <div key={m.id} className="row between label">
                  <span className="row" style={{ gap: 6 }}>{m.completed ? <Icon name="check_circle" fill style={{ color: 'var(--c-good)', fontSize: 18 }} /> : null}{m.text ? itemName(m.text) : t('nav.missions', 'Missions')}</span>
                  <span className="mono">{m.progress}/{m.target}</span>
                </div>
              ))}
              <Button size="s" onClick={() => useNav.getState().push('/missions')}>{t('results.claim', 'Claim rewards')}</Button>
            </div>
          )}
          <div className="card">
            <div className="card-head">
              <span className="title">{t('results.standings', 'Standings')}</span>
              <span className="label muted">{t('results.racers', { n: r.entries.length, defaultValue: '{{n}} racers' })}</span>
            </div>
            <div className="list" style={{ border: 0, borderRadius: 0 }}>
              {[...r.entries].sort((a, b) => a.place - b.place).map((e) => (
                <div key={e.slot} className="li" style={e.slot === r.me?.slot ? { background: 'var(--c-surface-low)' } : undefined}>
                  <span className="display" style={{ width: 24 }}>{e.place}</span>
                  <span className="grow row">
                    <b>{e.name}</b>
                    {e.slot === r.me?.slot && <span className="label muted">({t('results.you', 'You')})</span>}
                    {e.isBot && <span className="chip ai-tag">{t('room.ai', 'AI')}</span>}
                    {e.leftRace && <span className="chip">{t('results.leftTag', 'Left')}</span>}
                  </span>
                  <span className="mono label">{e.place === 1 || !winner?.finishMs || !e.finishMs ? fmtRaceMs(e.finishMs) : `+${((e.finishMs - winner.finishMs) / 1000).toFixed(2)}s`}</span>
                  {e.lpDelta !== null && <span className="label">{e.lpDelta >= 0 ? '+' : ''}{e.lpDelta}</span>}
                  {!e.isBot && e.playerId && e.playerId !== me.id && (
                    <span className="row">
                      <button className="btn ghost s icon-only" aria-label={t('profile.view', 'View profile')} onClick={() => useNav.getState().push(`/player/${e.playerId}`)}><Icon name="person" /></button>
                      <button className="btn ghost s icon-only" aria-label={t('report.title', 'Report')} onClick={() => openReport({ type: 'race', id: r.raceId, name: e.name, context: { raceId: r.raceId } })}><Icon name="flag" /></button>
                      <button className="btn ghost s icon-only" aria-label={t('block.short', 'Block')} onClick={() => openBlock(e.playerId!, e.name)}><Icon name="block" /></button>
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
          {room && <RoomChat />}
          {r.mode === 'tour' && track && <p className="label muted center">{t('results.target', 'Target')} {fmtRaceMs(track.targetMs)}</p>}
        </div>
        <div className="actions" style={{ padding: '12px 16px calc(12px + var(--safe-bottom))' }}>
          <Button icon="home" aria-label={t('nav.home', 'Home')} onClick={() => void leaveRoom()} />
          {r.me?.doubleCoinsAvailable && !doubled && adsPossible() && !me.noAds && (
            <Button icon="play_circle" loading={busy} onClick={() => void double()}>{t('results.double', '2x Coins')}</Button>
          )}
          <Button variant="primary" size="l" className="grow" onClick={() => void raceAgain()}>{t('results.again', 'Race Again')}</Button>
        </div>
      </div>
    </div>
  );
}

function Reward({ icon, color, value, label }: { icon: string; color: string; value: number; label: string }) {
  return (
    <div className="card flat pad center col" style={{ gap: 2 }}>
      <Icon name={icon} fill style={{ color, fontSize: 28 }} />
      <span className="headline mono">+{fmtNum(value)}</span>
      <span className="label muted">{label}</span>
    </div>
  );
}
