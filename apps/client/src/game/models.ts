import { CAPSULE_RADIUS, GRID } from '@inkwheel/sim/light';
import { MANIFEST, place } from './modelLib.js';
import { TREE_KINDS, treeNode } from './trees.js';
import { Color3, CreateBox, CreateCylinder, CreatePolyhedron, CreateSphere, CreateTorus, CreateTube, Mesh, Scene, StandardMaterial, TransformNode, Vector3 } from './bjs.js';

/*
 * Props, riders and vehicles use the CC0 glTF models in modelManifest.json when they are loaded (modelLib.ts,
 * docs/assets/ASSETS.md). Anything without a model, or whose file failed to load, is built in code from simple
 * shapes with flat colours, so the game never depends on a file being there.
 */

const mats = new WeakMap<Scene, Map<string, StandardMaterial>>();

export function mat(scene: Scene, hex: string, opts: { alpha?: number; emissive?: boolean; spec?: boolean } = {}): StandardMaterial {
  let m = mats.get(scene);
  if (!m) {
    m = new Map();
    mats.set(scene, m);
  }
  const key = `${hex}:${opts.alpha ?? 1}:${opts.emissive ? 1 : 0}:${opts.spec ? 1 : 0}`;
  let x = m.get(key);
  if (!x) {
    x = new StandardMaterial(key, scene);
    const c = Color3.FromHexString(hex.length === 7 ? hex : '#888888');
    x.diffuseColor = c;
    x.specularColor = opts.spec ? new Color3(0.3, 0.3, 0.3) : new Color3(0.04, 0.04, 0.04);
    if (opts.emissive) x.emissiveColor = c.scale(0.8);
    else x.emissiveColor = c.scale(0.12);
    if (opts.alpha !== undefined && opts.alpha < 1) {
      x.alpha = opts.alpha;
      x.backFaceCulling = false;
    }
    x.freeze();
    m.set(key, x);
  }
  return x;
}

type P = { scene: Scene; parent: TransformNode };

function box(p: P, w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0): Mesh {
  const b = CreateBox('b', { width: w, height: h, depth: d }, p.scene);
  b.material = mat(p.scene, color);
  b.position.set(x, y, z);
  b.parent = p.parent;
  return b;
}
function cyl(p: P, top: number, bottom: number, h: number, color: string, x = 0, y = 0, z = 0, tess = 7): Mesh {
  const c = CreateCylinder('c', { diameterTop: top, diameterBottom: bottom, height: h, tessellation: tess }, p.scene);
  c.material = mat(p.scene, color);
  c.position.set(x, y, z);
  c.parent = p.parent;
  return c;
}
function ball(p: P, d: number, color: string, x = 0, y = 0, z = 0, seg = 3): Mesh {
  const s = CreateSphere('s', { diameter: d, segments: seg }, p.scene);
  s.material = mat(p.scene, color);
  s.position.set(x, y, z);
  s.parent = p.parent;
  return s;
}
function gem(p: P, size: number, color: string, x = 0, y = 0, z = 0, type = 1): Mesh {
  const g = CreatePolyhedron('g', { type, size }, p.scene);
  g.material = mat(p.scene, color);
  g.position.set(x, y, z);
  g.parent = p.parent;
  return g;
}

/** Decoration props used by the 60 tracks (67 keys). Unknown keys fall back to a rock. */
const PROPS: Record<string, (p: P) => void> = {
  tree_round: (p) => (cyl(p, 0.3, 0.4, 2, '#8B5A2B', 0, 1), ball(p, 2.6, '#4CAF50', 0, 2.8)),
  tree_pine: (p) => (cyl(p, 0.25, 0.35, 1.2, '#7A4B24', 0, 0.6), cyl(p, 0, 2.4, 3, '#2E7D32', 0, 2.6, 0, 6)),
  tree_snow: (p) => (cyl(p, 0.25, 0.35, 1.2, '#7A4B24', 0, 0.6), cyl(p, 0, 2.4, 3, '#2E6B4A', 0, 2.6, 0, 6), cyl(p, 0, 1.2, 1.2, '#FFFFFF', 0, 3.7, 0, 6)),
  jungle_tree: (p) => (cyl(p, 0.3, 0.5, 4, '#6D4C2F', 0, 2), ball(p, 3, '#1E8449', 0, 4.4), ball(p, 2, '#27AE60', 1, 4)),
  dead_tree: (p) => (cyl(p, 0.15, 0.35, 3, '#5D4037', 0, 1.5), cyl(p, 0.08, 0.15, 1.4, '#5D4037', 0.5, 2.6).rotation.set(0, 0, -0.8)),
  palm: (p) => {
    cyl(p, 0.2, 0.35, 4, '#A1887F', 0, 2);
    for (let i = 0; i < 5; i++) {
      const l = box(p, 2.2, 0.08, 0.5, '#43A047', Math.cos((i / 5) * 6.28) * 0.9, 4, Math.sin((i / 5) * 6.28) * 0.9);
      l.rotation.set(0, (i / 5) * 6.28, -0.35);
    }
  },
  grass_tuft: (p) => (cyl(p, 0, 0.35, 0.7, '#6DB33F', 0, 0.35, 0, 5)),
  stump: (p) => cyl(p, 0.4, 0.5, 0.7, '#7A5230', 0, 0.35),
  bush: (p) => (ball(p, 1.4, '#66BB6A', 0, 0.5), ball(p, 1, '#4CAF50', 0.6, 0.4)),
  fern: (p) => (cyl(p, 0, 1.4, 1, '#2E7D32', 0, 0.5, 0, 5)),
  flower: (p) => (cyl(p, 0.06, 0.06, 0.6, '#388E3C', 0, 0.3), ball(p, 0.4, '#FF6FB5', 0, 0.7)),
  fence: (p) => {
    for (let i = -1; i <= 1; i++) box(p, 0.15, 1, 0.15, '#D7B98E', i, 0.5);
    box(p, 2.4, 0.15, 0.1, '#D7B98E', 0, 0.75);
    box(p, 2.4, 0.15, 0.1, '#D7B98E', 0, 0.35);
  },
  rock_small: (p) => gem(p, 0.5, '#9E9E9E', 0, 0.3),
  rock_big: (p) => (gem(p, 1.4, '#8D6E63', 0, 1), gem(p, 0.8, '#A1887F', 1, 0.6)),
  rock_moss: (p) => (gem(p, 1, '#7F8C8D', 0, 0.7), ball(p, 0.9, '#58D68D', 0.1, 1.2)),
  rock_snow: (p) => (gem(p, 1.1, '#90A4AE', 0, 0.8), ball(p, 0.9, '#FFFFFF', 0, 1.4)),
  rock_lava: (p) => (gem(p, 1, '#424242', 0, 0.7), ball(p, 0.4, '#FF5722', 0.3, 1.2)),
  barn: (p) => (box(p, 4, 3, 3, '#C0392B', 0, 1.5), cyl(p, 0, 4.6, 1.6, '#7B241C', 0, 3.8, 0, 4).rotation.set(0, Math.PI / 4, 0), box(p, 1.2, 1.8, 0.1, '#FFFFFF', 0, 0.9, -1.55)),
  windmill: (p) => {
    cyl(p, 1.2, 2, 6, '#ECEFF1', 0, 3);
    cyl(p, 0, 2.2, 1.4, '#8D6E63', 0, 6.7);
    for (let i = 0; i < 4; i++) {
      const b = box(p, 0.4, 3.2, 0.1, '#FFFFFF', 0, 5.6, -1.2);
      b.setPivotPoint(new Vector3(0, -1.6, 0));
      b.rotation.z = (i * Math.PI) / 2;
    }
  },
  crate: (p) => box(p, 1.2, 1.2, 1.2, '#C8A165', 0, 0.6),
  barrel: (p) => (cyl(p, 0.9, 0.9, 1.2, '#8E5B2F', 0, 0.6, 0, 10), cyl(p, 0.95, 0.95, 0.1, '#555555', 0, 0.9, 0, 10)),
  crane: (p) => (box(p, 0.6, 8, 0.6, '#F1C40F', 0, 4), box(p, 6, 0.5, 0.5, '#F1C40F', 2, 8), cyl(p, 0.05, 0.05, 3, '#333333', 4.5, 6.5)),
  container: (p) => box(p, 5, 2.4, 2.4, ['#2E86DE', '#E74C3C', '#27AE60', '#F39C12'][Math.floor(Math.random() * 4)]!, 0, 1.2),
  lighthouse: (p) => (cyl(p, 1.4, 2.2, 8, '#FFFFFF', 0, 4), cyl(p, 1.45, 1.6, 1, '#E74C3C', 0, 3), cyl(p, 1.5, 1.5, 1.2, '#FFF59D', 0, 8.6), cyl(p, 0, 1.8, 1, '#C0392B', 0, 9.7)),
  buoy: (p) => (cyl(p, 0.6, 1, 1, '#E74C3C', 0, 0.5, 0, 8), cyl(p, 0.1, 0.1, 1, '#333333', 0, 1.4)),
  boat: (p) => (box(p, 4, 0.9, 1.6, '#8D6E63', 0, 0.45), cyl(p, 0.1, 0.1, 3, '#5D4037', 0, 2.2), box(p, 0.05, 2, 1.4, '#FFFFFF', 0.5, 2.3).rotation.set(0, Math.PI / 2, 0)),
  bollard: (p) => (cyl(p, 0.5, 0.6, 0.8, '#37474F', 0, 0.4, 0, 8), cyl(p, 0.8, 0.8, 0.15, '#37474F', 0, 0.85, 0, 8)),
  mesa: (p) => (cyl(p, 7, 9, 6, '#C0582B', 0, 3, 0, 6), cyl(p, 6.4, 7, 0.6, '#A04020', 0, 6.3, 0, 6)),
  cactus: (p) => (cyl(p, 0.5, 0.6, 2.4, '#2E7D32', 0, 1.2, 0, 7), cyl(p, 0.3, 0.3, 1, '#2E7D32', 0.5, 1.5, 0, 6).rotation.set(0, 0, -1.2)),
  mine_cart: (p) => (box(p, 1.6, 0.8, 1, '#795548', 0, 0.6), ball(p, 0.5, '#424242', -0.5, 0.2, -0.5), ball(p, 0.5, '#424242', 0.5, 0.2, -0.5)),
  skull: (p) => (ball(p, 0.8, '#F5F5DC', 0, 0.4), box(p, 0.5, 0.3, 0.5, '#F5F5DC', 0, 0.1, -0.1)),
  snowman: (p) => (ball(p, 1.4, '#FFFFFF', 0, 0.7), ball(p, 1, '#FFFFFF', 0, 1.7), ball(p, 0.7, '#FFFFFF', 0, 2.4), cyl(p, 0, 0.12, 0.4, '#FF9800', 0, 2.4, -0.4).rotation.set(Math.PI / 2, 0, 0)),
  ice_crystal: (p) => (gem(p, 0.9, '#B3E5FC', 0, 1.2, 0, 2), gem(p, 0.5, '#E1F5FE', 0.7, 0.6, 0, 2)),
  cabin: (p) => (box(p, 3, 2, 2.4, '#8D6E63', 0, 1), cyl(p, 0, 3.6, 1.4, '#FFFFFF', 0, 2.7, 0, 4).rotation.set(0, Math.PI / 4, 0)),
  flag: (p) => (cyl(p, 0.08, 0.08, 3, '#ECEFF1', 0, 1.5), box(p, 1.2, 0.7, 0.05, '#E74C3C', 0.6, 2.6)),
  pyramid: (p) => cyl(p, 0, 10, 6, '#E9C46A', 0, 3, 0, 4).rotation.set(0, Math.PI / 4, 0),
  ruin_column: (p) => (cyl(p, 0.8, 0.9, 4, '#D7CCC8', 0, 2, 0, 8), box(p, 1.2, 0.4, 1.2, '#BCAAA4', 0, 4.2)),
  tent: (p) => cyl(p, 0, 3, 2.2, '#F4D03F', 0, 1.1, 0, 4),
  temple: (p) => (box(p, 6, 0.6, 4, '#A1887F', 0, 0.3), box(p, 4.6, 0.6, 3, '#A1887F', 0, 0.9), box(p, 3, 2, 2, '#8D6E63', 0, 2.2)),
  vine: (p) => cyl(p, 0.1, 0.1, 4, '#27AE60', 0, 2),
  skyscraper: (p) => (box(p, 4, 16, 4, '#3D3D5C', 0, 8), box(p, 3.6, 0.3, 4.05, '#B14AED', 0, 12)),
  antenna: (p) => (cyl(p, 0.1, 0.2, 4, '#9E9E9E', 0, 2), ball(p, 0.3, '#FF1744', 0, 4.1)),
  billboard: (p) => (cyl(p, 0.2, 0.2, 3, '#616161', 0, 1.5), box(p, 4, 2, 0.2, '#00E5FF', 0, 3.5)),
  water_tower: (p) => (cyl(p, 2.2, 2.2, 2.2, '#8D6E63', 0, 3.6, 0, 10), cyl(p, 0, 2.4, 0.8, '#5D4037', 0, 5.1, 0, 10), box(p, 0.15, 2.5, 0.15, '#5D4037', -0.8, 1.25), box(p, 0.15, 2.5, 0.15, '#5D4037', 0.8, 1.25)),
  ac_unit: (p) => (box(p, 1.4, 1, 1, '#B0BEC5', 0, 0.5), cyl(p, 0.7, 0.7, 0.05, '#37474F', 0, 1.02, 0, 10)),
  neon_sign: (p) => (box(p, 2, 0.8, 0.1, '#FF4081', 0, 2.4).material = mat(p.scene, '#FF4081', { emissive: true })),
  lollipop: (p) => (cyl(p, 0.1, 0.1, 2.4, '#FFFFFF', 0, 1.2), cyl(p, 1.4, 1.4, 0.2, '#FF6FB5', 0, 2.8, 0, 12).rotation.set(Math.PI / 2, 0, 0)),
  candy_cane: (p) => (cyl(p, 0.25, 0.25, 2.4, '#FFFFFF', 0, 1.2, 0, 8), CreateTorus('t', { diameter: 0.8, thickness: 0.25, tessellation: 12 }, p.scene).parent = p.parent),
  cupcake: (p) => (cyl(p, 1.4, 1, 0.8, '#D35400', 0, 0.4, 0, 10), ball(p, 1.4, '#FFB3D9', 0, 1, 0, 4), ball(p, 0.3, '#E74C3C', 0, 1.7)),
  donut: (p) => {
    const t = CreateTorus('d', { diameter: 1.6, thickness: 0.6, tessellation: 14 }, p.scene);
    t.material = mat(p.scene, '#F5B041');
    t.position.y = 0.3;
    t.parent = p.parent;
  },
  gumdrop: (p) => cyl(p, 0.4, 1, 0.9, ['#E74C3C', '#27AE60', '#8E44AD', '#F1C40F'][Math.floor(Math.random() * 4)]!, 0, 0.45, 0, 8),
  cookie: (p) => cyl(p, 1.4, 1.4, 0.25, '#D2A26A', 0, 0.7, 0, 12).rotation.set(Math.PI / 2, 0, 0),
  anvil: (p) => (box(p, 1.4, 0.5, 0.7, '#424242', 0, 1), box(p, 0.6, 0.6, 0.5, '#424242', 0, 0.45), box(p, 1, 0.3, 0.8, '#424242', 0, 0.15)),
  chimney: (p) => (box(p, 1.6, 7, 1.6, '#6D4C41', 0, 3.5), box(p, 1.9, 0.4, 1.9, '#4E342E', 0, 7)),
  gear_big: (p) => {
    const t = CreateTorus('g', { diameter: 3, thickness: 0.6, tessellation: 12 }, p.scene);
    t.material = mat(p.scene, '#C9A227', { spec: true });
    t.rotation.x = Math.PI / 2;
    t.position.y = 2;
    t.parent = p.parent;
    for (let i = 0; i < 8; i++) box(p, 0.5, 0.5, 0.4, '#C9A227', Math.cos((i / 8) * 6.28) * 1.8, 2 + Math.sin((i / 8) * 6.28) * 1.8);
  },
  pipe: (p) => cyl(p, 0.8, 0.8, 6, '#78909C', 0, 3, 0, 10),
  chain: (p) => {
    for (let i = 0; i < 5; i++) {
      const t = CreateTorus('c', { diameter: 0.5, thickness: 0.1, tessellation: 8 }, p.scene);
      t.material = mat(p.scene, '#757575');
      t.position.y = 4 - i * 0.45;
      t.rotation.y = i % 2 ? Math.PI / 2 : 0;
      t.parent = p.parent;
    }
  },
  cloud: (p) => (ball(p, 2, '#FFFFFF', 0, 0), ball(p, 1.6, '#FFFFFF', 1.2, -0.2), ball(p, 1.4, '#FFFFFF', -1.1, -0.3)),
  island: (p) => (cyl(p, 6, 1, 3, '#8D6E63', 0, -1.5, 0, 7), cyl(p, 6, 6, 0.5, '#9BE7C4', 0, 0.2, 0, 7), ball(p, 2, '#4CAF50', 1, 1.5)),
  balloon: (p) => (ball(p, 2.4, '#E74C3C', 0, 4, 0, 5), box(p, 0.8, 0.6, 0.8, '#8D6E63', 0, 2.2)),
  bird: (p) => (ball(p, 0.4, '#37474F', 0, 0), box(p, 0.9, 0.05, 0.25, '#37474F', 0, 0.05)),
  coral: (p) => (cyl(p, 0.2, 0.4, 1.6, '#FF7F50', 0, 0.8), cyl(p, 0.15, 0.25, 1, '#FF7F50', 0.4, 1.2).rotation.set(0, 0, -0.6), ball(p, 0.6, '#FF6F91', -0.3, 1.5)),
  kelp: (p) => {
    for (let i = 0; i < 3; i++) cyl(p, 0.1, 0.2, 3 + i, '#2E8B57', i * 0.3 - 0.3, (3 + i) / 2);
  },
  shell: (p) => cyl(p, 0, 0.9, 0.5, '#FFE0B2', 0, 0.25, 0, 9),
  shipwreck: (p) => (box(p, 6, 2, 2.5, '#5D4037', 0, 1).rotation.set(0, 0, 0.25), cyl(p, 0.2, 0.2, 5, '#4E342E', 0.5, 3.5).rotation.set(0, 0, -0.4)),
  fish: (p) => (ball(p, 0.6, '#FFB300', 0, 0), cyl(p, 0, 0.4, 0.35, '#FFB300', 0.4, 0).rotation.set(0, 0, Math.PI / 2)),
  clock: (p) => {
    const c = CreateCylinder('clock', { diameter: 3, height: 0.3, tessellation: 16 }, p.scene);
    c.material = mat(p.scene, '#FFF8E1');
    c.rotation.x = Math.PI / 2;
    c.position.y = 4;
    c.parent = p.parent;
    box(p, 0.12, 1.1, 0.05, '#212121', 0, 4.4, -0.2);
    box(p, 0.8, 0.12, 0.05, '#212121', 0.3, 4, -0.2);
  },
  spire: (p) => (cyl(p, 0, 2, 12, '#3B3355', 0, 6, 0, 6), cyl(p, 1, 1.2, 1, '#C9A227', 0, 8, 0, 6)),
  lamp: (p) => (cyl(p, 0.12, 0.15, 3, '#37474F', 0, 1.5), ball(p, 0.5, '#FFE082', 0, 3.1).material = mat(p.scene, '#FFE082', { emissive: true })),
};

/** Builds one decoration at its place (shared materials keep draw calls low; meshes are frozen). */
export function buildProp(scene: Scene, key: string, x: number, y: number, z: number, scale: number, rotY: number): TransformNode {
  const seed = x * 7.31 + z * 3.17 + y;
  const tree = TREE_KINDS.has(key) ? treeNode(scene, key, seed) : null;
  const spec = tree ? undefined : MANIFEST.props[key];
  const placed = spec ? place(scene, spec, seed) : null;
  const root = tree ?? placed?.node ?? new TransformNode(key, scene);
  if (!tree && !placed) (PROPS[key] ?? PROPS.rock_small!)({ scene, parent: root });
  root.position.set(x, y, z);
  root.scaling.setAll(scale);
  root.rotation.y = rotY;
  for (const m of root.getChildMeshes()) {
    m.isPickable = false;
    m.freezeWorldMatrix();
    m.doNotSyncBoundingInfo = true;
  }
  root.freezeWorldMatrix();
  return root;
}

export const PROP_KEYS = Object.keys(PROPS);

/* ---------------- riders and vehicles ---------------- */

export interface RiderAssets {
  base?: string;
  /** Skin id from the entity config (modelManifest riders.<base>.skins). */
  skin?: string;
  colors?: string[];
  hat?: string;
}
export interface VehicleAssets {
  body?: string;
  /** Skin id from the entity config (modelManifest vehicles.<body>.skins). */
  skin?: string;
  colors?: string[];
}

const EARS: Record<string, (p: P, c: string) => void> = {
  fox: (p, c) => (cyl(p, 0, 0.18, 0.25, c, -0.14, 0.32, 0, 4), cyl(p, 0, 0.18, 0.25, c, 0.14, 0.32, 0, 4)),
  cat: (p, c) => (cyl(p, 0, 0.16, 0.2, c, -0.13, 0.3, 0, 4), cyl(p, 0, 0.16, 0.2, c, 0.13, 0.3, 0, 4)),
  bear: (p, c) => (ball(p, 0.14, c, -0.15, 0.25), ball(p, 0.14, c, 0.15, 0.25)),
  panda: (p) => (ball(p, 0.14, '#212121', -0.15, 0.25), ball(p, 0.14, '#212121', 0.15, 0.25)),
  bunny: (p, c) => (box(p, 0.07, 0.35, 0.05, c, -0.08, 0.38), box(p, 0.07, 0.35, 0.05, c, 0.08, 0.38)),
  robot: (p) => (cyl(p, 0.03, 0.03, 0.2, '#9E9E9E', 0, 0.32), ball(p, 0.08, '#FF1744', 0, 0.44)),
  frog: (p) => (ball(p, 0.12, '#FFFFFF', -0.1, 0.2, -0.05), ball(p, 0.12, '#FFFFFF', 0.1, 0.2, -0.05)),
  penguin: (p) => cyl(p, 0, 0.08, 0.1, '#FF9800', 0, 0, -0.2, 4).rotation.set(-Math.PI / 2, 0, 0),
  owl: (p, c) => (cyl(p, 0, 0.1, 0.15, c, -0.12, 0.26, 0, 4), cyl(p, 0, 0.1, 0.15, c, 0.12, 0.26, 0, 4)),
  dino: (p, c) => {
    for (let i = 0; i < 3; i++) cyl(p, 0, 0.1, 0.14, c, 0, 0.24 - i * 0.07, 0.12 + i * 0.06, 4);
  },
  monkey: (p) => (ball(p, 0.12, '#D7B98E', -0.21, 0.02), ball(p, 0.12, '#D7B98E', 0.21, 0.02)),
  duck: (p) => box(p, 0.16, 0.05, 0.12, '#FFB300', 0, -0.02, -0.2),
};

function addHat(scene: Scene, hp: P, hat: string | undefined, c2: string): void {
  if (!hat || hat === 'none') return;
  if (hat === 'cap') (cyl(hp, 0.4, 0.42, 0.12, c2, 0, 0.24), box(hp, 0.22, 0.03, 0.2, c2, 0, 0.2, -0.22));
  else if (hat === 'helmet') ball(hp, 0.5, c2, 0, 0.06, 0, 3);
  else if (hat === 'crown') cyl(hp, 0.32, 0.3, 0.16, '#F1C40F', 0, 0.28, 0, 6);
  else if (hat === 'beanie') ball(hp, 0.44, c2, 0, 0.14, 0, 3);
  else if (hat === 'headband') cyl(hp, 0.47, 0.47, 0.06, c2, 0, 0.1, 0, 10);
  else cyl(hp, 0.3, 0.36, 0.14, c2, 0, 0.26, 0, 8); // themed hats use the world colour band
  void scene;
}

/** A rider on a model: the animal in its own colours plus the hat. Faces the camera, turned toward the finish. */
function modelRider(scene: Scene, a: RiderAssets, root: TransformNode): boolean {
  const spec = MANIFEST.riders[a.base ?? 'fox'] ?? MANIFEST.riders.fox;
  const placed = spec ? place(scene, spec, 0, a.skin ?? (a.colors?.[0] ? `tint:${a.colors[0]}` : '')) : null;
  if (!placed) return false;
  placed.node.parent = root;
  placed.node.rotation.y = Math.PI - 0.55; // the file's front is +z: turn it to the camera, leaning toward the finish
  const h = placed.size.y;
  const c2 = a.colors?.[1] ?? '#FFFFFF';
  const head = new TransformNode('head', scene);
  head.parent = root;
  head.position.y = h - 0.22;
  addHat(scene, { scene, parent: head }, a.hat, c2);
  root.metadata = { top: h };
  return true;
}

/** A rider: the animal model when it is loaded, otherwise a rounded body with the animal's features and an optional hat. Faces -z (the camera). */
export function buildRider(scene: Scene, a: RiderAssets, parent?: TransformNode): TransformNode {
  const root = new TransformNode('rider', scene);
  if (parent) root.parent = parent;
  if (modelRider(scene, a, root)) return root;
  const c1 = a.colors?.[0] ?? '#FC5929';
  const c2 = a.colors?.[1] ?? '#FFFFFF';
  const p = { scene, parent: root };
  ball(p, 0.5, c1, 0, 0.3, 0, 4);
  const head = new TransformNode('head', scene);
  head.parent = root;
  head.position.y = 0.72;
  const hp = { scene, parent: head };
  ball(hp, 0.46, c1, 0, 0, 0, 4);
  ball(hp, 0.2, c2, 0, -0.06, -0.18, 3);
  ball(hp, 0.07, '#181C1B', -0.09, 0.06, -0.2, 2);
  ball(hp, 0.07, '#181C1B', 0.09, 0.06, -0.2, 2);
  (EARS[a.base ?? 'fox'] ?? EARS.fox!)(hp, c1);
  addHat(scene, hp, a.hat, c2);
  root.metadata = { top: 0.95 };
  return root;
}

/** Vehicle bodies drawn in code: a tub, a sneaker and a kick scooter have no matching model in the kits. */
export const PROCEDURAL_VEHICLES = new Set(['bathtub', 'shoe', 'scooter']);

/** A vehicle body sitting above the wheel axle. Length runs along x. */
export function buildVehicle(scene: Scene, a: VehicleAssets, parent?: TransformNode): TransformNode {
  const root = new TransformNode('vehicle', scene);
  if (parent) root.parent = parent;
  const c1 = a.colors?.[0] ?? '#004F45';
  const c2 = a.colors?.[1] ?? '#181C1B';
  const p = { scene, parent: root };
  const spec = MANIFEST.vehicles[a.body ?? 'kart'];
  // The three bodies with no fitting kit model are built in code; the rest are kit models in the item's own colour.
  const placed = spec && !PROCEDURAL_VEHICLES.has(a.body ?? '') ? place(scene, spec, 0, a.skin ?? (a.colors?.[0] ? `tint:${a.colors[0]}` : '')) : null;
  if (placed) {
    placed.node.parent = root;
    placed.node.rotation.y = Math.PI / 2; // the file's front is +z; vehicles run toward +x here
    root.metadata = { top: placed.size.y };
    return root;
  }
  root.metadata = { top: 0.6 };
  switch (a.body ?? 'kart') {
    case 'buggy':
      box(p, 1.3, 0.3, 0.7, c1, 0, 0.1), cyl(p, 0.05, 0.05, 0.7, c2, -0.3, 0.5), cyl(p, 0.05, 0.05, 0.7, c2, 0.3, 0.5), box(p, 0.7, 0.05, 0.7, c2, 0, 0.85);
      break;
    case 'scooter': {
      box(p, 1.1, 0.1, 0.4, c1, 0, 0);
      box(p, 0.5, 0.04, 0.34, c2, -0.15, 0.07);
      box(p, 0.34, 0.05, 0.3, c1, -0.5, 0.2).rotation.set(0, 0, 0.25);
      box(p, 0.34, 0.05, 0.22, c1, 0.5, 0.18);
      cyl(p, 0.07, 0.07, 0.95, '#CFD8DC', 0.46, 0.5).rotation.set(0, 0, -0.18);
      cyl(p, 0.05, 0.05, 0.62, c2, 0.36, 0.97).rotation.set(Math.PI / 2, 0, 0);
      ball(p, 0.1, '#FFFFFF', 0.36, 0.97, 0.33);
      ball(p, 0.1, '#FFFFFF', 0.36, 0.97, -0.33);
      ball(p, 0.13, '#FFF59D', 0.62, 0.62).material = mat(scene, '#FFF59D', { emissive: true });
      ball(p, 0.09, '#FFC107', 0.28, 0.84, 0.0);
      root.metadata = { top: 1 };
      break;
    }
    case 'bathtub': {
      // A claw-foot tub: coloured shell, white rolled rim, water, four brass feet, a tap and a duck.
      box(p, 1.2, 0.46, 0.7, c1, 0, 0.22);
      cyl(p, 0.7, 0.7, 0.46, c1, -0.6, 0.22, 0, 14);
      cyl(p, 0.7, 0.7, 0.46, c1, 0.6, 0.22, 0, 14);
      box(p, 1.2, 0.05, 0.56, '#81D4FA', 0, 0.46);
      cyl(p, 0.56, 0.56, 0.05, '#81D4FA', -0.6, 0.46, 0, 14);
      cyl(p, 0.56, 0.56, 0.05, '#81D4FA', 0.6, 0.46, 0, 14);
      box(p, 1.2, 0.07, 0.08, '#FFFFFF', 0, 0.5, 0.33);
      box(p, 1.2, 0.07, 0.08, '#FFFFFF', 0, 0.5, -0.33);
      for (const sx of [-0.62, 0.62]) {
        const rim = CreateTorus('rim', { diameter: 0.7, thickness: 0.08, tessellation: 18 }, scene);
        rim.material = mat(scene, '#FFFFFF');
        rim.parent = root;
        rim.position.set(sx, 0.5, 0);
      }
      for (const [fx, fz] of [[-0.55, -0.26], [-0.55, 0.26], [0.55, -0.26], [0.55, 0.26]] as const) {
        cyl(p, 0.06, 0.1, 0.14, '#E0B04A', fx, -0.04, fz, 6);
        ball(p, 0.17, '#E0B04A', fx, -0.12, fz);
      }
      cyl(p, 0.05, 0.05, 0.3, '#CFD8DC', 0.78, 0.62, 0, 6);
      cyl(p, 0.04, 0.04, 0.2, '#CFD8DC', 0.7, 0.78, 0, 6).rotation.set(0, 0, Math.PI / 2);
      ball(p, 0.2, '#FFD93B', -0.2, 0.58, 0.05);
      ball(p, 0.13, '#FFD93B', -0.12, 0.7, 0.05);
      box(p, 0.08, 0.04, 0.08, '#FF9800', -0.04, 0.69, 0.05);
      root.metadata = { top: 0.8 };
      break;
    }
    case 'shoe': {
      // A chunky sneaker: white sole, coloured upper, toe cap, tongue and laces.
      box(p, 1.35, 0.1, 0.56, '#FFFFFF', 0, -0.04);
      box(p, 0.95, 0.3, 0.5, c1, -0.1, 0.16);
      ball(p, 0.5, '#FFFFFF', 0.52, 0.1, 0, 4).scaling.set(1.1, 0.62, 1.05);
      box(p, 0.34, 0.5, 0.5, c1, -0.5, 0.3);
      box(p, 0.36, 0.08, 0.5, c2, -0.5, 0.56);
      box(p, 0.14, 0.36, 0.3, c2, 0.1, 0.4).rotation.set(0, 0, -0.55);
      for (let i = 0; i < 3; i++) box(p, 0.05, 0.04, 0.3, '#FFFFFF', 0.28 - i * 0.16, 0.3 + i * 0.045).rotation.set(0, 0, -0.35);
      box(p, 0.55, 0.07, 0.01, c2, -0.05, 0.12, 0.26);
      box(p, 0.55, 0.07, 0.01, c2, -0.05, 0.12, -0.26);
      root.metadata = { top: 0.65 };
      break;
    }
    case 'teacup':
      cyl(p, 1, 0.7, 0.6, c1, 0, 0.25, 0, 12), CreateTorus('h', { diameter: 0.4, thickness: 0.08, tessellation: 10 }, scene).parent = root;
      break;
    case 'rocket':
      cyl(p, 0.5, 0.5, 1.2, c1, 0, 0.25, 0, 10).rotation.set(0, 0, Math.PI / 2), cyl(p, 0, 0.5, 0.4, c2, 0.8, 0.25, 0, 10).rotation.set(0, 0, -Math.PI / 2);
      break;
    case 'sled':
      box(p, 1.3, 0.12, 0.6, c1, 0, 0.1), box(p, 1.4, 0.05, 0.05, c2, 0, -0.05, -0.25), box(p, 1.4, 0.05, 0.05, c2, 0, -0.05, 0.25);
      break;
    case 'cart':
      box(p, 1.2, 0.45, 0.7, c1, 0, 0.2), box(p, 0.08, 0.6, 0.08, c2, -0.65, 0.5);
      break;
    case 'boat':
      box(p, 1.3, 0.35, 0.6, c1, 0, 0.15), cyl(p, 0, 0.6, 0.35, c1, 0.75, 0.15, 0, 4).rotation.set(0, 0, -Math.PI / 2);
      break;
    case 'barrel':
      cyl(p, 0.7, 0.7, 1.1, c1, 0, 0.25, 0, 10).rotation.set(0, 0, Math.PI / 2);
      break;
    case 'box':
      box(p, 0.9, 0.6, 0.7, '#C8A165', 0, 0.25);
      break;
    default:
      box(p, 1.2, 0.3, 0.7, c1, 0, 0.1), box(p, 0.4, 0.35, 0.6, c2, -0.35, 0.35), box(p, 0.15, 0.15, 0.7, c2, 0.6, 0.05);
  }
  return root;
}

/** The drawn wheel as an ink tube along the stroke (points are x,y pairs around the axle, metres). */
export function buildWheel(scene: Scene, points: number[], ink: string, radius = CAPSULE_RADIUS): Mesh {
  // Wire points are on the 1/256 m grid around the axle.
  const path: Vector3[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) path.push(new Vector3(points[i]! / GRID, points[i + 1]! / GRID, 0));
  if (path.length < 2) path.push(new Vector3(0.01, 0, 0));
  const t = CreateTube('wheel', { path, radius, tessellation: 6, cap: Mesh.CAP_ALL, updatable: false }, scene);
  t.material = mat(scene, ink);
  t.isPickable = false;
  return t;
}
