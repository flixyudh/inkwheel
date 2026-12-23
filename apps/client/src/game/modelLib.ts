import bundled from './modelManifest.json';
import { Color3, LoadAssetContainerAsync, Material, Mesh, StandardMaterial, Texture, TransformNode, Vector3, type AbstractMesh, type AssetContainer, type Scene } from './bjs.js';

/*
 * CC0 glTF models (docs/assets/ASSETS.md). Each model is loaded once per scene, its unlit/PBR materials are
 * swapped for the same lit StandardMaterial the procedural models use, and placements are GPU instances of a
 * per-skin template. Every lookup returns null when a model is missing or failed to load, and the caller then
 * falls back to the procedural model in models.ts, so a missing file never breaks a race.
 *
 * The entity config (which model, how big, which skins) is data: the bundled modelManifest.json is the default and
 * the server can replace it at runtime (setManifest), see docs/content-guide.md.
 */

/** How a skin changes a model. All parts are optional and combine. */
export interface Skin {
  /** Multiplies every colour (a hex string). */
  tint?: string;
  /** Replaces colours by material name, e.g. { "leafsGreen": "#E07B39" }. */
  materials?: Record<string, string>;
  /** Swaps the colour texture for another image with the same layout (a path under /models or a URL). */
  texture?: string;
  /** Adds a glow colour. */
  emissive?: string;
}

export interface ModelSpec {
  m?: string | string[];
  /** Target height, or width / length (the larger of x and z) in metres. */
  h?: number;
  w?: number;
  l?: number;
  /** Which point of the model sits at the origin: 'bottom' (default), 'center' or 'top'. */
  anchor?: 'bottom' | 'center' | 'top';
  x?: number;
  y?: number;
  /** Extra turn around the vertical axis, in radians. */
  ry?: number;
  /** Hides parts whose node name contains one of these (a car's own wheels). */
  hide?: string[];
  parts?: ModelSpec[];
  skins?: Record<string, Skin>;
}
export interface Manifest {
  props: Record<string, ModelSpec>;
  riders: Record<string, ModelSpec>;
  vehicles: Record<string, ModelSpec>;
  movers: Record<string, ModelSpec>;
  misc: Record<string, ModelSpec>;
  /** Default recolour per model pack, by material name. */
  palettes?: Record<string, { materials?: Record<string, string> }>;
}
export let MANIFEST = bundled as unknown as Manifest;
/** Replaces the entity config (the server's version). Scenes built afterwards use it. */
export function setManifest(m: Manifest): void {
  MANIFEST = m;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
export function merge(base: unknown, over: unknown): unknown {
  if (over === null) return undefined;
  if (!isObj(base) || !isObj(over)) return over;
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const m = merge(base[k], v);
    if (m === undefined) delete out[k];
    else out[k] = m;
  }
  return out;
}
/** A gentle colour wash for an ad-hoc skin (for example a rider's own colour): the hex blended toward white so textures stay readable. */
function softTint(hexColor: string): Skin | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec(hexColor);
  if (!m) return undefined;
  const n = parseInt(m[1]!, 16);
  const mix = (c: number) => Math.round(c + (255 - c) * 0.55);
  const h = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(mix).map((c) => c.toString(16).padStart(2, '0')).join('');
  return { tint: `#${h}` };
}

/** Applies the server's entity overrides (config content.entities) over the bundled manifest. */
export function applyOverrides(overrides: Record<string, unknown> | undefined): void {
  if (!overrides || !Object.keys(overrides).length) return;
  setManifest(merge(bundled, overrides) as Manifest);
}

interface Entry {
  container: AssetContainer;
  /** Instancing templates by skin id ('' for none): real meshes, hidden, that placements instance. */
  templates: Map<string, TransformNode>;
  /** Bounding boxes by hidden-node list ("" for none), computed on first use. */
  bounds: Map<string, { min: Vector3; max: Vector3 }>;
}
const entries = new WeakMap<Scene, Map<string, Entry | null>>();
const textures = new WeakMap<Scene, Map<string, Texture>>();
let loaderReady: Promise<unknown> | null = null;

const files = (s: ModelSpec): string[] => [...(Array.isArray(s.m) ? s.m : s.m ? [s.m] : []), ...(s.parts ?? []).flatMap(files)];

/** Every model file a track, its racers and the shared markers need. */
export function filesFor(opts: { props?: Iterable<string>; riders?: Iterable<string>; vehicles?: Iterable<string>; movers?: boolean; misc?: boolean }): string[] {
  const out = new Set<string>();
  for (const k of opts.props ?? []) for (const f of files(MANIFEST.props[k] ?? {})) out.add(f);
  for (const k of opts.riders ?? []) for (const f of files(MANIFEST.riders[k] ?? {})) out.add(f);
  for (const k of opts.vehicles ?? []) for (const f of files(MANIFEST.vehicles[k] ?? {})) out.add(f);
  if (opts.movers) for (const s of Object.values(MANIFEST.movers)) for (const f of files(s)) out.add(f);
  if (opts.misc) for (const s of Object.values(MANIFEST.misc)) for (const f of files(s)) out.add(f);
  return [...out];
}

const hidden = (m: AbstractMesh, frag: string[] | undefined): boolean => {
  if (!frag?.length) return false;
  for (let n: TransformNode | null = m; n; n = n.parent as TransformNode | null) if (frag.some((f) => n!.name.includes(f))) return true;
  return false;
};

const hex = (c: string): Color3 => Color3.FromHexString(c.length === 7 ? c : '#888888');

/** Swaps the loader's PBR/unlit materials for lit StandardMaterials (one per source material), recoloured by the pack palette. */
function convertMaterials(container: AssetContainer, scene: Scene, pack: string): void {
  const palette = MANIFEST.palettes?.[pack]?.materials ?? {};
  const map = new Map<unknown, StandardMaterial>();
  for (const mesh of container.meshes) {
    const old = mesh.material as unknown as Record<string, unknown> | null;
    if (!old) continue;
    let std = map.get(old);
    if (!std) {
      const name = String(old.name ?? 'm');
      std = new StandardMaterial(name, scene);
      const tex = (old.albedoTexture ?? old.diffuseTexture) as Texture | null | undefined;
      const col = (old.albedoColor ?? old.diffuseColor) as Color3 | undefined;
      if (tex) {
        // The photo-scanned models want smooth filtering; the toy kits want crisp texels.
        tex.updateSamplingMode(pack === 'realistic' ? Texture.TRILINEAR_SAMPLINGMODE : Texture.NEAREST_NEAREST_MIPLINEAR);
        std.diffuseTexture = tex;
        std.diffuseColor = Color3.White();
        std.emissiveColor = new Color3(0.12, 0.12, 0.12);
        if (tex.hasAlpha) {
          std.useAlphaFromDiffuseTexture = true;
          if (pack === 'realistic') {
            // Leaf cards: a hard cut-out sorts correctly and is cheap.
            std.transparencyMode = Material.MATERIAL_ALPHATEST;
            std.alphaCutOff = 0.45;
            std.backFaceCulling = false;
          }
        }
      } else {
        const c = palette[name] ? hex(palette[name]!) : (col ?? new Color3(0.6, 0.6, 0.6));
        std.diffuseColor = c;
        std.emissiveColor = c.scale(0.12);
      }
      std.specularColor = new Color3(0.04, 0.04, 0.04);
      std.backFaceCulling = pack === 'realistic' && tex?.hasAlpha ? false : ((old.backFaceCulling as boolean | undefined) ?? true);
      const alpha = old.alpha as number | undefined;
      if (alpha !== undefined && alpha < 1) std.alpha = alpha;
      map.set(old, std);
    }
    mesh.material = std;
  }
}

async function load(scene: Scene, file: string): Promise<Entry | null> {
  try {
    loaderReady ??= import('@babylonjs/loaders/glTF/index.js');
    await loaderReady;
    const container = await LoadAssetContainerAsync(`/models/${file}.glb`, scene, { pluginExtension: '.glb' });
    convertMaterials(container, scene, file.split('/')[0]!);
    if (!container.rootNodes[0]) return null;
    return { container, templates: new Map(), bounds: new Map() };
  } catch (err) {
    if (import.meta.env.DEV) console.warn(`model ${file} failed to load`, err);
    return null;
  }
}

/** Loads the files this scene needs (failures are remembered as null so the fallback is used). */
export async function loadModels(scene: Scene, list: string[]): Promise<void> {
  let m = entries.get(scene);
  if (!m) {
    m = new Map();
    entries.set(scene, m);
  }
  const map = m;
  const todo = list.filter((f) => !map.has(f));
  for (const f of todo) map.set(f, null);
  // A few at a time: decoding every embedded texture at once makes browsers drop some of them.
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const f = todo[next++]!;
      map.set(f, (await load(scene, f)) ?? (await load(scene, f)));
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, todo.length) }, worker));
}

export function hasModel(scene: Scene, file: string): boolean {
  return !!entries.get(scene)?.get(file);
}

/** Deterministic pick from a variant list so the same placement always gets the same model. */
export function pick(list: string[], seed: number): string {
  const h = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
  return list[Math.floor(h * list.length) % list.length]!;
}

function skinTexture(scene: Scene, url: string): Texture {
  let m = textures.get(scene);
  if (!m) {
    m = new Map();
    textures.set(scene, m);
  }
  let t = m.get(url);
  if (!t) {
    t = new Texture(url.startsWith('http') || url.startsWith('/') ? url : `/models/${url}`, scene, false, false, Texture.NEAREST_NEAREST_MIPLINEAR);
    m.set(url, t);
  }
  return t;
}

/** The template for one model in one skin: real hidden meshes with their own (cloned, recoloured) materials. */
function template(scene: Scene, e: Entry, skinId: string, skin: Skin | undefined): TransformNode {
  const have = e.templates.get(skinId);
  if (have) return have;
  const made = e.container.instantiateModelsToScene((n) => n, true, { doNotInstantiate: true });
  const t = made.rootNodes[0] as TransformNode;
  for (const g of made.animationGroups) g.dispose();
  const seen = new Set<StandardMaterial>();
  for (const mesh of t.getChildMeshes()) {
    mesh.isVisible = false;
    mesh.isPickable = false;
    const mat = mesh.material as StandardMaterial | null;
    if (!mat || seen.has(mat)) continue;
    seen.add(mat);
    if (!skin) continue;
    const over = skin.materials?.[mat.name];
    if (over) {
      const c = hex(over);
      mat.diffuseColor = c;
      mat.emissiveColor = c.scale(0.12);
    }
    if (skin.tint) mat.diffuseColor = mat.diffuseColor.multiply(hex(skin.tint));
    if (skin.texture) mat.diffuseTexture = skinTexture(scene, skin.texture);
    if (skin.emissive) mat.emissiveColor = hex(skin.emissive);
  }
  e.templates.set(skinId, t);
  return t;
}

/** Instances a template: meshes become GPU instances (skinned ones are cloned, they cannot be instanced). */
function instantiate(scene: Scene, src: TransformNode, parent: TransformNode | null, spec: ModelSpec): TransformNode {
  let n: TransformNode;
  if (src instanceof Mesh && src.getTotalVertices() > 0) n = src.skeleton ? (src.clone(src.name, null) ?? new TransformNode(src.name, scene)) : src.createInstance(src.name);
  else n = new TransformNode(src.name, scene);
  n.position.copyFrom(src.position);
  n.scaling.copyFrom(src.scaling);
  if (src.rotationQuaternion) n.rotationQuaternion = src.rotationQuaternion.clone();
  else n.rotation.copyFrom(src.rotation);
  n.parent = parent;
  const asMesh = n as unknown as AbstractMesh;
  if ('isPickable' in asMesh) {
    asMesh.isPickable = false;
    asMesh.isVisible = true;
  }
  if (hidden(src as AbstractMesh, spec.hide)) n.setEnabled(false);
  for (const c of src.getChildren(undefined, true)) if (c instanceof TransformNode) instantiate(scene, c, n, spec);
  return n;
}

export interface Placed {
  node: TransformNode;
  /** Height, width (x) and depth (z) after scaling, in metres. */
  size: Vector3;
}

/**
 * One model as a node whose origin is the bottom centre of its bounding box (or its centre or top, per `anchor`),
 * scaled to the spec and dressed in the named skin. Returns null when the model is not loaded.
 */
export function place(scene: Scene, spec: ModelSpec, seed = 0, skinId = ''): Placed | null {
  if (spec.parts) {
    const holder = new TransformNode('parts', scene);
    let ok = false;
    let size = new Vector3(1, 1, 1);
    for (const p of spec.parts) {
      const one = place(scene, p, seed, skinId);
      if (!one) continue;
      ok = true;
      one.node.parent = holder;
      one.node.position.x += p.x ?? 0;
      one.node.position.y += p.y ?? 0;
      size = Vector3.Maximize(size, one.size);
    }
    if (!ok) {
      holder.dispose();
      return null;
    }
    return { node: holder, size };
  }
  const list = Array.isArray(spec.m) ? spec.m : spec.m ? [spec.m] : [];
  if (!list.length) return null;
  const file = pick(list, seed);
  const e = entries.get(scene)?.get(file);
  if (!e) return null;
  const skin = skinId ? (skinId.startsWith('tint:') ? softTint(skinId.slice(5)) : spec.skins?.[skinId]) : undefined;
  const tpl = template(scene, e, skin ? skinId : '', skin);
  const key = (spec.hide ?? []).join('|');
  let box = e.bounds.get(key);
  if (!box) {
    tpl.computeWorldMatrix(true);
    box = tpl.getHierarchyBoundingVectors(true, (m) => !hidden(m, spec.hide));
    e.bounds.set(key, box);
  }
  const size = box.max.subtract(box.min);
  const s = spec.h ? spec.h / Math.max(0.001, size.y) : spec.l || spec.w ? (spec.l ?? spec.w!) / Math.max(0.001, Math.max(size.x, size.z)) : 1;
  const root = instantiate(scene, tpl, null, spec);
  const norm = new TransformNode('norm', scene);
  norm.scaling.setAll(s);
  const oy = spec.anchor === 'top' ? -box.max.y : spec.anchor === 'center' ? -(box.min.y + box.max.y) / 2 : -box.min.y;
  norm.position.set(-((box.min.x + box.max.x) / 2) * s, oy * s, -((box.min.z + box.max.z) / 2) * s);
  root.parent = norm;
  const holder = new TransformNode('model', scene);
  norm.parent = holder;
  if (spec.ry) holder.rotation.y = spec.ry;
  return { node: holder, size: size.scale(s) };
}
