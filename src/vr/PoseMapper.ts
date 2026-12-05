import type { BodyPose } from '../physics/Biomechanics';
import { stanceAxes, toStance, wrapAngle, yawOf, type Stance } from './Stance';

/** One frame of tracked body data in room (local-floor) space. Missing parts are null. */
export interface TrackedBody {
  /**
   * fx/fz: level facing direction. ux/uz: horizontal part of the head's up vector (its tilt), when
   * known. fy: vertical part of the unit look direction (sine of the pitch, + = looking up), when known.
   */
  head: { x: number; y: number; z: number; fx: number; fz: number; ux?: number; uz?: number; fy?: number };
  /** Quest body tracking: hips position, sideways roll toward the toes (rad) and facing. */
  hips: { x: number; y: number; z: number; roll: number; fx: number; fz: number } | null;
  /** Quest body tracking: chest facing (for shoulder-vs-hip twist). */
  chest: { fx: number; fz: number } | null;
  left: TrackedHand | null;
  right: TrackedHand | null;
}

/**
 * Tracked hand in room space. With hand tracking x/y/z and the orientation are the wrist joint
 * (fingers along -z, palm facing -y); with a controller they are its grip pose (origin in the fist,
 * -z along the handle toward the thumb, x through the palm), which is NOT how a hand is oriented.
 */
export interface TrackedHand {
  x: number; y: number; z: number;
  orientation?: { x: number; y: number; z: number; w: number };
  /** Where the pose comes from: the bare hand (cameras) or a held controller. */
  kind?: 'hand' | 'controller';
  /** Hand tracking: positions (xyz) of all 25 hand joints in WebXR order, when every joint is tracked. */
  joints?: Float32Array | null;
}

/** Joints of a tracked hand (WebXR Hand Input): wrist, thumb (4), then four fingers of 5. */
export const HAND_JOINTS = 25;

/**
 * A hand that is really tracked. A runtime that has lost a controller can go on reporting it at
 * the room's origin (seen on a Quest: x = z = 0 at head height): that is no hand.
 */
export function usable(h: TrackedHand | null | undefined): TrackedHand | null {
  return h && !(h.x === 0 && h.z === 0) ? h : null;
}

export function emptyBody(): TrackedBody {
  return { head: { x: 0, y: 1.7, z: 0, fx: 0, fz: -1 }, hips: null, chest: null, left: null, right: null };
}

export interface MapperStatus {
  /** Which signals drove this frame: full body tracking or head (+hands) fallback. */
  source: 'body' | 'head';
  /** Head distance from the calibrated stance centre on the floor plane, metres. */
  drift: number;
  /** Head above calibrated standing height, metres (positive = the rider is actually jumping). */
  rise: number;
}

/** Board half-length and half-width used for grab reach (the board lies on the floor under the feet). */
const BOARD_HALF_LEN = 0.78;
const BOARD_HALF_WID = 0.13;
const BOARD_TOP = 0.1;

/**
 * Maps a tracked body in the room to the stance-frame BodyPose that Biomechanics consumes.
 * With Quest body tracking the hips drive edge/fore-aft/compression and chest-vs-hips gives twist.
 * Without it (any headset), the head stands in: it moves further than the hips when leaning, so its
 * offsets are scaled down, and hand positions give twist and grabs.
 */
export class PoseMapper {
  private readonly p = { x: 0, y: 0, z: 0 };
  private readonly axes = { tx: 0, tz: 0, nx: 0, nz: 0 };
  readonly status: MapperStatus = { source: 'head', drift: 0, rise: 0 };
  /** Head-to-hips lever ratio for the fallback (hips move ~0.6x as far as the head). */
  headToHip = 0.6;
  /** Use tracked hips when present. Off = always the head-and-hands fallback (set at calibration). */
  useHips = true;
  /**
   * The rider is sitting (decided at calibration). The torso then leans from the seat, about 0.7 m
   * under the eyes, not from the feet: the same head travel is a much bigger lean.
   */
  seated = false;

  map(st: Stance, b: TrackedBody, out: BodyPose): BodyPose {
    const p = this.p;
    const ax = stanceAxes(st, this.axes);
    toStance(st, b.head.x, b.head.y, b.head.z, p);
    const headX = p.x, headZ = p.z, headY = p.y;
    this.status.drift = Math.hypot(headX, headZ);
    this.status.rise = headY - st.headHeight;
    out.standingHipHeight = st.hipHeight;

    if (b.hips && this.useHips) {
      this.status.source = 'body';
      toStance(st, b.hips.x, b.hips.y, b.hips.z, p);
      out.hipX = p.x;
      out.hipZ = p.z;
      out.hipY = p.y;
      out.hipTilt = b.hips.roll;
      out.twist = b.chest ? wrapAngle(yawOf(b.chest.fx, b.chest.fz) - yawOf(b.hips.fx, b.hips.fz)) : 0;
    } else {
      this.status.source = 'head';
      const k = this.headToHip;
      out.hipX = headX * k;
      out.hipZ = headZ * k;
      out.hipY = st.hipHeight - (st.headHeight - headY) * 0.85;
      out.hipTilt = Math.asin(Math.max(-1, Math.min(1, headX / (this.seated ? 0.7 : Math.max(0.5, st.headHeight)))));
      out.twist = this.handTwist(st, b, ax);
    }

    out.handToBoard = Math.min(this.handReach(st, b.left), this.handReach(st, b.right));
    return out;
  }

  /** Shoulder twist proxy from the line between the hands (needs both). */
  private handTwist(st: Stance, b: TrackedBody, ax: { tx: number; tz: number; nx: number; nz: number }): number {
    if (!b.left || !b.right) return 0;
    const dx = b.right.x - b.left.x, dz = b.right.z - b.left.z;
    // Squared up, the hands lie along the nose axis; rotating the shoulders swings that line.
    const along = dx * ax.nx + dz * ax.nz;
    const across = dx * ax.tx + dz * ax.tz;
    if (Math.hypot(along, across) < 0.2) return 0;
    const sign = st.side === 'regular' ? -1 : 1; // left hand leads for regular
    return wrapAngle(Math.atan2(across, along * sign) );
  }

  /** Distance from a hand to the board on the floor (stance frame rectangle), metres. */
  private handReach(st: Stance, h: { x: number; y: number; z: number } | null): number {
    if (!h) return Infinity;
    const p = this.p;
    toStance(st, h.x, h.y, h.z, p);
    const dx = Math.max(0, Math.abs(p.x) - BOARD_HALF_WID);
    const dz = Math.max(0, Math.abs(p.z) - BOARD_HALF_LEN);
    const dy = Math.max(0, p.y - BOARD_TOP);
    return Math.hypot(dx, dy, dz);
  }
}
