import type { Room } from '@colyseus/sdk';
import type { RaceResultDto, RoomStateView } from '@inkwheel/proto';
import { DEFAULT_CIRCLE, INPUT_EARLY_TICKS, SWAP_COOLDOWN_TICKS, TICK_HZ, decodeSnapshot, stateHash, wheelId, type DecodedSnapshot, type RacerState, type Track } from '@inkwheel/sim/light';
import type { RacerSim } from '@inkwheel/sim';

/** The physics engine (Rapier, about 1.3 MB) loads only when the first race starts. */
let physics: typeof import('@inkwheel/sim') | null = null;
export async function loadPhysics(): Promise<typeof import('@inkwheel/sim')> {
  if (!physics) {
    const m = await import('@inkwheel/sim');
    await m.initRapier();
    physics = m;
  }
  return physics;
}
import { create } from 'zustand';

/*
 * The race controller (Client UI spec, Race; GDD Networking): the server is the authority. The client
 * predicts its own racer with the shared deterministic sim, shows other racers 100 ms behind with
 * interpolation, and replays from the server's state when it sends race.resync.
 */

export const MS_PER_TICK = 1000 / TICK_HZ;
const INTERP_TICKS = 6; // 100 ms

export interface ChatLine {
  from: { id: string; name: string };
  body?: string;
  quickId?: number;
  ts: number;
}

interface RaceState {
  room: Room | null;
  view: RoomStateView | null;
  mySeat: number | null;
  phase: RoomStateView['phase'] | 'idle';
  results: RaceResultDto | null;
  finishes: { seat: number; place: number; ms: number }[];
  chat: ChatLine[];
  emotes: { seat: number; emoteId: string; at: number }[];
  latencyMs: number;
  reconnecting: boolean;
  controller: 'player' | 'bot';
  cooldownUntil: number;
  savedWheels: (number[] | null)[];
  kicked: string | null;
  closed: string | null;
  hostChanged: string | null;
  error: string | null;
  set(p: Partial<RaceState>): void;
}

export const useRace = create<RaceState>((set) => ({
  room: null,
  view: null,
  mySeat: null,
  phase: 'idle',
  results: null,
  finishes: [],
  chat: [],
  emotes: [],
  latencyMs: 0,
  reconnecting: false,
  controller: 'player',
  cooldownUntil: 0,
  savedWheels: JSON.parse(localStorage.getItem('iw.savedWheels') ?? '[null,null,null]') as (number[] | null)[],
  kicked: null,
  closed: null,
  hostChanged: null,
  error: null,
  set: (p) => set(p),
}));

export interface RacerPose {
  seat: number;
  x: number;
  y: number;
  angle: number;
  chassisAngle: number;
  progress: number;
  wheelId: number;
  finished: boolean;
  controller: 'player' | 'bot';
}

/** Non-React race engine state, read every frame by the 3D scene and the HUD. */
export class RaceEngine {
  track: Track | null = null;
  readonly wheels = new Map<number, number[]>();
  private snaps: DecodedSnapshot[] = [];
  private lastSnapAt = 0;
  private local: RacerSim | null = null;
  private localTick = 0;
  private pending: { tick: number; points: number[] }[] = [];
  private lastApplied = -1000;
  private serverOffset = 0;
  private goAtLocal = 0;
  private hashes = new Map<number, number>();
  private pingSentAt = 0;
  mismatches = 0;

  constructor(private room: Room) {
    this.wheels.set(wheelId(DEFAULT_CIRCLE), DEFAULT_CIRCLE);
  }

  /** The room's view (phases and go time); called on every room.state. */
  onState(v: RoomStateView): void {
    this.serverOffset = v.serverTime - Date.now();
    if (v.goAt) this.goAtLocal = v.goAt - this.serverOffset;
  }

  /** Milliseconds until GO on this device's clock (negative once racing); null before the server sets a time. */
  msToGo(): number | null {
    return this.goAtLocal ? this.goAtLocal - Date.now() : null;
  }

  /** A server timestamp on this device's clock. */
  toLocal(serverMs: number): number {
    return serverMs - this.serverOffset;
  }

  /** How far along the track a racer is, 0 to 1 (progress is metres from the start). */
  fraction(progressM: number): number {
    const t = this.track;
    if (!t) return 0;
    const len = t.finishX - t.start.x;
    return len > 0 ? Math.max(0, Math.min(1, progressM / len)) : 0;
  }

  async setTrack(t: Track): Promise<void> {
    await loadPhysics();
    this.track = t;
  }

  /** Server tick estimate from the latest snapshot, or from GO before the first one. */
  serverTick(now = performance.now()): number {
    if (this.snaps.length) return this.snaps[this.snaps.length - 1]!.tick + (now - this.lastSnapAt) / MS_PER_TICK;
    if (!this.goAtLocal) return 0;
    return Math.max(0, (Date.now() - this.goAtLocal) / MS_PER_TICK);
  }

  onSnapshot(bytes: Uint8Array): void {
    const s = decodeSnapshot(bytes);
    this.snaps.push(s);
    if (this.snaps.length > 30) this.snaps.shift();
    this.lastSnapAt = performance.now();
  }

  onWheelShape(d: { seat: number; wheelId: number; points: number[] }): void {
    this.wheels.set(d.wheelId, d.points);
  }

  /** The server's hash at a tick; a different local hash means our prediction drifted. */
  onHash(d: { tick: number; hash: number }): void {
    const mine = this.hashes.get(d.tick);
    if (mine !== undefined && mine !== d.hash) this.mismatches++;
    this.hashes.delete(d.tick);
  }

  /** The server's state for our racer: replay the prediction from there. */
  onResync(d: { tick: number; state: unknown }): void {
    if (!this.local) return;
    const st = d.state as RacerState;
    const pts = this.wheels.get(st.wheelId);
    if (pts) this.local.setWheel(pts, d.tick);
    this.local.wheelId = st.wheelId;
    this.local.setState(st);
    this.localTick = d.tick;
    this.pending = this.pending.filter((p) => p.tick > d.tick);
  }

  startLocal(): void {
    if (!this.track || this.local) return;
    if (!physics) return;
    this.local = new physics.RacerSim(this.track);
    this.local.setWheel(DEFAULT_CIRCLE, 0);
    this.local.wheelId = wheelId(DEFAULT_CIRCLE);
    this.localTick = 0;
  }

  /** Steps our predicted racer to the estimated server tick (at most 30 ticks per frame). */
  advance(): void {
    if (!this.local) return;
    const target = Math.floor(this.serverTick());
    let n = 0;
    while (this.localTick < target && n++ < 30) {
      while (this.pending.length && this.pending[0]!.tick <= this.localTick) {
        const w = this.pending.shift()!;
        this.local.setWheel(w.points, this.localTick);
        this.local.wheelId = wheelId(w.points);
        this.lastApplied = this.localTick;
      }
      this.local.step(this.localTick);
      this.localTick++;
      if (this.localTick % 60 === 0) {
        this.hashes.set(this.localTick, stateHash(this.local.state()));
        if (this.hashes.size > 20) this.hashes.delete(this.hashes.keys().next().value!);
      }
    }
  }

  /**
   * Draws a wheel: applied locally at the stamped tick and sent to the server. Returns the tick, or
   * null while the 0.25 s swap cooldown runs (the pad applies it when the cooldown ends).
   */
  submitWheel(points: number[]): number | null {
    const latencyTicks = Math.ceil(useRace.getState().latencyMs / 2 / MS_PER_TICK);
    const tick = Math.max(0, Math.floor(this.serverTick()) + Math.min(INPUT_EARLY_TICKS - 2, latencyTicks + 1));
    const last = this.pending.length ? this.pending[this.pending.length - 1]!.tick : this.lastApplied;
    if (tick - last < SWAP_COOLDOWN_TICKS && tick > 0) return null;
    this.pending.push({ tick, points });
    this.wheels.set(wheelId(points), points);
    this.room.send('race.wheel', { tick, points });
    useRace.getState().set({ cooldownUntil: performance.now() + SWAP_COOLDOWN_TICKS * MS_PER_TICK });
    return tick;
  }

  /** Cooldown left in ms (for the pad ring). */
  cooldownLeft(): number {
    const last = this.pending.length ? this.pending[this.pending.length - 1]!.tick : this.lastApplied;
    return Math.max(0, (last + SWAP_COOLDOWN_TICKS - this.serverTick()) * MS_PER_TICK);
  }

  ping(): void {
    this.pingSentAt = performance.now();
    this.room.send('race.ping', { t: this.pingSentAt });
  }

  onPong(): void {
    if (this.pingSentAt) useRace.getState().set({ latencyMs: Math.round(performance.now() - this.pingSentAt) });
  }

  /** Every racer's pose to draw now: ours predicted, others interpolated 100 ms behind. */
  poses(mySeat: number | null): RacerPose[] {
    const out: RacerPose[] = [];
    const n = this.snaps.length;
    if (!n) return out;
    const t = this.serverTick() - INTERP_TICKS;
    let a = this.snaps[0]!;
    let b = this.snaps[n - 1]!;
    for (let i = n - 1; i > 0; i--) {
      if (this.snaps[i - 1]!.tick <= t) {
        a = this.snaps[i - 1]!;
        b = this.snaps[i]!;
        break;
      }
    }
    const f = b.tick === a.tick ? 1 : Math.min(1, Math.max(0, (t - a.tick) / (b.tick - a.tick)));
    for (let i = 0; i < b.racers.length; i++) {
      const rb = b.racers[i]!;
      const ra = a.racers[i] ?? rb;
      const lerpA = (x: number, y: number) => {
        let d = y - x;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        return x + d * f;
      };
      out.push({
        seat: i,
        x: ra.x + (rb.x - ra.x) * f,
        y: ra.y + (rb.y - ra.y) * f,
        angle: lerpA(ra.angle, rb.angle),
        chassisAngle: lerpA(ra.chassisAngle, rb.chassisAngle),
        progress: rb.progress,
        wheelId: rb.wheelId,
        finished: rb.finished,
        controller: rb.controller,
      });
    }
    // Our own racer comes from the prediction while we drive it.
    if (mySeat !== null && this.local && out[mySeat] && out[mySeat]!.controller === 'player' && !out[mySeat]!.finished) {
      const s = this.local.state();
      out[mySeat] = { ...out[mySeat]!, x: s.x, y: s.y, angle: s.angle, chassisAngle: s.chassisAngle, wheelId: this.local.wheelId };
    }
    return out;
  }

  tickNow(): number {
    return Math.floor(this.serverTick());
  }

  dispose(): void {
    this.local?.dispose();
    this.local = null;
  }
}

export function saveWheel(slot: number, points: number[] | null): void {
  const list = [...useRace.getState().savedWheels];
  list[slot] = points;
  useRace.getState().set({ savedWheels: list });
  localStorage.setItem('iw.savedWheels', JSON.stringify(list));
}
