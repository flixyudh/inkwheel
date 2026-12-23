import { TRACK_INDEX, WORLDS, type TrackIndexEntry } from '@inkwheel/catalog';
import type { SeatView } from '@inkwheel/proto';
import { BOT_TIERS } from '@inkwheel/sim/light';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtRaceMs, itemName } from '../i18n/index.js';
import { useRace } from '../stores/race.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { post } from '../net/api.js';
import { useApi } from '../net/hooks.js';
import { Avatar, Button, Icon, Switch } from '../ui/components.js';
import { RoomChat } from '../hud/RoomChat.js';
import { leaveRoom, sendRoom } from './play.js';
import type { FriendsResponse } from '@inkwheel/proto';
import { openReport } from '../modals/dialogs.js';

/** Room fill (Stitch 06) and the Friends room lobby with host controls. */
export default function Room() {
  const { t } = useTranslation();
  const view = useRace((s) => s.view);
  const mySeat = useRace((s) => s.mySeat);
  const kicked = useRace((s) => s.kicked);
  const closed = useRace((s) => s.closed);
  const me = useSession((s) => s.me)!;
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (kicked || closed) {
      useUi.getState().toast({ text: kicked ? t('room.kicked', 'The host removed you from the room.') : t('room.closed', 'The room closed.') });
      void leaveRoom();
    }
  }, [kicked, closed, t]);

  if (!view) {
    return (
      <div className="screen">
        <div className="system center col">
          <div className="spinner" />
          <p className="body">{t('room.joining', 'Joining the room…')}</p>
          <Button onClick={() => void leaveRoom()}>{t('room.leave', 'Leave')}</Button>
        </div>
      </div>
    );
  }
  const friends = view.mode === 'friends';
  const isHost = view.hostId === me.id;
  // Quick, Ranked and Event rooms wait in a lobby until their first player presses Play.
  const waiting = !friends && view.phase === 'lobby';
  const track = view.trackId ? TRACK_INDEX.find((x) => x.id === view.trackId) : undefined;
  const world = track ? WORLDS.find((w) => w.id === track.worldId) : undefined;
  const fillLeft = view.fillEndsAt ? Math.max(0, Math.ceil((view.fillEndsAt - (Date.now() + (view.serverTime - Date.now()))) / 1000)) : null;
  const seats: (SeatView | null)[] = Array.from({ length: 8 }, (_, i) => view.seats.find((s) => s.slot === i) ?? null);
  const ready = view.seats.filter((s) => s.ready || s.isBot).length;
  const mine = view.seats.find((s) => s.slot === mySeat);

  return (
    <div className="screen over-canvas">
      <div className="screen-inner">
        <div className="screen-head">
          <div className="col tight grow">
            <span className="label muted">{t(`mode.${view.mode}`, view.mode)}{view.code ? ` · ${t('room.code', 'Code')} ${view.code}` : ''}</span>
            <h1>{friends ? t('room.lobby', 'Friends Room') : waiting ? t('room.ready2', 'Ready to race?') : t('room.finding', 'Finding racers')}</h1>
          </div>
          {fillLeft !== null && !friends && !waiting && <span className="pill mono">00:{String(fillLeft).padStart(2, '0')}</span>}
        </div>
        <div className="screen-body">
          <div className="card pad">
            {track && world ? (
              <>
                <div className="label muted">{t('room.world', { n: world.id, defaultValue: 'World {{n}}' })} · {t('room.target', 'Target')} {fmtRaceMs(track.targetMs)}</div>
                <div className="title">{itemName(world.name)} · {itemName(track.name)}</div>
                <div className="label muted">{itemName(world.teaches)}</div>
                {view.weather && <span className="chip">{t(`weather.${view.weather.id}`, view.weather.id)}{view.weather.physics?.windFx || view.weather.physics?.gustFx ? ` · ${view.weather.windDir > 0 ? t('weather.tailwind', 'Tailwind') : t('weather.headwind', 'Headwind')}` : ''}</span>}
                {view.twist && <span className="chip">{view.twist.gravityScale ? t('modes.lowGravity', 'Low gravity') : view.twist.theme === 'night' ? t('modes.night', 'Night') : t(`surface.${view.twist.surface}`, view.twist.surface ?? '')}</span>}
              </>
            ) : (
              <div className="label muted">{friends ? t('room.pickTrack', 'The host picks the track.') : t('room.trackSoon', 'The track is picked when the room locks.')}</div>
            )}
          </div>
          {friends && view.code && <InviteBar code={view.code} />}
          {friends && isHost && <HostControls track={track} />}
          {waiting && isHost && view.mode === 'quick' && (
            <div className="card pad col">
              <label className="row between">
                <span className="col tight"><span>{t('room.botNow', 'Race against bots right away')}</span><span className="label muted">{t('room.botNowHint', 'Off: Play looks for other players first, and bots fill any empty seats.')}</span></span>
                <Switch checked={view.botFill} onChange={(v) => sendRoom('room.host.botFill', { on: v })} label={t('room.botNow', 'Race against bots right away')} />
              </label>
            </div>
          )}
          {waiting && !isHost && <div className="card pad"><span className="label muted">{t('room.waitHost', 'Waiting for the party leader to press Play.')}</span></div>}
          <div className="row between">
            <span className="title">{t('room.grid', 'Grid')}</span>
            <span className="label muted">{t('room.ready', { n: ready, defaultValue: '{{n}} / 8 ready' })}</span>
          </div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
            {seats.map((s, i) => (
              <SeatCard key={i} seat={s} you={s?.slot === mySeat} canKick={friends && isHost && !!s && !s.isBot && s.playerId !== me.id} fillLeft={fillLeft} botFill={view.botFill} />
            ))}
          </div>
          <RoomChat />
          <div className="actions">
            <Button onClick={() => void leaveRoom()} icon="logout">{t('room.leave', 'Leave')}</Button>
            {friends && !mine?.ready && <Button variant="secondary" onClick={() => sendRoom('room.ready')}>{t('room.imReady', 'Ready')}</Button>}
            {waiting && isHost && <Button variant="primary" icon="play_arrow" onClick={() => sendRoom('room.play')}>{t('room.play', 'Play')}</Button>}
            {friends && isHost && <Button variant="primary" disabled={!view.trackId} reason={t('room.pickTrack', 'The host picks the track.')} onClick={() => sendRoom('room.host.start')}>{t('room.start', 'Start race')}</Button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function SeatCard({ seat, you, canKick, fillLeft, botFill }: { seat: SeatView | null; you: boolean; canKick: boolean; fillLeft: number | null; botFill: boolean }) {
  const { t } = useTranslation();
  if (!seat) {
    return (
      <div className="card flat pad row" style={{ opacity: 0.6 }}>
        <Icon name="hourglass_empty" />
        <span className="label muted">{botFill && fillLeft !== null ? t('room.botIn', { n: fillLeft, defaultValue: 'Bot fills in {{n}} s' }) : t('room.open', 'Open seat')}</span>
      </div>
    );
  }
  return (
    <div className="card flat pad row" style={you ? { outline: '3px solid var(--c-accent)' } : undefined}>
      <Avatar name={seat.name} level={seat.isBot ? undefined : seat.level} size={36} />
      <span className="col tight grow" style={{ minWidth: 0 }}>
        <span className="row">
          <b className="ellipsis">{seat.name}</b>
          {you && <span className="chip">{t('room.you', 'YOU')}</span>}
          {seat.isBot && <span className="chip ai-tag">{t('room.ai', 'AI')}</span>}
          {seat.ready && !seat.isBot && <Icon name="check_circle" fill style={{ color: 'var(--c-good)', fontSize: 18 }} />}
        </span>
        <span className="label muted">{seat.clanTag ? `[${seat.clanTag}] ` : ''}{seat.league ? t(`league.${seat.league.league}`, seat.league.league) : seat.isBot ? '' : t('common.lvl', { n: seat.level, defaultValue: 'LVL {{n}}' })}</span>
      </span>
      {canKick && <Button size="s" variant="ghost" icon="person_remove" aria-label={t('room.kick', 'Remove')} onClick={() => sendRoom('room.host.kick', { playerId: seat.playerId })} />}
      {!you && !seat.isBot && !canKick && seat.playerId && <Button size="s" variant="ghost" icon="flag" aria-label={t('report.title', 'Report')} onClick={() => openReport({ type: 'player', id: seat.playerId!, name: seat.name })} />}
    </div>
  );
}

function InviteBar({ code }: { code: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const friends = useApi<FriendsResponse>(open ? '/v1/friends' : null);
  const share = async () => {
    const text = t('room.shareText', { code, defaultValue: 'Race me on Inkwheel! Room code {{code}}' });
    const url = `${location.origin}/?room=${code}`;
    if (navigator.share) await navigator.share({ text, url }).catch(() => undefined);
    else {
      await navigator.clipboard?.writeText(`${text} ${url}`).catch(() => undefined);
      useUi.getState().toast({ text: t('room.copied', 'Copied') });
    }
  };
  return (
    <div className="card pad col">
      <div className="row between">
        <span className="display mono" style={{ fontSize: 28, letterSpacing: 4 }}>{code}</span>
        <div className="row">
          <Button size="s" icon="share" onClick={() => void share()}>{t('room.share', 'Share')}</Button>
          <Button size="s" icon="person_add" onClick={() => setOpen(!open)}>{t('room.invite', 'Invite')}</Button>
        </div>
      </div>
      {open && (
        <div className="list">
          {(friends.data?.friends ?? []).filter((f) => f.presence.state !== 'offline').map((f) => (
            <div key={f.id} className="li">
              <Avatar name={f.displayName} level={f.level} size={32} />
              <span className="grow">{f.displayName}</span>
              <Button size="s" onClick={() => void post('/v1/rooms/invite', { playerId: f.id, roomCode: code }).then(() => useUi.getState().toast({ text: t('room.invited', 'Invite sent') }))}>{t('room.invite', 'Invite')}</Button>
            </div>
          ))}
          {friends.data && !friends.data.friends.some((f) => f.presence.state !== 'offline') && <div className="li label muted">{t('room.noFriendsOnline', 'No friends online right now.')}</div>}
        </div>
      )}
    </div>
  );
}

function HostControls({ track }: { track: TrackIndexEntry | undefined }) {
  const { t } = useTranslation();
  const view = useRace((s) => s.view)!;
  const me = useSession((s) => s.me)!;
  const [world, setWorld] = useState(track?.worldId ?? 1);
  const unlocked = WORLDS.filter((w) => w.unlockLevel <= me.level);
  return (
    <div className="card pad col">
      <span className="title">{t('room.host', 'Host settings')}</span>
      <div className="row">
        <select className="input" value={world} onChange={(e) => setWorld(Number(e.target.value))} aria-label={t('room.worldPick', 'World')}>
          {unlocked.map((w) => <option key={w.id} value={w.id}>{itemName(w.name)}</option>)}
        </select>
        <select className="input grow" value={view.trackId ?? ''} onChange={(e) => sendRoom('room.host.track', { trackId: e.target.value })} aria-label={t('room.trackPick', 'Track')}>
          <option value="" disabled>{t('room.trackPick', 'Track')}</option>
          {TRACK_INDEX.filter((x) => x.worldId === world).map((x) => <option key={x.id} value={x.id}>{x.index}. {itemName(x.name)}</option>)}
        </select>
      </div>
      <label className="row between"><span>{t('room.botFill', 'Fill empty seats with bots')}</span><Switch checked={view.botFill} onChange={(v) => sendRoom('room.host.botFill', { on: v })} label={t('room.botFill', 'Fill empty seats with bots')} /></label>
      <label className="row between">
        <span>{t('room.botTier', 'Bot skill')}</span>
        <select className="input" value={view.botTier} onChange={(e) => sendRoom('room.host.botTier', { tier: e.target.value })} aria-label={t('room.botTier', 'Bot skill')}>
          {BOT_TIERS.map((b) => <option key={b} value={b}>{t(`bot.${b}`, b)}</option>)}
        </select>
      </label>
      <label className="row between">
        <span>{t('room.weather', 'Race weather')}</span>
        <select className="input" value={view.weatherPick} onChange={(e) => sendRoom('room.host.weather', { weather: e.target.value })} aria-label={t('room.weather', 'Race weather')}>
          {view.weatherOptions.map((w) => <option key={w} value={w}>{t(`weather.${w}`, w)}</option>)}
        </select>
      </label>
      <label className="row between"><span>{t('room.lock', 'Lock the room')}</span><Switch checked={view.locked} onChange={(v) => sendRoom('room.host.lock', { locked: v })} label={t('room.lock', 'Lock the room')} /></label>
    </div>
  );
}
