import type { Loadout } from '@inkwheel/proto';
import { ITEMS_BY_ID } from '@inkwheel/catalog';
import { Color3, Color4, CreateBox, CreateCylinder, CreateDisc, CreateSphere, FreeCamera, HemisphericLight, DirectionalLight, Mesh, Scene, StandardMaterial, TransformNode, Vector3 } from './bjs.js';
import { sfx } from '../audio/sound.js';
import { useDevice } from '../stores/session.js';
import { world } from './engine.js';
import { filesFor, loadModels } from './modelLib.js';
import { loadoutKeys } from './racerView.js';
import { buildProp, buildRider, buildVehicle, buildWheel, mat, type RiderAssets, type VehicleAssets } from './models.js';
import { DEFAULT_CIRCLE } from '@inkwheel/sim/light';

/** Home and Locker backdrop: the equipped rider and vehicle on a slow turntable (30 fps). */
export class MenuScene {
  readonly scene: Scene;
  private stage: TransformNode;
  private model: TransformNode | null = null;
  private stop: () => void;
  private key = '';
  private clouds: { n: TransformNode; speed: number }[] = [];
  private motes: { m: Mesh; ph: number; base: number }[] = [];
  private balloons: { n: TransformNode; speed: number; ph: number; x: number }[] = [];
  private confetti: { m: Mesh; vy: number; spin: number; ph: number; x: number }[] = [];
  /** Things placed by sideways position: squeezed toward the middle on narrow (phone) screens so they stay in view. */
  private wide: TransformNode[] = [];
  private halo: Mesh[] = [];
  private cam!: FreeCamera;
  private px = 0;
  private py = 0;
  private hop = 0;
  private t = 0;
  private onMove = (e: PointerEvent) => {
    this.px = (e.clientX / window.innerWidth) * 2 - 1;
    this.py = (e.clientY / window.innerHeight) * 2 - 1;
  };
  /** A tap on empty background makes the racer hop. */
  private onTap = (e: PointerEvent) => {
    if ((e.target as Element | null)?.closest('button,a,input,select,textarea,.card,.panel,.screen-body')) return;
    if (this.hop <= 0) {
      this.hop = 1;
      sfx('tap');
    }
  };

  constructor() {
    this.scene = new Scene(world.engine!);
    this.scene.clearColor = Color4.FromHexString('#8FD8FFFF');
    const hemi = new HemisphericLight('h', new Vector3(0.2, 1, -0.5), this.scene);
    hemi.intensity = 0.9;
    hemi.groundColor = new Color3(0.6, 0.7, 0.65);
    const sun = new DirectionalLight('s', new Vector3(-0.5, -1, 0.7), this.scene);
    sun.intensity = 0.5;
    const cam = (this.cam = new FreeCamera('c', new Vector3(0, 1.9, -7), this.scene));
    cam.setTarget(new Vector3(0, 1.7, 0));
    cam.fov = 0.7;
    this.stage = new TransformNode('stage', this.scene);
    const disc = CreateCylinder('turntable', { diameter: 3.2, height: 0.25, tessellation: 24 }, this.scene);
    disc.material = mat(this.scene, '#004F45');
    disc.parent = this.stage;
    disc.position.y = -0.12;
    const scenery = [['tree_round', -4, 5], ['bush', 3.5, 3], ['tree_pine', 5, 7], ['rock_small', -2.5, 2], ['flower', 2.2, 1.6]] as const;
    const build = () => {
      for (const [k, x, z] of scenery) buildProp(this.scene, k, x, -0.2, z, 0.8, 0);
    };
    build();
    // Models load in the background; the built-in versions stand in until they arrive, then are swapped.
    void loadModels(this.scene, filesFor({ props: scenery.map((s) => s[0]) })).then(() => {
      if (this.scene.isDisposed) return;
      for (const n of this.scene.rootNodes.slice()) if (scenery.some((s) => s[0] === n.name) || n.name === 'model' || n.name === 'parts') n.dispose();
      build();
    });
    this.buildBackdrop();
    window.addEventListener('pointermove', this.onMove, { passive: true });
    window.addEventListener('pointerdown', this.onTap, { passive: true });
    world.setScene(this.scene, 'menu');
    this.stop = world.frame((dt) => this.tick(dt));
  }

  /** Rolling hills, drifting clouds and floating motes behind the racer. */
  private buildBackdrop(): void {
    this.buildSky();
    this.buildParty();
    const hill = (x: number, z: number, d: number, h: number, color: string) => {
      const m = CreateSphere('hill', { diameter: d, segments: 10 }, this.scene);
      m.scaling.y = h / d;
      m.position.set(x, -0.3, z);
      m.material = mat(this.scene, color);
    };
    hill(-7, 14, 14, 4, '#8BE05A');
    hill(6, 18, 18, 6, '#4FCB7A');
    hill(-14, 24, 20, 8, '#2FB59A');
    hill(14, 28, 22, 9, '#2A9DB5');
    hill(0, 34, 30, 12, '#3F7FD0');
    for (let i = 0; i < 6; i++) {
      const n = new TransformNode('cloud', this.scene);
      for (let k = 0; k < 4; k++) {
        const b = CreateSphere('cb', { diameter: 1.6 + Math.random() * 1.2, segments: 6 }, this.scene);
        b.parent = n;
        b.position.set(k * 1.1 - 1.6, Math.random() * 0.4, Math.random() * 0.4);
        b.material = mat(this.scene, '#FFFFFF', { emissive: true });
      }
      n.position.set(-18 + i * 7, 5 + (i % 3) * 1.2, 12 + (i % 2) * 5);
      this.clouds.push({ n, speed: 0.15 + (i % 3) * 0.08 });
    }
    const quality = useDevice.getState().particles;
    for (let i = 0; i < (quality ? 16 : 0); i++) {
      const m = CreateSphere('mote', { diameter: 0.07, segments: 3 }, this.scene);
      m.material = mat(this.scene, '#FFF6B0', { emissive: true });
      m.position.set(-4 + Math.random() * 8, 0.3 + Math.random() * 3, -1 + Math.random() * 5);
      this.motes.push({ m, ph: Math.random() * 6.28, base: m.position.y });
    }
  }

  /** A bright sky dome (blue overhead, warm peach at the horizon), and a glowing sun. */
  private buildSky(): void {
    const dome = CreateSphere('sky', { diameter: 140, segments: 16, sideOrientation: Mesh.BACKSIDE }, this.scene);
    const pos = dome.getVerticesData('position')!;
    const col: number[] = [];
    const top = Color3.FromHexString('#2EA8F5');
    const mid = Color3.FromHexString('#8FD8FF');
    const low = Color3.FromHexString('#FFE3A3');
    const base = Color3.FromHexString('#FFC9DD');
    for (let i = 0; i < pos.length; i += 3) {
      const t = Math.max(0, Math.min(1, pos[i + 1]! / 70));
      const c = t > 0.35 ? Color3.Lerp(mid, top, (t - 0.35) / 0.65) : t > 0.08 ? Color3.Lerp(low, mid, (t - 0.08) / 0.27) : Color3.Lerp(base, low, Math.max(0, t) / 0.08);
      col.push(c.r, c.g, c.b, 1);
    }
    dome.setVerticesData('color', col);
    const dm = new StandardMaterial('skym', this.scene);
    dm.disableLighting = true;
    dm.emissiveColor = Color3.White();
    dm.diffuseColor = Color3.Black();
    dm.backFaceCulling = false;
    dome.material = dm;
    dome.position.y = -8;
    dome.isPickable = false;
    // Sun with two soft halos that breathe.
    const sunN = new TransformNode('sun', this.scene);
    sunN.position.set(13, 8.5, 46);
    this.wide.push(sunN);
    const disc = (d: number, hex: string, a: number) => {
      const m = CreateDisc('sunpart', { radius: d, tessellation: 32 }, this.scene);
      m.material = mat(this.scene, hex, { emissive: true, alpha: a });
      m.parent = sunN;
      return m;
    };
    this.halo.push(disc(7, '#FFF3B0', 0.22), disc(5, '#FFF3B0', 0.35));
    disc(3.2, '#FFE45C', 1);
  }

  /** Balloons drifting up, confetti and stars falling, and a bright grass floor with a winding path. */
  private buildParty(): void {
    const colors = ['#FF4D6D', '#FFB703', '#06D6A0', '#4CC9F0', '#B388FF', '#FF8FAB'];
    const floor = CreateDisc('floor', { radius: 60, tessellation: 40 }, this.scene);
    floor.rotation.x = Math.PI / 2;
    floor.position.y = -0.3;
    floor.material = mat(this.scene, '#7FE04F');
    const pathMat = mat(this.scene, '#FFE08A');
    for (let i = 0; i < 9; i++) {
      const p = CreateBox('path', { width: 1.5, height: 0.04, depth: 1.5 }, this.scene);
      p.position.set(-4 + i * 1.0 + Math.sin(i * 0.8) * 1.2, -0.27, 3.5 + i * 1.6);
      p.rotation.y = Math.sin(i) * 0.4;
      p.material = pathMat;
    }
    // Flower dots scattered on the grass.
    for (let i = 0; i < 26; i++) {
      const f = CreateSphere('fl', { diameter: 0.22, segments: 4 }, this.scene);
      f.position.set(-9 + Math.random() * 18, -0.2, -1 + Math.random() * 14);
      f.material = mat(this.scene, colors[i % colors.length]!, { emissive: true });
    }
    for (let i = 0; i < 6; i++) {
      const n = new TransformNode('balloon', this.scene);
      const b = CreateSphere('bl', { diameter: 0.9, segments: 8 }, this.scene);
      b.scaling.y = 1.2;
      b.material = mat(this.scene, colors[i % colors.length]!, { spec: true });
      b.parent = n;
      const knot = CreateSphere('kn', { diameter: 0.14, segments: 4 }, this.scene);
      knot.position.y = -0.62;
      knot.material = b.material;
      knot.parent = n;
      const str = CreateCylinder('st', { diameter: 0.02, height: 1.4, tessellation: 4 }, this.scene);
      str.position.y = -1.3;
      str.material = mat(this.scene, '#FFFFFF');
      str.parent = n;
      const x = (i % 2 ? 1 : -1) * (2.6 + (i % 3) * 1.1);
      n.position.set(x, 0.5 + i * 0.9, 5 + (i % 3) * 2);
      n.scaling.setAll(0.75);
      this.balloons.push({ n, speed: 0.25 + (i % 3) * 0.08, ph: i * 1.3, x });
    }
    const quality = useDevice.getState().particles;
    for (let i = 0; i < (quality ? 34 : 10); i++) {
      const piece = CreateBox('cf', i % 4 === 0 ? { size: 0.16 } : { width: 0.2, height: 0.02, depth: 0.1 }, this.scene);
      piece.material = mat(this.scene, colors[i % colors.length]!, { emissive: true });
      const x = -7 + Math.random() * 14;
      piece.position.set(x, Math.random() * 7, -2 + Math.random() * 8);
      this.confetti.push({ m: piece, vy: 0.25 + Math.random() * 0.35, spin: 1 + Math.random() * 3, ph: Math.random() * 6.28, x });
    }
  }

  private tick(dt: number): void {
    const s = Math.min(dt, 60) / 1000;
    this.t += s;
    const calm = document.documentElement.classList.contains('reduce-motion');
    // The racer sways, looks toward the pointer and hops when tapped.
    const sway = calm ? 0 : Math.sin(this.t * 0.5) * 0.35;
    const yaw = sway + (calm ? 0 : this.px * 0.6);
    this.stage.rotation.y += (yaw - this.stage.rotation.y) * Math.min(1, s * 4);
    this.stage.rotation.x += ((calm ? 0 : this.py * 0.08) - this.stage.rotation.x) * Math.min(1, s * 4);
    if (this.hop > 0) this.hop = Math.max(0, this.hop - s * 1.8);
    this.stage.position.y = calm ? 0 : Math.sin(this.t * 2) * 0.03 + Math.sin(this.hop * Math.PI) * 0.7;
    // The camera drifts with the pointer for a little depth on every menu.
    this.cam.position.x += ((calm ? 0 : this.px * 0.5) - this.cam.position.x) * Math.min(1, s * 3);
    this.cam.position.y += ((calm ? 1.9 : 1.9 - this.py * 0.25) - this.cam.position.y) * Math.min(1, s * 3);
    // Phones are tall and narrow with a big panel below: keep the racer higher in the frame there.
    const aspect = world.engine!.getRenderWidth() / Math.max(1, world.engine!.getRenderHeight());
    this.cam.setTarget(new Vector3(0, aspect < 0.8 ? 0.8 : 1.7, 0));
    for (const c of this.clouds) {
      c.n.position.x += c.speed * s;
      if (c.n.position.x > 22) c.n.position.x = -22;
    }
    for (const m of this.motes) m.m.position.y = m.base + Math.sin(this.t + m.ph) * 0.25;
    // Phones are narrow: pull the sideways scenery toward the middle so the sun and rainbow stay in view.
    const e = world.engine!;
    const k = Math.max(0.28, Math.min(1, e.getRenderWidth() / Math.max(1, e.getRenderHeight()) / 1.6));
    for (const n of this.wide) n.scaling.x = k;
    if (calm) return;
    this.halo.forEach((h, i) => h.scaling.setAll(1 + Math.sin(this.t * 1.2 + i) * 0.06));
    for (const b of this.balloons) {
      b.n.position.y += b.speed * s;
      if (b.n.position.y > 9) b.n.position.y = -1.5;
      b.n.position.x = b.x * k + Math.sin(this.t * 0.8 + b.ph) * 0.25;
      b.n.rotation.z = Math.sin(this.t + b.ph) * 0.12;
    }
    for (const c of this.confetti) {
      c.m.position.y -= c.vy * s;
      c.m.position.x = c.x * k + Math.sin(this.t * 0.7 + c.ph) * 0.4;
      c.m.rotation.x += c.spin * s;
      c.m.rotation.z += c.spin * 0.6 * s;
      if (c.m.position.y < -0.2) c.m.position.y = 7;
    }
  }

  setLoadout(l: Partial<Loadout>): void {
    const key = JSON.stringify([l.rider, l.vehicle, l.ink]);
    if (key === this.key) return;
    this.key = key;
    this.buildLoadout(l);
    const k = loadoutKeys([l]);
    void loadModels(this.scene, filesFor({ riders: k.riders, vehicles: k.vehicles })).then(() => {
      if (!this.scene.isDisposed && this.key === key) this.buildLoadout(l);
    });
  }

  private buildLoadout(l: Partial<Loadout>): void {
    this.model?.dispose(false, false);
    const m = new TransformNode('model', this.scene);
    m.parent = this.stage;
    const a = (id?: string | null) => ((id ? ITEMS_BY_ID.get(id)?.assets : undefined) ?? {}) as Record<string, unknown>;
    const v = buildVehicle(this.scene, a(l.vehicle) as VehicleAssets, m);
    v.position.y = 0.55;
    const r = buildRider(this.scene, a(l.rider) as RiderAssets, m);
    r.position.set(-0.1, 0.75, 0);
    for (const x of [-0.55, 0.55]) {
      const w = buildWheel(this.scene, DEFAULT_CIRCLE, (a(l.ink).color as string) ?? '#181C1B');
      w.scaling.setAll(0.38);
      w.position.set(x, 0.38, -0.36);
      w.parent = m;
    }
    m.rotation.y = Math.PI;
    this.model = m;
  }

  dispose(): void {
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerdown', this.onTap);
    this.stop();
    this.scene.dispose();
  }
}
