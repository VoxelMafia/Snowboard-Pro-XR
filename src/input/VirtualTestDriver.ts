import { createInput, type RiderInputState } from '../physics/Biomechanics';
import type { BailReason, EventBus, GameEvents } from '../core/EventBus';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { BodyInput } from '../vr/BodyInput';
import { Autopilot } from './Autopilot';
import type { InputSource } from './InputSource';

const DEG = Math.PI / 180;
const JUMPS = new Set(['roller', 'tabletop', 'stepDown', 'hip', 'sideHit', 'windLip']);

/** Pro test rider: smooth terrain-aware carving through lips, with controlled grabs and feedback after mistakes. */
export class VirtualTestDriver implements InputSource {
  readonly name = 'virtual-pro';
  readonly controls = new BodyInput();
  readonly plan = createInput();
  private readonly planner: Autopilot;
  private readonly loc = new Float64Array(2);
  private readonly toe = new Vector3();
  private readonly groundSample: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };
  private readonly upcoming: Feature[] = [];
  private time = 0;
  private lastGazeYaw = 0;
  private lastTravelYaw = 0;
  private activeJump: Feature | null = null;
  private wasAirborne = false;
  private cleanLandings = 0;
  private fallCount = 0;
  private readonly hips = { x: 0, y: 0.95, z: 0, roll: 0, fx: 0, fz: -1 };
  private readonly chest = { fx: 0, fz: -1 };
  private readonly handL = { x: -0.2, y: 1, z: 0.2 };
  private readonly handR = { x: 0.2, y: 1, z: 0.2 };

  constructor(private readonly physics: SnowboardPhysics, private readonly spline: SlopeSpline, private readonly features: FeaturePlacer,
    bus: EventBus<GameEvents>, private readonly ground: Ground) {
    this.planner = new Autopilot(physics, spline, features, 6.2);
    this.planner.targetSpeed = 7.5;
    this.controls.useHips = true;
    this.controls.autoGrab = true;
    this.controls.assist = 0.9;
    this.controls.stance.headHeight = 1.7;
    this.controls.stance.hipHeight = 0.95;
    this.controls.body.hips = this.hips;
    this.controls.body.chest = this.chest;
    this.controls.body.left = this.handL;
    this.controls.body.right = this.handR;
    bus.on('bail', (e) => this.learnFromFall(e.reason));
    bus.on('land', (e) => {
      if (e.grade === 'stomp') {
        this.cleanLandings++;
        if (this.cleanLandings % 3 === 0) this.planner.targetSpeed = Math.min(12.5, this.planner.targetSpeed + 0.25);
      } else if (e.grade === 'sketchy') {
        this.planner.targetSpeed = Math.max(8, this.planner.targetSpeed - 0.4);
        this.planner.steerRate = Math.max(1.5, this.planner.steerRate - 0.08);
      }
    });
    bus.on('edgeSave', () => { this.planner.steerRate = Math.max(1.5, this.planner.steerRate - 0.04); });
  }

  get gazeErrorDeg(): number {
    return Math.atan2(Math.sin(this.lastGazeYaw - this.lastTravelYaw), Math.cos(this.lastGazeYaw - this.lastTravelYaw)) / DEG;
  }

  get trickFeatureKind(): string { return this.activeJump?.kind ?? ''; }
  get steeringMode(): string { return this.planner.steeringMode; }
  get laneTargetNow(): number { return this.planner.laneTargetNow; }

  private learnFromFall(reason: BailReason): void {
    this.fallCount++;
    this.cleanLandings = 0;
    // Keep an attempted line, but reduce speed and smooth the steering after instability.
    this.planner.targetSpeed = Math.max(7.5, this.planner.targetSpeed - (reason === 'rock' || reason === 'tree' || reason === 'obstacle' ? 0.9 : 0.65));
    this.planner.period = Math.min(4.4, this.planner.period + 0.16);
    this.planner.steerRate = Math.max(1.35, this.planner.steerRate - 0.18);
    if (reason === 'rock' || reason === 'tree' || reason === 'obstacle') this.planner.avoidanceMargin = Math.min(22, this.planner.avoidanceMargin + 2.5);
    if (reason === 'impact' || reason === 'caseKnuckle' || reason === 'underRotated' || reason === 'overFlipped' || reason === 'grabbing') {
      this.planner.targetSpeed = Math.max(7.5, this.planner.targetSpeed - 0.6);
    }
    this.controls.assist = Math.min(0.98, this.controls.assist + 0.025);
    this.activeJump = null;
  }

  private findJump(s: number, l: number): Feature | null {
    const list = this.features.featuresIn(s - 2, s + 55, this.upcoming, l - 14, l + 14);
    let best: Feature | null = null;
    let bestDistance = Infinity;
    for (const f of list) {
      if (!JUMPS.has(f.kind) || Math.abs(f.lateral - l) > f.width * 0.5 + 2) continue;
      const lip = f.kind === 'roller' || f.kind === 'sideHit' || f.kind === 'windLip'
        ? f.s + f.length * 0.52
        : f.s + f.inRun;
      const distance = lip - s;
      if (distance < -2 || distance > 34 || distance >= bestDistance) continue;
      best = f;
      bestDistance = distance;
    }
    return best;
  }

  sample(dt: number, out: RiderInputState): void {
    this.time += dt;
    const state = this.physics.state;
    this.spline.project(state.position.x, state.position.z, this.loc[0]!, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!;
    this.planner.sample(dt, this.plan);

    const speed = this.physics.speed;
    const travel = speed > 0.5 ? state.velocity : state.forward;
    const travelYaw = Math.atan2(-travel.x, -travel.z);
    const forwardSign = state.velocity.dot(state.forward) < 0 ? -1 : 1;

    // Gaze stays on the planner's edge target, preserving the actual head-steering path under test.
    // (Turn the head past the free-look cone first: inside it the head only looks around.)
    const gazeYaw = travelYaw - (this.plan.edge * this.controls.headFullTurn + Math.sign(this.plan.edge) * this.controls.headFreeLook) * forwardSign;
    this.lastGazeYaw = gazeYaw;
    this.lastTravelYaw = travelYaw;
    const head = this.controls.body.head;
    head.fx = -Math.sin(gazeYaw);
    head.fz = -Math.cos(gazeYaw);
    head.x = 0;

    const jump = state.grounded ? this.findJump(s, l) : this.activeJump;
    if (state.grounded && jump) this.activeJump = jump;
    else if (state.grounded && this.activeJump) {
      const lip = this.activeJump.kind === 'roller' || this.activeJump.kind === 'sideHit' || this.activeJump.kind === 'windLip'
        ? this.activeJump.s + this.activeJump.length * 0.52
        : this.activeJump.s + this.activeJump.inRun;
      if (s > lip + 8) this.activeJump = null;
    }
    if (!state.grounded && this.activeJump) this.wasAirborne = true;
    if (state.grounded && this.wasAirborne) {
      this.wasAirborne = false;
      this.activeJump = null;
    }

    let hipY = 0.95;
    if (state.grounded && jump) {
      const toLip = jump.kind === 'roller' || jump.kind === 'sideHit' || jump.kind === 'windLip'
        ? jump.s + jump.length * 0.52 - s
        : jump.s + jump.inRun - s;
      // Load the legs on the approach, then extend once at the lip. The heightfield itself supplies
      // the takeoff; the small ollie only assists at a real shaped jump.
      if (toLip > 2.2 && toLip < 7.5) hipY = 0.78;
      else if (toLip >= 0.4 && toLip <= 2.2) hipY = 0.78 + ((2.2 - toLip) / 1.8) * 0.17;
    } else if (!state.grounded && state.velocity.y < -1.5) {
      hipY = 0.78; // absorb the landing instead of reaching for a last-moment grab
    }
    this.hips.y = hipY;
    this.hips.fx = -Math.sin(travelYaw);
    this.hips.fz = -Math.cos(travelYaw);
    // Keep shoulders square to travel. A ground-only pivot handles speed checks without preload.
    this.chest.fx = -Math.sin(travelYaw);
    this.chest.fz = -Math.cos(travelYaw);

    // One compact Indy on a real jump with enough flight time; straight airs stay straight.
    let clearance = 0;
    if (!state.grounded) {
      this.ground.sample(state.position.x, state.position.z, this.groundSample);
      clearance = state.position.y - this.groundSample.height;
    }
    const canGrab = !state.grounded && this.activeJump !== null && state.airTime > 0.12 && state.airTime < 0.48 &&
      clearance > 0.55 && clearance < 4.5;
    this.handL.y = 1;
    this.handR.y = canGrab ? 0.2 : 1;
    head.y = state.grounded ? 1.7 - Math.max(0, 0.95 - hipY) * 0.85 : 1.86;
    head.z = 0;

    this.physics.toeDirection(this.toe);
    const signedLateralSpeed = state.velocity.dot(this.toe);
    const lead = forwardSign < 0 ? -1 : 1;
    this.controls.onFrame(dt, travelYaw, forwardSign, state.grounded ? this.physics.lastSlip : 0, signedLateralSpeed,
      Math.atan2(-state.forward.x * lead, -state.forward.z * lead), speed);
    this.controls.sample(dt, out);
    out.windup = 0;
    out.pivot = state.grounded ? this.plan.windup * 0.8 : 0;
    out.assist = this.controls.assist;
  }
}
import { Vector3 } from 'three';
