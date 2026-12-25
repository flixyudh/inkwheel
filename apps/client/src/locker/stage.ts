import type { Loadout } from '@inkwheel/proto';
import { ITEMS_BY_ID, WORLDS, type CatalogItem } from '@inkwheel/catalog';
import { Color3, Color4, CreateCylinder, CreatePlane, DirectionalLight, DynamicTexture, Engine, FreeCamera, HemisphericLight, Mesh, Scene, StandardMaterial, TransformNode, Vector3 } from '../game/bjs.js';
import { mat } from '../game/models.js';
import { ALL_GLYPHS, BURSTS } from './glyphs.js';
import { buildRig, loadAllModels, type Rig } from './rig.js';
import { assetsOf, hueShift, lighten } from './util.js';

interface Particle {
  m: Mesh;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  spin: number;
  grow: number;
  local: boolean;
}

const CONFETTI = ['#FFD93B', '#FF6FB5', '#4ADE80', '#3B82F6', '#FC5929'];
const easeOutBack = (t: number) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);

/** The turntable behind the Locker's preview pane: a pedestal, the racer on it, drag to turn, and the selected item playing its effect. */
export class Stage {
  readonly engine: Engine;
  readonly scene: Scene;
  private cam: FreeCamera;
  private turntable: TransformNode;
  private pedTop: StandardMaterial | null = null;
  private rig: Rig | null = null;
  private key = '';
  private item: CatalogItem | null = null;
  private loadout: Partial<Loadout> = {};
  private modelsReady = false;
  private disposed = false;
  private paused = false;
  private angle = 0.6;
  private vel = 0;
  private dragging = false;
  private lastX = 0;
  private idleFor = 0;
  private t = 0;
  private pop = 1;
  private effectT = 0;
  private spawnAcc = 0;
  private particles: Particle[] = [];
  private tex = new Map<string, DynamicTexture>();
  private mats = new Map<string, StandardMaterial>();
  private ro: ResizeObserver;
  private lastFrame = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.engine = new Engine(canvas, true, { alpha: true, antialias: true, stencil: false, preserveDrawingBuffer: false, adaptToDeviceRatio: true });
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0, 0, 0, 0);
    const hemi = new HemisphericLight('h', new Vector3(0.2, 1, -0.4), this.scene);
    hemi.intensity = 0.95;
    hemi.groundColor = new Color3(0.64, 0.68, 0.72);
    const key = new DirectionalLight('k', new Vector3(-0.6, -1, 0.5), this.scene);
    key.intensity = 0.55;
    const fill = new DirectionalLight('f', new Vector3(0.7, -0.4, -0.3), this.scene);
    fill.intensity = 0.25;
    this.cam = new FreeCamera('c', new Vector3(0, 2.1, -6.6), this.scene);
    this.cam.setTarget(new Vector3(0, 1.0, 0));
    this.cam.fov = 0.62;
    this.turntable = new TransformNode('turntable', this.scene);
    this.buildPedestal();
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('keydown', this.onKey);
    this.ro = new ResizeObserver(() => this.engine.resize());
    this.ro.observe(canvas);
    this.engine.runRenderLoop(() => this.frame());
    void loadAllModels(this.scene).then(() => {
      if (this.disposed) return;
      this.modelsReady = true;
      this.rebuild(true);
    });
  }

  // -------------------------------------------------------------- input
  private onDown = (e: PointerEvent) => {
    this.dragging = true;
    this.lastX = e.clientX;
    this.vel = 0;
    this.idleFor = 0;
    this.canvas.setPointerCapture(e.pointerId);
  };
  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastX;
    this.lastX = e.clientX;
    this.angle += dx * 0.012;
    this.vel = dx * 0.012 * 60;
    this.idleFor = 0;
  };
  private onUp = (e: PointerEvent) => {
    this.dragging = false;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
  };
  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') this.vel = -2.4;
    else if (e.key === 'ArrowRight') this.vel = 2.4;
    else return;
    this.idleFor = 0;
    e.preventDefault();
  };

  // -------------------------------------------------------------- scene
  private buildPedestal(): void {
    const base = CreateCylinder('base', { diameter: 3.7, height: 0.28, tessellation: 40 }, this.scene);
    base.material = mat(this.scene, '#181C1B');
    base.position.y = -0.14;
    base.parent = this.turntable;
    const top = CreateCylinder('top', { diameter: 3.45, height: 0.08, tessellation: 40 }, this.scene);
    this.pedTop = new StandardMaterial('pedTop', this.scene);
    this.pedTop.diffuseColor = Color3.FromHexString('#0F5C4C');
    this.pedTop.emissiveColor = Color3.FromHexString('#0F5C4C').scale(0.35);
    this.pedTop.specularColor = new Color3(0.05, 0.05, 0.05);
    top.material = this.pedTop;
    top.position.y = 0.02;
    top.parent = this.turntable;
    const ring = CreateCylinder('ring', { diameter: 2.9, height: 0.09, tessellation: 40 }, this.scene);
    ring.material = mat(this.scene, '#FFFFFF', { alpha: 0.9 });
    ring.position.y = 0.03;
    ring.parent = this.turntable;
    const inner = CreateCylinder('inner', { diameter: 2.7, height: 0.1, tessellation: 40 }, this.scene);
    inner.material = this.pedTop;
    inner.position.y = 0.035;
    inner.parent = this.turntable;
  }

  private accent(it: CatalogItem | null): string {
    const w = it?.set?.startsWith('world_') ? WORLDS.find((x) => x.key === it.set!.slice(6)) : undefined;
    return w?.accent ?? '#0F5C4C';
  }

  /** What to show: the equipped loadout with the previewed item swapped into its slot. */
  private composite(): Partial<Loadout> {
    const l = { ...this.loadout };
    const it = this.item;
    if (!it) return l;
    if (it.slot === 'rider') l.rider = it.id;
    else if (it.slot === 'vehicle') l.vehicle = it.id;
    else if (it.slot === 'ink') l.ink = it.id;
    return l;
  }

  private rebuild(force = false): void {
    const l = this.composite();
    const key = `${l.rider ?? ''}|${l.vehicle ?? ''}|${l.ink ?? ''}|${this.modelsReady ? 1 : 0}`;
    if (!force && key === this.key) return;
    this.key = key;
    this.clearParticles();
    this.rig?.root.dispose();
    this.rig = buildRig(this.scene, { rider: l.rider, vehicle: l.vehicle, ink: l.ink }, this.turntable);
    this.rig.root.position.y = 0.55;
    this.rig.root.scaling.setAll(1.25);
    this.pop = 0;
  }

  /** Shows `item` on the stage, wearing the player's equipped loadout. */
  show(item: CatalogItem | null, loadout: Partial<Loadout>): void {
    this.item = item;
    this.loadout = loadout;
    this.effectT = 0;
    this.spawnAcc = 0;
    this.clearParticles();
    this.pedTop?.diffuseColor.copyFrom(Color3.FromHexString(this.accent(item)));
    this.pedTop?.emissiveColor.copyFrom(Color3.FromHexString(this.accent(item)).scale(0.3));
    const before = this.key;
    this.rebuild();
    if (this.key === before) this.pop = 0.4; // same model, still give the change a little pop
  }

  setPaused(p: boolean): void {
    this.paused = p;
  }

  // -------------------------------------------------------------- particles
  private glyphMat(glyph: string, color: string): StandardMaterial {
    const k = `${glyph}:${color}`;
    let m = this.mats.get(k);
    if (m) return m;
    const g = ALL_GLYPHS[glyph] ?? ALL_GLYPHS.dots!;
    const t = new DynamicTexture(`gt${k}`, { width: 96, height: 96 }, this.scene, true);
    const ctx = t.getContext() as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 96, 96);
    ctx.save();
    ctx.scale(4, 4);
    const p = new Path2D(g.d);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (g.line) {
      ctx.strokeStyle = '#181C1B';
      ctx.lineWidth = 5.2;
      ctx.stroke(p);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.6;
      ctx.stroke(p);
    } else {
      ctx.fillStyle = color;
      ctx.fill(p, 'evenodd');
      ctx.strokeStyle = '#181C1B';
      ctx.lineWidth = 1.7;
      ctx.stroke(p);
    }
    ctx.restore();
    t.update();
    t.hasAlpha = true;
    this.tex.set(k, t);
    m = new StandardMaterial(`gm${k}`, this.scene);
    m.diffuseTexture = t;
    m.useAlphaFromDiffuseTexture = true;
    m.emissiveColor = new Color3(1, 1, 1);
    m.disableLighting = true;
    m.backFaceCulling = false;
    this.mats.set(k, m);
    return m;
  }

  private emit(glyph: string, color: string, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, spin: number, grow: number, local: boolean): void {
    const m = CreatePlane('p', { size: 1 }, this.scene);
    m.material = this.glyphMat(glyph, color);
    m.billboardMode = Mesh.BILLBOARDMODE_ALL;
    m.isPickable = false;
    m.parent = local && this.rig ? this.rig.root : this.turntable;
    m.position.set(x, y, z);
    m.scaling.setAll(size);
    this.particles.push({ m, vx, vy, vz, age: 0, life, size, spin, grow, local });
  }

  private clearParticles(): void {
    for (const p of this.particles) p.m.dispose();
    this.particles = [];
  }

  private stepParticles(dt: number, gravity: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.age += dt;
      if (p.age >= p.life) {
        p.m.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= gravity * dt;
      p.m.position.x += p.vx * dt;
      p.m.position.y += p.vy * dt;
      p.m.position.z += p.vz * dt;
      const k = p.age / p.life;
      p.m.scaling.setAll(p.size * (1 + p.grow * k));
      p.m.rotation.z += p.spin * dt;
      p.m.visibility = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    }
  }

  // -------------------------------------------------------------- effects
  private emitBurst(effect: string, color: string, id: string): void {
    const sp = BURSTS[effect] ?? BURSTS.pop!;
    const acc = hueShift(color, 40);
    const top = (this.rig?.top ?? 0.6) * 1.25 + 0.9;
    const palette = sp.glyph === 'confetti' ? [color, acc, lighten(color, 0.4), ...CONFETTI] : [color, acc, lighten(color, 0.35)];
    for (let i = 0; i < sp.n; i++) {
      const a = (i / sp.n) * Math.PI * 2 + (id.length % 7);
      const r = Math.random();
      let vx: number;
      let vy: number;
      let vz: number;
      let y = top;
      if (sp.shape === 'ring') {
        vx = Math.cos(a) * sp.speed;
        vz = Math.sin(a) * sp.speed;
        vy = effect === 'flower' ? 0.9 : 0;
        y = effect === 'ring' ? 0.35 : top - 0.4;
      } else if (sp.shape === 'fan') {
        vx = Math.cos(a) * sp.speed * 0.45 * r;
        vz = Math.sin(a) * sp.speed * 0.45 * r;
        vy = sp.speed * (0.7 + r * 0.6);
      } else {
        const el = (Math.random() - 0.5) * Math.PI;
        vx = Math.cos(a) * Math.cos(el) * sp.speed * (0.5 + r * 0.6);
        vz = Math.sin(a) * Math.cos(el) * sp.speed * (0.5 + r * 0.6);
        vy = Math.sin(el) * sp.speed * (0.5 + r * 0.6);
      }
      this.emit(sp.glyph, palette[i % palette.length]!, 0, y, 0, vx, vy, vz, sp.life * (0.8 + r * 0.4), sp.size, (Math.random() - 0.5) * sp.spin * 2, effect === 'puff' || effect === 'ring' ? 1.2 : 0.2, false);
    }
  }

  private tickEffect(dt: number): void {
    const it = this.item;
    const rig = this.rig;
    if (!it || !rig) return;
    const a = assetsOf(it);
    this.effectT += dt;
    if (it.slot === 'trail') {
      const c = (a.color as string) ?? '#FFFFFF';
      const dens = (a.density as number | undefined) ?? 1;
      this.spawnAcc += dt * 20 * dens;
      while (this.spawnAcc >= 1) {
        this.spawnAcc -= 1;
        const col = Math.random() < 0.5 ? c : lighten(c, 0.35);
        this.emit((a.particle as string) ?? 'dots', col, -0.75, 0.25 + Math.random() * 0.35, (Math.random() - 0.5) * 0.35, -1.5 - Math.random() * 0.6, 0.35 + Math.random() * 0.4, (Math.random() - 0.5) * 0.3, 1.2, 0.2 + Math.random() * 0.13, (Math.random() - 0.5) * 3, -0.35, true);
      }
      this.stepParticles(dt, 0);
    } else if (it.slot === 'burst') {
      if (this.effectT === dt || this.effectT > 1.9) {
        this.effectT = 0.0001;
        this.emitBurst((a.effect as string) ?? 'pop', (a.color as string) ?? '#FFFFFF', it.id);
      }
      this.stepParticles(dt, BURSTS[(a.effect as string) ?? 'pop']?.gravity ?? 0);
    } else if (it.slot === 'pose' || it.slot === 'emote') {
      const r = rig.rider;
      if (r) this.animateRider(r, (a.anim as string) ?? 'jump', it.slot === 'emote');
      if (it.slot === 'pose' && (a.anim as string) === 'victory' && this.effectT % 2.4 < dt) this.emitBurst('confetti', '#FFD93B', it.id);
      this.stepParticles(dt, 6);
    } else this.stepParticles(dt, 0);
  }

  private animateRider(r: TransformNode, anim: string, emote: boolean): void {
    const base = (this.rig?.vehicle ? 0.3 + this.rig.top * 0.7 : 0);
    const t = this.effectT;
    const p = Math.max(0, Math.sin(t * 2.6));
    r.rotation.set(0, 0, 0);
    r.scaling.setAll(1);
    r.position.set(-0.1, base, 0);
    if (emote) {
      r.position.y = base + Math.abs(Math.sin(t * 5)) * 0.18;
      r.rotation.z = Math.sin(t * 6) * 0.1;
      return;
    }
    switch (anim) {
      case 'dab':
        r.rotation.z = -0.55 * p;
        r.rotation.x = 0.35 * p;
        break;
      case 'bow':
        r.rotation.x = 0.95 * p;
        break;
      case 'point':
        r.rotation.z = 0.3 * p;
        r.rotation.y = -0.4 * p;
        r.position.y = base + 0.05 * p;
        break;
      case 'spin':
        r.rotation.y = t * 7;
        r.position.y = base + 0.1 * Math.abs(Math.sin(t * 2));
        break;
      case 'victory':
        r.position.y = base + 0.32 * Math.abs(Math.sin(t * 3.3));
        r.scaling.setAll(1 + 0.12 * p);
        r.rotation.z = Math.sin(t * 6.6) * 0.12;
        break;
      default:
        r.position.y = base + 0.55 * Math.abs(Math.sin(t * 3.1));
        r.scaling.set(1 - 0.08 * Math.abs(Math.cos(t * 3.1)), 1 + 0.1 * Math.abs(Math.sin(t * 3.1)), 1);
    }
  }

  // -------------------------------------------------------------- loop
  private frame(): void {
    if (this.disposed || this.paused || document.hidden) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - (this.lastFrame || now)) / 1000);
    this.lastFrame = now;
    this.t += dt;
    if (!this.dragging) {
      this.idleFor += dt;
      this.angle += this.vel * dt;
      this.vel *= Math.pow(0.04, dt);
      if (this.idleFor > 1.6 && Math.abs(this.vel) < 0.3) this.angle += 0.55 * dt;
    }
    this.turntable.rotation.y = this.angle;
    const rig = this.rig;
    if (rig) {
      // Idle bounce and a slowly turning wheel; a change of item pops in with a little overshoot.
      this.pop = Math.min(1, this.pop + dt / 0.38);
      const s = 1.25 * (0.8 + 0.2 * easeOutBack(this.pop));
      rig.root.scaling.setAll(s);
      rig.root.position.y = 0.55 + Math.sin(this.t * 2.2) * 0.04;
      rig.axle.rotation.z -= dt * 1.4;
      rig.body.rotation.z = Math.sin(this.t * 1.6) * 0.012;
      if (!this.item || (this.item.slot !== 'pose' && this.item.slot !== 'emote') || !rig.rider) {
        if (rig.rider) {
          rig.rider.rotation.set(0, 0, 0);
          rig.rider.scaling.setAll(1);
          rig.rider.position.set(-0.1, rig.vehicle ? 0.3 + rig.top * 0.7 : 0, 0);
        }
      }
    }
    this.tickEffect(dt);
    this.scene.render();
  }

  dispose(): void {
    this.disposed = true;
    this.ro.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onUp);
    this.canvas.removeEventListener('keydown', this.onKey);
    this.engine.stopRenderLoop();
    this.scene.dispose();
    this.engine.dispose();
  }
}

export const stageItem = (id: string | null) => (id ? ITEMS_BY_ID.get(id) ?? null : null);
