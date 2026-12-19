/** A swing slower than this throws nothing, m/s. */
const MIN_SWING = 2;
/** Seconds until the next ball is in the hand. */
const RELOAD = 0.6;
/** A hand that jumps further than this in a second was lost and found again, not swung, m/s. */
const LOST = 25;

/**
 * Throwing with the real hand (headset, tracked hand or controller): the ball leaves at the top of
 * the swing, with the hand's own speed and direction. No button: a swing forward that then slows
 * is a throw; drawing the arm back is not. One per hand; nothing is allocated after construction.
 */
export class HandThrow {
  /** The hand's velocity as the ball left it (the space the hand is tracked in), m/s. */
  readonly v = new Float64Array(3);
  /** A ball lies in the hand, ready to go. */
  get loaded(): boolean { return this.wait <= 0; }
  private wait = 0;
  private has = false;
  private px = 0; private py = 0; private pz = 0;
  private sx = 0; private sy = 0; private sz = 0;
  private peak = 0;

  reset(): void {
    this.has = false;
    this.peak = this.wait = 0;
  }

  /**
   * Once per tracked frame. `hand` = where the hand is (null when not tracked), (fx, fz) = the level
   * direction the head faces. True on the frame the ball leaves; `v` then holds its velocity.
   */
  update(dt: number, hand: { x: number; y: number; z: number } | null, fx: number, fz: number): boolean {
    this.wait = Math.max(0, this.wait - dt);
    if (!hand || dt < 1e-4) { this.has = false; this.peak = 0; return false; }
    if (!this.has) {
      this.has = true;
      this.px = hand.x; this.py = hand.y; this.pz = hand.z;
      this.sx = this.sy = this.sz = 0;
      return false;
    }
    const rx = (hand.x - this.px) / dt, ry = (hand.y - this.py) / dt, rz = (hand.z - this.pz) / dt;
    this.px = hand.x; this.py = hand.y; this.pz = hand.z;
    if (Math.hypot(rx, ry, rz) > LOST) { this.sx = this.sy = this.sz = this.peak = 0; return false; }
    const k = Math.min(1, dt * 30);
    this.sx += (rx - this.sx) * k; this.sy += (ry - this.sy) * k; this.sz += (rz - this.sz) * k;
    if (this.wait > 0) { this.peak = 0; return false; }
    const speed = Math.hypot(this.sx, this.sy, this.sz), ahead = this.sx * fx + this.sz * fz;
    if (speed > this.peak && ahead > 0.25 * speed) {
      this.peak = speed;
      this.v[0] = this.sx; this.v[1] = this.sy; this.v[2] = this.sz;
    } else if (this.peak >= MIN_SWING && speed < 0.75 * this.peak) {
      this.peak = 0;
      this.wait = RELOAD;
      return true;
    } else if (speed < 0.6) this.peak = 0;
    return false;
  }
}

/** Bending down to the bindings: looking at them with both hands low, held for a moment. */
export class BindingReach {
  private held = 0;
  /** True once per reach. `pitch` = sine of the look's pitch (+ up), hands and head heights in metres. */
  update(dt: number, pitch: number, headY: number, leftY: number, rightY: number): boolean {
    const down = pitch < -0.6 && leftY < headY - 0.45 && rightY < headY - 0.45;
    if (!down) { this.held = 0; return false; }
    if (this.held < 0) return false;
    if ((this.held += dt) < 1) return false;
    this.held = -1; // until the rider has straightened up again
    return true;
  }
}
