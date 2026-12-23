import { Color3, CreateBox, CreateDisc, HemisphericLight, type Mesh, type Scene, StandardMaterial } from './bjs.js';

/** What each weather looks like. Physics lives in the config (packages/config weather.types); this is only the look. */
interface Look {
  kind: 'streak' | 'flake' | 'dust' | 'leaf' | 'none';
  /** Particles on the high preset (medium is 60 %, low 30 %). */
  count: number;
  color: string;
  /** Fall speed (units/s, positive = down) and sideways speed before the wind sign. */
  fall: number;
  side: number;
  fog?: { color: string; density: number };
  lightning?: boolean;
}

export const LOOKS: Record<string, Look> = {
  rain: { kind: 'streak', count: 220, color: '#BFD4E6', fall: 34, side: 4, fog: { color: '#7C8A99', density: 0.012 } },
  storm: { kind: 'streak', count: 320, color: '#C7D8EA', fall: 42, side: 14, fog: { color: '#4F5B69', density: 0.02 }, lightning: true },
  snow: { kind: 'flake', count: 200, color: '#FFFFFF', fall: 2.6, side: 1.2, fog: { color: '#DDE6EF', density: 0.014 } },
  wind: { kind: 'leaf', count: 70, color: '#E8F1E0', fall: 0.3, side: 16 },
  fog: { kind: 'none', count: 0, color: '#fff', fall: 0, side: 0, fog: { color: '#C9D1D8', density: 0.045 } },
  sandstorm: { kind: 'dust', count: 260, color: '#D9B26F', fall: 0.6, side: 24, fog: { color: '#B98F4C', density: 0.05 } },
};

interface P {
  x: number;
  y: number;
  z: number;
  ph: number;
}

const BOX = { x: 24, y: 13, zNear: -9, zFar: 10 };

/**
 * Weather particles and fog for a race. A fixed pool of instanced shapes wraps around the camera, so the
 * cost stays flat however long the track is. Weather ids without a look here just run their physics.
 */
export class WeatherFx {
  private pool: P[] = [];
  private inst: Mesh[] = [];
  private template: Mesh | null = null;
  private look: Look | null;
  private dir: 1 | -1;
  private flash = 0;
  private nextBolt = 3;
  private t = 0;
  private hemi: HemisphericLight | null;
  private baseHemi = 0;

  constructor(
    private scene: Scene,
    id: string,
    windDir: 1 | -1,
    private opts: { particles: boolean; preset: 'low' | 'medium' | 'high'; reduceMotion: boolean },
  ) {
    this.look = LOOKS[id] ?? null;
    this.dir = windDir;
    this.hemi = (scene.getLightByName('sky') as HemisphericLight | null) ?? null;
    this.baseHemi = this.hemi?.intensity ?? 0;
    const L = this.look;
    if (!L) return;
    if (L.fog) {
      scene.fogMode = 2; // exponential squared
      scene.fogColor = Color3.FromHexString(L.fog.color);
      scene.fogDensity = L.fog.density;
      // Dim the light a little so weather reads as weather and not as a filter.
      if (this.hemi) this.hemi.intensity = this.baseHemi * (id === 'storm' ? 0.65 : id === 'fog' ? 0.9 : 0.85);
      this.baseHemi = this.hemi?.intensity ?? 0;
    }
    if (L.kind === 'none' || !opts.particles) return;
    const k = opts.preset === 'high' ? 1 : opts.preset === 'medium' ? 0.6 : 0.3;
    const n = Math.round(L.count * k * (opts.reduceMotion ? 0.5 : 1));
    const mat = new StandardMaterial('wxm', scene);
    mat.disableLighting = true;
    mat.emissiveColor = Color3.FromHexString(L.color);
    mat.alpha = L.kind === 'dust' ? 0.35 : 0.75;
    mat.backFaceCulling = false;
    mat.fogEnabled = false;
    this.template =
      L.kind === 'streak' ? CreateBox('wx', { width: 0.05, height: 1.0, depth: 0.05 }, scene)
      : L.kind === 'dust' ? CreateBox('wx', { width: 1.1, height: 0.03, depth: 0.03 }, scene)
      : L.kind === 'leaf' ? CreateBox('wx', { width: 0.7, height: 0.02, depth: 0.02 }, scene)
      : CreateDisc('wx', { radius: 0.16, tessellation: 8 }, scene);
    this.template.material = mat;
    this.template.isVisible = false;
    this.template.isPickable = false;
    for (let i = 0; i < n; i++) {
      const m = this.template.createInstance(`wx${i}`);
      m.isPickable = false;
      this.inst.push(m as unknown as Mesh);
      this.pool.push({ x: (Math.random() * 2 - 1) * BOX.x, y: (Math.random() * 2 - 1) * BOX.y, z: BOX.zNear + Math.random() * (BOX.zFar - BOX.zNear), ph: Math.random() * 6.28 });
    }
  }

  /** `dt` is milliseconds since the last frame; `camX`/`camY` is where the camera is. */
  update(dt: number, camX: number, camY: number): void {
    const L = this.look;
    if (!L) return;
    const s = Math.min(dt, 50) / 1000;
    this.t += s;
    if (L.lightning && this.hemi && !this.opts.reduceMotion) {
      this.nextBolt -= s;
      if (this.nextBolt <= 0) {
        this.flash = 1;
        this.nextBolt = 3 + Math.random() * 5;
      }
      this.flash = Math.max(0, this.flash - s * 5);
      this.hemi.intensity = this.baseHemi + this.flash * 1.1 * (Math.random() > 0.5 ? 1 : 0.7);
    }
    // Wind blows toward +x for a tailwind, -x for a headwind.
    const vx = L.side * this.dir;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i]!;
      const m = this.inst[i]!;
      p.x += (vx + (L.kind === 'flake' ? Math.sin(this.t * 1.3 + p.ph) * 0.8 : 0)) * s;
      p.y -= (L.fall + (L.kind === 'leaf' ? Math.sin(this.t * 2 + p.ph) * 1.5 : 0)) * s;
      // Wrap around the camera box.
      if (p.x - camX > BOX.x) p.x -= BOX.x * 2;
      else if (p.x - camX < -BOX.x) p.x += BOX.x * 2;
      if (p.y - camY < -BOX.y) p.y += BOX.y * 2;
      else if (p.y - camY > BOX.y) p.y -= BOX.y * 2;
      m.position.set(p.x, p.y, p.z);
      if (L.kind === 'streak') m.rotation.z = Math.atan2(vx, L.fall) * -1;
    }
  }

  /** Puts the scene's fog and light back (the scene is normally disposed with the race). */
  dispose(): void {
    if (this.hemi) this.hemi.intensity = this.baseHemi;
    this.scene.fogMode = 0;
    this.template?.dispose(false, true);
    for (const m of this.inst) m.dispose();
  }
}
