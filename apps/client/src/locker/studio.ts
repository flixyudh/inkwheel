import { ITEMS_BY_ID } from '@inkwheel/catalog';
import { Color3, Color4, CreateDisc, DirectionalLight, Engine, FreeCamera, HemisphericLight, Scene, TransformNode, Vector3 } from '../game/bjs.js';
import { mat } from '../game/models.js';
import { buildRig, loadAllModels } from './rig.js';
import { assetsOf } from './util.js';

/**
 * Renders a still of any rider or vehicle (the real in-game model, studio lit, on a transparent background) into an image,
 * once per item, so cards show the actual cosmetic instead of a stock icon. One hidden canvas does all of them in turn.
 */
const SIZE = 256;
const cache = new Map<string, string>();
const waiting = new Map<string, Set<() => void>>();
let studio: Promise<{ engine: Engine; scene: Scene; cam: FreeCamera; canvas: HTMLCanvasElement } | null> | null = null;
let chain: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function boot() {
  studio ??= (async () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = SIZE;
      canvas.height = SIZE;
      const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, alpha: true, antialias: true, stencil: false, adaptToDeviceRatio: false });
      const scene = new Scene(engine);
      scene.clearColor = new Color4(0, 0, 0, 0);
      const hemi = new HemisphericLight('h', new Vector3(0.2, 1, -0.4), scene);
      hemi.intensity = 0.95;
      hemi.groundColor = new Color3(0.62, 0.66, 0.7);
      const key = new DirectionalLight('k', new Vector3(-0.6, -1, 0.5), scene);
      key.intensity = 0.55;
      const fill = new DirectionalLight('f', new Vector3(0.7, -0.4, -0.3), scene);
      fill.intensity = 0.25;
      const cam = new FreeCamera('c', new Vector3(0, 1, -5), scene);
      cam.fov = 0.55;
      cam.minZ = 0.05;
      await loadAllModels(scene);
      return { engine, scene, cam, canvas };
    } catch {
      return null;
    }
  })();
  return studio;
}

async function shoot(id: string): Promise<string | null> {
  const s = await boot();
  const it = ITEMS_BY_ID.get(id);
  if (!s || !it) return null;
  const a = assetsOf(it);
  const holder = new TransformNode('holder', s.scene);
  const rig = it.slot === 'rider' ? buildRig(s.scene, { rider: id, noVehicle: true, noWheel: true }, holder) : buildRig(s.scene, { vehicle: id, noRider: true, noWheel: true }, holder);
  // Frame what was built.
  holder.computeWorldMatrix(true);
  const { min, max } = holder.getHierarchyBoundingVectors(true);
  const c = min.add(max).scale(0.5);
  const radius = Vector3.Distance(min, max) / 2;
  const dir = it.slot === 'rider' ? new Vector3(-0.35, 0.12, -1) : new Vector3(0.95, 0.38, -1.05);
  const dist = (radius / Math.sin(s.cam.fov / 2)) * 1.02;
  s.cam.position = c.add(dir.normalize().scale(dist));
  s.cam.setTarget(c);
  // A soft contact shadow under the model.
  const sh = CreateDisc('shadow', { radius: Math.max(0.5, radius * 0.62), tessellation: 24 }, s.scene);
  sh.rotation.x = Math.PI / 2;
  sh.position.set(c.x, min.y - 0.01, c.z);
  sh.material = mat(s.scene, '#101413', { alpha: 0.18 });
  await new Promise<void>((r) => s.scene.executeWhenReady(() => r()));
  s.scene.render();
  s.scene.render();
  const url = s.canvas.toDataURL('image/png');
  sh.dispose();
  rig.root.dispose();
  holder.dispose();
  void a;
  return url;
}

/** The cached still for an item, or null until it has been drawn. */
export const snapshotOf = (id: string): string | null => cache.get(id) ?? null;

/** Queues a still; resolves with its data URL (null when WebGL is not available). */
export function requestSnapshot(id: string): Promise<string | null> {
  const hit = cache.get(id);
  if (hit) return Promise.resolve(hit);
  const next = chain.then(async () => {
    if (cache.has(id)) return cache.get(id)!;
    const url = await shoot(id).catch(() => null);
    if (url) {
      cache.set(id, url);
      for (const l of listeners) l();
    }
    return url;
  });
  chain = next.catch(() => undefined);
  return next;
}

export function onSnapshot(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

void waiting;
