import { Vector3 } from 'three';
import type { RiderInputState } from '../physics/Biomechanics';
import type { Ground, GroundSample } from '../terrain/Ground';

const GRAVITY = 9.81;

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
   * Clean airs. A jump the rider did not pop themselves does not flip by accident: a lean that was
   * already being held at take-off (weight on the front foot, W held down) is not a trick, a flip
   * only starts once that lean has been let go and given afresh in the air, or thrown the other way. (Spins need a clear
   * wind-up at the lip and are always the rider's own.) And a grab held a moment too long is let
   * go just before the snow instead of ending the run.
   */
  cleanAir = true;
  /** Ollie strength of the automatic pop, 0..1. */
  strength = 0.75;
  /** Slowest speed that still pops, m/s (creeping over an edge just drops). */
  minSpeed = 4;
  /** How far the snow must fall away below the line of the slope, metres, to count as a lip. */
  minDrop = 0.5;
  /** ...and how sharply it must break, as a share of the distance looked ahead (0.3 = about 17 degrees): less is a roll to ride down. */
  minBreak = 0.3;
  /**
   * Seconds in the air without any pop from which a drop needs none: a fast rider is left to ride it
   * down, or to fly it if it is a real edge. A ramp or wind lip that throws upward, and a rider set
   * for a trick (wound up, crouched, reaching for the board), still get the pop.
   */
  longAir = 1;
  /** Number of automatic pops so far (diagnostics, tests). */
  count = 0;
  private armed = false;
  private groundTime = 0;
  private airTime = 0;
  private riderPop = 0;
  private clean = false;
  private freeFlip = false;
  private heldSign = 0;
  /** For the points where only the height counts. */
  private readonly far: GroundSample = { heightOnly: true, ahead: true, height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };
  private readonly g: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };

  reset(): void {
    this.armed = false;
    this.groundTime = this.airTime = 0;
  }

  /** A ramp or wind lip: the take-off stands clearly proud of the line the run-in was on. */
  private kicks(p: Vector3, dx: number, dz: number, h0: number, ground: Ground): boolean {
    const a = ground.sample(p.x - dx * 14, p.z - dz * 14, this.far).height, b = ground.sample(p.x - dx * 8, p.z - dz * 8, this.far).height;
    return h0 - (b + ((b - a) / 6) * 8) > 0.8;
  }

  /** Seconds in the air if the board just ran off here (looks 1.2 s ahead at most). */
  private flight(p: Vector3, vy: number, vh: number, dx: number, dz: number, h0: number, ground: Ground): number {
    for (let t = 0.15; t < 1.25; t += 0.15) {
      if (h0 + vy * t - 0.5 * GRAVITY * t * t <= ground.sample(p.x + dx * vh * t, p.z + dz * vh * t, this.far).height) return t;
    }
    return 1.25;
  }

  /** Call every physics step after the input source has filled `input`. */
  apply(dt: number, rider: AutoPopRider, ground: Ground, input: RiderInputState): void {
    input.autoPop = false;
    // The rider's own ollie (now or a moment ago) makes the coming air theirs.
    this.riderPop = input.pop > 0 ? 0.4 : Math.max(0, this.riderPop - dt);
    if (!rider.grounded && !rider.rail && !rider.crashed) {
      if (this.airTime === 0) { this.clean = this.riderPop <= 0; this.freeFlip = false; this.heldSign = Math.sign(input.foreAft); }
      else if (this.riderPop > 0 && this.airTime <= 0.15) this.clean = false;
      if (this.clean && this.cleanAir) {
        if (Math.abs(input.foreAft) < 0.2 || input.foreAft * this.heldSign < 0) this.freeFlip = true;
        if (!this.freeFlip) input.foreAft = 0;
      }
    }
    if (rider.rail || rider.crashed) { this.groundTime = this.airTime = 0; this.armed = false; return; }
    const v = rider.velocity;
    const vh = Math.hypot(v.x, v.z);
    const p = rider.position;
    const g = this.g;
    g.probeY = this.far.probeY = p.y + 1; // (in a tunnel its floor, not the snow on its roof)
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
      const nearGap = h0 + slope * near - ground.sample(p.x + dx * near, p.z + dz * near, this.far).height;
      if (nearGap < 0.1) return;
      // The line into the lip, over a board length: one small facet of snow under the bindings is not a ramp.
      slope = (h0 - ground.sample(p.x - dx * 1.5, p.z - dz * 1.5, this.far).height) / 1.5;
    } else {
      // The board has just run off a lip without a pop (a ramp that throws it early): the physics
      // still takes an ollie for a moment after take-off, so give it now.
      this.airTime += dt;
      if (this.cleanAir && input.grab > 0 && this.airTime > 0.2 && v.y < 0) {
        // Time until the board is back on the snow, from the clearance straight below.
        const clear = Math.max(0, p.y - ground.sample(p.x, p.z, this.far).height);
        const fall = -v.y;
        if ((-fall + Math.sqrt(fall * fall + 2 * GRAVITY * clear)) / GRAVITY < 0.16) input.grab = 0;
      }
      if (!this.enabled || !this.armed || this.airTime > 0.05 || vh < this.minSpeed) return;
      h0 = p.y;
      slope = v.y / vh;
    }
    const dx = v.x / vh, dz = v.z / vh;
    const farGap = h0 + slope * far - ground.sample(p.x + dx * far, p.z + dz * far, this.far).height;
    const built = ground.builtLip?.(p.x, p.z) ?? false; // shaped to be flown: always
    if (farGap < (built ? 0.2 : Math.max(this.minDrop, far * this.minBreak))) return;
    if (ground.softLip?.(p.x, p.z)) return;
    const set = Math.abs(input.windup) > 0.3 || input.compression > 0.5 || input.grab > 0;
    if (this.longAir > 0 && !built && !set && !this.kicks(p, dx, dz, h0, ground) && this.flight(p, slope * vh, vh, dx, dz, h0, ground) > this.longAir) return;
    input.autoPop = input.pop <= 0 && this.riderPop <= 0;
    input.pop = Math.max(input.pop, this.strength);
    this.armed = false;
    this.count++;
  }
}
