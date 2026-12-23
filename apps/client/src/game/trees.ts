import { Color3, CreateCylinder, CreateSphere, Mesh, Scene, StandardMaterial, TransformNode } from './bjs.js';

/*
 * Trees built in code: lumpy canopies shaded dark underneath and light on top, tapered bark trunks and ragged
 * conifer tiers, merged into one mesh per variant and drawn as instances, so a forest costs a few draw calls.
 */

type Kind = 'tree_round' | 'tree_pine' | 'tree_snow' | 'jungle_tree' | 'grass_tuft';
export const TREE_KINDS = new Set<string>(['tree_round', 'tree_pine', 'tree_snow', 'jungle_tree', 'grass_tuft']);

const frac = (v: number) => v - Math.floor(v);
const noise = (x: number, y: number, z: number, s: number) => frac(Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + s * 5.17) * 43758.5453);
const hex = (h: string) => Color3.FromHexString(h);

/** Tints one mesh's vertices from `dark` (low) to `light` (high) with some per-vertex variation, and roughens its surface. */
function shade(m: Mesh, dark: Color3, light: Color3, opts: { lump: number; seed: number; ragged?: boolean }): void {
  const pos = m.getVerticesData('position')!;
  const col: number[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < pos.length; i += 3) {
    lo = Math.min(lo, pos[i]!);
    hi = Math.max(hi, pos[i]!);
  }
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i]!;
    const y = pos[i + 1]!;
    const z = pos[i + 2]!;
    const n = noise(Math.round(x * 4) / 4, Math.round(y * 4) / 4, Math.round(z * 4) / 4, opts.seed);
    const k = 1 + (n - 0.5) * opts.lump;
    pos[i] = x * k;
    pos[i + 2] = z * k;
    if (!opts.ragged) pos[i + 1] = y * (1 + (n - 0.5) * opts.lump * 0.5);
    const t = Math.max(0, Math.min(1, (y - lo) / Math.max(0.001, hi - lo) + (n - 0.5) * 0.35));
    const c = Color3.Lerp(dark, light, t);
    col.push(c.r, c.g, c.b, 1);
  }
  m.updateVerticesData('position', pos);
  m.setVerticesData('color', col);
}

function paint(m: Mesh, c: Color3, seed: number): void {
  const pos = m.getVerticesData('position')!;
  const col: number[] = [];
  for (let i = 0; i < pos.length; i += 3) {
    const n = noise(Math.round(pos[i]! * 8) / 8, 0, Math.round(pos[i + 2]! * 8) / 8, seed);
    const b = 0.78 + n * 0.3;
    col.push(c.r * b, c.g * b, c.b * b, 1);
  }
  m.setVerticesData('color', col);
}

function trunk(scene: Scene, h: number, r0: number, r1: number, color: Color3, seed: number): Mesh {
  const t = CreateCylinder('trunk', { height: h, diameterBottom: r0 * 2, diameterTop: r1 * 2, tessellation: 7 }, scene);
  t.position.y = h / 2;
  t.bakeCurrentTransformIntoVertices();
  paint(t, color, seed);
  return t;
}

function blob(scene: Scene, d: number, x: number, y: number, z: number, sy: number, dark: Color3, light: Color3, seed: number): Mesh {
  const b = CreateSphere('leaf', { diameter: d, segments: 9 }, scene);
  b.scaling.y = sy;
  b.bakeCurrentTransformIntoVertices();
  shade(b, dark, light, { lump: 0.42, seed });
  b.position.set(x, y, z);
  b.bakeCurrentTransformIntoVertices();
  return b;
}

function tier(scene: Scene, dBottom: number, h: number, y: number, dark: Color3, light: Color3, seed: number): Mesh {
  const c = CreateCylinder('tier', { height: h, diameterBottom: dBottom, diameterTop: 0, tessellation: 11, subdivisions: 2 }, scene);
  c.position.y = y + h / 2;
  c.bakeCurrentTransformIntoVertices();
  shade(c, dark, light, { lump: 0.5, seed, ragged: true });
  return c;
}

function build(scene: Scene, kind: Kind, variant: number): Mesh {
  const s = variant * 7 + 3;
  const parts: Mesh[] = [];
  if (kind === 'grass_tuft') {
    // A clump of leaning blades, dark at the root and bright at the tip.
    const dark = hex(['#3F7A2A', '#4A8230', '#3A7332'][variant % 3]!);
    const light = hex(['#A8D65A', '#B5DA62', '#9CCF58'][variant % 3]!);
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + noise(i, variant, 1, s);
      const h = 0.45 + noise(i, variant, 2, s) * 0.5;
      const b = CreateCylinder('blade', { height: h, diameterBottom: 0.1, diameterTop: 0, tessellation: 3 }, scene);
      b.position.y = h / 2;
      b.bakeCurrentTransformIntoVertices();
      shade(b, dark, light, { lump: 0, seed: s + i, ragged: true });
      b.rotation.set(Math.cos(a) * 0.35, a, Math.sin(a) * 0.35);
      b.position.set(Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12);
      b.bakeCurrentTransformIntoVertices();
      parts.push(b);
    }
  } else if (kind === 'tree_round' || kind === 'jungle_tree') {
    const jungle = kind === 'jungle_tree';
    const tall = jungle ? 3.6 : 2.3;
    const bark = hex(jungle ? '#5B4636' : '#6B4A2C');
    parts.push(trunk(scene, tall, 0.42, 0.2, bark, s));
    const dark = hex(jungle ? '#1B6B35' : ['#2F6B2A', '#336F2E', '#2A6431'][variant % 3]!);
    const light = hex(jungle ? '#6DC25A' : ['#8DC44B', '#9CCB52', '#7FBF55'][variant % 3]!);
    const spread = jungle ? 2.1 : 1.35;
    const cy = tall + (jungle ? 0.5 : 0.9);
    const n = jungle ? 7 : 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + variant;
      const r = i === 0 ? 0 : spread * (0.55 + 0.45 * noise(i, variant, 1, s));
      const d = (jungle ? 2.6 : 2.4) * (0.75 + 0.5 * noise(i, variant, 2, s));
      parts.push(blob(scene, d, Math.cos(a) * r, cy + (i === 0 ? 0.75 : noise(i, variant, 3, s) * 0.7), Math.sin(a) * r * 0.8, jungle ? 0.62 : 0.8, dark, light, s + i));
    }
    // Two limbs reaching up into the canopy.
    for (const sx of [-1, 1]) {
      const l = CreateCylinder('limb', { height: 1.5, diameterBottom: 0.2, diameterTop: 0.08, tessellation: 5 }, scene);
      l.rotation.z = sx * 0.7;
      l.position.set(sx * 0.4, tall - 0.1, 0);
      l.bakeCurrentTransformIntoVertices();
      paint(l, bark, s + 9);
      parts.push(l);
    }
  } else {
    const snow = kind === 'tree_snow';
    parts.push(trunk(scene, 1.4, 0.3, 0.16, hex('#5A3E26'), s));
    const dark = hex(snow ? '#5C7C73' : ['#1E4D2B', '#1B4A32', '#244F28'][variant % 3]!);
    const light = hex(snow ? '#F3F8FF' : ['#4F8F4C', '#47894F', '#5A9650'][variant % 3]!);
    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
      const f = i / (tiers - 1);
      parts.push(tier(scene, 3.1 * (1 - f * 0.78), 1.7 - f * 0.25, 1.0 + i * 0.95, dark, light, s + i));
    }
  }
  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = `tree-${kind}-${variant}`;
  const m = new StandardMaterial(`treem-${kind}`, scene);
  m.diffuseColor = Color3.White();
  m.specularColor = new Color3(0.02, 0.02, 0.02);
  m.emissiveColor = new Color3(0.1, 0.1, 0.1);
  merged.material = m;
  merged.useVertexColors = true;
  merged.isVisible = false;
  merged.isPickable = false;
  return merged;
}

const cache = new WeakMap<Scene, Map<string, Mesh>>();

/** A tree of this kind (3 variants by seed) as an instance under a fresh node. */
export function treeNode(scene: Scene, kind: string, seed: number): TransformNode {
  let m = cache.get(scene);
  if (!m) cache.set(scene, (m = new Map()));
  const variant = Math.floor(frac(Math.sin(seed * 12.9898) * 43758.5453) * 3);
  const key = `${kind}:${variant}`;
  let tpl = m.get(key);
  if (!tpl) m.set(key, (tpl = build(scene, kind as Kind, variant)));
  const root = new TransformNode(kind, scene);
  const inst = tpl.createInstance(`${kind}-i`);
  inst.parent = root;
  return root;
}
