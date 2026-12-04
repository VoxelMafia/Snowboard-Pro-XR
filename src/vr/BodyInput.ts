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
  private neutralShoulderOffset = 0;
  /** Gaze is the primary turn cue; body lean remains available to deepen or soften the carve. */
  headSteerStrength = 0.8;
  headDeadzone = 4 * Math.PI / 180;
  headFullTurn = 38 * Math.PI / 180;
  /**
   * Balance assist 0..1 handed to the physics: how much the body finds the balanced lean by itself.
   * A living-room floor can't push back like a carve, so VR gets a gentle helping hand by default
   * (?assist=0..1 overrides it: 0 = all on the rider, 1 = as forgiving as the keyboard).
   */
  assist = defaultAssist();
  /** Steer from tracked hips (true) or from head and hands (false). Decided at calibration, fixed for the session. */
  get useHips(): boolean { return this.mapper.useHips; }
  set useHips(on: boolean) { this.mapper.useHips = on; }
  get headSteerAmount(): number { return this.headSteer; }

  /** Capture the natural head-to-shoulder offset so a sideways riding stance does not steer at rest. */
  calibrateSteering(): void {
    const shoulderYaw = this.shoulderYaw();
    this.neutralShoulderOffset = shoulderYaw === null ? 0 : wrapAngle(shoulderYaw - yawOf(this.body.head.fx, this.body.head.fz));
    this.headSteer = 0;
  }

  /** Call once per XR frame after `body` has been updated. */
  onFrame(dt: number, speed = 8): void {
    this.mapper.map(this.stance, this.body, this.pose);
    this.bio.map(this.pose, Math.max(1e-3, dt), this.latest);
    const h = this.body.head;
    const headYaw = yawOf(h.fx, h.fz);
    let target = wrapAngle(headYaw - this.stance.toeYaw);
    // Body tracking gives us the chest directly. With hands only, the shoulder line is a useful
    // proxy: hands span the board nose axis, so its perpendicular points along the shoulders.
    const shoulderYaw = this.shoulderYaw();
    if (shoulderYaw !== null) {
      const shoulderDelta = wrapAngle(target + wrapAngle(shoulderYaw - headYaw - this.neutralShoulderOffset));
      target = wrapAngle(0.7 * target + 0.3 * shoulderDelta);
    }
    const direction = this.stance.side === 'regular' ? 1 : -1;
    target *= direction;
    const magnitude = Math.abs(target);
    let curved = 0;
    if (magnitude > this.headDeadzone) {
      const normalized = Math.min(1, (magnitude - this.headDeadzone) / (this.headFullTurn - this.headDeadzone));
      curved = Math.sign(target) * normalized * normalized;
    }
    const blend = 1 - Math.exp(-9 * Math.max(0, dt));
    this.headSteer += (curved - this.headSteer) * blend;
    // Keep useful steering authority at drop-in speed. A speed gate made the board ignore gaze
    // exactly when the rider first started moving, and accumulating on top of body lean made the
    // mapping feel inconsistent. Gaze now supplies the main edge target; body lean adds to it.
    const speedFactor = 0.55 + 0.45 * Math.max(0, Math.min(1, Math.max(0, speed) / 6));
    if (!this.freeLook) this.latest.edge = Math.max(-1, Math.min(1, this.latest.edge + this.headSteer * this.headSteerStrength * speedFactor));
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
    out.grab = this.autoGrab ? this.latest.grab : 0;
    out.assist = this.assist;
    // Deliver a pop exactly once to the physics, even if several physics steps share one frame.
    out.pop = this.pendingPop;
    this.pendingPop = 0;
  }

  private shoulderYaw(): number | null {
    if (this.body.chest) return yawOf(this.body.chest.fx, this.body.chest.fz);
    const { left, right } = this.body;
    if (!left || !right) return null;
    const dx = right.x - left.x, dz = right.z - left.z;
    if (Math.hypot(dx, dz) < 0.2) return null;
    // The right-hand minus left-hand line is perpendicular to the shoulders' forward axis.
    return yawOf(dz, -dx);
  }
}

function defaultAssist(): number {
  const p = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('assist') : null;
  const v = p === null || p === '' ? NaN : Number(p);
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.6;
}
