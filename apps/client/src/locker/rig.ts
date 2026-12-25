import { DEFAULT_CIRCLE, GRID } from '@inkwheel/sim/light';
import { ITEMS, ITEMS_BY_ID } from '@inkwheel/catalog';
import { CreateBox, CreateSphere, CreateTube, Mesh, Scene, TransformNode, Vector3 } from '../game/bjs.js';
import { buildRider, buildVehicle, buildWheel, mat, type RiderAssets, type VehicleAssets } from '../game/models.js';
import { filesFor, loadModels } from '../game/modelLib.js';
import { assetsOf, lighten } from './util.js';

export interface Rig {
  root: TransformNode;
  body: TransformNode;
  axle: TransformNode;
  rider: TransformNode | null;
  vehicle: TransformNode | null;
  top: number;
}

/** Every rider base and vehicle body any item uses, so one load covers the whole Locker. */
export function allModelFiles(): string[] {
  const riders = new Set<string>();
  const vehicles = new Set<string>();
  for (const it of ITEMS) {
    const a = assetsOf(it);
    if (it.slot === 'rider') riders.add((a.base as string) ?? 'fox');
    if (it.slot === 'vehicle') vehicles.add((a.body as string) ?? 'kart');
  }
  return filesFor({ riders, vehicles });
}

export const loadAllModels = (scene: Scene) => loadModels(scene, allModelFiles());

/** Splits the default circle into runs of points: [from, to) fractions of the way round. */
function arc(from: number, to: number): number[] {
  const n = DEFAULT_CIRCLE.length / 2;
  const a = Math.floor(from * n);
  const b = Math.max(a + 2, Math.floor(to * n));
  const pts: number[] = [];
  for (let i = a; i <= Math.min(b, n - 1); i++) pts.push(DEFAULT_CIRCLE[i * 2]!, DEFAULT_CIRCLE[i * 2 + 1]!);
  return pts;
}

/** The drawn wheel in an ink's own style: plain tube, glowing tube, rainbow arcs, dashes or pixel blocks. */
export function buildInkWheel(scene: Scene, style: string, color: string, parent: TransformNode): TransformNode {
  const root = new TransformNode('inkwheel', scene);
  root.parent = parent;
  const tube = (pts: number[], col: string, glow = false) => {
    const m = buildWheel(scene, pts, col);
    if (glow) m.material = mat(scene, col, { emissive: true });
    m.parent = root;
    return m;
  };
  switch (style) {
    case 'rainbow': {
      const cols = ['#FF4D4D', '#FF9F1C', '#FFD93B', '#3DDC84', '#3B82F6', '#A855F7'];
      cols.forEach((c, i) => tube(arc(i / 6, Math.min(1, (i + 1) / 6 + 0.02)), c));
      break;
    }
    case 'dashed':
      for (let i = 0; i < 8; i++) tube(arc(i / 8, i / 8 + 0.075), color);
      break;
    case 'pixel': {
      // Square blocks evenly round the ring, like pixel art drawn in a circle.
      const r = Math.hypot(DEFAULT_CIRCLE[0]!, DEFAULT_CIRCLE[1]!) / GRID;
      const n = 20;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2;
        const b = CreateBox('px', { size: ((2 * Math.PI * r) / n) * 0.78 }, scene);
        b.material = mat(scene, i % 2 ? lighten(color, 0.28) : color);
        b.position.set(Math.cos(ang) * r, Math.sin(ang) * r, 0);
        b.rotation.z = ang;
        b.parent = root;
      }
      break;
    }
    case 'glow':
    case 'neon': {
      tube(DEFAULT_CIRCLE as unknown as number[], color, true);
      const halo = CreateTube('halo', { path: Array.from({ length: DEFAULT_CIRCLE.length / 2 }, (_, i) => new Vector3(DEFAULT_CIRCLE[i * 2]! / GRID, DEFAULT_CIRCLE[i * 2 + 1]! / GRID, 0)), radius: 0.11, tessellation: 8, cap: Mesh.CAP_ALL }, scene);
      halo.material = mat(scene, color, { alpha: 0.28, emissive: true });
      halo.parent = root;
      break;
    }
    default:
      tube(DEFAULT_CIRCLE as unknown as number[], color);
  }
  return root;
}

export interface RigOptions {
  rider?: string | null;
  vehicle?: string | null;
  ink?: string | null;
  /** Skip the rider or the vehicle (the card for one slot shows only that part). */
  noRider?: boolean;
  noVehicle?: boolean;
  noWheel?: boolean;
}

/** One racer as it sits in a race: the wheel on the axle, the vehicle above it, the rider in the seat. */
export function buildRig(scene: Scene, o: RigOptions, parent?: TransformNode): Rig {
  const root = new TransformNode('rig', scene);
  if (parent) root.parent = parent;
  const axle = new TransformNode('axle', scene);
  axle.parent = root;
  const body = new TransformNode('body', scene);
  body.parent = root;
  const item = (id?: string | null) => (id ? ITEMS_BY_ID.get(id) : undefined);
  const a = (id?: string | null) => assetsOf(item(id));
  let vehicle: TransformNode | null = null;
  let top = 0.6;
  if (!o.noVehicle) {
    vehicle = buildVehicle(scene, a(o.vehicle ?? 'vehicle_001') as VehicleAssets, body);
    vehicle.position.y = 0.3;
    top = (vehicle.metadata as { top?: number } | null)?.top ?? 0.6;
  }
  let rider: TransformNode | null = null;
  if (!o.noRider) {
    rider = buildRider(scene, a(o.rider) as RiderAssets, body);
    rider.position.set(-0.1, o.noVehicle ? 0 : 0.3 + top * 0.7, 0);
  }
  if (!o.noWheel) {
    const ink = a(o.ink);
    buildInkWheel(scene, (ink.style as string) ?? 'marker', (ink.color as string) ?? '#181C1B', axle);
  }
  return { root, body, axle, rider, vehicle, top };
}

export const sphere = (scene: Scene, d: number) => CreateSphere('s', { diameter: d, segments: 8 }, scene);
