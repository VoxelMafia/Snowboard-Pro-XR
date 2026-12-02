/**
 * The rider's stance in the real room, captured by calibration. Everything the body does is
 * measured in this stance frame:
 *   x = toe direction (the way the rider's chest faces when squared up)
 *   z = nose direction (toward the front foot)
 *   y = up
 * Regular = left foot forward, so the nose is to the rider's left when facing the toes.
 * Goofy mirrors that.
 */
export type StanceSide = 'regular' | 'goofy';

export interface Stance {
  side: StanceSide;
  /** Room-space (floor) centre between the feet, metres. */
  cx: number;
  cz: number;
  /** Room-space yaw of the toe direction (radians, 0 = -Z, positive = counter-clockwise from above). */
  toeYaw: number;
  /** Calibrated standing head and hip heights, metres. */
  headHeight: number;
  hipHeight: number;
  /** Lateral stance width between bindings, metres (board half-length for grab checks). */
  stanceWidth: number;
}

export function defaultStance(): Stance {
  return { side: 'regular', cx: 0, cz: 0, toeYaw: 0, headHeight: 1.7, hipHeight: 0.95, stanceWidth: 0.55 };
}

/** Unit vectors of the stance frame in room space (x/z components). */
export function stanceAxes(st: Stance, out: { tx: number; tz: number; nx: number; nz: number }) {
  // Toe direction from yaw: yaw 0 faces -Z.
  out.tx = -Math.sin(st.toeYaw);
  out.tz = -Math.cos(st.toeYaw);
  // Nose: to the rider's left (regular) or right (goofy) when facing the toes.
  // Left of a forward vector (fx, fz) in a y-up right-handed frame is (fz, -fx)... rotate +90 deg about y.
  const s = st.side === 'regular' ? 1 : -1;
  out.nx = out.tz * s;
  out.nz = -out.tx * s;
  return out;
}

/** Convert a room-space point to stance frame (x toe, y up, z nose). */
const AX = { tx: 0, tz: 0, nx: 0, nz: 0 };
export function toStance(st: Stance, x: number, y: number, z: number, out: { x: number; y: number; z: number }) {
  const ax = stanceAxes(st, AX);
  const dx = x - st.cx, dz = z - st.cz;
  out.x = dx * ax.tx + dz * ax.tz;
  out.y = y;
  out.z = dx * ax.nx + dz * ax.nz;
  return out;
}

/** Yaw (radians) from a room-space forward vector, matching Stance.toeYaw's convention. */
export function yawOf(fx: number, fz: number): number {
  return Math.atan2(-fx, -fz);
}

/** Wrap an angle to (-pi, pi]. */
export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * Calibration: the rider stands still in stance, squared to the toe side, for `holdSeconds`.
 * Feed head samples every frame; when they've been steady long enough the stance is captured.
 */
export class StanceCalibrator {
  private samples = 0;
  private sx = 0;
  private sy = 0;
  private sz = 0;
  private syaw = 0;
  private cyaw = 0;
  private still = 0;
  private lastX = NaN;
  private lastY = NaN;
  private lastZ = NaN;

  constructor(readonly holdSeconds = 2, readonly maxDrift = 0.05) {}

  reset(): void {
    this.samples = this.still = 0;
    this.sx = this.sy = this.sz = this.syaw = this.cyaw = 0;
    this.lastX = this.lastY = this.lastZ = NaN;
  }

  /** 0..1 progress of the hold. */
  get progress(): number {
    return Math.min(1, this.still / this.holdSeconds);
  }

  /**
   * Feed one head sample (room space) with its forward direction. Returns a Stance once the head
   * has been held steady for holdSeconds, otherwise null.
   */
  push(dt: number, hx: number, hy: number, hz: number, fx: number, fz: number, side: StanceSide, hipY?: number): Stance | null {
    const moved = Number.isNaN(this.lastX) ? 0 : Math.hypot(hx - this.lastX, hy - this.lastY, hz - this.lastZ);
    this.lastX = hx; this.lastY = hy; this.lastZ = hz;
    if (moved > this.maxDrift * dt * 10) {
      this.reset();
      this.lastX = hx; this.lastY = hy; this.lastZ = hz;
      return null;
    }
    this.still += dt;
    this.samples++;
    this.sx += hx; this.sy += hy; this.sz += hz;
    const yaw = yawOf(fx, fz);
    this.syaw += Math.sin(yaw);
    this.cyaw += Math.cos(yaw);
    if (this.still < this.holdSeconds) return null;
    const n = this.samples;
    const head = this.sy / n;
    // Head is above the feet's midpoint (the rider stands centred over the board when squared).
    return {
      side,
      cx: this.sx / n,
      cz: this.sz / n,
      toeYaw: Math.atan2(this.syaw, this.cyaw),
      headHeight: head,
      hipHeight: hipY ?? head * 0.53,
      stanceWidth: 0.55,
    };
  }
}
