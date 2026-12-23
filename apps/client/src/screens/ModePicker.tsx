import type { LeagueState } from '@inkwheel/proto';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18next from '../i18n/index.js';
import { Countdown, Button, CodeField, Icon, Screen } from '../ui/components.js';
import { useApi } from '../net/hooks.js';
import { game } from '../net/game.js';
import { useNav } from '../stores/nav.js';
import { useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { quickPlay, startRoom } from './play.js';

export interface EventDto {
  id: string;
  kind: string;
  name: Record<string, string>;
  startsAt: string;
  endsAt: string;
  tracks: string[];
  twist: { gravityScale?: number; surface?: string; theme?: string; weather?: string };
  live: boolean;
  tickets: number;
}

/** Mode picker (Stitch 05): five ways to play. */
export default function ModePicker() {
  const { t, i18n } = useTranslation();
  const push = useNav((s) => s.push);
  const me = useSession((s) => s.me)!;
  const league = useApi<LeagueState>('/v1/leagues/me');
  const events = useApi<{ items: EventDto[] }>('/v1/events');
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (k: string, f: () => Promise<unknown>) => {
    setBusy(k);
    try {
      await f();
    } finally {
      setBusy(null);
    }
  };
  const rankedLocked = league.data && !league.data.unlocked;
  const rankedBan = league.data?.rankedBannedUntil;
  const row = (k: string, icon: string, title: string, sub: string, onClick: () => void, opts: { disabled?: boolean; chip?: string; reason?: string } = {}) => (
    <button key={k} className="li click card" style={{ borderBottomWidth: 4 }} disabled={opts.disabled} title={opts.reason} onClick={onClick} aria-busy={busy === k || undefined}>
      <Icon name={icon} fill style={{ fontSize: 32, color: 'var(--c-primary)' }} />
      <span className="col tight grow">
        <span className="row">
          <span className="title">{title}</span>
          {opts.chip && <span className="chip">{opts.chip}</span>}
        </span>
        <span className="label muted">{opts.reason ?? sub}</span>
      </span>
      {busy === k ? <span className="spinner" style={{ width: 20, height: 20, borderWidth: 3 }} /> : <Icon name={opts.disabled ? 'lock' : 'arrow_forward'} />}
    </button>
  );
  return (
    <Screen title={t('modes.title', 'Pick a Mode')}>
      <p className="label muted">{t('modes.sub', '5 ways to play')}</p>
      {row('quick', 'bolt', t('mode.quick', 'Quick Race'), t('modes.quickSub', '8 racers · fills in 8 s · casual rating'), () => void run('quick', () => quickPlay('quick')))}
      {row('ranked', 'emoji_events', t('mode.ranked', 'Ranked'), t('modes.rankedSub', 'Fills in 15 s · climb for League Ink'), () => void run('ranked', () => quickPlay('ranked')), {
        disabled: !!rankedLocked || !!(rankedBan && new Date(rankedBan) > new Date()),
        chip: league.data && league.data.unlocked && !league.data.placement ? `${t(`league.${league.data.league}`, league.data.league)} ${['I', 'II', 'III'][league.data.division - 1] ?? ''}` : undefined,
        reason: rankedLocked ? t('home.rankedLocked', 'Ranked opens at level 8') : rankedBan && new Date(rankedBan) > new Date() ? t('modes.rankedBanned', 'Ranked is paused for you for now') : undefined,
      })}
      {row('tour', 'public', t('mode.tour', 'World Tour'), t('modes.tourSub', 'Solo vs 7 bots · 60 tracks · 3-star chests'), () => push('/tour'))}
      {row('friends', 'group', t('mode.friends', 'Friends Room'), t('modes.friendsSub', 'Private room · up to 8 friends or bots'), () => openFriends(me.clan?.role === 'leader' || me.clan?.role === 'officer'))}
      {(events.data?.items ?? []).map((e) =>
        row(
          `event:${e.id}`,
          'celebration',
          e.name[i18n.language] ?? e.name.en ?? t('mode.event', 'Event'),
          e.live ? t('modes.eventLive', { n: e.tickets, defaultValue: 'Earn event tickets · you have {{n}}' }) : t('modes.eventSoon', 'Starts soon'),
          () => void run(`event:${e.id}`, () => quickPlay('event', e.id)),
          { disabled: !e.live, chip: e.twist.weather ? (e.twist.weather === 'random' ? t('weather.random', 'Random') : t(`weather.${e.twist.weather}`, e.twist.weather)) : e.twist.gravityScale ? t('modes.lowGravity', 'Low gravity') : e.twist.theme === 'night' ? t('modes.night', 'Night') : e.twist.surface ? t(`surface.${e.twist.surface}`, e.twist.surface) : undefined },
        ),
      )}
      {(events.data?.items ?? []).filter((e) => e.live).map((e) => (
        <p key={`c${e.id}`} className="label muted">
          {e.name[i18n.language] ?? e.name.en}: {t('modes.endsIn', 'ends in')} <Countdown to={e.endsAt} />
        </p>
      ))}
    </Screen>
  );
}

/** Friends room: make one (you are the host) or join with a 6-letter code. */
export function openFriends(canClanNight: boolean): void {
  useUi.getState().open({
    title: i18next.t('friends.room', 'Friends Room'),
    content: (close) => <FriendsRoomForm close={close} canClanNight={canClanNight} />,
  });
}

function FriendsRoomForm({ close, canClanNight }: { close: () => void; canClanNight: boolean }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (f: () => Promise<boolean>) => {
    setBusy(true);
    const ok = await f();
    setBusy(false);
    if (ok) close();
  };
  return (
    <div className="col">
      <Button variant="primary" block loading={busy} onClick={() => void go(() => startRoom(() => game.createFriends(false), 'friends'))}>{t('friends.create', 'Make a room')}</Button>
      {canClanNight && <Button block loading={busy} onClick={() => void go(() => startRoom(() => game.createFriends(true), 'friends'))}>{t('friends.clanNight', 'Make a clan night room')}</Button>}
      <div className="label muted center">{t('friends.or', 'or join with a code')}</div>
      <CodeField value={code} onChange={(v) => setCode(v.toUpperCase())} length={6} />
      <Button block disabled={code.length !== 6} loading={busy} onClick={() => void go(() => startRoom(() => game.joinFriends(code), 'friends'))}>{t('common.join', 'Join')}</Button>
      <Button variant="ghost" onClick={close}>{t('common.cancel', 'Cancel')}</Button>
    </div>
  );
}
