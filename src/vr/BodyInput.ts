import { Biomechanics, createInput, type BodyPose, type RiderInputState } from '../physics/Biomechanics';
import { GazeSteer, type GazeFrame } from '../input/GazeSteer';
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
  /** Head direction steers: the gap between the gaze and the line of travel becomes an edge command. */
  readonly gaze = new GazeSteer();
  private readonly gazeFrame: GazeFrame = { gazeYaw: 0, travelYaw: 0, boardYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 0 };
  /** Head-to-travel yaw at the end of calibration; removes the sideways snowboard stance offset. */
  private neutralGazeError = 0;
  /** Gaze gap that requests a full carve. */
  get headFullTurn(): number { return this.gaze.fullTurn; }
  /** Head turn from the line of travel that is still just looking around. */
  get headFreeLook(): number { return this.gaze.freeLook; }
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
  get headSteerAmount(): number { return this.gaze.value; }

  /** Retained as a calibration hook for XR setup. */
  calibrateSteering(travelYaw = yawOf(this.body.head.fx, this.body.head.fz)): void {
    this.gaze.reset();
    this.neutralGazeError = wrapAngle(yawOf(this.body.head.fx, this.body.head.fz) - travelYaw);
  }

  /**
   * Call once per XR frame; travelYaw is the board's current direction across the snow, boardYaw
   * the direction its leading end points (both in the same frame as the tracked head, which itself
   * sits at world yaw frameYaw).
   */
  onFrame(dt: number, travelYaw = this.stance.toeYaw, forwardSign = 1, slip = 0, lateralSpeed = 0, boardYaw = travelYaw, speed = 10, frameYaw = 0): void {
    this.mapper.map(this.stance, this.body, this.pose);
    this.bio.map(this.pose, Math.max(1e-3, dt), this.latest);
    const h = this.body.head;
    // Steer from the gaze against the *current* travel direction (see GazeSteer): the same law as
    // the mouse look on desktop, so a turn ends on the line the rider is looking down.
    const f = this.gazeFrame;
    f.gazeYaw = wrapAngle(yawOf(h.fx, h.fz) - this.neutralGazeError);
    f.travelYaw = travelYaw;
    f.boardYaw = boardYaw;
    f.forwardSign = forwardSign;
    f.slip = slip;
    f.lateralSpeed = lateralSpeed;
    f.speed = speed;
    f.frameYaw = frameYaw;
    if (this.freeLook) this.gaze.release(dt);
    else this.latest.edge = Math.max(-1, Math.min(1, this.latest.edge + this.gaze.update(dt, f, this.latest.edge)));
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
