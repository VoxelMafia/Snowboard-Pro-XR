import type { RiderInputState } from '../physics/Biomechanics';

interface Flat { x: number; z: number }
/** What the setup carve needs to see of the board (BoardState fits). */
export interface CarveRide { readonly grounded: boolean; readonly holding: boolean; readonly crashed: boolean; readonly rail?: unknown; readonly velocity: Flat; readonly forward: Flat }

const DEG = Math.PI / 180;
/** The S: how far the line swings away from the spin and in what time, then how far past straight it comes round into it and how fast (rad, s, rad/s). */
const AWAY = 3.5 * DEG, AWAY_TIME = 0.2, INTO = 5 * DEG, ROUND = 16 * DEG;
/** Once round, the carve is still held, slower: the line goes on bending this fast, rad/s. */
const HOLD = 2.5 * DEG;
/** Edge for a turn of one rad/s; how hard the line is brought back onto the S, per second; the deepest edge; how fast it comes on, per second. */
const EDGE = 0.2, BACK = 5, DEEPEST = 0.3, RATE = 4;
/** Slower than this nobody sets up a carve, m/s. */
const SLOW = 4;

/**
 * The setup carve. A spin is not thrown off a flat board: the rider swings a little way out against it, rolls over
 * onto the other edge (heel for frontside, toe for backside) and holds that carve up the lip, where the edge is what the
 * body pushes round on. While a throw is wound up (RiderInputState.thrown) this leans the board through that S by itself, for
 * whatever drives it: a few degrees to either side of the line it was on, so the jump is met where it was aimed at.
 * A flip alone goes off straight. Sits in the input layer (adds to `edge`), allocation-free.
 */
export class SetupCarve {
  private time = 0;
  private line = 0;
  private dir = 0;
  private was = 0;
  private edge = 0;

  /** The edge it adds right now, -1..1 (diagnostics, tests). */
  get now(): number { return this.edge; }

  /** Every physics step, after the input source has filled `input`. */
  apply(dt: number, s: CarveRide, input: RiderInputState): void {
    const v = s.velocity, speed = Math.hypot(v.x, v.z), w = input.windup, on = Math.abs(w) > 0.12;
    if (!input.thrown || !s.grounded || s.holding || s.crashed || s.rail || speed < SLOW) { this.edge = this.dir = 0; return; }
    const heading = Math.atan2(-v.x, -v.z);
    let want = 0;
    if (on && (input.compression > 0.15 || input.pop > 0)) {
      const dir = Math.sign(w);
      if (dir !== this.dir) { this.dir = dir; this.time = 0; this.line = this.was = heading; }
      this.time += dt;
      // How far the line has come round into the spin since the wind-up began.
      const turned = Math.atan2(Math.sin(heading - this.line), Math.cos(heading - this.line)) * dir;
      const rate = (Math.atan2(Math.sin(heading - this.was), Math.cos(heading - this.was)) * dir) / dt;
      this.was = heading;
      const t = this.time - AWAY_TIME, full = (AWAY + INTO) / ROUND;
      const goal = t < 0 ? (-AWAY * this.time) / AWAY_TIME : t < full ? -AWAY + ROUND * t : INTO + HOLD * (t - full);
      const pace = t < 0 ? -AWAY / AWAY_TIME : t < full ? ROUND : HOLD;
      // The board answers its edge a moment late: the turn it already has is counted in.
      const e = Math.max(-DEEPEST, Math.min(DEEPEST, EDGE * (pace + BACK * (goal - turned) + 0.6 * (pace - rate))));
      // Turning left is the left edge: the heels riding nose first, the toes riding switch.
      const lead = s.forward.x * v.x + s.forward.z * v.z < 0 ? -1 : 1;
      want = -dir * lead * e * Math.min(1, Math.abs(w) * 1.3);
    } else this.dir = 0;
    this.edge += Math.max(-RATE * dt, Math.min(RATE * dt, want - this.edge));
    if (this.edge !== 0) input.edge = Math.max(-1, Math.min(1, input.edge + this.edge));
  }
}
