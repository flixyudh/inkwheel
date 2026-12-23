import { LOOKS, addSky, type Look } from './atmosphere.js';
import { WORLDS } from '@inkwheel/catalog';
import { moverPose, type Mover, type Piece, type Surface, type Track } from '@inkwheel/sim/light';
import { Color3, Color4, CreateBox, CreateCylinder, CreateDisc, CreatePlane, CreateSphere, DirectionalLight, DynamicTexture, Texture, HemisphericLight, Mesh, Scene, ShadowGenerator, StandardMaterial, TransformNode, Vector3, VertexData } from './bjs.js';
import { MANIFEST, place } from './modelLib.js';
import { buildProp, mat } from './models.js';

/** Depth of the playable strip (racer lanes sit at z 0 to 4). */
const Z_FRONT = -0.8;
const Z_BACK = 5.2;

const SURFACE_COLOR: Record<Surface, string> = {
  road: '#8D8D8D',
  grass: '#7BC96F',
  wood: '#C8A165',
  stone: '#A1A1A1',
  metal: '#90A4AE',
  ice: '#B3E5FC',
  snow: '#FFFFFF',
  mud: '#6D4C41',
  sand: '#E9C46A',
  bounce: '#FF6FB5',
  conveyor: '#546E7A',
  rail: '#FFD54F',
  glass: '#CFE8FF',
  cloud: '#FFFFFF',
  candy: '#FFB3D9',
  caramel: '#C68642',
  coral: '#FF8A65',
  span: '#80DEEA',
};

/** Colour-blind palettes keep obstacles readable (each also has an icon on the HUD hint). */
const CB: Record<string, Partial<Record<Surface, string>>> = {
  protanopia: { bounce: '#0072B2', mud: '#5E4B00', rail: '#F0E442', conveyor: '#56B4E9' },
  deuteranopia: { bounce: '#0072B2', mud: '#5E4B00', rail: '#F0E442', grass: '#A6A600' },
  tritanopia: { bounce: '#D55E00', ice: '#E0E0E0', rail: '#CC79A7', span: '#009E73' },
};

const ZONE_COLOR: Record<string, [string, number]> = {
  water: ['#2E86DE', 0.45],
  mud: ['#6D4C41', 0.6],
  sand: ['#E9C46A', 0.5],
  snow: ['#FFFFFF', 0.6],
  kelp: ['#2E8B57', 0.35],
  caramel: ['#C68642', 0.55],
  wind: ['#E0F7FA', 0.18],
  lift: ['#B2EBF2', 0.22],
  lava: ['#FF5722', 0.85],
};

/** Rounds the sharp corners of a polyline for drawing only (physics keeps the exact points). Deviation stays under ~0.2. */
function roundCorners(pts: number[], maxR = 0.6): number[] {
  const n = pts.length / 2;
  if (n < 3) return pts;
  const out: number[] = [pts[0]!, pts[1]!];
  for (let i = 1; i < n - 1; i++) {
    const vx = pts[i * 2]!, vy = pts[i * 2 + 1]!;
    const ax = pts[i * 2 - 2]!, ay = pts[i * 2 - 1]!;
    const bx = pts[i * 2 + 2]!, by = pts[i * 2 + 3]!;
    const d1 = Math.hypot(ax - vx, ay - vy), d2 = Math.hypot(bx - vx, by - vy);
    if (d1 < 1e-6 || d2 < 1e-6) { out.push(vx, vy); continue; }
    const dot = ((ax - vx) * (bx - vx) + (ay - vy) * (by - vy)) / (d1 * d2);
    if (dot < -0.985) { out.push(vx, vy); continue; } // already almost straight
    const r = Math.min(maxR, d1 * 0.45, d2 * 0.45);
    const p0x = vx + ((ax - vx) / d1) * r, p0y = vy + ((ay - vy) / d1) * r;
    const p2x = vx + ((bx - vx) / d2) * r, p2y = vy + ((by - vy) / d2) * r;
    for (let k = 0; k <= 4; k++) {
      const t = k / 4, u = 1 - t;
      out.push(u * u * p0x + 2 * u * t * vx + t * t * p2x, u * u * p0y + 2 * u * t * vy + t * t * p2y);
    }
  }
  out.push(pts[(n - 1) * 2]!, pts[(n - 1) * 2 + 1]!);
  return out;
}

/** A box with rounded edges (a subdivided cube pushed onto an inner box), so obstacles read as solid objects, not slabs. */
function roundedBox(scene: Scene, name: string, w: number, h: number, d: number, r: number): Mesh {
  const N = 6;
  const hx = w / 2, hy = h / 2, hz = d / 2;
  r = Math.min(r, hx * 0.9, hy * 0.9, hz * 0.9);
  const ix = hx - r, iy = hy - r, iz = hz - r;
  const pos: number[] = [];
  const idx: number[] = [];
  const faces: [number, number][] = [[0, 1], [0, 2], [1, 2]];
  for (const axis of [0, 1, 2]) {
    for (const sign of [-1, 1]) {
      const [ua, va] = [0, 1, 2].filter((a) => a !== axis) as [number, number];
      const base = pos.length / 3;
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const p = [0, 0, 0];
        p[axis] = sign;
        p[ua] = (i / N) * 2 - 1;
        p[va] = (j / N) * 2 - 1;
        const q = [p[0]! * hx, p[1]! * hy, p[2]! * hz];
        const c = [Math.max(-ix, Math.min(ix, q[0]!)), Math.max(-iy, Math.min(iy, q[1]!)), Math.max(-iz, Math.min(iz, q[2]!))];
        const dx = q[0]! - c[0]!, dy = q[1]! - c[1]!, dz = q[2]! - c[2]!;
        const len = Math.hypot(dx, dy, dz) || 1;
        pos.push(c[0]! + (dx / len) * r, c[1]! + (dy / len) * r, c[2]! + (dz / len) * r);
      }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const a = base + j * (N + 1) + i, b = a + 1, c = a + N + 1, e = c + 1;
        if ((axis + (sign > 0 ? 1 : 0)) % 2 === 0) idx.push(a, b, e, a, e, c);
        else idx.push(a, e, b, a, c, e);
      }
    }
  }
  void faces;
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.indices = idx;
  const normals: number[] = [];
  VertexData.ComputeNormals(pos, idx, normals);
  vd.normals = normals;
  vd.applyToMesh(mesh);
  return mesh;
}

export interface TrackViewOpts {
  colorBlind?: string;
  shadows?: boolean;
  night?: boolean;
}


/** Photo detail (luminance only, so the surface colour that signals grip stays readable) per surface. */
const DETAIL: Partial<Record<Surface, string>> = { grass: 'grass', road: 'road', stone: 'stone', coral: 'stone', metal: 'metal', conveyor: 'metal', rail: 'metal', mud: 'mud', caramel: 'mud', sand: 'sand', wood: 'wood', snow: 'snow' };
const detailTex = new WeakMap<Scene, Map<string, Texture>>();
function detailFor(scene: Scene, name: string): Texture {
  let m = detailTex.get(scene);
  if (!m) detailTex.set(scene, (m = new Map()));
  let t = m.get(name);
  if (!t) {
    t = new Texture(`/tex/${name}.jpg`, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE);
    t.anisotropicFilteringLevel = 4;
    t.level = 1.55;
    m.set(name, t);
  }
  return t;
}

/** A soft dark blob under trees and rocks so they sit on the ground instead of floating. */
const blobTex = new WeakMap<Scene, DynamicTexture>();
function blobFor(scene: Scene): DynamicTexture {
  let t = blobTex.get(scene);
  if (!t) {
    t = new DynamicTexture('blob', 64, scene, true);
    const c = t.getContext() as CanvasRenderingContext2D;
    const g = c.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(0,0,0,0.55)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
    t.hasAlpha = true;
    t.update();
    blobTex.set(scene, t);
  }
  return t;
}
const GROUNDED = new Set(['tree_round', 'tree_pine', 'tree_snow', 'jungle_tree', 'dead_tree', 'palm', 'bush', 'rock_small', 'rock_big', 'rock_moss', 'rock_snow', 'rock_lava', 'cactus', 'stump', 'barn', 'windmill', 'tent']);

export class TrackView {
  readonly root: TransformNode;
  readonly shadow: ShadowGenerator | null = null;
  private movers: { m: Mover; mesh: Mesh }[] = [];
  private crumbles: { piece: Piece; mesh: Mesh }[] = [];

  constructor(
    readonly scene: Scene,
    readonly track: Track,
    opts: TrackViewOpts = {},
  ) {
    const world = WORLDS.find((w) => w.id === track.worldId) ?? WORLDS[0]!;
    this.root = new TransformNode('track', scene);
    const sky: [string, string] = opts.night ? ['#0B1026', '#2B3A67'] : world.sky;
    const base = LOOKS[world.key] ?? LOOKS.meadow!;
    const look: Look = opts.night ? { ...base, haze: '#0B1026', ridges: ['#0C1230', '#131B42', '#1D2858'], night: true, sun: '#8FA8FF' } : base;
    scene.clearColor = Color4.FromHexString(`${look.haze}FF`);
    addSky(scene, look, world.key, opts.night ? 0.25 : 1);
    scene.ambientColor = Color3.FromHexString(sky[1]);
    const hemi = new HemisphericLight('sky', new Vector3(0.2, 1, -0.4), scene);
    hemi.intensity = opts.night ? 0.45 : 0.85;
    hemi.groundColor = Color3.FromHexString(world.ground).scale(0.5);
    const sun = new DirectionalLight('sun', new Vector3(-0.4, -1, 0.6), scene);
    sun.intensity = opts.night ? 0.25 : 0.8;
    sun.diffuse = Color3.FromHexString(look.sun);
    if (opts.shadows) {
      sun.position.set(0, 40, -20);
      this.shadow = new ShadowGenerator(1024, sun);
      this.shadow.useBlurExponentialShadowMap = false;
      this.shadow.usePoissonSampling = true;
    }
        this.buildBackdrop(look, world.ground);
    const palette = { ...SURFACE_COLOR, ...(CB[opts.colorBlind ?? ''] ?? {}) };
    for (const piece of track.pieces) {
      const mesh = this.buildPiece(piece, palette[track.surfaceOverride ?? piece.surface] ?? '#999999', world.ground);
      if (piece.crumbleTicks) this.crumbles.push({ piece, mesh });
    }
    for (const z of track.zones) this.buildZone(z.kind, z.x0, z.x1, z.y0, z.y1);
    for (const m of track.movers) this.movers.push({ m, mesh: this.buildMover(m, palette) });
    for (const c of track.checkpoints) this.buildCheckpoint(c.x, c.sy);
    this.buildFinish(track.finishX);
    for (const d of track.decorations) {
      // Anything big placed between the camera and the lane would hide the racers; keep it behind the track instead.
      const bigOne = ['tree_round', 'tree_pine', 'tree_snow', 'jungle_tree', 'palm', 'barn', 'windmill', 'rock_big', 'mesa', 'dead_tree'].includes(d.model);
      const z = bigOne && d.z < Z_FRONT + 0.5 ? Z_BACK + 2 + Math.abs(d.z) * 0.4 : d.z;
      buildProp(scene, d.model, d.x, d.y, z, d.scale, d.rotY).parent = this.root;
      this.contactShadow(d.model, d.x, d.y, z, d.scale);
    }
    this.buildGroundCover();
    this.buildDressing(world.props);
  }

  /** Far scenery behind the track: the world's own props, small and sparse, so the horizon is never empty. */
  private buildDressing(keys: string[]): void {
    if (!keys.length) return;
    const span = this.track.finishX - this.track.start.x;
    const step = 9;
    let seed = this.track.worldId * 7919 + 17;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    for (let x = this.track.start.x - 10; x < this.track.finishX + 20; x += step * (0.7 + rnd() * 0.8)) {
      const key = keys[Math.floor(rnd() * keys.length)]!;
      const z = Z_BACK + 6 + rnd() * 16;
      const y = this.groundAt(Math.max(this.track.start.x, Math.min(this.track.finishX, x))) - 0.2;
      const sc = 0.55 + rnd() * 0.55;
      const n = buildProp(this.scene, key, x, y, z, sc, rnd() * 6.28);
      n.parent = this.root;
      this.contactShadow(key, x, y, z, sc);
    }
    // Near scenery hugging the track edge: rocks, bushes and props a few metres behind the lanes.
    for (let x = this.track.start.x - 5; x < this.track.finishX + 10; x += 3.5 + rnd() * 5.5) {
      const key = keys[Math.floor(rnd() * keys.length)]!;
      const z = Z_BACK + 1.4 + rnd() * 3.2;
      const gx = Math.max(this.track.start.x, Math.min(this.track.finishX, x));
      const sc = 0.35 + rnd() * 0.45;
      const gy = this.groundAt(gx) - 0.1;
      const n = buildProp(this.scene, key, x, gy, z, sc, rnd() * 6.28);
      n.parent = this.root;
      this.contactShadow(key, x, gy, z, sc);
    }
    void span;
  }


  /** A soft blob on the ground under a prop; sized from its scale. */
  private contactShadow(key: string, x: number, y: number, z: number, scale: number): void {
    if (!GROUNDED.has(key)) return;
    const d = CreateDisc('contact', { radius: 1, tessellation: 16 }, this.scene);
    d.rotation.x = Math.PI / 2;
    const big = ['tree_round', 'tree_pine', 'tree_snow', 'jungle_tree', 'palm', 'barn', 'windmill', 'rock_big'].includes(key);
    const r = (big ? 2.2 : 1) * scale * 1.5;
    d.scaling.set(r, r, 1);
    d.position.set(x, y + 0.05, z);
    let m = this.scene.getMaterialByName('contactm') as StandardMaterial | null;
    if (!m) {
      m = new StandardMaterial('contactm', this.scene);
      m.disableLighting = true;
      m.emissiveColor = Color3.Black();
      m.diffuseColor = Color3.Black();
      m.opacityTexture = blobFor(this.scene);
      m.zOffset = -2;
      m.backFaceCulling = false;
      m.fogEnabled = true;
    }
    d.material = m;
    d.parent = this.root;
    d.isPickable = false;
    d.freezeWorldMatrix();
  }

  private surfaceAt(x: number): string | null {
    let best = -Infinity;
    let surf: string | null = null;
    for (const p of this.track.pieces) {
      for (let i = 0; i + 3 < p.pts.length; i += 2) {
        const x0 = p.pts[i]!;
        const x1 = p.pts[i + 2]!;
        if (x1 !== x0 && x >= Math.min(x0, x1) && x <= Math.max(x0, x1)) {
          const y = p.pts[i + 1]! + ((x - x0) / (x1 - x0)) * (p.pts[i + 3]! - p.pts[i + 1]!);
          if (y > best) {
            best = y;
            surf = p.surface;
          }
        }
      }
    }
    return surf;
  }

  /** Grass tufts, flowers and pebbles along the edges of the lane so the ground has texture, not just colour. */
  private buildGroundCover(): void {
    let seed = this.track.worldId * 4099 + 29;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    for (let x = this.track.start.x - 4; x < this.track.finishX + 8; x += 2.6 + rnd() * 3.6) {
      const cx = Math.max(this.track.start.x, Math.min(this.track.finishX, x));
      const surf = this.surfaceAt(cx);
      const y = this.groundAt(cx);
      const sc = 0.6 + rnd() * 0.8;
      if (surf === 'grass') {
        const key = rnd() < 0.78 ? 'grass_tuft' : rnd() < 0.5 ? 'flower' : 'bush';
        const n = buildProp(this.scene, key, x, y - 0.05, Z_BACK - 0.5 - rnd() * 0.9, key === 'bush' ? sc * 0.45 : sc, rnd() * 6.28);
        n.parent = this.root;
        if (rnd() < 0.4) buildProp(this.scene, 'grass_tuft', x + 0.7, y - 0.05, Z_FRONT + 0.1, sc * 0.55, rnd() * 6.28).parent = this.root;
      } else if (surf === 'sand' || surf === 'mud' || surf === 'stone' || surf === 'road' || surf === 'snow') {
        const sc2 = 0.25 + rnd() * 0.35;
        const n = buildProp(this.scene, 'rock_small', x, y - 0.08, Z_BACK - 0.4 - rnd() * 1.1, sc2, rnd() * 6.28);
        n.parent = this.root;
        this.contactShadow('rock_small', x, y, Z_BACK - 0.6, sc2);
      }
    }
  }

  private buildBackdrop(look: Look, ground: string): void {
    const floor = CreateBox('floor', { width: Math.max(800, this.track.finishX + 400), height: 1, depth: 400 }, this.scene);
    floor.material = mat(this.scene, ground);
    floor.position.set(this.track.finishX / 2, Math.min(...this.track.pieces.flatMap((p) => p.pts.filter((_, i) => i % 2 === 1))) - 12, 180);
    floor.parent = this.root;
    this.buildHills(look);
    if (look.sky === null) this.buildLightShafts();
  }

  /** Ridgelines follow the course height; each is hazier than the one in front, and the fog does the rest. */
  private buildHills(look: Look): void {
    const x0 = this.track.start.x - 160;
    const x1 = this.track.finishX + 200;
    const step = 4;
    const samples: number[] = [];
    for (let x = x0; x <= x1; x += step) samples.push(this.groundAt(Math.max(this.track.start.x, Math.min(this.track.finishX, x))));
    const smooth = samples.map((_, i) => {
      let sum = 0, n = 0;
      for (let k = -12; k <= 12; k++) { const v = samples[i + k]; if (v !== undefined) { sum += v; n++; } }
      return sum / n;
    });
    const layers = [
      { z: 30, lift: 3, amp: 5, seed: 1, k: 0.8 },
      { z: 64, lift: 11, amp: 10, seed: 2, k: 0.85 },
      { z: 110, lift: 22, amp: 16, seed: 3, k: 0.9 },
    ];
    const hash = (n: number) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
    const shape = (x: number, L: (typeof layers)[number], i: number): number => {
      const sd = L.seed;
      switch (look.ridge) {
        case 'forest': // rolling base with a ragged tree line on top
          return L.amp * (0.5 * Math.sin(x * 0.02 + sd * 2.1) + 0.3 * Math.sin(x * 0.05 + sd)) + (0.9 + sd * 0.5) * (Math.abs(Math.sin(x * 0.9 + sd)) * 0.7 + 0.5 * Math.abs(Math.sin(x * 2.3 + sd * 3)));
        case 'jagged': { // sharp ridged peaks
          const r = (f: number, o: number) => 1 - Math.abs(Math.sin(x * f + o));
          return L.amp * 1.5 * (0.6 * r(0.018, sd) ** 1.6 + 0.3 * r(0.043, sd * 2) ** 1.4 + 0.1 * r(0.11, sd * 3)) - L.amp * 0.4;
        }
        case 'dunes': // long asymmetric sand ridges
          return L.amp * (0.9 * Math.abs(Math.sin(x * 0.016 + sd)) ** 0.8 + 0.3 * Math.abs(Math.sin(x * 0.05 + sd * 2)) ** 1.5) - L.amp * 0.3;
        case 'city': { // blocky skyline
          const bw = 7 + sd * 2;
          const bi = Math.floor(x / bw);
          return L.amp * 1.2 * (0.25 + 0.75 * hash(bi * 3.7 + sd * 11) ** 1.5) - L.amp * 0.3;
        }
        case 'smooth':
          return L.amp * 0.5 * (0.6 * Math.sin(x * 0.015 + sd * 2.1) + 0.4 * Math.sin(x * 0.037 + sd)) + i * 0;
        default:
          return L.amp * (0.55 * Math.sin(x * 0.021 + sd * 2.1) + 0.3 * Math.sin(x * 0.047 + sd) + 0.15 * Math.sin(x * 0.11 + sd * 5));
      }
    };
    const snowy = this.track.worldId === 4;
    layers.forEach((L, li) => {
      const pos: number[] = [];
      const idx: number[] = [];
      const col: number[] = [];
      const c = Color3.FromHexString(look.ridges[li]!);
      const blocky = look.ridge === 'city';
      samples.forEach((_, i) => {
        const x = x0 + i * step;
        const h = smooth[i]! * L.k + L.lift + shape(x, L, i);
        const top = snowy && h > L.lift + L.amp * 0.5 ? Color3.Lerp(c, Color3.White(), 0.75) : c.scale(1.08);
        const bot = c.scale(0.72);
        if (blocky && i > 0) {
          // Square the skyline: repeat the previous height at this x so each building has a flat roof and straight sides.
          const ph = smooth[i - 1]! * L.k + L.lift + shape(x - step, L, i - 1);
          pos.push(x, ph, L.z, x, ph - 70, L.z);
          col.push(top.r, top.g, top.b, 1, bot.r, bot.g, bot.b, 1);
        }
        pos.push(x, h, L.z, x, h - 70, L.z);
        col.push(top.r, top.g, top.b, 1, bot.r, bot.g, bot.b, 1);
      });
      for (let a = 0; a + 3 < pos.length / 3; a += 2) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      const mesh = new Mesh(`hills${L.z}`, this.scene);
      const vd = new VertexData();
      vd.positions = pos;
      vd.indices = idx;
      vd.colors = col;
      const normals: number[] = [];
      VertexData.ComputeNormals(pos, idx, normals);
      vd.normals = normals;
      vd.applyToMesh(mesh);
      const hm = new StandardMaterial(`hm${L.z}`, this.scene);
      hm.disableLighting = true;
      hm.emissiveColor = Color3.White();
      hm.diffuseColor = Color3.Black();
      hm.backFaceCulling = false;
      mesh.material = hm;
      mesh.useVertexColors = true;
      mesh.parent = this.root;
      mesh.isPickable = false;
      mesh.freezeWorldMatrix();
    });
  }

  /** Underwater: slanted shafts of light from the surface. */
  private buildLightShafts(): void {
    const m = mat(this.scene, '#BFF3FF', { alpha: 0.07, emissive: true });
    for (let x = this.track.start.x - 40; x < this.track.finishX + 60; x += 22) {
      const p = CreatePlane('shaft', { width: 7 + ((x * 7) % 5), height: 160 }, this.scene);
      p.material = m;
      p.position.set(x, this.groundAt(Math.max(this.track.start.x, Math.min(this.track.finishX, x))) + 30, 40);
      p.rotation.z = -0.25;
      p.parent = this.root;
      p.isPickable = false;
      p.freezeWorldMatrix();
    }
  }

  /** Ground or platform: a top strip across the lane depth and a front face down to the base. */
  private buildPiece(piece: Piece, color: string, ground: string): Mesh {
    const raw = piece.pts;
    const pts = raw.length > 4 && piece.surface !== 'rail' ? roundCorners(raw) : raw;
    const isPlatform = raw.length <= 4 || piece.surface === 'rail' || piece.surface === 'span' || piece.surface === 'glass' || piece.surface === 'cloud';
    const thick = isPlatform ? 0.6 : 8;
    const positions: number[] = [];
    const indices: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const top = Color3.FromHexString(color);
    const side = isPlatform ? top.scale(0.75) : Color3.Lerp(Color3.FromHexString(ground), new Color3(0.5, 0.36, 0.22), 0.55).scale(1.25);
    const push = (x: number, y: number, z: number, c: Color3, onTop = false) => {
      positions.push(x, y, z);
      colors.push(c.r, c.g, c.b, 1);
      uvs.push(x * 0.2, (onTop ? z : y) * 0.2);
      return positions.length / 3 - 1;
    };
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const x0 = pts[i]!;
      const y0 = pts[i + 1]!;
      const x1 = pts[i + 2]!;
      const y1 = pts[i + 3]!;
      // Top
      const a = push(x0, y0, Z_FRONT, top, true);
      const b = push(x1, y1, Z_FRONT, top, true);
      const farC = top.scale(0.82);
      const c = push(x1, y1, Z_BACK, farC, true);
      const d = push(x0, y0, Z_BACK, farC, true);
      indices.push(a, c, b, a, d, c);
      // Front face: a lighter lip along the top edge, then a body that darkens with depth.
      const lip = isPlatform ? Math.min(0.4, thick * 0.5) : 0.9;
      const lipC = top.scale(1.08);
      const e0 = push(x0, y0, Z_FRONT, lipC);
      const f0 = push(x1, y1, Z_FRONT, lipC);
      const e1 = push(x0, y0 - lip, Z_FRONT, lipC);
      const f1 = push(x1, y1 - lip, Z_FRONT, lipC);
      indices.push(e0, f0, f1, e0, f1, e1);
      const e = push(x0, y0 - lip, Z_FRONT, side);
      const f = push(x1, y1 - lip, Z_FRONT, side);
      const g = push(x1, y1 - thick, Z_FRONT, isPlatform ? side : side.scale(0.78));
      const h = push(x0, y0 - thick, Z_FRONT, isPlatform ? side : side.scale(0.55));
      indices.push(e, f, g, e, g, h);
      if (isPlatform) {
        const j = push(x0, y0 - thick, Z_FRONT, side, true);
        const k = push(x1, y1 - thick, Z_FRONT, side, true);
        const l = push(x1, y1 - thick, Z_BACK, side, true);
        const n = push(x0, y0 - thick, Z_BACK, side, true);
        indices.push(j, k, l, j, l, n);
      }
    }
    const mesh = new Mesh('piece', this.scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.colors = colors;
    vd.uvs = uvs;
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    vd.normals = normals;
    vd.applyToMesh(mesh);
    const m = new StandardMaterial(`pm-${color}`, this.scene);
    m.diffuseColor = Color3.White();
    m.specularColor = new Color3(0.03, 0.03, 0.03);
    m.backFaceCulling = false;
    const detail = DETAIL[piece.surface];
    if (detail) m.diffuseTexture = detailFor(this.scene, detail);
    if (piece.surface === 'ice' || piece.surface === 'glass') m.specularColor = new Color3(0.5, 0.5, 0.5);
    mesh.material = m;
    mesh.hasVertexAlpha = false;
    mesh.useVertexColors = true;
    mesh.receiveShadows = true;
    mesh.parent = this.root;
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
    return mesh;
  }

  private buildZone(kind: string, x0: number, x1: number, y0: number, y1: number): void {
    const [c, a] = ZONE_COLOR[kind] ?? ['#FFFFFF', 0.2];
    const b = CreateBox(`zone-${kind}`, { width: x1 - x0, height: Math.max(0.05, y1 - y0), depth: Z_BACK - Z_FRONT + 0.4 }, this.scene);
    b.material = mat(this.scene, c, { alpha: a, emissive: kind === 'lava' });
    b.position.set((x0 + x1) / 2, (y0 + y1) / 2, (Z_FRONT + Z_BACK) / 2);
    b.parent = this.root;
    b.isPickable = false;
  }

  private buildMover(m: Mover, palette: Record<string, string>): Mesh {
    let mesh: Mesh;
    if (m.shape.kind === 'box') {
      mesh = roundedBox(this.scene, 'mover', m.shape.hx * 2, m.shape.hy * 2, Z_BACK - Z_FRONT, 0.28);
    } else {
      const p = m.shape.pts;
      const len = Math.hypot((p[2] ?? 0) - (p[0] ?? 0), (p[3] ?? 0) - (p[1] ?? 0));
      mesh = roundedBox(this.scene, 'bar', Math.max(0.5, len), 0.45, Z_BACK - Z_FRONT, 0.16);
    }
    // Round or spiky movers wear a model; platforms and pistons keep the box, which is stretched to their collider.
    const key = m.visual === 'pendulum' ? 'pendulum_tip' : m.visual;
    const spec = ['log', 'rock', 'gear', 'pendulum', 'crate'].includes(m.visual) ? MANIFEST.movers[key] ?? (m.visual === 'crate' ? MANIFEST.props.crate : undefined) : undefined;
    const size = m.shape.kind === 'box' ? Math.max(m.shape.hx, m.shape.hy) * 2 : 0;
    const placed = spec && size ? place(this.scene, { ...spec, h: undefined, w: size, anchor: 'center' }, 0) : null;
    if (placed) {
      mesh.isVisible = false;
      placed.node.parent = mesh;
      placed.node.position.z = 0;
      mesh.parent = this.root;
      mesh.position.z = (Z_FRONT + Z_BACK) / 2;
      return mesh;
    }
    const color = m.hazard ? '#E53935' : m.visual === 'gear' ? '#C9A227' : m.visual === 'log' ? '#8D6E63' : palette[m.surface] ?? '#B0BEC5';
    mesh.material = mat(this.scene, color, { spec: m.visual === 'gear' || m.visual === 'piston' });
    mesh.parent = this.root;
    mesh.position.z = (Z_FRONT + Z_BACK) / 2;
    if (this.shadow) this.shadow.addShadowCaster(mesh);
    return mesh;
  }

  private beacons: TransformNode[] = [];

  /** A spinning star above each checkpoint flag (decoration only; checkpoints trigger by position). */
  private buildBeacon(x: number, y: number): void {
    const spec = MANIFEST.misc.pickup_star;
    const placed = spec ? place(this.scene, { ...spec, skins: { gold: { tint: '#FFC933', emissive: '#7A5200' } } }, x, 'gold') : null;
    if (!placed) return;
    placed.node.position.set(x, y + 3.3, Z_BACK - 0.3);
    placed.node.parent = this.root;
    this.beacons.push(placed.node);
  }

  private buildCheckpoint(x: number, y: number): void {
    this.buildBeacon(x, y);
    const spec = MANIFEST.misc.checkpoint;
    const placed = spec ? place(this.scene, spec, x) : null;
    if (placed) {
      placed.node.position.set(x, y, Z_BACK - 0.3);
      placed.node.parent = this.root;
      return;
    }
    const pole = CreateCylinder('cp', { diameter: 0.12, height: 2.4, tessellation: 6 }, this.scene);
    pole.material = mat(this.scene, '#ECEFF1');
    pole.position.set(x, y + 1.2, Z_BACK - 0.3);
    pole.parent = this.root;
    const flag = CreateBox('cpf', { width: 0.9, height: 0.5, depth: 0.04 }, this.scene);
    flag.material = mat(this.scene, '#004F45');
    flag.position.set(x + 0.45, y + 2.15, Z_BACK - 0.3);
    flag.parent = this.root;
  }

  private buildFinish(x: number): void {
    const tex = new DynamicTexture('checker', { width: 64, height: 64 }, this.scene, false);
    const ctx = tex.getContext();
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      ctx.fillStyle = (i + j) % 2 ? '#181C1B' : '#FFFFFF';
      ctx.fillRect(i * 8, j * 8, 8, 8);
    }
    tex.update();
    const m = new StandardMaterial('finish', this.scene);
    m.diffuseTexture = tex;
    m.emissiveColor = new Color3(0.4, 0.4, 0.4);
    const y = this.groundAt(x);
    const banner = CreateBox('finish', { width: 0.6, height: 0.6, depth: Z_BACK - Z_FRONT + 1 }, this.scene);
    banner.material = m;
    banner.position.set(x, y + 4, (Z_FRONT + Z_BACK) / 2);
    banner.parent = this.root;
    for (const z of [Z_FRONT - 0.3, Z_BACK + 0.3]) {
      const spec = MANIFEST.misc.finish_post;
      const placed = spec ? place(this.scene, spec, z) : null;
      if (placed) {
        placed.node.position.set(x, y, z);
        placed.node.parent = this.root;
        continue;
      }
      const post = CreateCylinder('fp', { diameter: 0.25, height: 4, tessellation: 6 }, this.scene);
      post.material = mat(this.scene, '#FC5929');
      post.position.set(x, y + 2, z);
      post.parent = this.root;
    }
  }

  groundAt(x: number): number {
    let best = -Infinity;
    for (const p of this.track.pieces) {
      for (let i = 0; i + 3 < p.pts.length; i += 2) {
        const x0 = p.pts[i]!;
        const x1 = p.pts[i + 2]!;
        if (x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && x1 !== x0) {
          const t = (x - x0) / (x1 - x0);
          const y = p.pts[i + 1]! + t * (p.pts[i + 3]! - p.pts[i + 1]!);
          if (y > best) best = y;
        }
      }
    }
    return best === -Infinity ? 0 : best;
  }

  /** Moves kinematic bodies to the race tick (same keyframes as the server). */
  update(tick: number): void {
    for (const b of this.beacons) {
      b.rotation.y = tick / 30;
      b.position.y += Math.sin(tick / 20 + b.position.x) * 0.003;
    }
    for (const { m, mesh } of this.movers) {
      const pose = moverPose(m, tick);
      if (m.shape.kind === 'bar') {
        const p = m.shape.pts;
        const cx = ((p[0] ?? 0) + (p[2] ?? 0)) / 2;
        const cy = ((p[1] ?? 0) + (p[3] ?? 0)) / 2;
        const ang = Math.atan2((p[3] ?? 0) - (p[1] ?? 0), (p[2] ?? 0) - (p[0] ?? 0));
        const ca = Math.cos(pose.a);
        const sa = Math.sin(pose.a);
        mesh.position.x = pose.x + cx * ca - cy * sa;
        mesh.position.y = pose.y + cx * sa + cy * ca;
        mesh.rotation.z = pose.a + ang;
      } else {
        mesh.position.x = pose.x;
        mesh.position.y = pose.y;
        mesh.rotation.z = pose.a;
      }
    }
  }

  dispose(): void {
    this.root.dispose(false, true);
  }
}
