import type { Tuning } from './Tuning';

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

/** Full-lean head travel before the rider's own range has been measured, metres. */
export const DEFAULT_RANGE_SEATED = 0.16;
export const DEFAULT_RANGE_STANDING = 0.26;
/** Standing, a full edge is never closer to the centre than this, m. */
export const MIN_RANGE_STANDING = 0.13;
/** Head tilt that counts as a full lean by itself, rad. */
const TILT_FULL = 0.3;

/**
 * Lean drives the edge. Turns the sideways travel of the head and upper body (and a share of the
 * head's tilt) into an edge command, -1 heel .. +1 toe in the room's toe direction:
 *   - measured against the rider's own rest position and their own reach to each side;
 *   - a soft dead zone, so sitting roughly centred holds a straight line without drifting;
 *   - a response that grows with effort: small leans are fine corrections, big leans sharp turns;
 *   - a little anticipation from how fast the lean is moving, so a quick edge change bites at once
 *     instead of after the filter has caught up;
 *   - a very slow re-centre while riding straight, so shifting in the seat never leaves a bias.
 * No allocation; one instance per rider.
 */
export class LeanSteer {
  /** Rest position along the toe axis, metres from the calibrated stance centre. */
  neutral = 0;
  /** Head travel that gives a full edge, per side, metres. 0 = not measured (defaults apply). */
  rangeToe = 0;
  rangeHeel = 0;
  /** Normalised lean before shaping (-1..1 is the rider's measured reach), for diagnostics. */
  raw = 0;
  /** Edge command, -1..1. */
  value = 0;
  private xf = NaN;
  private vf = 0;
  private learnMin = 0;
  private learnMax = 0;
  private learning = false;

  get calibrated(): boolean { return this.rangeToe > 0 && this.rangeHeel > 0; }

  reset(): void {
    this.xf = NaN;
    this.vf = 0;
    this.raw = this.value = 0;
  }

  /** Start measuring how far the rider leans to each side (call observe() every frame). */
  beginRange(): void {
    this.learning = true;
    this.learnMin = this.learnMax = 0;
    this.neutral = 0;
  }

  observe(x: number): void {
    if (!this.learning) return;
    if (x < this.learnMin) this.learnMin = x;
    if (x > this.learnMax) this.learnMax = x;
  }

  /**
   * Finish measuring. A side the rider did not really lean to (under 6 cm) keeps the default; a
   * measured side gives a full edge at 85 % of the reach, so a full carve never needs the last
   * uncomfortable centimetre. Returns true if both sides were measured.
   */
  endRange(seated = true): boolean {
    if (!this.learning) return this.calibrated;
    this.learning = false;
    // Standing, the head is never still (it sways a few centimetres on its own): a full edge is
    // never closer than a real lean, however little the rider moved while it was measured.
    const least = seated ? 0.07 : MIN_RANGE_STANDING;
    const side = (reach: number): number => (reach >= 0.06 ? clamp(reach * 0.85, least, 0.45) : 0);
    this.rangeToe = side(this.learnMax);
    this.rangeHeel = side(-this.learnMin);
    // One side measured: the other is most likely the same body.
    if (this.rangeToe > 0 && this.rangeHeel === 0) this.rangeHeel = this.rangeToe;
    if (this.rangeHeel > 0 && this.rangeToe === 0) this.rangeToe = this.rangeHeel;
    return this.calibrated;
  }

  /** The rider has moved (turned round on the spot, say): where the head is now is the new centre. */
  settle(x: number): void {
    this.neutral = x;
    this.xf = x;
    this.vf = 0;
    this.value = 0;
  }

  /**
   * x: head offset along the toe axis from the stance centre, m. tilt: head/torso roll toward the
   * toes, rad. Returns the edge command.
   */
  update(dt: number, x: number, tilt: number, tune: Tuning, seated: boolean): number {
    if (dt <= 0) return this.value;
    const t = tune.v;
    // One-euro filter: calm when the head is still, wide open as soon as it moves.
    if (Number.isNaN(this.xf)) { this.xf = x; this.vf = 0; }
    const v = (x - this.xf) / dt;
    this.vf += (v - this.vf) * alpha(8, dt);
    const cutoff = t.smooth + 50 * Math.abs(this.vf);
    const prev = this.xf;
    this.xf += (x - this.xf) * alpha(cutoff, dt);
    const speed = (this.xf - prev) / dt;

    const fallback = seated ? DEFAULT_RANGE_SEATED : DEFAULT_RANGE_STANDING;
    const off = this.xf - this.neutral;
    // Sitting, a chair lets the body go further forward (toes) than back (heels).
    const range = (off >= 0 ? this.rangeToe : this.rangeHeel) || (seated && off < 0 ? fallback * 0.65 : fallback);
    const gain = t.sens / range;
    let n = off * gain + (t.tilt * tilt) / TILT_FULL;
    this.raw = clamp(n, -1.5, 1.5);

    // Riding near enough straight: let the rest position follow the rider, slowly.
    // A rider slouched a few centimetres into the chair must still be able to point it straight
    // down the hill, so a small steady lean fades out; a real carve (past half reach) is left alone.
    // Standing free in a room the whole body wanders (a step toward the toes over a run is
    // normal), so there the centre always follows, only slower while a lean is held.
    if (t.recentre > 0 && (!seated || Math.abs(n) < 0.5)) {
      const share = Math.max(seated ? 0 : 0.25, Math.min(1, (0.5 - Math.abs(n)) / 0.3));
      const cap = seated ? 0.12 : 0.35;
      this.neutral = clamp(this.neutral + off * share * Math.min(1, dt / t.recentre), -cap, cap);
    }

    // Anticipation: where the lean will be a moment from now.
    n += clamp(speed * gain * t.lead, -0.35, 0.35);

    const a = Math.abs(n);
    // Soft dead zone: nothing near the centre, the full lean beyond it, no step in between.
    const d = t.dead;
    // Flat inside d, then easing in over the next d (no step), then one to one up to the full lean.
    const past = Math.max(0, a - d);
    const live = Math.min(1, d > 1e-4 ? (past < d ? (past * past) / (2 * d) : past - d / 2) / Math.max(0.2, 1 - 1.5 * d) : a);
    const shaped = live * (1 - t.expo) + live * live * live * t.expo;
    this.value = Math.sign(n) * shaped;
    return this.value;
  }
}

function alpha(cutoffHz: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return dt / (dt + tau);
}
