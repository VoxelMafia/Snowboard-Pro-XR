import { Vector3 } from 'three';
import type { EventBus, GameEvents } from '../core/EventBus';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { RiderInputState } from './Biomechanics';
import { SURFACES } from './SurfaceModel';

const DEG = Math.PI / 180;

export interface PhysicsConfig {
  gravity: number;
  /** Board sidecut radius, metres (typical 7-8 m). */
  sidecutRadius: number;
  maxEdgeAngle: number;
  /** Edge angle slew rate, rad/s. */
  edgeRate: number;
  /** Below this |edge| the board is considered flat-based, rad. */
  flatEdge: number;
  /** Slip angle (rad) up to which an engaged edge carves cleanly (scaled by surface grip). */
  carveSlip: number;
  /** Air drag coefficient k in a = k*v^2 (0.5*rho*CdA/m). */
  drag: number;
  /** Max ollie height at pop = 1, metres. */
  ollieHeight: number;
  /** Lateral (cross-board) speed needed for an edge catch, m/s. */
  catchLateralSpeed: number;
  /** Leading edge counts as "dropped" when edge*sign(lateral) > -catchEdgeTolerance, rad. */
  catchEdgeTolerance: number;
}

export const DEFAULT_PHYSICS: PhysicsConfig = {
  gravity: 9.81,
  sidecutRadius: 7.5,
  maxEdgeAngle: 60 * DEG,
  edgeRate: 4,
  flatEdge: 2 * DEG,
  carveSlip: 6 * DEG,
  drag: 0.002,
  ollieHeight: 0.6,
  catchLateralSpeed: 1.2,
  catchEdgeTolerance: 3 * DEG,
};

/** Physical carve radius for an edge angle: R = R_sc * cos(theta). Monotonically decreasing on (0, 90 deg). */
export function carveRadius(sidecutRadius: number, edgeAngle: number): number {
  return sidecutRadius * Math.cos(Math.abs(edgeAngle));
}

/** Take-off normal velocity needed to reach `height` under `g`. */
export function popVelocity(g: number, height: number): number {
  return Math.sqrt(2 * g * height);
}

export interface BoardState {
  position: Vector3;
  velocity: Vector3;
  /** Unit board nose direction, kept tangent to the ground while grounded. */
  forward: Vector3;
  /** Edge angle, rad. + = toeside edge down, - = heelside edge down. */
  edgeAngle: number;
  grounded: boolean;
  crashed: boolean;
  time: number;
}

/**
 * Deterministic, allocation-free board model run at a fixed timestep.
 * Frame convention: toe direction = forward x normal (the board's "right").
 */
export class SnowboardPhysics {
  readonly state: BoardState = {
    position: new Vector3(),
    velocity: new Vector3(),
    forward: new Vector3(0, 0, -1),
    edgeAngle: 0,
    grounded: true,
    crashed: false,
    time: 0,
  };
  /** Diagnostics from the last step. */
  lastSlip = 0;
  lastYawRate = 0;
  lastCarving = false;

  private readonly gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };
  private readonly toe = new Vector3();
  private readonly evEdge = { speed: 0, time: 0 };
  private readonly evLand = { impactSpeed: 0, time: 0 };
  private readonly evTake = { time: 0 };

  constructor(
    private readonly ground: Ground,
    readonly cfg: PhysicsConfig = DEFAULT_PHYSICS,
    private readonly bus?: EventBus<GameEvents>,
  ) {}

  /** Place the board on the ground at (x, z) with a horizontal heading and speed along it. */
  reset(x: number, z: number, forwardX: number, forwardZ: number, speed: number): void {
    const s = this.state;
    this.ground.sample(x, z, this.gs);
    s.position.set(x, this.gs.height, z);
    s.forward.set(forwardX, 0, forwardZ);
    this.projectOnPlane(s.forward, this.gs.normal).normalize();
    s.velocity.copy(s.forward).multiplyScalar(speed);
    s.edgeAngle = 0;
    s.grounded = true;
    s.crashed = false;
    s.time = 0;
  }

  /** Floating-origin support: shift everything by -offset (terrain must rebase by the same offset). */
  rebase(offset: Vector3): void {
    this.state.position.sub(offset);
  }

  step(input: RiderInputState, dt: number): void {
    const s = this.state;
    if (s.crashed) return;
    const c = this.cfg;
    s.time += dt;

    // Edge angle slews toward rider intent.
    const target = Math.max(-1, Math.min(1, input.edge)) * c.maxEdgeAngle;
    const maxDelta = c.edgeRate * dt;
    s.edgeAngle += Math.max(-maxDelta, Math.min(maxDelta, target - s.edgeAngle));

    if (s.grounded) this.stepGround(input, dt);
    else this.stepAir(dt);
  }

  private stepGround(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    const g = c.gravity;
    this.ground.sample(s.position.x, s.position.z, this.gs);
    const n = this.gs.normal;
    const surf = SURFACES[this.gs.surface];

    this.projectOnPlane(s.forward, n).normalize();
    this.toe.crossVectors(s.forward, n).normalize();

    // Ollie: impulse along the surface normal.
    if (input.pop > 0) {
      s.velocity.addScaledVector(n, popVelocity(g, c.ollieHeight * Math.min(1, input.pop)));
      s.grounded = false;
      this.evTake.time = s.time;
      this.bus?.emit('takeoff', this.evTake);
      this.stepAir(dt);
      return;
    }

    // Gravity tangential component; normal load for friction.
    const gn = g * n.y;
    s.velocity.y -= g * dt;
    this.projectOnPlane(s.velocity, n);

    const vf = s.velocity.dot(s.forward);
    const vl = s.velocity.dot(this.toe);
    const speed = s.velocity.length();
    const slip = speed > 0.3 ? Math.atan2(Math.abs(vl), Math.abs(vf)) : 0;
    this.lastSlip = slip;

    // Edge catch: sliding sideways onto a flat base or onto the leading (downhill) edge.
    // A clean edge-to-edge transition (low slip) never catches, even at speed.
    if (
      Math.abs(vl) > c.catchLateralSpeed &&
      slip > c.carveSlip &&
      s.edgeAngle * Math.sign(vl) > -c.catchEdgeTolerance
    ) {
      s.crashed = true;
      this.evEdge.speed = speed;
      this.evEdge.time = s.time;
      this.bus?.emit('edgeCatch', this.evEdge);
      return;
    }

    const edged = Math.abs(s.edgeAngle) > c.flatEdge;
    let decel = surf.base * gn + c.drag * speed * speed + surf.plough * speed * speed;
    this.lastCarving = false;
    this.lastYawRate = 0;
    if (edged && slip < c.carveSlip * surf.grip) {
      // Clean carve: board and velocity rotate together, no skid loss.
      const yawRate = Math.abs(vf) / carveRadius(c.sidecutRadius, s.edgeAngle);
      const angle = -Math.sign(s.edgeAngle) * yawRate * dt; // toe edge turns toward toe side
      s.forward.applyAxisAngle(n, angle);
      s.velocity.applyAxisAngle(n, angle);
      this.lastYawRate = yawRate;
      this.lastCarving = true;
    } else {
      // Skid: kinetic friction grows with slip angle...
      decel += surf.skid * gn * Math.sin(slip);
      // ...and the base/edge scrubs cross-board velocity, so a skid straightens out over time.
      const scrub = Math.min(Math.abs(vl), surf.skid * gn * dt) * Math.sign(vl);
      s.velocity.addScaledVector(this.toe, -scrub);
    }

    if (speed > 1e-6) {
      const newSpeed = Math.max(0, speed - decel * dt);
      s.velocity.multiplyScalar(newSpeed / speed);
    }

    s.position.addScaledVector(s.velocity, dt);
    this.ground.sample(s.position.x, s.position.z, this.gs);
    s.position.y = this.gs.height;
    this.projectOnPlane(s.velocity, this.gs.normal);
  }

  private stepAir(dt: number): void {
    const s = this.state;
    s.velocity.y -= this.cfg.gravity * dt;
    s.position.addScaledVector(s.velocity, dt);
    this.ground.sample(s.position.x, s.position.z, this.gs);
    if (s.position.y <= this.gs.height) {
      const n = this.gs.normal;
      s.position.y = this.gs.height;
      const vn = s.velocity.dot(n);
      this.evLand.impactSpeed = -vn;
      this.evLand.time = s.time;
      s.velocity.addScaledVector(n, -vn);
      s.grounded = true;
      this.bus?.emit('land', this.evLand);
    }
  }

  private projectOnPlane(v: Vector3, n: Vector3): Vector3 {
    return v.addScaledVector(n, -v.dot(n));
  }

  /** Speed (m/s). */
  get speed(): number {
    return this.state.velocity.length();
  }

  /** Copy of the toe direction for debug/visuals (writes into out). */
  toeDirection(out: Vector3): Vector3 {
    return out.copy(this.toe);
  }
}
