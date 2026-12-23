import type RAPIER_NS from '@dimforge/rapier2d-deterministic-compat';
import {
  CHASSIS_MASS,
  DT,
  GRAVITY,
  MOTOR_FACTOR,
  MOTOR_MAX_TORQUE,
  MOTOR_TARGET_VEL,
  RESPAWN_TICKS,
  UPRIGHT_D,
  UPRIGHT_K,
} from './constants.js';
import { dcos, dsin, wrapAngle } from './detmath.js';
import { getRapier } from './rapier.js';
import type { WheelPoints } from './stroke.js';
import { SURFACES, moverPose, surfaceHeightAt, type Piece, type Track, type Zone } from './track.js';
import { CAPSULE_R, buildWheel, type WheelBuild } from './wheel.js';

type R = typeof RAPIER_NS;

// Collision groups: memberships << 16 | filter.
const M_WHEEL = 0x0001;
const M_TERRAIN = 0x0002;
const M_RAIL = 0x0008;
const M_HOOK = 0x0010;
const M_FLATW = 0x0020;
const M_SPAN = 0x0040;
const GROUP_TERRAIN = (M_TERRAIN << 16) | M_WHEEL;
/** Grab-rails only catch hook-shaped wheels. */
const GROUP_RAIL = (M_RAIL << 16) | M_HOOK;
/** Light bridges only hold long flat wheels. */
const GROUP_SPAN = (M_SPAN << 16) | M_FLATW;
const GROUP_NONE = (0x0004 << 16) | 0x0000;
function wheelGroup(hook: boolean, flat: boolean): number {
  const m = M_WHEEL | (hook ? M_HOOK : 0) | (flat ? M_FLATW : 0);
  return (m << 16) | M_TERRAIN | M_RAIL | M_SPAN;
}

/** Shape-rule tuning (GDD: each obstacle telegraphs the shape that beats it). */
export const SHAPE_RULES = {
  /** Wheel friction = base + spikiness * gain: gears grip climbs and steps. */
  frictionBase: 0.75,
  frictionSpikeGain: 0.9,
  /** Flat shapes skim on water: spring towards the surface and forward thrust. */
  skimSpring: 420,
  skimDamping: 70,
  skimThrust: 150,
  /** Round shapes lose buoyancy and sink to the bed. */
  roundSink: 0.8,
  /** Bounce pads launch compact ovals higher. */
  bounceBase: 6.5,
  bounceOvalGain: 7,
  /** Grab-rails pull hooks along. */
  railSpeed: 8,
  hookThreshold: 0.5,
  flatThreshold: 0.5,
};

/** Drag coefficients per zone kind (N per metre of buried rim per m/s). */
const ZONE_DRAG: Partial<Record<Zone['kind'], { kn: number; kt: number; buoy: number; quad?: boolean }>> = {
  water: { kn: 6, kt: 3, buoy: 40, quad: true },
  mud: { kn: 10, kt: 10, buoy: 0 },
  sand: { kn: 8, kt: 8, buoy: 0 },
  snow: { kn: 6, kt: 6, buoy: 0 },
  kelp: { kn: 6, kt: 5, buoy: 4 },
  caramel: { kn: 16, kt: 16, buoy: 0 },
};

export interface RacerState {
  tick: number;
  x: number;
  y: number;
  angle: number;
  chassisAngle: number;
  vx: number;
  vy: number;
  w: number;
  checkpoint: number;
  fallenAt: number;
  finishedTick: number;
  maxX: number;
  wheelId: number;
}

interface PieceRef {
  piece: Piece;
  collider: RAPIER_NS.Collider;
  touchedAt: number;
  broken: boolean;
}

/**
 * One racer in its own physics world. Racers never touch each other, so every racer can be
 * simulated, replayed and verified alone.
 */
export class RacerSim {
  readonly track: Track;
  private readonly R: R;
  private readonly world: RAPIER_NS.World;
  private readonly wheel: RAPIER_NS.RigidBody;
  private readonly chassis: RAPIER_NS.RigidBody;
  private wheelColliders: RAPIER_NS.Collider[] = [];
  private readonly specials: PieceRef[] = [];
  private readonly movers: { body: RAPIER_NS.RigidBody; collider: RAPIER_NS.Collider; hazard: boolean; m: Track['movers'][number] }[] = [];
  private build: WheelBuild | null = null;
  tick = 0;
  checkpoint = -1;
  fallenAt = -1;
  finishedTick = -1;
  maxX: number;
  wheelId = 0;
  wheelPoints: WheelPoints | null = null;
  lastSwapTick = -1000;
  /** Count of falls this race (analytics). */
  falls = 0;

  constructor(track: Track) {
    this.R = getRapier();
    const R = this.R;
    this.track = track;
    const g = GRAVITY * (track.gravityScale ?? 1);
    const wetness = track.weather?.frictionScale ?? 1;
    this.world = new R.World({ x: 0, y: g });
    this.world.timestep = DT;
    // Terrain, in data order.
    const ground = this.world.createRigidBody(R.RigidBodyDesc.fixed());
    for (const piece of track.pieces) {
      const keep = piece.surface === 'bounce' || piece.surface === 'rail' || piece.surface === 'span' || piece.surface === 'cloud';
      const surf = SURFACES[track.surfaceOverride && !keep ? track.surfaceOverride : piece.surface];
      const group = piece.surface === 'rail' ? GROUP_RAIL : piece.surface === 'span' ? GROUP_SPAN : GROUP_TERRAIN;
      const desc = R.ColliderDesc.polyline(new Float32Array(piece.pts))
        .setFriction(surf.friction * wetness)
        .setFrictionCombineRule(R.CoefficientCombineRule.Multiply)
        .setRestitution(surf.restitution)
        .setRestitutionCombineRule(R.CoefficientCombineRule.Max)
        .setCollisionGroups(group);
      const c = this.world.createCollider(desc, ground);
      if (
        piece.conveyor !== undefined ||
        piece.crumbleTicks !== undefined ||
        piece.surface === 'rail' ||
        piece.surface === 'bounce' ||
        piece.surface === 'cloud'
      ) {
        this.specials.push({ piece, collider: c, touchedAt: -1, broken: false });
      }
    }
    for (const m of track.movers) {
      const p0 = moverPose(m, 0);
      const body = this.world.createRigidBody(
        R.RigidBodyDesc.kinematicPositionBased().setTranslation(p0.x, p0.y).setRotation(p0.a),
      );
      const surf = SURFACES[m.surface];
      const shape =
        m.shape.kind === 'box'
          ? R.ColliderDesc.cuboid(m.shape.hx, m.shape.hy)
          : R.ColliderDesc.polyline(new Float32Array(m.shape.pts));
      const collider = this.world.createCollider(
        shape
          .setFriction(surf.friction * wetness)
          .setFrictionCombineRule(R.CoefficientCombineRule.Multiply)
          .setRestitution(surf.restitution)
          .setRestitutionCombineRule(R.CoefficientCombineRule.Max)
          .setCollisionGroups(GROUP_TERRAIN),
        body,
      );
      this.movers.push({ body, collider, hazard: !!m.hazard, m });
    }
    // Vehicle.
    const sx = track.start.x;
    const sy = track.start.y;
    this.wheel = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic().setTranslation(sx, sy).setCcdEnabled(true).setCanSleep(false),
    );
    this.chassis = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(sx, sy)
        .setAdditionalMassProperties(CHASSIS_MASS, { x: 0, y: -0.45 }, 0.6)
        .setCanSleep(false),
    );
    this.world.createCollider(R.ColliderDesc.ball(0.05).setDensity(0).setCollisionGroups(GROUP_NONE), this.chassis);
    const joint = this.world.createImpulseJoint(
      R.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: 0 }),
      this.chassis,
      this.wheel,
      true,
    ) as RAPIER_NS.RevoluteImpulseJoint;
    joint.configureMotorVelocity(MOTOR_TARGET_VEL, MOTOR_FACTOR);
    joint.setMotorMaxForce(MOTOR_MAX_TORQUE);
    this.maxX = sx;
  }

  /** Replaces the wheel. The axle keeps its position and speed; it is lifted out of the ground if needed. */
  setWheel(points: WheelPoints, tick: number): void {
    const R = this.R;
    for (const c of this.wheelColliders) this.world.removeCollider(c, true);
    this.wheelColliders = [];
    const b = buildWheel(points);
    this.build = b;
    const m = b.metrics;
    const group = wheelGroup(m.hookness >= SHAPE_RULES.hookThreshold, m.flatness >= SHAPE_RULES.flatThreshold);
    const friction = SHAPE_RULES.frictionBase + m.spikiness * SHAPE_RULES.frictionSpikeGain;
    for (const s of b.segments) {
      const half = s.len / 2;
      const desc = R.ColliderDesc.capsule(half, CAPSULE_R)
        .setTranslation(s.mx, s.my)
        .setRotation(s.rot)
        .setDensity(0)
        .setFriction(friction)
        .setRestitution(0)
        .setCollisionGroups(group);
      this.wheelColliders.push(this.world.createCollider(desc, this.wheel));
    }
    this.wheel.setAdditionalMassProperties(b.mass, { x: 0, y: 0 }, b.inertia, true);
    // Lift out of the ground by the overlap.
    const t = this.wheel.translation();
    const a = this.wheel.rotation();
    const c = dcos(a);
    const s = dsin(a);
    let overlap = 0;
    for (let i = 0; i + 1 < b.pts.length; i += 2) {
      const px = t.x + b.pts[i]! * c - b.pts[i + 1]! * s;
      const py = t.y + b.pts[i]! * s + b.pts[i + 1]! * c;
      const gy = surfaceHeightAt(this.track, px, t.y);
      if (gy !== null) {
        const o = gy - (py - CAPSULE_R);
        if (o > overlap) overlap = o;
      }
    }
    if (overlap > 0) {
      const lift = overlap + 0.01;
      this.wheel.setTranslation({ x: t.x, y: t.y + lift }, true);
      const ct = this.chassis.translation();
      this.chassis.setTranslation({ x: ct.x, y: ct.y + lift }, true);
    }
    this.wheelPoints = points;
    this.lastSwapTick = tick;
  }

  get hasWheel(): boolean {
    return this.build !== null;
  }

  get wheelBuild(): WheelBuild | null {
    return this.build;
  }

  get finished(): boolean {
    return this.finishedTick >= 0;
  }

  /** Advances one fixed 60 Hz tick. `tick` is the race tick being simulated. */
  step(tick: number): void {
    this.tick = tick;
    // Kinematic movers follow their keyframes for the next pose.
    for (const mv of this.movers) {
      const p = moverPose(mv.m, tick + 1);
      mv.body.setNextKinematicTranslation({ x: p.x, y: p.y });
      mv.body.setNextKinematicRotation(p.a);
    }
    if (this.fallenAt >= 0) {
      if (tick - this.fallenAt >= RESPAWN_TICKS) this.respawn();
    }
    this.wheel.resetForces(false);
    this.wheel.resetTorques(false);
    this.chassis.resetForces(false);
    this.chassis.resetTorques(false);
    if (this.build) {
      this.applyZoneForces();
      this.applyWeatherForces(tick);
      this.applySpecials(tick);
    }
    // Keep the rider upright.
    const ca = wrapAngle(this.chassis.rotation());
    const cw = this.chassis.angvel();
    this.chassis.addTorque(-UPRIGHT_K * ca - UPRIGHT_D * cw, false);
    this.world.step();
    const t = this.wheel.translation();
    if (this.fallenAt < 0) {
      if (t.x > this.maxX) this.maxX = t.x;
      // Falls: off the bottom, into lava, or hit by a hazard.
      if (t.y < this.track.killY || this.inLava(t.x, t.y) || this.touchingHazard()) {
        this.fallenAt = tick;
        this.falls++;
      }
      const cps = this.track.checkpoints;
      while (this.checkpoint + 1 < cps.length && t.x >= cps[this.checkpoint + 1]!.x) this.checkpoint++;
      if (this.finishedTick < 0 && t.x >= this.track.finishX) this.finishedTick = tick;
    }
  }

  private respawn(): void {
    const cp = this.checkpoint >= 0 ? this.track.checkpoints[this.checkpoint]! : null;
    const x = cp ? cp.sx : this.track.start.x;
    const y = cp ? cp.sy : this.track.start.y;
    this.wheel.setTranslation({ x, y }, true);
    this.wheel.setLinvel({ x: 0, y: 0 }, true);
    this.wheel.setAngvel(0, true);
    this.wheel.setRotation(0, true);
    this.chassis.setTranslation({ x, y }, true);
    this.chassis.setLinvel({ x: 0, y: 0 }, true);
    this.chassis.setAngvel(0, true);
    this.chassis.setRotation(0, true);
    this.fallenAt = -1;
  }

  private inLava(x: number, y: number): boolean {
    for (const z of this.track.zones) {
      if (z.kind === 'lava' && x >= z.x0 && x <= z.x1 && y - 0.6 <= z.y1 && y >= z.y0) return true;
    }
    return false;
  }

  private touchingHazard(): boolean {
    for (const mv of this.movers) {
      if (!mv.hazard) continue;
      for (const wc of this.wheelColliders) {
        let hit = false;
        this.world.contactPair(wc, mv.collider, (man) => {
          if (man.numContacts() > 0) hit = true;
        });
        if (hit) return true;
      }
    }
    return false;
  }

  /** Weather: air drag on the wheel, a steady wind and pulsing gusts on the rider. Integer ticks and detmath keep it deterministic. */
  private applyWeatherForces(tick: number): void {
    const w = this.track.weather;
    if (!w) return;
    if (w.dragK) {
      const v = this.wheel.linvel();
      this.wheel.addForce({ x: -w.dragK * v.x, y: -w.dragK * v.y }, false);
    }
    let fx = w.windFx ?? 0;
    if (w.gustFx && w.gustPeriod && w.gustPeriod > 0) {
      // A gust is the positive half of a sine wave: calm for half the cycle, then a push that swells and fades.
      const g = dsin((2 * Math.PI * (tick % w.gustPeriod)) / w.gustPeriod);
      if (g > 0) fx += w.gustFx * g;
    }
    if (fx !== 0) this.chassis.addForce({ x: fx, y: 0 }, false);
  }

  private applyZoneForces(): void {
    const b = this.build!;
    const t = this.wheel.translation();
    const v = this.wheel.linvel();
    const w = this.wheel.angvel();
    const a = this.wheel.rotation();
    const c = dcos(a);
    const s = dsin(a);
    const ct = this.chassis.translation();
    for (const z of this.track.zones) {
      if (t.x + 1.2 < z.x0 || t.x - 1.2 > z.x1) continue;
      if (z.kind === 'wind') {
        if (ct.x >= z.x0 && ct.x <= z.x1 && ct.y >= z.y0 && ct.y <= z.y1) {
          this.chassis.addForce({ x: z.fx ?? 0, y: z.fy ?? 0 }, false);
        }
        continue;
      }
      if (z.kind === 'lift') {
        if (t.x >= z.x0 && t.x <= z.x1 && t.y >= z.y0 && t.y <= z.y1) {
          this.wheel.addForce({ x: z.fx ?? 0, y: z.fy ?? 0 }, false);
        }
        continue;
      }
      const k = ZONE_DRAG[z.kind];
      if (!k) continue;
      const met = b.metrics;
      if (z.kind === 'water' && met.flatness > 0 && t.x >= z.x0 && t.x <= z.x1 && t.y < z.y1 + 0.8 && t.y > z.y1 - 1.6) {
        // Long flat shapes skim: held near the surface and pushed forward.
        const target = z.y1 + 0.25;
        const fy = met.flatness * (SHAPE_RULES.skimSpring * (target - t.y) - SHAPE_RULES.skimDamping * v.y);
        this.wheel.addForce({ x: met.flatness * SHAPE_RULES.skimThrust, y: fy }, false);
      }
      const buoyScale = z.kind === 'water' ? 1 - SHAPE_RULES.roundSink * met.roundness : 1;
      for (const seg of b.segments) {
        // Segment midpoint and direction in world space.
        const rx = seg.mx * c - seg.my * s;
        const ry = seg.mx * s + seg.my * c;
        const mx = t.x + rx;
        const my = t.y + ry;
        if (mx < z.x0 || mx > z.x1 || my > z.y1 || my < z.y0) continue;
        const dxl = seg.bx - seg.ax;
        const dyl = seg.by - seg.ay;
        const dx = (dxl * c - dyl * s) / seg.len;
        const dy = (dxl * s + dyl * c) / seg.len;
        // Velocity of the segment midpoint.
        const pvx = v.x - w * ry;
        const pvy = v.y + w * rx;
        const vn = pvx * -dy + pvy * dx;
        const vt = pvx * dx + pvy * dy;
        const fn = k.quad ? k.kn * seg.len * vn * (vn < 0 ? -vn : vn) : k.kn * seg.len * vn;
        let fx = -fn * -dy - k.kt * seg.len * vt * dx;
        let fy = -fn * dx - k.kt * seg.len * vt * dy + k.buoy * buoyScale * seg.len;
        const lim = 400;
        fx = fx > lim ? lim : fx < -lim ? -lim : fx;
        fy = fy > lim ? lim : fy < -lim ? -lim : fy;
        this.wheel.addForceAtPoint({ x: fx, y: fy }, { x: mx, y: my }, false);
      }
    }
  }

  private applySpecials(tick: number): void {
    for (const sp of this.specials) {
      if (sp.broken) continue;
      let touching = false;
      for (const wc of this.wheelColliders) {
        this.world.contactPair(wc, sp.collider, (man) => {
          if (man.numContacts() > 0) touching = true;
        });
        if (touching) break;
      }
      if (!touching) continue;
      if (sp.piece.surface === 'rail') {
        const v = this.wheel.linvel();
        let f = 60 * (SHAPE_RULES.railSpeed - v.x);
        f = f > 300 ? 300 : f < -300 ? -300 : f;
        this.wheel.addForce({ x: f, y: 0 }, false);
      }
      if ((sp.piece.surface === 'bounce' || sp.piece.surface === 'cloud') && this.build) {
        const v = this.wheel.linvel();
        const scale = sp.piece.surface === 'cloud' ? 0.75 : 1;
        const target = scale * (SHAPE_RULES.bounceBase + SHAPE_RULES.bounceOvalGain * this.build.metrics.ovalness);
        if (v.y < target) this.wheel.setLinvel({ x: v.x, y: target }, true);
      }
      if (sp.piece.conveyor !== undefined) {
        const v = this.wheel.linvel();
        let f = 45 * (sp.piece.conveyor - v.x);
        f = f > 260 ? 260 : f < -260 ? -260 : f;
        this.wheel.addForce({ x: f, y: 0 }, false);
      }
      if (sp.piece.crumbleTicks !== undefined) {
        if (sp.touchedAt < 0) sp.touchedAt = tick;
        else if (tick - sp.touchedAt >= sp.piece.crumbleTicks) {
          sp.collider.setEnabled(false);
          sp.broken = true;
        }
      }
    }
  }

  state(): RacerState {
    const t = this.wheel.translation();
    const v = this.wheel.linvel();
    return {
      tick: this.tick,
      x: t.x,
      y: t.y,
      angle: this.wheel.rotation(),
      chassisAngle: this.chassis.rotation(),
      vx: v.x,
      vy: v.y,
      w: this.wheel.angvel(),
      checkpoint: this.checkpoint,
      fallenAt: this.fallenAt,
      finishedTick: this.finishedTick,
      maxX: this.maxX,
      wheelId: this.wheelId,
    };
  }

  /** Overwrites the dynamic state (client resync after the server corrects it). */
  setState(s: RacerState): void {
    this.wheel.setTranslation({ x: s.x, y: s.y }, true);
    this.wheel.setRotation(s.angle, true);
    this.wheel.setLinvel({ x: s.vx, y: s.vy }, true);
    this.wheel.setAngvel(s.w, true);
    this.chassis.setTranslation({ x: s.x, y: s.y }, true);
    this.chassis.setRotation(s.chassisAngle, true);
    this.chassis.setLinvel({ x: s.vx, y: s.vy }, true);
    this.chassis.setAngvel(0, true);
    this.checkpoint = s.checkpoint;
    this.fallenAt = s.fallenAt;
    this.finishedTick = s.finishedTick;
    this.maxX = s.maxX;
    this.tick = s.tick;
  }

  /** Progress in metres from the start, for live positions and wrap-up ranking. */
  progress(): number {
    return this.maxX - this.track.start.x;
  }

  private freed = false;
  /** Frees the physics world; safe to call more than once (a room can close while results are saved). */
  dispose(): void {
    if (this.freed) return;
    this.freed = true;
    this.world.free();
  }
}
