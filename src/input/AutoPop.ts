import { Vector3 } from 'three';
import type { RiderInputState } from '../physics/Biomechanics';
import type { Ground, GroundSample } from '../terrain/Ground';

/** What the auto jump needs to know about the rider this step. */
export interface AutoPopRider {
  position: Vector3;
  velocity: Vector3;
  grounded: boolean;
  holding?: boolean;
  crashed?: boolean;
  rail?: unknown;
}

/**
 * Automatic jump: when the board reaches a lip where the snow falls away (a ledge, a cliff edge,
 * the take-off of a kicker), it pops by itself, timed on the lip, so every drop is a clean air
 * without having to hit an ollie at exactly the right moment. An ollie from the rider at the lip
 * still counts: the stronger of the two is used.
 *
 * It looks along the line of travel: the snow straight ahead is compared with where the slope
 * under the board would carry on to. Rollers and ordinary changes of pitch stay on the snow.
 * Sits in the input layer (writes RiderInputState.pop), allocation-free.
 */
export class AutoPop {
  enabled = true;
  /**
   * Clean airs: a jump the rider did not pop themselves flies straight. Whatever lean or twist was
   * being held at take-off (weight on the front foot, W held down, shoulders open for a turn) is
   * not a trick; a flip or spin only starts once that input has been let go and given afresh in
   * the air. An ollie from the rider is their own jump and is left alone.
   */
  cleanAir = true;
  /** Ollie strength of the automatic pop, 0..1. */
  strength = 0.75;
  /** Slowest speed that still pops, m/s (creeping over an edge just drops). */
  minSpeed = 4;
  /** How far the snow must fall away below the line of the slope, metres, to count as a lip. */
  minDrop = 0.5;
  /** Number of automatic pops so far (diagnostics, tests). */
  count = 0;
  private armed = false;
  private groundTime = 0;
  private airTime = 0;
  private riderPop = 0;
  private clean = false;
  private freeFlip = false;
  private freeSpin = false;
  private readonly g: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };

  reset(): void {
    this.armed = false;
    this.groundTime = this.airTime = 0;
  }

  /** Call every physics step after the input source has filled `input`. */
  /** sourcePivot: the input source fills `pivot` itself every step (otherwise it follows the twist, as the physics assumes). */
  apply(dt: number, rider: AutoPopRider, ground: Ground, input: RiderInputState, sourcePivot = false): void {
    if (!sourcePivot) input.pivot = input.windup;
    // The rider's own ollie (now or a moment ago) makes the coming air theirs.
    this.riderPop = input.pop > 0 ? 0.4 : Math.max(0, this.riderPop - dt);
    if (!rider.grounded && !rider.rail && !rider.crashed) {
      if (this.airTime === 0) { this.clean = this.riderPop <= 0; this.freeFlip = this.freeSpin = false; }
      else if (this.riderPop > 0 && this.airTime <= 0.15) this.clean = false;
      if (this.clean && this.cleanAir) {
        if (Math.abs(input.foreAft) < 0.2) this.freeFlip = true;
        if (Math.abs(input.windup) < 0.2) this.freeSpin = true;
        if (!this.freeFlip) input.foreAft = 0;
        if (!this.freeSpin) input.windup = 0;
      }
    }
    // On the snow a twist only pivots the board; it loads a spin for the rider's own ollie alone,
    // so running off a lip with the shoulders open does not throw a rotation.
    if (rider.grounded && !rider.rail && !rider.holding && this.cleanAir && !(input.pop > 0) && input.windup !== 0) {
      input.windup = 0;
    }
    if (rider.rail || rider.crashed) { this.groundTime = this.airTime = 0; this.armed = false; return; }
    const v = rider.velocity;
    const vh = Math.hypot(v.x, v.z);
    const p = rider.position;
    const g = this.g;
    const far = Math.max(2.5, vh * 0.3);
    let h0: number, slope: number;
    if (rider.grounded) {
      if (this.airTime > 0) { this.groundTime = 0; this.airTime = 0; }
      this.groundTime += dt;
      if (this.groundTime >= 0.25) this.armed = true;
      if (!this.enabled || rider.holding || !this.armed || this.groundTime < 0.25 || vh < this.minSpeed) return;
      const dx = v.x / vh, dz = v.z / vh;
      ground.sample(p.x, p.z, g);
      h0 = g.height;
      // Slope of the snow under the board along the line of travel (rise per metre).
      slope = -(g.normal.x * dx + g.normal.z * dz) / Math.max(0.2, g.normal.y);
      // Near: a step or two ahead, where the lip has to be for the pop to land on it.
      const near = Math.max(0.35, vh * 0.03);
      const nearGap = h0 + slope * near - ground.sample(p.x + dx * near, p.z + dz * near, g).height;
      if (nearGap < 0.1) return;
    } else {
      // The board has just run off a lip without a pop (a ramp that throws it early): the physics
      // still takes an ollie for a moment after take-off, so give it now.
      this.airTime += dt;
      if (!this.enabled || !this.armed || this.airTime > 0.05 || vh < this.minSpeed) return;
      h0 = p.y;
      slope = v.y / vh;
    }
    const dx = v.x / vh, dz = v.z / vh;
    const farGap = h0 + slope * far - ground.sample(p.x + dx * far, p.z + dz * far, g).height;
    if (farGap < Math.max(this.minDrop, far * 0.15)) return;
    input.pop = Math.max(input.pop, this.strength);
    // No spin loaded from whatever the shoulders were doing on the way in.
    if (this.cleanAir && this.riderPop <= 0) input.windup = 0;
    this.armed = false;
    this.count++;
  }
}
