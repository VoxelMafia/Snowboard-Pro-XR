import { Vector3 } from 'three';
import type { RiderInputState } from './Biomechanics';

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export interface BodyConfig {
  /** Centre-of-mass height above the board, standing tall, metres. */
  comHeight: number;
  /** Leg travel from standing tall to fully compressed, metres. */
  legTravel: number;
  /** Leg spring (1/s^2) and damper (1/s), per unit mass. */
  legStiffness: number;
  legDamping: number;
  /** Lean of the centre of mass at full edge input, rad. */
  maxLean: number;
  /** How fast the hips move the centre of mass sideways / along the board (spring rate, rad/s). */
  leanRate: number;
  foreRate: number;
  /** Centre-of-mass travel along the board at full fore/aft input, metres. */
  foreRange: number;
  /** Sideways imbalance (in g) the rider absorbs by angulating before starting to tip: leaned in too far for the turn... */
  angulation: number;
  /** ...and not leaned in enough (the turn pushing the body upright and out), which is far easier to resist. */
  resist: number;
  /** Recovery spring and damper on the tip angle (the rider catching themself). */
  recoverStiffness: number;
  recoverDamping: number;
  /** Tip angle past which the rider goes down, rad. */
  fallAngle: number;
}

export const DEFAULT_BODY: BodyConfig = {
  comHeight: 1.0,
  legTravel: 0.35,
  legStiffness: 200,
  legDamping: 20,
  maxLean: 60 * DEG,
  leanRate: 10,
  foreRate: 10,
  foreRange: 0.25,
  angulation: 0.3,
  resist: 0.75,
  recoverStiffness: 4,
  recoverDamping: 3,
  fallAngle: 0.55,
};

/**
 * The rider as a centre of mass about a metre above the board, joined to it by spring legs.
 *
 * Sideways it is an inverted pendulum standing on the edge: it is in balance when it sits on the
 * line of the snow's push on the board (centripetal + edge hold sideways, weight straight up), so
 * tan(lean) = F_toe / F_n. The hips place the lean; a mismatch within the angulation budget is
 * simply held (less of it when leaned in too far than when the turn is standing the body up),
 * beyond it the rider tips, and past `fallAngle` goes down.
 * Along the board the hips shift the weight toward nose or tail (`fore`).
 * Vertically the legs are a spring-damper: terrain pushes the board up into them, crouching and
 * extending moves the mass, and the leg force is the load on the board (`load`, 1 = body weight).
 *
 * Frame: x = toe side, y = board normal, z = nose. Allocation-free.
 */
export class RiderBody {
  /** Lean of the centre of mass from the board normal, rad; + = toward the toe side. */
  lean = 0;
  leanRate = 0;
  /** How far the rider has been thrown off balance, rad; + = toppling toward the toe side. */
  tip = 0;
  tipRate = 0;
  /** Weight shift along the board, metres; + = toward the nose. */
  fore = 0;
  /** Centre-of-mass height above the board along the legs, metres, and its rate. */
  height: number;
  heightRate = 0;
  /** Leg force on the board in body weights (0 = unweighted / airborne, 1 = standing). */
  load = 1;
  /** Speed the rider is extending (+) or pulling up (-) their legs, m/s (from the input, smoothed). */
  legSpeed = 0;
  /** Sideways imbalance on the last grounded step, in g; + = pulling the body toward the toe side. */
  imbalance = 0;
  /** Centre of mass relative to the board centre in the board frame (x toe, y normal, z nose), metres. */
  readonly com = new Vector3(0, 1, 0);
  private prevRest: number;

  constructor(readonly cfg: BodyConfig = DEFAULT_BODY) {
    this.height = cfg.comHeight;
    this.prevRest = cfg.comHeight;
  }

  reset(): void {
    this.lean = this.leanRate = this.tip = this.tipRate = this.fore = 0;
    this.height = this.prevRest = this.cfg.comHeight;
    this.heightRate = this.legSpeed = this.imbalance = 0;
    this.load = 1;
    this.com.set(0, this.height, 0);
  }

  /** 0..1 how close the rider is to falling over sideways. */
  get tipping(): number {
    return Math.min(1, Math.abs(this.tip) / this.cfg.fallAngle);
  }

  /**
   * Advance one step.
   * @param grounded board on the snow (false in the air and on rails: no edge forces, no load)
   * @param fToe sideways force from the snow on the board along the toe axis, per unit mass (m/s^2)
   * @param fN normal force from the snow per unit mass at rest load (m/s^2)
   * @param normalAccel acceleration of the board along the surface normal from terrain shape (m/s^2, + = pushed up)
   * @returns true when the rider has tipped past the fall angle
   */
  update(input: RiderInputState, dt: number, grounded: boolean, fToe: number, fN: number, normalAccel: number, g: number): boolean {
    const c = this.cfg;
    const assist = clamp(input.assist ?? 0, 0, 1);

    // Sideways: the hips place the centre of mass; with assist the body finds the balanced lean itself.
    let want = clamp(input.edge, -1, 1) * c.maxLean;
    if (!grounded) want *= 1 - 0.6 * assist; // assisted: the body stays over the board in the air
    else if (assist > 0) want += (clamp(Math.atan2(fToe, Math.max(fN, 1e-3)), -c.maxLean, c.maxLean) - want) * assist;
    const w = c.leanRate;
    this.leanRate += (w * w * (want - this.lean) - 2 * w * this.leanRate) * dt;
    this.lean += this.leanRate * dt;

    let excess = 0;
    if (grounded) {
      const u = fN * Math.sin(this.lean) - fToe * Math.cos(this.lean);
      this.imbalance = u / g;
      // u along the lean = falling further in (over-leaned); against it = being stood up by the turn.
      const over = u * this.lean > 0 && Math.abs(this.lean) > 0.05;
      // Bent knees give the hips room to work: a low stance takes more imbalance than standing tall.
      const budget = (over ? c.angulation : c.resist) * g * (1 + assist) * (1 + 0.4 * clamp(input.compression, 0, 1));
      excess = u - clamp(u, -budget, budget);
    } else this.imbalance = 0;
    this.tipRate += (excess / c.comHeight - c.recoverStiffness * this.tip - c.recoverDamping * this.tipRate) * dt;
    this.tip += this.tipRate * dt;

    // Along the board.
    this.fore += (clamp(input.foreAft, -1, 1) * c.foreRange - this.fore) * Math.min(1, dt * c.foreRate);

    // Legs.
    const rest = c.comHeight - c.legTravel * clamp(input.compression, 0, 1);
    this.legSpeed += ((rest - this.prevRest) / dt - this.legSpeed) * Math.min(1, dt * 20);
    this.prevRest = rest;
    const spring = c.legStiffness * (rest - this.height) - c.legDamping * this.heightRate;
    this.heightRate += (spring - (grounded ? clamp(normalAccel, -40, 40) : 0)) * dt;
    this.height += this.heightRate * dt;
    const lo = c.comHeight - c.legTravel - 0.1, hi = c.comHeight + 0.05;
    if (this.height < lo) { this.height = lo; this.heightRate = Math.max(0, this.heightRate); }
    else if (this.height > hi) { this.height = hi; this.heightRate = Math.min(0, this.heightRate); }
    this.load = grounded ? clamp(1 + spring / g, 0, 3) : 0;

    const a = this.lean + this.tip;
    this.com.set(this.height * Math.sin(a), this.height * Math.cos(a), this.fore);
    return grounded && Math.abs(this.tip) > c.fallAngle;
  }

  /** Touchdown: the impact drives the mass down into the legs, and a leaned body gets thrown sideways. */
  land(impact: number, assist = 0): void {
    this.heightRate -= impact * 0.6;
    this.tipRate += (impact * Math.sin(this.lean) * 0.35 * (1 - 0.7 * clamp(assist, 0, 1))) / this.cfg.comHeight;
  }
}
