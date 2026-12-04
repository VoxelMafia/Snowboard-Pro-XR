import { Biomechanics, createInput, type BodyPose, type RiderInputState } from '../physics/Biomechanics';
import type { InputSource } from '../input/InputSource';
import { PoseMapper, emptyBody, type TrackedBody } from './PoseMapper';
import { defaultStance, wrapAngle, yawOf, type Stance } from './Stance';

/**
 * "Shadow snowboarding" input: the rider's real body drives the board. The XR layer fills `body`
 * once per displayed frame; the pose is mapped and differentiated at that rate (so pop velocity is
 * measured between real samples), and the 120 Hz physics reads the latest intent.
 */
export class BodyInput implements InputSource {
  readonly name = 'body';
  readonly body: TrackedBody = emptyBody();
  stance: Stance = defaultStance();
  readonly mapper = new PoseMapper();
  readonly bio = new Biomechanics();
  private readonly pose: BodyPose = { hipX: 0, hipY: 0.95, hipZ: 0, hipTilt: 0, twist: 0, standingHipHeight: 0.95, handToBoard: Infinity };
  /** The latest mapped intent (read by diagnostics). */
  readonly latest: RiderInputState = createInput();
  private pendingPop = 0;
  /** Physical jump cap: head this far above standing height means the feet left the floor. */
  jumpCap = 0.1;
  /** True while the rider is physically jumping (pop is suppressed and a warning shown). */
  jumping = false;
  /** Holding both Quest controller triggers disables head-yaw steering for free look. */
  freeLook = false;
  /** Hand-reach grab activation is enabled only while both controller triggers are held. */
  autoGrab = false;
  private crouchWindow = 0;
  private headSteer = 0;
  /** Head-to-travel yaw at the end of calibration; removes the sideways snowboard stance offset. */
  private neutralGazeError = 0;
  /** Arm-line yaw against travel in the rider's base pose (captured with the gaze neutral, or when both hands first show). */
  private neutralHandError = 0;
  private handNeutralSet = false;
  /** How far the arm line is rotated out of its base pose, rad (0 when both hands aren't tracked). Read by diagnostics. */
  handTurn = 0;
  /** With the hands steering, the head adds this share of its own turn on top. */
  gazeShareWithHands = 0.5;
  /** Desired gaze error that requests a full carve. */
  headFullTurn = 40 * Math.PI / 180;
  /**
   * Balance assist 0..1 handed to the physics: how much the body finds the balanced lean by itself.
   * A living-room floor can't push back like a carve, so VR gets a gentle helping hand by default
   * (?assist=0..1 overrides it: 0 = all on the rider, 1 = as forgiving as the keyboard).
   */
  assist = defaultAssist();
  /** Steer from tracked hips (true) or from head and hands (false). Decided at calibration, fixed for the session. */
  get useHips(): boolean { return this.mapper.useHips; }
  set useHips(on: boolean) { this.mapper.useHips = on; }
  /** Sitting down: steer from the head and upper body only (see PoseMapper.seated). */
  get seated(): boolean { return this.mapper.seated; }
  set seated(on: boolean) { this.mapper.seated = on; if (on) this.mapper.useHips = false; }
  get headSteerAmount(): number { return this.headSteer; }

  /** Retained as a calibration hook for XR setup. */
  calibrateSteering(travelYaw = yawOf(this.body.head.fx, this.body.head.fz)): void {
    this.headSteer = 0;
    this.neutralGazeError = wrapAngle(yawOf(this.body.head.fx, this.body.head.fz) - travelYaw);
    const arms = this.armLineYaw();
    this.handNeutralSet = arms !== null;
    if (arms !== null) this.neutralHandError = wrapAngle(arms - travelYaw);
  }

  /**
   * Room yaw of the line from the rear hand to the leading hand (left leads for Regular), or null
   * unless both hands are tracked and clearly apart. In the riding pose that line lies along the
   * board like the shoulders do, so rotating it is the upper-body rotation that steers a snowboard.
   */
  private armLineYaw(): number | null {
    const l = this.body.left, r = this.body.right;
    if (!l || !r) return null;
    const lead = this.stance.side === 'regular' ? l : r, rear = this.stance.side === 'regular' ? r : l;
    const dx = lead.x - rear.x, dz = lead.z - rear.z;
    return Math.hypot(dx, dz) < 0.15 ? null : yawOf(dx, dz);
  }

  /** Call once per XR frame; travelYaw is the board's current direction across the snow. */
  onFrame(dt: number, travelYaw = this.stance.toeYaw, forwardSign = 1, slip = 0, lateralSpeed = 0): void {
    this.mapper.map(this.stance, this.body, this.pose);
    this.bio.map(this.pose, Math.max(1e-3, dt), this.latest);
    const h = this.body.head;
    const headYaw = yawOf(h.fx, h.fz);
    // Steer from the gaze error against the *current* travel direction. Comparing with the
    // calibration heading leaves a permanent edge command after a turn, so the rider keeps
    // scraping across the slope. Physics turns the travel vector opposite the edge sign; reverse
    // (switch) riding flips that relationship.
    const gazeError = wrapAngle(headYaw - travelYaw - this.neutralGazeError);
    // Hands first: the arm line rotated out of its base pose steers, and the head adds to it.
    const arms = this.armLineYaw();
    if (arms !== null && !this.handNeutralSet) { this.neutralHandError = wrapAngle(arms - travelYaw); this.handNeutralSet = true; }
    this.handTurn = arms === null ? 0 : wrapAngle(arms - travelYaw - this.neutralHandError);
    const error = arms === null ? gazeError : Math.max(-Math.PI, Math.min(Math.PI, this.handTurn + gazeError * this.gazeShareWithHands));
    const magnitude = Math.abs(error);
    const rawDemand = Math.min(1, magnitude / this.headFullTurn);
    // Ease the first part of the gaze arc into a carve, then build naturally to a full turn.
    const demand = rawDemand * rawDemand * (3 - 2 * rawDemand);
    const switchSign = Math.sign(forwardSign || 1);
    let target = magnitude < 3 * Math.PI / 180 ? 0 : -Math.sign(error) * demand * switchSign;
    // At high cross-board slip, an edge facing into the slide is an edge catch. Blend the gaze
    // request toward the uphill edge so a rider can recover without taking their eyes off the line.
    const risk = Math.min(1, Math.max(0, (slip - 12 * Math.PI / 180) / (12 * Math.PI / 180)) * Math.min(1, Math.abs(lateralSpeed) / 1.2));
    if (risk > 0) {
      const desiredTotal = this.latest.edge + target;
      const uphillEdge = -Math.sign(lateralSpeed) * 0.38 * switchSign;
      target = uphillEdge * risk + desiredTotal * (1 - risk) - this.latest.edge;
    }
    const blend = 1 - Math.exp(-(6 + risk * 12) * Math.max(0, dt));
    this.headSteer += (target - this.headSteer) * blend;
    if (!this.freeLook) this.latest.edge = Math.max(-1, Math.min(1, this.latest.edge + this.headSteer));
    if (!this.autoGrab) this.latest.grab = 0;
    this.jumping = this.mapper.status.rise > this.jumpCap;
    // Safety: an ollie comes from extending out of a crouch, never from leaving the floor. So a pop
    // only counts if the rider was crouched a moment ago, and never while the head is above the cap.
    if (this.latest.compression > 0.3) this.crouchWindow = 0.35;
    else this.crouchWindow = Math.max(0, this.crouchWindow - dt);
    if (this.jumping || this.crouchWindow <= 0) this.latest.pop = 0;
    if (this.latest.pop > 0) this.pendingPop = Math.max(this.pendingPop, this.latest.pop);
  }

  sample(_dt: number, out: RiderInputState): void {
    out.edge = this.latest.edge;
    out.foreAft = this.latest.foreAft;
    out.compression = this.latest.compression;
    out.windup = this.latest.windup;
    out.pivot = 0;
    out.grab = this.autoGrab ? this.latest.grab : 0;
    out.assist = this.assist;
    // Deliver a pop exactly once to the physics, even if several physics steps share one frame.
    out.pop = this.pendingPop;
    this.pendingPop = 0;
  }

}

function defaultAssist(): number {
  const p = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('assist') : null;
  const v = p === null || p === '' ? NaN : Number(p);
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.6;
}
