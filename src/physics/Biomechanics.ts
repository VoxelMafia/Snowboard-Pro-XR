/**
 * "Shadow snowboarding": the board is driven by the rider's tracked body, not controllers.
 * Any input source (Quest body tracking, desktop keyboard/gamepad, scripted replay) produces a
 * BodyPose or writes RiderInputState directly; physics only ever reads RiderInputState.
 */

/** Normalised, source-agnostic rider intent. All fields are plain numbers for cheap copying/replay. */
export interface RiderInputState {
  /** -1 = full heelside, +1 = full toeside. From hip tilt / hips over edge. */
  edge: number;
  /** -1 = weight back (tail), +1 = weight forward (nose). From hips over feet. */
  foreAft: number;
  /** 0 = standing tall, 1 = fully compressed. From knee height relative to standing height. */
  compression: number;
  /** Ollie strength 0..1 this step (rising-edge event; 0 when not popping). From leg extension velocity. */
  pop: number;
  /** The pop is the automatic jump's, not the rider's own. */
  autoPop?: boolean;
  /** -1..1 shoulder-vs-hip twist (pre-rotation wind-up for spins). */
  windup: number;
  /**
   * -1..1 the rotation end over end the rider asks for, + = backflip: wound up in the crouch it is
   * stored for the take-off, held in the air it keeps the flip going, grab or no grab. Absent = a
   * flip comes from leaning along the board (`foreAft`).
   */
  flip?: number;
  /** -1..1 spin asked for in the air, + = left, like `windup`: builds up even if nothing was wound up at the take-off. Absent = none. */
  spin?: number;
  /** Ground-only board pivot for a controlled speed check; never transfers into air spin. */
  pivot?: number;
  /** 0..1 hand-to-board grab. From tracked hand reaching the board edge. */
  grab: number;
  /**
   * Super moves: the feet asked out of their bindings in the air (Bindings.ts), bits 1 = the
   * leading foot, 2 = the trailing foot. Both with no grab brings the board up into the hands.
   * Absent or 0 = both strapped in.
   */
  feet?: number;
  /**
   * 0..1 balance assist: how much the body finds the balanced lean by itself instead of taking it
   * from `edge` (keyboard/gamepad set 1; tracked hips set little). Absent = 0.
   */
  assist?: number;
  /**
   * 0..1 spotting the landing in the air: the rider has stopped driving the rotation and is
   * looking for the snow. The spin eases off and the board squares up to the nearest clean landing
   * (nose or tail down the line of travel). Absent = 0: the spin keeps its momentum.
   */
  spot?: number;
  /**
   * The rider's own turn about the vertical since take-off, rad (+ = left), when the body is
   * tracked for real (headset in a room): in the air the board follows it one to one and no
   * momentum spin runs beside it. Absent = the spin comes from wind-up and momentum.
   */
  turn?: number;
  /**
   * Style in the air, -1 = laid out long (turns slower, floats round) .. +1 = tucked up small (turns
   * faster). Absent or 0 = only `compression` tucks. A tracked body gives it by how tall it stands,
   * the pad by its triggers.
   */
  style?: number;
}

export function createInput(): RiderInputState {
  return { edge: 0, foreAft: 0, compression: 0, pop: 0, windup: 0, pivot: 0, grab: 0 };
}

export function copyInput(src: RiderInputState, dst: RiderInputState): RiderInputState {
  dst.edge = src.edge;
  dst.foreAft = src.foreAft;
  dst.compression = src.compression;
  dst.pop = src.pop;
  if (src.autoPop) dst.autoPop = true;
  else delete dst.autoPop;
  dst.windup = src.windup;
  if (src.flip === undefined) delete dst.flip;
  else dst.flip = src.flip;
  if (src.spin === undefined) delete dst.spin;
  else dst.spin = src.spin;
  if (src.pivot === undefined) delete dst.pivot;
  else dst.pivot = src.pivot;
  dst.grab = src.grab;
  if (src.style === undefined) delete dst.style;
  else dst.style = src.style;
  if (src.assist === undefined) delete dst.assist;
  else dst.assist = src.assist;
  if (src.spot === undefined) delete dst.spot;
  else dst.spot = src.spot;
  if (src.turn === undefined) delete dst.turn;
  else dst.turn = src.turn;
  return dst;
}

/** Minimal tracked body pose in the rider's stance frame (x = toe direction, z = nose direction, y up), metres / radians. */
export interface BodyPose {
  /** Hip centre offset from the midpoint between the feet. */
  hipX: number;
  hipY: number;
  hipZ: number;
  /** Hip roll toward toe (+) / heel (-), radians. */
  hipTilt: number;
  /** Shoulder yaw minus hip yaw, radians. */
  twist: number;
  /** Distance from the nearest tracked hand to the board edge, metres (Infinity if untracked). */
  handToBoard: number;
  /** Rider's calibrated standing hip height, metres. */
  standingHipHeight: number;
}

export interface BiomechanicsConfig {
  /** Hip lateral offset that maps to full edge, metres. */
  edgeOffsetFull: number;
  /** Hip tilt contribution weight. */
  tiltWeight: number;
  /** Hip fore/aft offset that maps to full fore/aft, metres. */
  foreAftFull: number;
  /** Fraction of standing hip height lost at full compression. */
  compressionDepth: number;
  /** Hip upward velocity (m/s) that registers as a pop; full pop at popFullVelocity. */
  popThresholdVelocity: number;
  popFullVelocity: number;
  /** Twist that maps to full wind-up, radians. */
  twistFull: number;
}

export const DEFAULT_BIOMECH: BiomechanicsConfig = {
  edgeOffsetFull: 0.18,
  tiltWeight: 0.6,
  foreAftFull: 0.15,
  compressionDepth: 0.35,
  popThresholdVelocity: 0.9,
  popFullVelocity: 2.2,
  twistFull: 1.2,
};

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Stateful pose -> input mapper (keeps previous hip height for extension velocity). Allocation-free. */
export class Biomechanics {
  private prevHipY = Number.NaN;
  private popArmed = true;

  constructor(readonly cfg: BiomechanicsConfig = DEFAULT_BIOMECH) {}

  map(pose: BodyPose, dt: number, out: RiderInputState): RiderInputState {
    const c = this.cfg;
    const lateral = pose.hipX / c.edgeOffsetFull;
    out.edge = clamp(lateral * (1 - c.tiltWeight) + (pose.hipTilt / 0.35) * c.tiltWeight, -1, 1);
    out.foreAft = clamp(pose.hipZ / c.foreAftFull, -1, 1);
    const drop = (pose.standingHipHeight - pose.hipY) / (pose.standingHipHeight * c.compressionDepth);
    out.compression = clamp(drop, 0, 1);
    // Standing taller than the calibrated stance: stretched out. (Crouching tucks through `compression`.)
    out.style = -clamp((-drop - 0.1) / 0.35, 0, 1);
    out.windup = clamp(pose.twist / c.twistFull, -1, 1);
    out.grab = clamp((0.25 - pose.handToBoard) / 0.12, 0, 1);

    const vy = Number.isNaN(this.prevHipY) ? 0 : (pose.hipY - this.prevHipY) / dt;
    this.prevHipY = pose.hipY;
    out.pop = 0;
    if (this.popArmed && vy > c.popThresholdVelocity) {
      out.pop = clamp((vy - c.popThresholdVelocity) / (c.popFullVelocity - c.popThresholdVelocity), 0.2, 1);
      this.popArmed = false;
    } else if (vy < 0.2) {
      this.popArmed = true;
    }
    return out;
  }
}
