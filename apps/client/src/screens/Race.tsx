import { ITEMS_BY_ID, TRACK_INDEX, WORLDS } from '@inkwheel/catalog';
import type { LeagueState } from '@inkwheel/proto';
import { hintsAhead, TICK_HZ, type WheelPoints } from '@inkwheel/sim/light';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18next, { fmtRaceMs, itemName } from '../i18n/index.js';
import { useApi } from '../net/hooks.js';
import { saveWheel, useRace } from '../stores/race.js';
import { useDevice, useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { SEAT_COLORS } from '../game/racerView.js';
import { Button, Icon } from '../ui/components.js';
import { Pad } from '../hud/Pad.js';
import { PRESETS } from '../hud/presets.js';
import { currentEngine, currentRaceScene, leaveRoom, sendRoom } from './play.js';
import { sfx } from '../audio/sound.js';

const HINT_ICON: Record<string, string> = { flat: 'horizontal_rule', hills: 'landscape', stairs: 'stairs', climb: 'trending_up', water: 'water', gap: 'expand', ice: 'ac_unit', snow: 'weather_snowy', mud: 'water_drop', sand: 'grain', wind: 'air', rail: 'linear_scale', bounce: 'sports_volleyball', conveyor: 'conveyor_belt', lift: 'arrow_upward', lava: 'local_fire_department', platforms: 'view_agenda', gears: 'settings', jump: 'u_turn_left' };
const HINT_TIP: Record<string, string> = { flat: 'Flat ahead: a circle rolls fastest', hills: 'Hills ahead: a big round wheel', stairs: 'Stairs ahead: spikes grip best', climb: 'Climb ahead: spikes or a gear', water: 'Water ahead: long flat shapes float', gap: 'Gap ahead: a long plank bridges it', ice: 'Ice ahead: spikes grip', snow: 'Snow ahead: a bulky shape', mud: 'Mud ahead: a big wheel', sand: 'Sand ahead: a wide shape', wind: 'Wind ahead: keep low and heavy', rail: 'Rail ahead: a hook shape grabs it', bounce: 'Bounce pads: small ovals', conveyor: 'Conveyor ahead: grip shapes', lift: 'Lift zone ahead', lava: 'Lava ahead: don’t fall!', platforms: 'Moving platforms: time it', gears: 'Gears ahead: a gear meshes', jump: 'Jump ahead: a round wheel' };

const ORD = (n: number, lang: string) => (lang === 'id' ? `#${n}` : `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`);

/** Race HUD (Stitch 02): place, timer, hints, progress, the pad and wheel slots. */
export default function Race() {
  const { t, i18n } = useTranslation();
  const view = useRace((s) => s.view);
  const phase = useRace((s) => s.phase);
  const mySeat = useRace((s) => s.mySeat);
  const finishes = useRace((s) => s.finishes);
  const emotes = useRace((s) => s.emotes);
  const latency = useRace((s) => s.latencyMs);
  const reconnecting = useRace((s) => s.reconnecting);
  const controller = useRace((s) => s.controller);
  const saved = useRace((s) => s.savedWheels);
  const me = useSession((s) => s.me)!;
  const leftHanded = useDevice((s) => s.leftHanded);
  const [, setFrame] = useState(0);
  const [lastWheel, setLastWheel] = useState<WheelPoints | null>(null);
  const [emoteOpen, setEmoteOpen] = useState(false);
  const queued = useRef<WheelPoints | null>(null);
  const league = useApi<LeagueState>(view?.mode === 'ranked' ? '/v1/leagues/me' : null);

  // The HUD reads the engine 10 times a second; the 3D view runs on its own loop.
  useEffect(() => {
    const id = setInterval(() => {
      setFrame((n) => n + 1);
      const e = currentEngine();
      if (queued.current && e && e.cooldownLeft() <= 0) {
        const p = queued.current;
        queued.current = null;
        if (e.submitWheel(p) !== null) setLastWheel(p);
      }
    }, 100);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const ask = () => askLeave(view?.mode === 'ranked', league.data?.leavePenalty ?? 0);
    window.addEventListener('iw:leaveAsk', ask);
    return () => window.removeEventListener('iw:leaveAsk', ask);
  }, [view?.mode, league.data?.leavePenalty]);

  // Keyboard: 1 to 3 apply a saved wheel, E opens emotes, Esc asks to leave.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 3) apply(slotPoints(n - 1));
      if (e.key === 'e' || e.key === 'E') setEmoteOpen((v) => !v);
      if (e.key === 'Escape') window.dispatchEvent(new CustomEvent('iw:leaveAsk'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const engine = currentEngine();
  const scene = currentRaceScene();
  const track = engine?.track ?? null;
  const tIdx = view?.trackId ? TRACK_INDEX.find((x) => x.id === view.trackId) : undefined;
  const world = tIdx ? WORLDS.find((w) => w.id === tIdx.worldId) : undefined;
  const poses = engine?.poses(mySeat) ?? [];
  const mine = mySeat !== null ? poses[mySeat] : undefined;
  const myFinish = finishes.find((f) => f.seat === mySeat);
  const order = [...poses].sort((a, b) => {
    const fa = finishes.find((f) => f.seat === a.seat);
    const fb = finishes.find((f) => f.seat === b.seat);
    if (fa && fb) return fa.place - fb.place;
    if (fa) return -1;
    if (fb) return 1;
    return b.progress - a.progress;
  });
  const place = myFinish?.place ?? (mine ? order.findIndex((p) => p.seat === mySeat) + 1 : 0);
  const tick = engine?.tickNow() ?? 0;
  const ms = myFinish?.ms ?? (phase === 'racing' ? (tick / TICK_HZ) * 1000 : 0);
  const hint = track && mine ? hintsAhead(track, mine.x, 18)[0] : undefined;
  const toGo = engine?.msToGo() ?? null;
  const countdown = phase === 'countdown' && toGo !== null ? Math.max(1, Math.ceil(toGo / 1000)) : null;
  const lastCount = useRef<number | null>(null);
  if (countdown !== lastCount.current) {
    lastCount.current = countdown;
    if (countdown) sfx('tick');
  }
  const ink = ((me.loadout.ink ? ITEMS_BY_ID.get(me.loadout.ink)?.assets : undefined) as { color?: string } | undefined)?.color ?? '#181C1B';
  const canDraw = (phase === 'racing' || phase === 'countdown') && !myFinish && controller === 'player' && !reconnecting;

  function slotPoints(i: number): WheelPoints {
    return saved[i] ?? PRESETS[i]!.points;
  }
  function apply(p: WheelPoints) {
    const e = currentEngine();
    if (!e || !canDraw) return;
    // Before GO the wheel is sent too; it takes effect at tick 0.
    if (e.submitWheel(p) === null) queued.current = p;
    else {
      setLastWheel(p);
      sfx('apply');
    }
  }

  const emoteIds = me.loadout.emotes.length ? me.loadout.emotes : [];
  return (
    <div className={`hud${leftHanded ? ' left' : ''}`}>
      <div className="hud-top">
        <div className="hud-place">
          <span className="display">{place ? ORD(place, i18n.language) : '-'}</span>
          <span className="label">/ {view?.seats.length ?? 8}</span>
        </div>
        <span className="pill mono">{fmtRaceMs(ms)}</span>
        <span className="grow" />
        {latency > 250 && <Icon name="signal_cellular_alt_1_bar" label={t('race.weakConnection', 'Weak connection')} style={{ color: 'var(--c-warn)' }} />}
        <Button size="s" icon="sentiment_satisfied" aria-label={t('race.emotes', 'Emotes')} onClick={() => setEmoteOpen(!emoteOpen)} disabled={!emoteIds.length} />
        <Button size="s" icon="pause" aria-label={t('race.leave', 'Leave race')} onClick={() => askLeave(view?.mode === 'ranked', league.data?.leavePenalty ?? 0)} />
      </div>
      {hint && !myFinish && (
        <div className="banner info hud-hint" role="status">
          <Icon name={HINT_ICON[hint.type] ?? 'info'} />
          {t(`hint.${hint.type}`, HINT_TIP[hint.type] ?? hint.type)}
        </div>
      )}
      <div className="hud-progress">
        <span className="label">{world && tIdx ? `${itemName(world.name)} · ${itemName(tIdx.name)}` : ''}</span>
        <div className="track-line">
          {poses.map((p) => (
            <button
              key={p.seat}
              className={`dot${p.seat === mySeat ? ' me' : ''}`}
              style={{ left: `${(p.finished ? 1 : engine?.fraction(p.progress) ?? 0) * 100}%`, background: SEAT_COLORS[p.seat] }}
              aria-label={view?.seats.find((s) => s.slot === p.seat)?.name}
              onClick={() => {
                if (myFinish && scene) scene.spectate = p.seat;
              }}
            />
          ))}
        </div>
        <span className="label mono">{mine ? Math.round((mine.finished || myFinish ? 1 : engine?.fraction(mine.progress) ?? 0) * 100) : 0}%</span>
      </div>

      {emotes.filter((e) => performance.now() - e.at < 2500).map((e) => {
        const at = scene?.screenOf(e.seat);
        if (!at) return null;
        return (
          <span key={`${e.seat}-${e.at}`} className="emote-bubble" style={{ left: at.x, top: at.y }}>
            {itemName(ITEMS_BY_ID.get(e.emoteId)?.name) || '🙂'}
          </span>
        );
      })}
      {emoteOpen && (
        <div className="emote-menu card">
          {emoteIds.map((id) => (
            <Button key={id} size="s" onClick={() => (sendRoom('race.emote', { emoteId: id }), setEmoteOpen(false))}>{itemName(ITEMS_BY_ID.get(id)?.name)}</Button>
          ))}
        </div>
      )}

      {phase === 'intro' && world && tIdx && (
        <div className="hud-center card pad">
          <div className="label muted">{itemName(world.name)}</div>
          <div className="headline">{itemName(tIdx.name)}</div>
          <div className="label">{itemName(world.teaches)}</div>
        </div>
      )}
      {countdown && <div className="hud-count display" aria-live="assertive">{countdown}</div>}
      {myFinish && (
        <div className="hud-center card pad" role="status">
          <div className="headline">{t('race.finished', { place: ORD(myFinish.place, i18n.language), defaultValue: 'Finished {{place}}!' })}</div>
          <div className="mono">{fmtRaceMs(myFinish.ms)}</div>
          <div className="label muted">{t('race.spectate', 'Tap a dot to watch another racer')}</div>
        </div>
      )}
      {reconnecting && (
        <div className="hud-center card pad" role="alert">
          <div className="spinner" />
          <div className="title">{t('race.reconnecting', 'Reconnecting…')}</div>
          <div className="label muted">{t('race.botDriving', 'A bot drives for you until you’re back.')}</div>
        </div>
      )}
      {!reconnecting && controller === 'bot' && !myFinish && phase === 'racing' && <div className="banner hud-hint">{t('race.away', 'A bot was driving while you were away.')}</div>}

      <div className="hud-bottom">
        <div className="slots">
          {[0, 1, 2].map((i) => (
            <SlotButton key={i} i={i} points={slotPoints(i)} label={saved[i] ? t('race.slot', { n: i + 1, defaultValue: 'Slot {{n}}' }) : t(`race.preset.${PRESETS[i]!.key}`, PRESETS[i]!.key)} onApply={() => apply(slotPoints(i))} onSave={() => {
              if (lastWheel) {
                saveWheel(i, lastWheel);
                useUi.getState().toast({ text: t('race.saved', 'Wheel saved') });
              }
            }} />
          ))}
        </div>
        <Pad ink={ink} disabled={!canDraw} last={lastWheel} cooldownMs={() => currentEngine()?.cooldownLeft() ?? 0} onWheel={apply} />
      </div>
    </div>
  );
}

function SlotButton({ i, points, label, onApply, onSave }: { i: number; points: WheelPoints; label: string; onApply: () => void; onSave: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const long = useRef(false);
  const d = points.reduce((acc, v, k) => acc + (k % 2 === 0 ? `${k ? 'L' : 'M'}${(v / 256) * 16 + 20} ` : `${20 - (v / 256) * 16} `), '');
  return (
    <button
      className="slot"
      aria-label={`${label} (${i + 1})`}
      onPointerDown={() => {
        long.current = false;
        timer.current = setTimeout(() => {
          long.current = true;
          onSave();
        }, 600);
      }}
      onPointerUp={() => {
        if (timer.current) clearTimeout(timer.current);
        if (!long.current) onApply();
      }}
      onPointerLeave={() => timer.current && clearTimeout(timer.current)}
    >
      <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
        <path d={d} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="label">{label}</span>
    </button>
  );
}

function askLeave(ranked: boolean, penalty: number): void {
  const t = (k: string, d: string, o?: Record<string, unknown>) => i18next.t(k, { defaultValue: d, ...o });
  // as unknown as { i18next?: { t: (k: string, o: unknown) => string } }).i18next?.t(k, { defaultValue: d, ...o }) ?? d.replace('{{n}}', String(o?.n ?? ''));
  const phase = useRace.getState().phase;
  const locked = ['intro', 'countdown', 'racing', 'wrapup'].includes(phase);
  useUi.getState().open({
    id: 'leave',
    title: t('leave.title', 'Leave the race?'),
    body: ranked && locked ? t('leave.ranked', 'Leaving a Ranked race costs {{n}} LP. A bot finishes the race for you.', { n: penalty }) : t('leave.body', 'A bot finishes the race for you. You won’t get rewards for it.'),
    cancel: { label: t('leave.stay', 'Keep racing') },
    confirm: { label: t('leave.confirm', 'Leave'), danger: true, run: () => void leaveRoom() },
  });
}
