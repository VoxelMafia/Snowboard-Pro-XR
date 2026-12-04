import { Vector3 } from 'three';
import type { BailReason, EventBus, GameEvents, GrabKind, LandingEvent } from '../core/EventBus';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { RiderInputState } from './Biomechanics';
import type { Rail, RailProvider } from './Rails';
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
  /** Lateral grip at zero edge, in g. Max carve acceleration = g * grip * (gripBase + tan(edge)). */
  gripBase: number;
  /** Air drag coefficient k in a = k*v^2 (0.5*rho*CdA/m). */
  drag: number;
  /** Max ollie height at pop = 1, metres. */
  ollieHeight: number;
  /** Lateral (cross-board) speed needed for an edge catch, m/s. */
  catchLateralSpeed: number;
  /** Leading edge counts as "dropped" when edge*sign(lateral) > -catchEdgeTolerance, rad. */
  catchEdgeTolerance: number;
  /** Seconds after leaving a lip during which a pop still fires (coyote time). */
  coyoteTime: number;
  /** Leg travel used for pumping, metres. */
  legRange: number;
  /** Board pivot rate on the snow from upper-body counter-rotation, rad/s at windup = 1. */
  pivotRate: number;
  /** Spin rate at windup = 1, standing tall, rad/s. */
  maxSpinRate: number;
  /** In-air yaw adjustment rate from windup (after take-off), rad/s. */
  airYawControl: number;
  /** Fraction of moment of inertia removed at full tuck. */
  tuckInertiaDrop: number;
  /** Airtime below which touchdown is treated as continuous ground contact, s. */
  minAirTime: number;
  /** Impact speed into the surface that always bails, m/s. */
  bailImpact: number;
  /** Impact speed above which a landing is at best sketchy, m/s. */
  stompImpact: number;
  /** Board-vs-travel misalignment that bails / makes a landing sketchy, rad. */
  bailMisalign: number;
  stompMisalign: number;
  /** Rail balance: inverted-pendulum stiffness (g/L), correction gain, damping, fall angle. */
  railStiffness: number;
  railControl: number;
  railDamping: number;
  railFallAngle: number;
  /** Seconds the edge-catch condition must persist before it bails; inside it the rider wobbles and can save it. */
  catchGrace: number;
  /** Max yaw rate (rad/s) the landing assist uses to square the board to travel just before touchdown. */
  landingAssistRate: number;
  /** Look-ahead (s) before predicted touchdown in which the landing assist acts. */
  landingAssistWindow: number;
  /** Fraction by which full compression (bent knees) raises the impact a landing can absorb. */
  absorbGain: number;
  /** How much faster (rad/s) the board may yaw than the travel when a carve washes out. */
  washYaw: number;
  /** Max board yaw rate in a skidded turn, rad/s. */
  skidTurnRate: number;
  /** Arcade flip rate at full fore/aft lean in the air, rad/s (tuck speeds it up). */
  flipRate: number;
  /** |fore/aft| below which the air lean does not start a flip. */
  flipDeadzone: number;
  /** Flip angle away from upright (mod 360) that still lands, rad. */
  flipLandTolerance: number;
}

export const DEFAULT_PHYSICS: PhysicsConfig = {
  gravity: 9.81,
  sidecutRadius: 7.5,
  maxEdgeAngle: 60 * DEG,
  edgeRate: 4,
  flatEdge: 2 * DEG,
  carveSlip: 6 * DEG,
  gripBase: 0.35,
  drag: 0.003,
  ollieHeight: 0.6,
  catchLateralSpeed: 1.2,
  catchEdgeTolerance: 3 * DEG,
  coyoteTime: 0.12,
  legRange: 0.35,
  pivotRate: 2.2,
  maxSpinRate: 2 * Math.PI * 1.1,
  tuckInertiaDrop: 0.45,
  airYawControl: 1.5,
  minAirTime: 0.15,
  bailImpact: 9,
  stompImpact: 5,
  bailMisalign: 38 * DEG,
  stompMisalign: 14 * DEG,
  railStiffness: 5.5,
  railControl: 9,
  railDamping: 1.2,
  railFallAngle: 0.6,
  catchGrace: 0.15,
  landingAssistRate: 2.6,
  landingAssistWindow: 0.3,
  absorbGain: 0.4,
  washYaw: 0.5,
  skidTurnRate: 1.6,
  flipRate: 2 * Math.PI * 0.85,
  flipDeadzone: 0.45,
  flipLandTolerance: 40 * DEG,
};

/** Physical carve radius for an edge angle: R = R_sc * cos(theta). Monotonically decreasing on (0, 90 deg). */
export function carveRadius(sidecutRadius: number, edgeAngle: number): number {
  return sidecutRadius * Math.cos(Math.abs(edgeAngle));
}

/** Take-off normal velocity needed to reach `height` under `g`. */
export function popVelocity(g: number, height: number): number {
  return Math.sqrt(2 * g * height);
}

export type RailStyle = 'fiftyFifty' | 'boardslide';

/** Solid obstacles (tree trunks). */
export interface ObstacleProvider {
  hitObstacle(x: number, z: number, radius: number): boolean;
}

export interface RailContact {
  rail: Rail;
  /** Distance along the rail from a, metres. */
  along: number;
  /** Signed speed along rail.dir, m/s. */
  speed: number;
  style: RailStyle;
  /** Balance lean angle (rad) and rate; |lean| > railFallAngle bails. */
  lean: number;
  leanRate: number;
  entryAlong: number;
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
  crashReason: BailReason | null;
  time: number;
  /** Seconds since last ground/rail contact. */
  airTime: number;
  /** Spin angular momentum per unit inertia at full extension (rad/s); actual rate depends on tuck. */
  spinMomentum: number;
  /** Yaw rotated during the current air, rad. */
  spinAngle: number;
  grabTime: number;
  /** Flip (pitch) rotated during the current air, rad; + = backflip (nose up and over). */
  flipAngle: number;
  /** Current grab while grabbing, else ''. */
  grabKind: GrabKind | '';
  /** Riding switch: the board's nose is the rider's tail (toggled by switch landings). */
  switchStance: boolean;
  /** Start of run: standing on the heel edge across the fall line, not moving, until the rider turns a board end downhill. */
  holding: boolean;
  rail: RailContact | null;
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
    crashReason: null,
    time: 0,
    airTime: 0,
    spinMomentum: 0,
    spinAngle: 0,
    grabTime: 0,
    flipAngle: 0,
    grabKind: '',
    switchStance: false,
    holding: false,
    rail: null,
  };
  /** Diagnostics from the last step. */
  lastSlip = 0;
  lastYawRate = 0;
  lastCarving = false;
  /** Pump acceleration applied on the last ground step (m/s^2, + = gained speed). */
  lastPump = 0;
  /** Current spin rate (rad/s). */
  spinRate = 0;
  /** 0..1 how close the rider is to catching an edge (for wobble animation, rumble, sound). */
  wobble = 0;
  /** 0..1 how far the board has sunk into deep snow (0 on firm snow / planing on top). */
  sink = 0;
  /** Seconds left of the post-landing jolt, and its strength 0..1 (camera shake / rumble hook). */
  jolt = 0;
  joltStrength = 0;
  private catchTimer = 0;
  private wobblePeak = 0;
  private readonly evSave = { peak: 0, speed: 0, time: 0 };

  private readonly gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };
  private readonly gsAhead: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };
  private readonly toe = new Vector3();
  private readonly prevNormal = new Vector3(0, 1, 0);
  /** Normal of the last surface we were on (lip normal for coyote pops). */
  private readonly lastGroundNormal = new Vector3(0, 1, 0);
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly takeoffForward = new Vector3();
  private prevCompression = 0;
  private popUsed = false;
  private groundWindup = 0;
  private railContact: RailContact | null = null;
  private readonly evEdge = { speed: 0, time: 0 };
  private readonly evLand: LandingEvent = {
    grade: 'stomp', impactSpeed: 0, misalignment: 0, rotation: 0, airTime: 0, grabTime: 0, switchLanding: false,
    switchTakeoff: false, flip: 0, grabKind: '', grabTweak: 0, x: 0, z: 0, time: 0,
  };
  private takeoffSwitch = false;
  /** Seconds held per grab kind this air. */
  private readonly grabTimes = new Map<GrabKind, number>();
  private grabTweak = 0;
  private readonly evTake = { time: 0, fromLip: false, popped: false };
  private readonly evBail: { reason: BailReason; time: number } = { reason: 'impact', time: 0 };
  private readonly evRailLock: GameEvents['railLock'] = { kind: 'rail', style: 'fiftyFifty', time: 0 };
  private readonly evRailExit: GameEvents['railExit'] = { kind: 'rail', style: 'fiftyFifty', distance: 0, time: 0 };

  constructor(
    private readonly ground: Ground,
    readonly cfg: PhysicsConfig = DEFAULT_PHYSICS,
    private readonly bus?: EventBus<GameEvents>,
    private readonly rails?: RailProvider,
    private readonly obstacles?: ObstacleProvider,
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
    s.crashReason = null;
    s.time = 0;
    s.airTime = 0;
    s.spinMomentum = 0;
    s.spinAngle = 0;
    s.grabTime = 0;
    s.flipAngle = 0;
    s.grabKind = '';
    s.switchStance = false;
    s.holding = false;
    s.rail = null;
    this.railContact = null;
    this.prevNormal.copy(this.gs.normal);
    this.lastGroundNormal.copy(this.gs.normal);
    this.prevCompression = 0;
    this.popUsed = false;
    this.spinRate = 0;
    this.catchTimer = 0;
    this.wobblePeak = 0;
    this.wobble = 0;
    this.jolt = 0;
  }

  /**
   * Start the run the way a rider does: standing still on the heel edge, facing down the fall line
   * with the board across it. Turning the nose downhill (lean forward / W, or twist) drops in
   * regular; turning the tail downhill drops in switch.
   */
  resetEdgeHold(x: number, z: number, fallX: number, fallZ: number): void {
    this.reset(x, z, 1, 0, 0);
    const s = this.state;
    const n = this.gs.normal;
    // Toe edge faces downhill: forward = up x fall (toe = forward x normal).
    this.tmp.set(fallX, 0, fallZ).normalize();
    s.forward.crossVectors(this.up, this.tmp);
    this.projectOnPlane(s.forward, n).normalize();
    s.velocity.set(0, 0, 0);
    s.edgeAngle = -0.5;
    s.holding = true;
    this.holdYaw = 0;
  }

  private holdYaw = 0;
  private readonly evDrop = { switchStance: false, time: 0 };

  private stepHold(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    this.ground.sample(s.position.x, s.position.z, this.gs);
    const n = this.gs.normal;
    s.position.y = this.gs.height;
    s.velocity.set(0, 0, 0);
    s.edgeAngle += (-0.5 - s.edgeAngle) * Math.min(1, dt * 6); // the heel edge holds
    // Turn the board: weight toward the nose (or a twist) swings the nose downhill, toward the tail swings the tail.
    const turn = Math.max(-1, Math.min(1, input.foreAft + input.windup));
    if (Math.abs(turn) > 0.15) {
      // Lean toward the nose swings the nose toward the toe side, i.e. downhill.
      const a = -turn * c.pivotRate * 0.5 * dt;
      s.forward.applyAxisAngle(n, a);
      this.holdYaw -= a;
    }
    this.projectOnPlane(s.forward, n).normalize();
    if (Math.abs(this.holdYaw) < 25 * DEG && !(input.pop > 0)) return;
    // Drop in down whichever end now points downhill.
    s.holding = false;
    this.toe.crossVectors(s.forward, n).normalize();
    const down = this.tmp.set(0, -1, 0);
    this.projectOnPlane(down, n);
    const noseDown = s.forward.dot(down) >= 0;
    s.switchStance = !noseDown;
    // Commit to the drop: swing the leading end to 30 deg off the fall line so the ride starts
    // straight away instead of creeping across the slope.
    this.tmp2.copy(down).normalize();
    const lead = this.tmp.copy(s.forward).multiplyScalar(noseDown ? 1 : -1);
    const side = Math.sign(lead.dot(this.toe)) || 1;
    // Fall line rotated 30 deg back toward the side the leading end came from.
    lead.copy(this.tmp2).applyAxisAngle(n, 30 * DEG);
    if (lead.dot(this.toe) * side < 0) lead.copy(this.tmp2).applyAxisAngle(n, -30 * DEG);
    s.forward.copy(lead).multiplyScalar(noseDown ? 1 : -1);
    this.projectOnPlane(s.forward, n).normalize();
    s.velocity.copy(s.forward).multiplyScalar(noseDown ? 3 : -3);
    s.edgeAngle = 0;
    this.prevNormal.copy(n);
    this.evDrop.switchStance = s.switchStance;
    this.evDrop.time = s.time;
    this.bus?.emit('dropIn', this.evDrop);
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
    if (this.jolt > 0) this.jolt = Math.max(0, this.jolt - dt);

    // Edge angle slews toward rider intent.
    const target = Math.max(-1, Math.min(1, input.edge)) * c.maxEdgeAngle;
    const maxDelta = c.edgeRate * dt;
    s.edgeAngle += Math.max(-maxDelta, Math.min(maxDelta, target - s.edgeAngle));

    if (s.holding) { this.stepHold(input, dt); return; }
    if (s.rail) this.stepRail(input, dt);
    else if (s.grounded) this.stepGround(input, dt);
    else this.stepAir(input, dt);

    if (!s.crashed && !s.rail) this.tryRailLock();
    // Trees: a trunk at board/body height ends the run (skipped while flying well above the snow).
    if (!s.crashed && !s.rail && this.obstacles && (s.grounded || s.position.y - this.gs.height < 4)) {
      if (this.obstacles.hitObstacle(s.position.x, s.position.z, 0.3)) this.bail('tree');
    }
    this.prevCompression = input.compression;
  }

  // ---------------------------------------------------------------------------------------------
  // Ground
  // ---------------------------------------------------------------------------------------------

  private stepGround(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    const g = c.gravity;
    this.ground.sample(s.position.x, s.position.z, this.gs);
    const n = this.gs.normal;
    const surf = SURFACES[this.gs.surface];
    this.lastGroundNormal.copy(n);
    // Only wind-up held while on the snow loads a spin (in-air squaring input must not carry over).
    this.groundWindup = input.windup;

    this.projectOnPlane(s.forward, n).normalize();
    this.toe.crossVectors(s.forward, n).normalize();

    // Ollie: impulse along the surface normal.
    if (input.pop > 0) {
      this.leaveGround(input, false);
      s.velocity.addScaledVector(n, popVelocity(g, c.ollieHeight * Math.min(1, input.pop)));
      this.popUsed = true;
      this.evTake.popped = true;
      this.bus?.emit('takeoff', this.evTake);
      this.stepAir(input, dt);
      return;
    }

    // Gravity tangential component; normal load for friction.
    const gn = g * n.y;
    s.velocity.y -= g * dt;
    this.projectOnPlane(s.velocity, n);

    // Pivot: upper-body counter-rotation twists the board on the snow (how riders speed-check).
    if (input.windup !== 0) s.forward.applyAxisAngle(n, -input.windup * c.pivotRate * dt);
    this.toe.crossVectors(s.forward, n).normalize();

    const vf = s.velocity.dot(s.forward);
    const vl = s.velocity.dot(this.toe);
    // Switch is just which end leads: riding tail-first is switch, from a 180, a turn-around or the drop-in.
    if (Math.abs(vf) > 1.5) s.switchStance = vf < 0;
    const speed = s.velocity.length();
    const slip = speed > 0.3 ? Math.atan2(Math.abs(vl), Math.abs(vf)) : 0;
    this.lastSlip = slip;

    // Edge catch: sliding sideways onto a flat base or onto the leading (downhill) edge.
    // A clean edge-to-edge transition or a slight wash-out (low slip) never catches, even at speed.
    // Fully sideways (slip > 25 deg) still catches at once; for the borderline cases a short grace window turns an instant catch into a wobble the rider can still save by
    // setting the uphill edge (or by the skid scrubbing the sideways speed away).
    // Deep snow has no hard edge to trip over: you bog down or wash out instead of catching.
    const catching = this.sink < 0.05 && Math.abs(vl) > c.catchLateralSpeed && slip > 20 * DEG && s.edgeAngle * Math.sign(vl) > -c.catchEdgeTolerance;
    if (catching) {
      // Chatter: the wrong edge skips across the snow, bleeding sideways speed (and some speed).
      const bleed = Math.min(Math.abs(vl), 0.6 * surf.skid * gn * dt) * Math.sign(vl);
      s.velocity.addScaledVector(this.toe, -bleed);
    }
    this.catchTimer = catching ? this.catchTimer + dt : Math.max(0, this.catchTimer - dt * 2);
    this.wobble = Math.min(1, this.catchTimer / c.catchGrace);
    this.wobblePeak = Math.max(this.wobblePeak, this.wobble);
    if (this.catchTimer === 0 && this.wobblePeak > 0) {
      if (this.wobblePeak > 0.5) {
        this.evSave.peak = this.wobblePeak;
        this.evSave.speed = speed;
        this.evSave.time = s.time;
        this.bus?.emit('edgeSave', this.evSave);
      }
      this.wobblePeak = 0;
    }
    if (catching && (this.catchTimer > c.catchGrace || slip > 30 * DEG)) {
      this.evEdge.speed = speed;
      this.evEdge.time = s.time;
      this.bus?.emit('edgeCatch', this.evEdge);
      this.bail('edgeCatch');
      return;
    }

    const edged = Math.abs(s.edgeAngle) > c.flatEdge;
    let decel = surf.base * gn + c.drag * speed * speed + surf.plough * speed * speed;
    decel += this.deepSnow(input, speed, dt);
    this.lastCarving = false;
    this.lastYawRate = 0;
    if (edged && slip < c.carveSlip * surf.grip) {
      // Carve: the board turns on its sidecut. Velocity follows only as far as edge grip allows
      // (a = g * grip * (base + tan(edge))); beyond that the carve washes out into a skid.
      const sgn = -Math.sign(s.edgeAngle) * Math.sign(vf || 1); // toe edge turns toward the toe side
      const boardYaw = Math.abs(vf) / carveRadius(c.sidecutRadius, s.edgeAngle);
      const maxLat = g * surf.grip * (c.gripBase + Math.tan(Math.abs(s.edgeAngle)));
      const velYaw = speed > 0.1 ? Math.min(boardYaw, maxLat / speed) : boardYaw;
      // The engaged edge holds against the sidehill pull of gravity (within grip).
      const sidehill = -g * this.toe.y; // gravity component along the toe axis
      const hold = Math.max(-maxLat, Math.min(maxLat, sidehill));
      s.velocity.addScaledVector(this.toe, -hold * dt);
      // Past grip the board only out-turns the carve a little (a smooth, drifting wash-out the rider
      // can feel and correct) instead of whipping round on its sidecut and spinning out.
      const yaw = Math.min(boardYaw, velYaw + c.washYaw);
      s.forward.applyAxisAngle(n, sgn * yaw * dt);
      s.velocity.applyAxisAngle(n, sgn * velYaw * dt);
      this.lastYawRate = yaw;
      this.lastCarving = velYaw >= boardYaw;
    } else {
      // Skidded turn: an engaged edge still steers. The board turns at a steady rate and the edge
      // drags the travel round behind it as far as grip allows, so steering never just cuts out.
      if (edged && speed > 1) {
        const sgn = -Math.sign(s.edgeAngle) * Math.sign(vf || 1);
        // ...easing off as the slip grows, so a hard skid settles at a controllable ~30 deg drift.
        const want = Math.min(Math.abs(vf) / carveRadius(c.sidecutRadius, s.edgeAngle), c.skidTurnRate) * Math.max(0, 1 - slip / (35 * DEG));
        const maxLat = g * surf.grip * (c.gripBase + Math.tan(Math.abs(s.edgeAngle)));
        s.forward.applyAxisAngle(n, sgn * want * dt);
        s.velocity.applyAxisAngle(n, sgn * Math.min(want, (0.8 * maxLat) / speed) * dt);
        this.lastYawRate = want;
      }
      // Skid: kinetic friction grows with slip angle...
      decel += surf.skid * gn * Math.sin(slip);
      // ...and the base/edge scrubs cross-board velocity, so a skid straightens out over time.
      const scrub = Math.min(Math.abs(vl), surf.skid * gn * dt) * Math.sign(vl);
      s.velocity.addScaledVector(this.toe, -scrub);
    }

    // Pumping: extending through a trough / absorbing over a crest adds speed (v * kappa * leg speed).
    const travelSpeed = Math.max(speed, 0.5);
    this.tmp.copy(s.velocity).divideScalar(travelSpeed);
    const kappa = -this.tmp2.subVectors(n, this.prevNormal).dot(this.tmp) / (travelSpeed * dt); // + concave
    const legSpeed = -((input.compression - this.prevCompression) / dt) * c.legRange; // + extending
    this.lastPump = Math.max(-4, Math.min(4, travelSpeed * kappa * legSpeed));
    decel -= this.lastPump;
    this.prevNormal.copy(n);

    if (speed > 1e-6) {
      const newSpeed = Math.max(0, speed - decel * dt);
      s.velocity.multiplyScalar(newSpeed / speed);
    }

    // Integrate along the old tangent plane, then see whether the ground fell away (lip / crest).
    s.position.addScaledVector(s.velocity, dt);
    this.ground.sample(s.position.x, s.position.z, this.gs);
    const gap = s.position.y - this.gs.height;
    // Leave the snow when the surface curves away faster than gravity can hold us (v^2 * kappa > g_n),
    // or at a sharp lip where the new surface drops below our path.
    const flyOff = -kappa * speed * speed > gn && speed > 4;
    // A ledge whose drop exceeds what one step of travel could follow always launches.
    const ledge = gap > 0.3 + speed * dt * 0.5;
    if ((gap > -0.005 && s.velocity.dot(this.gs.normal) > 0.25) || (flyOff && gap > 0) || ledge) {
      this.leaveGround(input, true);
      this.evTake.popped = false;
      this.bus?.emit('takeoff', this.evTake);
      return;
    }
    s.position.y = this.gs.height;
    this.projectOnPlane(s.velocity, this.gs.normal);
  }

  /**
   * Deep powder: the board sinks until speed and a back-foot lean make it plane. Sunk, it ploughs
   * (speed bleeds off fast on flats), and weight on the nose submarines it. Returns extra decel.
   */
  private deepSnow(input: RiderInputState, speed: number, dt: number): number {
    const depth = this.gs.depth ?? (this.gs.surface === 'powder' ? 0.6 : 0);
    if (depth < 0.1) {
      this.sink = Math.max(0, this.sink - dt * 3);
      return 0;
    }
    const d = Math.min(1, depth / 0.8);
    // Planing: lift grows with speed^2; leaning back raises the nose and lifts much earlier.
    const back = Math.max(0, -input.foreAft);
    const lift = (speed * speed) / (110 * d) * (1 + 1.5 * back);
    const target = Math.max(0, Math.min(1, d * (1 - lift) + Math.max(0, input.foreAft) * 0.5 * d));
    this.sink += (target - this.sink) * Math.min(1, dt * 4);
    return this.sink * (0.5 + 0.018 * speed * speed);
  }

  private leaveGround(input: RiderInputState, fromLip: boolean): void {
    const s = this.state;
    s.grounded = false;
    s.airTime = 0;
    s.spinAngle = 0;
    s.grabTime = 0;
    s.flipAngle = 0;
    s.grabKind = '';
    this.grabTimes.clear();
    this.grabTweak = 0;
    this.takeoffSwitch = s.switchStance;
    this.popUsed = false;
    // Wind-up released at take-off becomes spin momentum. Rolling off a lip without popping only
    // carries a little of it (a speed-check pivot shouldn't launch an accidental 180); popping
    // (here or in coyote time) commits the full spin.
    s.spinMomentum = this.groundWindup * this.cfg.maxSpinRate * (fromLip ? 0.3 : 1);
    this.takeoffForward.copy(s.forward);
    this.evTake.time = s.time;
    this.evTake.fromLip = fromLip;
  }

  // ---------------------------------------------------------------------------------------------
  // Air
  // ---------------------------------------------------------------------------------------------

  private stepAir(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    s.airTime += dt;

    // Coyote time: a pop shortly after rolling off the lip still counts, along the lip normal.
    if (input.pop > 0 && !this.popUsed && s.airTime <= c.coyoteTime) {
      const vn = s.velocity.dot(this.lastGroundNormal);
      const boost = popVelocity(c.gravity, c.ollieHeight * Math.min(1, input.pop));
      s.velocity.addScaledVector(this.lastGroundNormal, Math.max(0, boost - Math.max(0, vn) * 0.5));
      this.popUsed = true;
      const w = input.windup !== 0 ? input.windup : this.groundWindup;
      if (Math.abs(w * c.maxSpinRate) > Math.abs(s.spinMomentum)) s.spinMomentum = w * c.maxSpinRate;
    }

    // Spin: conserved angular momentum; tucking lowers inertia and speeds the rotation.
    const inertia = 1 - c.tuckInertiaDrop * Math.max(0, Math.min(1, input.compression));
    this.spinRate = s.spinMomentum / inertia;
    // Plus a little in-air yaw correction from upper-body counter-rotation (to square up landings).
    const yaw = this.spinRate + input.windup * c.airYawControl;
    if (yaw !== 0) {
      s.forward.applyAxisAngle(this.up, yaw * dt);
      s.spinAngle += yaw * dt;
    }
    if (input.grab > 0.5) {
      s.grabTime += dt;
      s.grabKind = SnowboardPhysics.grabKindFor(input, s.switchStance);
      this.grabTimes.set(s.grabKind, (this.grabTimes.get(s.grabKind) ?? 0) + dt);
      if (s.grabTime > 0.15) this.grabTweak = Math.max(this.grabTweak, Math.abs(input.edge), Math.abs(input.foreAft), Math.abs(input.windup));
    } else s.grabKind = '';
    this.stepFlip(input, dt);
    this.landingAssist(input, dt);

    s.velocity.y -= c.gravity * dt;
    s.position.addScaledVector(s.velocity, dt);
    this.ground.sample(s.position.x, s.position.z, this.gs);
    if (s.position.y <= this.gs.height) this.touchDown(input);
  }

  /**
   * Just before touchdown, ease the board toward the nearest of regular/switch along the travel
   * direction (what a rider does by spotting the landing). It only helps the last few degrees of
   * a nearly-complete rotation: a spin left far short still lands sideways.
   */
  private landingAssist(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    if (s.airTime < c.minAirTime || input.grab > 0.5) return;
    const vh = Math.hypot(s.velocity.x, s.velocity.z);
    if (vh < 2) return;
    this.ground.sample(s.position.x, s.position.z, this.gsAhead);
    const h = s.position.y - this.gsAhead.height;
    const vy = s.velocity.y;
    // Time to fall h under gravity from vertical speed vy.
    const tHit = (vy + Math.sqrt(vy * vy + 2 * c.gravity * Math.max(0, h))) / c.gravity;
    if (tHit > c.landingAssistWindow) return;
    const fh = Math.hypot(s.forward.x, s.forward.z);
    if (fh < 1e-3) return;
    const dot = (s.forward.x * s.velocity.x + s.forward.z * s.velocity.z) / (fh * vh);
    const cross = (s.forward.z * s.velocity.x - s.forward.x * s.velocity.z) / (fh * vh);
    // Signed angle to the nearest of forward/backward travel.
    let ang = Math.atan2(cross, dot);
    if (ang > Math.PI / 2) ang -= Math.PI;
    else if (ang < -Math.PI / 2) ang += Math.PI;
    if (Math.abs(ang) > 55 * DEG) return; // too far round: no rescue
    // Spinning against the correction: stop helping so it can't fight a deliberate rotation mid-spin.
    if (this.spinRate * ang < 0 && Math.abs(this.spinRate) > 3) return;
    const turn = Math.sign(ang) * Math.min(Math.abs(ang), c.landingAssistRate * dt);
    s.forward.applyAxisAngle(this.up, turn);
    s.spinAngle += turn;
  }

  /**
   * Which grab the hands are on, from where the rider leans while grabbing (body: where the hips
   * and shoulders go as the hand reaches; keys/stick: direction held with grab).
   *   centre: Indy         toe lean: Mute      heel lean: Method
   *   heel + twist back: Melon    toe + twist: Roast beef
   *   nose lean: Nose grab, + toe: Japan, + heel: Crail
   *   tail lean: Tail grab, + heel: Stalefish
   */
  static grabKindFor(input: RiderInputState, switchStance = false): GrabKind {
    const fa = switchStance ? -input.foreAft : input.foreAft;
    const toe = input.edge > 0.35, heel = input.edge < -0.35;
    if (fa > 0.5) return toe ? 'Japan' : heel ? 'Crail' : 'Nose grab';
    if (fa < -0.5) return heel ? 'Stalefish' : 'Tail grab';
    if (heel) return input.windup < -0.4 ? 'Melon' : 'Method';
    if (toe) return input.windup > 0.4 ? 'Roast beef' : 'Mute';
    return 'Indy';
  }

  /**
   * Arcade flips: leaning back (or forward) in the air rotates the board end over end, faster when
   * tucked. Release the lean to stop; near the snow the flip eases to the nearest upright.
   * In VR this is throwing the hips back/forward over the feet; on a keyboard, S/W in the air.
   */
  private stepFlip(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    if (s.airTime < 0.1) return;
    // While grabbing, lean picks the grab instead of flipping.
    const fa = input.grab > 0.5 ? 0 : input.foreAft;
    if (Math.abs(fa) > c.flipDeadzone) {
      const lean = (Math.abs(fa) - c.flipDeadzone) / (1 - c.flipDeadzone);
      const tuck = 1 + 0.6 * Math.max(0, Math.min(1, input.compression));
      s.flipAngle -= Math.sign(fa) * lean * c.flipRate * tuck * dt; // lean back (fa < 0) = backflip (+)
    } else {
      // No lean: settle toward the nearest whole rotation so a finished flip stays put.
      const target = Math.round(s.flipAngle / (2 * Math.PI)) * 2 * Math.PI;
      const d = target - s.flipAngle;
      s.flipAngle += Math.sign(d) * Math.min(Math.abs(d), c.flipRate * 0.6 * dt);
    }
  }

  private touchDown(input: RiderInputState): void {
    const s = this.state;
    const c = this.cfg;
    const n = this.gs.normal;
    s.position.y = this.gs.height;
    const vn = s.velocity.dot(n);
    s.velocity.addScaledVector(n, -vn);
    s.grounded = true;
    this.prevNormal.copy(n);
    this.projectOnPlane(s.forward, n).normalize();
    const air = s.airTime;
    s.airTime = 0;
    this.spinRate = 0;
    s.spinMomentum = 0;
    if (air < c.minAirTime) { s.flipAngle = 0; return; } // micro-hop over a crest: just keep riding

    const speed = s.velocity.length();
    const along = speed > 0.5 ? Math.abs(s.forward.dot(s.velocity)) / speed : 1;
    const misalign = Math.acos(Math.min(1, along));
    const impact = -vn;
    const e = this.evLand;
    e.impactSpeed = impact;
    e.misalignment = misalign;
    e.rotation = s.spinAngle;
    e.airTime = air;
    e.grabTime = s.grabTime;
    e.switchLanding = s.forward.dot(this.takeoffForward) < 0;
    e.switchTakeoff = this.takeoffSwitch;
    e.flip = s.flipAngle;
    let best = 0;
    e.grabKind = '';
    for (const [k, t] of this.grabTimes) if (t > best) { best = t; e.grabKind = k; }
    e.grabTweak = this.grabTweak;
    const flipOff = Math.abs(s.flipAngle - Math.round(s.flipAngle / (2 * Math.PI)) * 2 * Math.PI);
    s.flipAngle = 0;
    s.grabKind = '';
    e.x = s.position.x;
    e.z = s.position.z;
    e.time = s.time;

    let reason: BailReason | null = null;
    if (input.grab > 0.5) reason = 'grabbing';
    else if (flipOff > c.flipLandTolerance) reason = 'overFlipped';
    // A short hop that comes down crossed up skids out (sketchy) instead of slamming.
    else if (misalign > c.bailMisalign && !(air < 0.3 && misalign < 70 * DEG)) reason = 'underRotated';
    else if (impact > c.bailImpact * (this.gs.surface === 'powder' ? 1.5 : 1) * (1 + c.absorbGain * Math.max(0, Math.min(1, input.compression)))) reason = 'impact';
    if (reason) {
      e.grade = 'bail';
      this.bus?.emit('land', e);
      this.bail(reason);
      return;
    }
    e.grade = impact > c.stompImpact || misalign > c.stompMisalign ? 'sketchy' : 'stomp';
    if (e.grade === 'sketchy') s.velocity.multiplyScalar(0.85);
    this.joltStrength = Math.min(1, impact / c.bailImpact + (e.grade === 'sketchy' ? 0.25 : 0));
    this.jolt = 0.25 + 0.2 * this.joltStrength;
    // Re-align the board with travel so a clean landing rides away straight.
    if (misalign < 70 * DEG) {
      this.tmp.copy(s.velocity).normalize();
      if (s.forward.dot(this.tmp) < 0) this.tmp.negate();
      if (speed > 0.5) s.forward.copy(this.tmp);
    }
    this.bus?.emit('land', e);
  }

  // ---------------------------------------------------------------------------------------------
  // Rails & boxes
  // ---------------------------------------------------------------------------------------------

  private tryRailLock(): void {
    if (!this.rails) return;
    const s = this.state;
    const list = this.rails.near(s.position.x, s.position.z);
    for (let i = 0; i < list.length; i++) {
      const r = list[i]!;
      // Closest point on the rail top line.
      this.tmp.subVectors(s.position, r.a);
      const along = this.tmp.dot(r.dir);
      if (along < 0.2 || along > r.length - 0.3) continue;
      this.tmp2.copy(r.a).addScaledVector(r.dir, along);
      const dy = s.position.y - this.tmp2.y;
      if (dy < -0.45 || dy > 0.35) continue;
      const dx = s.position.x - this.tmp2.x, dz = s.position.z - this.tmp2.z;
      if (dx * dx + dz * dz > r.capture * r.capture) continue;
      // Must be travelling along the rail.
      const vh = Math.hypot(s.velocity.x, s.velocity.z);
      if (vh < 1) continue;
      const dirH = Math.hypot(r.dir.x, r.dir.z);
      const cosTravel = (s.velocity.x * r.dir.x + s.velocity.z * r.dir.z) / (vh * dirH);
      if (Math.abs(cosTravel) < Math.cos(40 * DEG)) continue;
      this.lockRail(r, along, Math.sqrt(dx * dx + dz * dz) * Math.sign(dx * r.dir.z - dz * r.dir.x));
      return;
    }
  }

  private lockRail(r: Rail, along: number, offset: number): void {
    const s = this.state;
    const style: RailStyle = Math.abs(s.forward.dot(r.dir)) > Math.cos(45 * DEG) ? 'fiftyFifty' : 'boardslide';
    const contact: RailContact = this.railContact ?? {
      rail: r, along: 0, speed: 0, style, lean: 0, leanRate: 0, entryAlong: 0,
    };
    contact.rail = r;
    contact.along = along;
    contact.entryAlong = along;
    contact.speed = s.velocity.dot(r.dir);
    contact.style = style;
    // Entering off-centre starts you leaning; the rider has to catch it.
    contact.lean = Math.max(-0.3, Math.min(0.3, offset * 0.6));
    contact.leanRate = 0;
    this.railContact = contact;
    this.groundWindup = 0;
    s.rail = contact;
    s.grounded = false;
    s.airTime = 0;
    s.spinMomentum = 0;
    this.spinRate = 0;
    // Lock the board: along the rail (50-50) or across it (boardslide).
    if (style === 'fiftyFifty') {
      s.forward.copy(r.dir);
      if (this.takeoffForward.dot(r.dir) < 0 && s.forward.dot(s.velocity) < 0) s.forward.negate();
    } else {
      s.forward.crossVectors(r.dir, this.up).normalize();
    }
    s.position.copy(r.a).addScaledVector(r.dir, along);
    s.velocity.copy(r.dir).multiplyScalar(contact.speed);
    this.evRailLock.kind = r.kind;
    this.evRailLock.style = style;
    this.evRailLock.time = s.time;
    this.bus?.emit('railLock', this.evRailLock);
  }

  private stepRail(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    const rc = s.rail!;
    const r = rc.rail;
    // Slide: gravity along the rail minus kinetic friction (normal load ~ g * cos).
    const gAlong = -c.gravity * r.dir.y;
    const fric = r.friction * c.gravity * Math.sqrt(1 - r.dir.y * r.dir.y);
    rc.speed += (gAlong - Math.sign(rc.speed) * fric - c.drag * rc.speed * Math.abs(rc.speed)) * dt;
    rc.along += rc.speed * dt;

    // Balance: unstable inverted pendulum, corrected by hip tilt (edge input).
    const acc = c.railStiffness * Math.sin(rc.lean) - c.railControl * input.edge - c.railDamping * rc.leanRate;
    rc.leanRate += acc * dt;
    rc.lean += rc.leanRate * dt;
    if (Math.abs(rc.lean) > c.railFallAngle) {
      this.bail('railBalance');
      return;
    }

    s.position.copy(r.a).addScaledVector(r.dir, rc.along);
    s.velocity.copy(r.dir).multiplyScalar(rc.speed);

    const popOff = input.pop > 0;
    if (rc.along > r.length || rc.along < 0 || popOff) {
      this.evRailExit.kind = r.kind;
      this.evRailExit.style = rc.style;
      this.evRailExit.distance = Math.abs(rc.along - rc.entryAlong);
      this.evRailExit.time = s.time;
      s.rail = null;
      // Leave into the air; board straightens out for a 50-50 exit.
      this.leaveGround(input, false);
      this.lastGroundNormal.set(0, 1, 0);
      if (popOff) {
        s.velocity.y += popVelocity(c.gravity, c.ollieHeight * Math.min(1, input.pop) * 0.7);
        this.popUsed = true;
      }
      if (rc.style === 'boardslide') s.forward.copy(r.dir).multiplyScalar(Math.sign(rc.speed) || 1);
      this.takeoffForward.copy(s.forward);
      this.bus?.emit('railExit', this.evRailExit);
    }
  }

  // ---------------------------------------------------------------------------------------------

  private bail(reason: BailReason): void {
    const s = this.state;
    s.crashed = true;
    s.crashReason = reason;
    s.rail = null;
    this.evBail.reason = reason;
    this.evBail.time = s.time;
    this.bus?.emit('bail', this.evBail);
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
