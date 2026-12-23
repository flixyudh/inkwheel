import { WORLDS } from '@inkwheel/catalog';
import type { RoomStateView } from '@inkwheel/proto';
import type { Track } from '@inkwheel/sim/light';
import { useDevice } from '../stores/session.js';
import { useRace, type RaceEngine } from '../stores/race.js';
import { FreeCamera, Matrix, Scene, Vector3 } from './bjs.js';
import { world } from './engine.js';
import { filesFor, loadModels } from './modelLib.js';
import { loadoutKeys, RacerView } from './racerView.js';
import { WeatherFx } from './weatherFx.js';
import { TrackView } from './trackView.js';

/** The race's 3D view: the track, eight racers and a side-on camera that follows ours. */
export class RaceScene {
  readonly scene: Scene;
  readonly trackView: TrackView;
  private racers: RacerView[] = [];
  private camera: FreeCamera;
  private frame = 0;
  private stopFrame: () => void;
  /** Seat the camera follows after we finish (tap a dot on the progress bar to change). */
  spectate: number | null = null;
  private slowFrames = 0;
  private weatherFx: WeatherFx | null = null;

  /** Loads the models this track, its racers and the markers use (a slow connection falls back to the built-in models after 6 s), then builds the scene. */
  static async create(track: Track, view: RoomStateView, engine: RaceEngine, mySeat: number | null): Promise<RaceScene> {
    const scene = new Scene(world.engine!);
    const k = loadoutKeys(view.seats.map((s) => s.loadout ?? {}));
    const load = loadModels(scene, filesFor({ props: new Set([...track.decorations.map((d) => d.model), ...(WORLDS.find((w) => w.id === track.worldId)?.props ?? []), 'grass_tuft', 'stump', 'rock_small']), riders: k.riders, vehicles: k.vehicles, movers: true, misc: true }));
    await Promise.race([load, new Promise((r) => setTimeout(r, 6000))]);
    return new RaceScene(track, view, engine, mySeat, scene);
  }

  private constructor(
    track: Track,
    view: RoomStateView,
    private engine: RaceEngine,
    private mySeat: number | null,
    scene: Scene,
  ) {
    this.scene = scene;
    this.scene.skipPointerMovePicking = true;
    this.scene.autoClear = true;
    const dev = useDevice.getState();
    const preset = world.preset();
    this.trackView = new TrackView(this.scene, track, { colorBlind: dev.colorBlind, shadows: preset === 'high' && dev.shadows, night: view.twist?.theme === 'night' });
    if (view.weather) this.weatherFx = new WeatherFx(this.scene, view.weather.id, view.weather.windDir, { particles: dev.particles, preset, reduceMotion: dev.reduceMotion });
    for (const s of view.seats) {
      const r = new RacerView(this.scene, s.slot, s.loadout ?? {}, s.slot * 0.5, s.slot === mySeat);
      if (this.trackView.shadow) for (const m of r.root.getChildMeshes()) this.trackView.shadow.addShadowCaster(m);
      r.pose(track.start.x, track.start.y, 0, 0, 0);
      this.racers[s.slot] = r;
    }
    this.camera = new FreeCamera('cam', new Vector3(track.start.x + 4, track.start.y + 3, -14), this.scene);
    this.camera.fov = 0.8;
    this.camera.minZ = 0.5;
    this.camera.maxZ = 800;
    this.camera.setTarget(new Vector3(track.start.x + 4, track.start.y + 1, 2));
    world.setScene(this.scene, 'race');
    this.stopFrame = world.frame((dt) => this.update(dt));
  }

  private update(dt: number): void {
    this.frame++;
    this.engine.advance();
    const poses = this.engine.poses(this.mySeat);
    const tick = this.engine.tickNow();
    this.trackView.update(tick);
    const intro = useRace.getState().phase === 'intro';
    for (const p of poses) {
      const r = this.racers[p.seat];
      if (!r) continue;
      const pts = this.engine.wheels.get(p.wheelId);
      if (pts) r.setWheel(pts, p.wheelId);
      r.pose(p.x, p.y, p.angle, p.chassisAngle, this.frame);
    }
    // Camera: intro fly-over, then follow our racer (or the leader still racing after we finish).
    const me = this.mySeat !== null ? poses[this.mySeat] : undefined;
    let follow = me;
    if (!me || me.finished || this.spectate !== null) {
      const racing = poses.filter((p) => !p.finished);
      follow = (this.spectate !== null ? poses[this.spectate] : undefined) ?? racing.sort((a, b) => b.progress - a.progress)[0] ?? me;
    }
    const track = this.trackView.track;
    let tx = follow?.x ?? track.start.x;
    let ty = follow?.y ?? track.start.y;
    if (intro) {
      const v = useRace.getState().view;
      const left = v?.phaseEndsAt ? Math.max(0, this.engine.toLocal(v.phaseEndsAt) - Date.now()) : 0;
      const k = Math.min(1, left / 3000);
      tx = track.start.x + (track.finishX - track.start.x) * 0.25 * k;
      ty = track.start.y + 3 * k;
    }
    const lead = 4;
    const cam = this.camera.position;
    const ease = Math.min(1, dt / 120);
    // The camera sits straight in front of the racer (no lead offset, which made rising ground in front of the lane hide it);
    // the look-ahead comes from aiming the lens ahead instead of moving the camera.
    cam.x += (tx - cam.x) * ease;
    cam.y += (ty + 2.6 - cam.y) * ease;
    cam.z = -13;
    this.camera.setTarget(new Vector3(cam.x + lead, cam.y - 1.4, 2));
    this.weatherFx?.update(dt, cam.x, cam.y);
    // Auto quality steps down a preset when a race stays under target for 10 seconds.
    if (dt > 1000 / 24) this.slowFrames++;
    else this.slowFrames = Math.max(0, this.slowFrames - 1);
    if (this.slowFrames > 240) {
      this.slowFrames = 0;
      world.stepDown();
    }
  }

  /** Screen position of a racer for HUD bubbles (emotes, finish banner), in CSS pixels. */
  screenOf(seat: number): { x: number; y: number } | null {
    const r = this.racers[seat];
    if (!r) return null;
    const e = world.engine!;
    const w = e.getRenderWidth();
    const h = e.getRenderHeight();
    const p = Vector3.Project(r.root.position.add(new Vector3(0, 2.4, 0)), Matrix.Identity(), this.scene.getTransformMatrix(), this.camera.viewport.toGlobal(w, h));
    return { x: (p.x / w) * window.innerWidth, y: (p.y / h) * window.innerHeight };
  }

  dispose(): void {
    this.stopFrame();
    for (const r of this.racers) r?.dispose();
    this.weatherFx?.dispose();
    this.trackView.dispose();
    world.setScene(null, 'menu');
  }
}
