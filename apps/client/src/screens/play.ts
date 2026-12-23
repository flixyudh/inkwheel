import type { Room } from '@colyseus/sdk';
import type { Mode, RaceResultDto, RoomStateView } from '@inkwheel/proto';
import type { Track } from '@inkwheel/sim/light';
import i18n from '../i18n/index.js';
import { ApiFail, errorCopy } from '../net/api.js';
import { game, type SeatTicket } from '../net/game.js';
import { rt } from '../net/realtime.js';
import { RaceScene } from '../game/raceScene.js';
import { currentRaceScene, setRaceScene, showMenu } from '../game/scenes.js';
import { useNav } from '../stores/nav.js';
import { RaceEngine, useRace } from '../stores/race.js';
import { useDevice, useSession } from '../stores/session.js';
import { useUi } from '../stores/ui.js';
import { refreshMe } from '../app/boot.js';
import { WORLDS } from '@inkwheel/catalog';
import { music, sfx } from '../audio/sound.js';
import { queryClient } from '../net/query.js';

/*
 * The room session (Client UI spec, Room fill, Race, Results; Backend spec, Room lifecycle). One room at
 * a time. Joining moves the player through Room fill, then the race, then Results. A dropped connection
 * rejoins the same seat without limit while the race runs; a bot drives meanwhile.
 */

let engine: RaceEngine | null = null;
let currentMode: Mode = 'quick';
let lastTicketFn: (() => Promise<SeatTicket>) | null = null;
let leaving = false;
let requeues = 0;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let rejoinTimer: ReturnType<typeof setTimeout> | null = null;
const trackCache = new Map<string, Track>();

export function currentEngine(): RaceEngine | null {
  return engine;
}

export function lastMode(): Mode {
  return currentMode;
}

async function loadTrack(id: string): Promise<Track> {
  let t = trackCache.get(id);
  if (!t) {
    const r = await fetch(`/tracks/${id}.json`);
    if (!r.ok) throw new ApiFail(r.status, 'TRACK_LOAD', i18n.t('errors.TRACK_LOAD', 'Could not load the track. Check your connection.'));
    t = (await r.json()) as Track;
    trackCache.set(id, t);
  }
  return t;
}

/** The event's physics twist, applied the same way the server applies it. */
function withTwist(t: Track, tw: RoomStateView['twist'], weather?: RoomStateView['weather']): Track {
  if (!tw && !weather?.physics) return t;
  return {
    ...t,
    gravityScale: tw?.gravityScale ?? t.gravityScale,
    surfaceOverride: (tw?.surface as Track['surfaceOverride']) ?? t.surfaceOverride,
    ...(weather?.physics ? { weather: weather.physics } : {}),
  };
}

/** Joins a room with a seat from `ticketFn` and takes the player to the room screen. */
export async function startRoom(ticketFn: () => Promise<SeatTicket>, mode: Mode): Promise<boolean> {
  if (useRace.getState().room) await leaveRoom(true);
  currentMode = mode;
  lastTicketFn = ticketFn;
  useDevice.getState().update({ lastMode: mode });
  let ticket: SeatTicket;
  try {
    ticket = await ticketFn();
  } catch (e) {
    const level = e instanceof ApiFail && e.code === 'LOCKED_LEVEL' ? Number(e.details?.level ?? 0) : 0;
    useUi.getState().toast({ text: level ? i18n.t('room.needLevel', { level, defaultValue: 'Reach level {{level}} to unlock this mode.' }) : e instanceof ApiFail ? e.message : errorCopy('QUEUE_FAILED') });
    return false;
  }
  try {
    const room = await game.join(ticket);
    attach(room);
    rt.send({ t: 'presence.set', d: { state: 'room', roomId: room.roomId } });
    useNav.getState().push('/room');
    return true;
  } catch {
    useUi.getState().toast({ text: errorCopy('QUEUE_FAILED') });
    return false;
  }
}

/** Mode buttons: Quick, Ranked and events go through the queue; it waits up to the fill time. */
export function quickPlay(mode: 'quick' | 'ranked' | 'event', eventId?: string): Promise<boolean> {
  const started = Date.now();
  requeues = 0;
  return startRoom(() => game.queue(mode, Date.now() - started, eventId), mode);
}

export function playTour(trackId: string, starGoal: 1 | 2 | 3 = 3): Promise<boolean> {
  return startRoom(() => game.tour(trackId, starGoal), 'tour');
}

/** Back into a race that is still running (boot found one, or the socket dropped). */
export async function rejoinActive(): Promise<boolean> {
  try {
    const t = await game.rejoin();
    if (!t) return false;
    const room = await game.join(t);
    attach(room);
    useNav.getState().push('/race');
    return true;
  } catch {
    return false;
  }
}

function attach(room: Room): void {
  const race = useRace.getState();
  engine?.dispose();
  engine = new RaceEngine(room);
  leaving = false;
  race.set({ room, view: null, mySeat: null, phase: 'filling', results: null, finishes: [], chat: [], emotes: [], reconnecting: false, controller: 'player', kicked: null, closed: null, hostChanged: null, error: null });

  room.onMessage('room.state', (v: RoomStateView) => void onState(v));
  room.onMessage('race.snapshot', (b: Uint8Array) => engine?.onSnapshot(b instanceof Uint8Array ? b : new Uint8Array(b as ArrayBuffer)));
  room.onMessage('race.wheelShape', (d: { seat: number; wheelId: number; points: number[] }) => engine?.onWheelShape(d));
  room.onMessage('race.hash', (d: { tick: number; hash: number }) => engine?.onHash(d));
  room.onMessage('race.resync', (d: { tick: number; state: unknown }) => engine?.onResync(d));
  room.onMessage('race.wheelAck', () => undefined);
  room.onMessage('race.pong', () => engine?.onPong());
  room.onMessage('race.finish', (d: { seat: number; place: number; ms: number }) => {
    const s = useRace.getState();
    s.set({ finishes: [...s.finishes.filter((f) => f.seat !== d.seat), d] });
    if (d.seat === s.mySeat) {
      navigator.vibrate?.(useDevice.getState().haptics ? [30, 40, 60] : 0);
      sfx(d.place === 1 ? 'win' : 'finish');
    }
  });
  room.onMessage('race.emote', (d: { seat: number; emoteId: string }) => {
    const s = useRace.getState();
    s.set({ emotes: [...s.emotes.filter((e) => performance.now() - e.at < 3000), { ...d, at: performance.now() }] });
  });
  room.onMessage('race.results', (d: RaceResultDto | null) => void onResults(d));
  room.onMessage('room.chat', (d: { from: { id: string; name: string }; body?: string; quickId?: number; ts: number }) => {
    const s = useRace.getState();
    s.set({ chat: [...s.chat.slice(-49), d] });
  });
  room.onMessage('room.kicked', (d: { reason: string }) => useRace.getState().set({ kicked: d.reason }));
  room.onMessage('room.closed', (d: { reason: string }) => useRace.getState().set({ closed: d.reason }));
  room.onMessage('room.hostChanged', (d: { hostId: string; name: string }) => {
    useRace.getState().set({ hostChanged: d.name });
    useUi.getState().toast({ text: i18n.t('room.hostChanged', { name: d.name, defaultValue: '{{name}} is the host now' }) });
  });
  room.onMessage('room.error', (d: { code: string }) => useUi.getState().toast({ text: errorCopy(d.code) }));
  room.onLeave((code: number) => void onLeave(code));

  if (pingTimer) clearInterval(pingTimer);
  pingTimer = setInterval(() => engine?.ping(), 2000);
  document.addEventListener('visibilitychange', onVisibility);
}

function onVisibility(): void {
  useRace.getState().room?.send('race.visibility', { hidden: document.hidden });
}

async function onState(v: RoomStateView): Promise<void> {
  const s = useRace.getState();
  const me = useSession.getState().me;
  const seat = v.seats.find((x) => x.playerId === me?.id) ?? null;
  const prev = s.phase;
  s.set({ view: v, phase: v.phase, mySeat: seat?.slot ?? null, controller: seat?.controller ?? 'player' });
  engine?.onState(v);
  const racing = v.phase === 'intro' || v.phase === 'countdown' || v.phase === 'racing' || v.phase === 'wrapup';
  if (racing && v.trackId && engine && !engine.track) {
    try {
      const t = withTwist(await loadTrack(v.trackId), v.twist, v.weather);
      await engine.setTrack(t);
      engine.startLocal();
      setRaceScene(await RaceScene.create(t, v, engine, seat?.slot ?? null));
      music(WORLDS.find((w) => w.id === t.worldId)?.music ?? 'menu');
    } catch (e) {
      useUi.getState().toast({ text: e instanceof ApiFail ? e.message : errorCopy('UNKNOWN') });
    }
  }
  const nav = useNav.getState();
  if (racing && nav.top().path !== '/race') {
    nav.block(null);
    nav.replace('/race');
    nav.block('race');
    rt.send({ t: 'presence.set', d: { state: 'race', roomId: v.roomId } });
  }
  if (v.phase === 'racing' && prev === 'countdown') sfx('go');
  if (v.phase === 'results' && prev !== 'results' && nav.top().path === '/race') {
    nav.block(null);
    nav.replace('/results');
  }
}

async function onResults(d: RaceResultDto | null): Promise<void> {
  useRace.getState().set({ results: d });
  useSession.getState().set({ racesThisSession: useSession.getState().racesThisSession + 1 });
  const nav = useNav.getState();
  nav.block(null);
  if (nav.top().path === '/race') nav.replace('/results');
  // Coins, XP, missions, pass and league all moved.
  void refreshMe().catch(() => undefined);
  void queryClient.invalidateQueries();
}

async function onLeave(code: number): Promise<void> {
  const s = useRace.getState();
  const phase = s.phase;
  // The room locked or filled while we were joining (matchmade modes): queue again instead of dropping the player.
  if ((code === 4002 || code === 4003) && !leaving && lastTicketFn && currentMode !== 'friends' && currentMode !== 'tour' && requeues < 3) {
    requeues++;
    const fn = lastTicketFn;
    const mode = currentMode;
    cleanup(null);
    void startRoom(fn, mode);
    return;
  }
  if (leaving || code === 1000 || code === 4001 || code === 4002 || code === 4003 || s.kicked || s.closed) {
    cleanup(code === 4001 ? 'replaced' : null);
    return;
  }
  // Unexpected drop: rejoin the same seat while the race runs; a bot drives until we are back.
  if (phase === 'intro' || phase === 'countdown' || phase === 'racing' || phase === 'wrapup') {
    s.set({ reconnecting: true });
    tryRejoin(0);
    return;
  }
  cleanup(null);
  useUi.getState().toast({ text: i18n.t('room.lost', 'Lost connection to the room.') });
}

function tryRejoin(attempt: number): void {
  const delay = [500, 1000, 2000, 4000][attempt] ?? 8000;
  rejoinTimer = setTimeout(async () => {
    if (leaving) return;
    try {
      const t = await game.rejoin();
      if (!t) throw new ApiFail(404, 'NOT_FOUND', '');
      const room = await game.join(t);
      const old = engine;
      const track = old?.track ?? null;
      attach(room);
      if (track && engine) {
        await engine.setTrack(track);
        engine.startLocal();
        const v = useRace.getState().view;
        if (v) setRaceScene(await RaceScene.create(track, v, engine, useRace.getState().mySeat));
      }
      useRace.getState().set({ reconnecting: false });
    } catch (e) {
      // No race to rejoin any more (it ended): go to Home and show the result in the inbox.
      if (e instanceof ApiFail && (e.code === 'NOT_FOUND' || e.code === 'NO_ACTIVE_RACE')) {
        cleanup(null);
        useUi.getState().toast({ text: i18n.t('room.endedAway', 'The race ended while you were away. Your result is in the inbox.') });
        return;
      }
      tryRejoin(attempt + 1);
    }
  }, delay);
}

function cleanup(reason: 'replaced' | null): void {
  if (pingTimer) clearInterval(pingTimer);
  if (rejoinTimer) clearTimeout(rejoinTimer);
  pingTimer = null;
  rejoinTimer = null;
  document.removeEventListener('visibilitychange', onVisibility);
  engine?.dispose();
  engine = null;
  const race = useRace.getState();
  const results = race.results;
  race.set({ room: null, view: null, phase: 'idle', reconnecting: false, mySeat: null });
  if (!results) race.set({ results: null });
  setRaceScene(null);
  music('menu');
  showMenu(useSession.getState().me?.loadout);
  rt.send({ t: 'presence.set', d: { state: 'menu' } });
  const nav = useNav.getState();
  nav.block(null);
  if (reason === 'replaced') useSession.getState().set({ app: 'replaced' });
  else if (['/room', '/race'].includes(nav.top().path)) nav.reset();
}

/**
 * Leaves the room. In Ranked after the lock this costs points (the race keeps going with a bot),
 * which the Leave dialog says first.
 */
export async function leaveRoom(silent = false): Promise<void> {
  const room = useRace.getState().room;
  leaving = true;
  if (room) {
    try {
      if (['intro', 'countdown', 'racing', 'wrapup'].includes(useRace.getState().phase)) room.send('race.leave');
      await room.leave(true);
    } catch {
      /* already gone */
    }
  }
  cleanup(null);
  if (!silent) useNav.getState().reset();
}

/** Results: Race again (same mode). Friends rooms stay together via room.again. */
export async function raceAgain(): Promise<void> {
  const room = useRace.getState().room;
  if (currentMode === 'friends' && room) {
    room.send('room.again');
    useNav.getState().replace('/room');
    return;
  }
  const fn = lastTicketFn;
  await leaveRoom(true);
  if (fn) await startRoom(fn, currentMode);
}

export function sendRoom(type: string, data?: unknown): void {
  useRace.getState().room?.send(type, data);
}

export { currentRaceScene };
