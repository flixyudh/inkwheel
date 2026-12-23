import type { Loadout } from '@inkwheel/proto';
import { ITEMS_BY_ID } from '@inkwheel/catalog';
import { CreateDisc, CreateSphere, Mesh, Scene, TransformNode } from './bjs.js';
import { buildRider, buildVehicle, buildWheel, mat, type RiderAssets, type VehicleAssets } from './models.js';

/** Nameplate colours per seat (the HUD's progress bar dots use the same order). */
export const SEAT_COLORS = ['#FC5929', '#0284C7', '#16A34A', '#A855F7', '#F59E0B', '#E11D48', '#0D9488', '#6B7280'];

/** Rider bases and vehicle bodies a set of loadouts uses, so their models can be loaded before the race. */
export function loadoutKeys(loadouts: Partial<Loadout>[]): { riders: string[]; vehicles: string[] } {
  const riders = new Set<string>(['fox']);
  const vehicles = new Set<string>(['kart']);
  for (const l of loadouts) {
    const r = l.rider ? (ITEMS_BY_ID.get(l.rider)?.assets as RiderAssets | undefined)?.base : undefined;
    const v = l.vehicle ? (ITEMS_BY_ID.get(l.vehicle)?.assets as VehicleAssets | undefined)?.body : undefined;
    riders.add(r ?? 'fox');
    vehicles.add(v ?? 'kart');
  }
  return { riders: [...riders], vehicles: [...vehicles] };
}

export class RacerView {
  readonly root: TransformNode;
  readonly body: TransformNode;
  readonly axle: TransformNode;
  private wheel: Mesh | null = null;
  private wheelKey = -1;
  readonly ink: string;
  private trail: Mesh[] = [];
  private trailI = 0;
  private trailColor: string | null;

  constructor(
    readonly scene: Scene,
    readonly seat: number,
    loadout: Partial<Loadout>,
    readonly lane: number,
    isMe: boolean,
  ) {
    this.root = new TransformNode(`racer${seat}`, scene);
    this.axle = new TransformNode('axle', scene);
    this.axle.parent = this.root;
    this.body = new TransformNode('body', scene);
    this.body.parent = this.root;
    const item = (id?: string | null) => (id ? ITEMS_BY_ID.get(id)?.assets : undefined) as Record<string, unknown> | undefined;
    const veh = buildVehicle(scene, (item(loadout.vehicle) ?? {}) as VehicleAssets, this.body);
    veh.position.y = 0.3;
    const vehTop = (veh.metadata as { top?: number } | null)?.top ?? 0.6;
    const rider = buildRider(scene, (item(loadout.rider) ?? {}) as RiderAssets, this.body);
    rider.position.set(-0.1, 0.3 + vehTop * 0.7, 0);
    this.ink = (item(loadout.ink)?.color as string) ?? '#181C1B';
    const tr = item(loadout.trail);
    this.trailColor = (tr?.color as string) ?? null;
    if (this.trailColor) {
      for (let i = 0; i < 14; i++) {
        const s = CreateSphere('tr', { diameter: 0.18, segments: 2 }, scene);
        s.material = mat(scene, this.trailColor, { alpha: 0.6 });
        s.isPickable = false;
        s.isVisible = false;
        this.trail.push(s);
      }
    }
    const marker = CreateDisc('mark', { radius: isMe ? 0.22 : 0.16, tessellation: 12 }, scene);
    marker.material = mat(scene, SEAT_COLORS[seat % 8]!, { emissive: true });
    marker.parent = this.root;
    marker.position.set(0, 2.1, 0);
    marker.billboardMode = Mesh.BILLBOARDMODE_ALL;
    this.root.position.z = lane;
  }

  setWheel(points: number[], id: number): void {
    if (id === this.wheelKey) return;
    this.wheelKey = id;
    this.wheel?.dispose();
    this.wheel = buildWheel(this.scene, points, this.ink);
    this.wheel.parent = this.axle;
  }

  /** x, y of the axle; wheel angle and chassis angle in radians. */
  pose(x: number, y: number, angle: number, chassisAngle: number, frame: number): void {
    this.root.position.x = x;
    this.root.position.y = y;
    this.axle.rotation.z = angle;
    this.body.rotation.z = chassisAngle;
    if (this.trail.length && frame % 3 === 0) {
      const s = this.trail[this.trailI++ % this.trail.length]!;
      s.isVisible = true;
      s.position.set(x - 0.4, y + 0.1, this.lane);
    }
  }

  setVisible(v: boolean): void {
    this.root.setEnabled(v);
  }

  dispose(): void {
    for (const t of this.trail) t.dispose();
    this.root.dispose(false, false);
  }
}
