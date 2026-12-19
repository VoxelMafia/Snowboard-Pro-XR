/**
 * What the hands feel, one law for the pad, the headset controllers and the phone.
 * Nothing on a landing, a take-off or a stumble. Only what tells the rider something:
 * the edge gripping (a fine grain), every half turn of a spin (a tiny tick),
 * danger close by (a deep, soft rumble) and a real fall (the one hard hit).
 */
export const FEEL = {
  /** Grain at full grip: pad's light motor, headset controller. */
  grainPad: 0.16, grainVr: 0.3,
  /** The spin tick: strength and length. */
  tick: 0.3, tickMs: 30,
  /** Deep warning rumble at strength 0 and what full strength adds. */
  warnBase: 0.1, warnSpan: 0.3,
  /** The fall: light motor, heavy motor, seconds. */
  hitWeak: 0.5, hitStrong: 0.85, hitTime: 0.25,
} as const;

const DEG = Math.PI / 180;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 0..1 how hard the edge grips: grows with the edge angle and the speed, nothing riding flat or slow,
 * and fades as the board breaks into a skid (grip lost is felt as the grain going away).
 * edge: -1..1. speed: m/s. slip: skid angle, rad.
 */
export function gripGrain(edge: number, speed: number, slip: number): number {
  const e = clamp01((Math.abs(edge) - 0.2) / 0.8);
  if (e === 0) return 0;
  const moving = clamp01((speed - 3) / 13);
  const held = 1 - clamp01((slip - 12 * DEG) / (15 * DEG));
  return moving * e * Math.sqrt(e) * held;
}

/** Deep rumble strength for a warning of strength 0..1. */
export function warnLevel(strength: number): number {
  return FEEL.warnBase + FEEL.warnSpan * clamp01(strength);
}

/** Counts the half turns of a spin in the air. */
export class SpinTicks {
  private done = 0;

  /** True on the frame another 180 degrees is complete. spinAngle: rad turned since take-off. */
  step(airborne: boolean, spinAngle: number): boolean {
    if (!airborne) { this.done = 0; return false; }
    const halves = Math.floor((Math.abs(spinAngle) + 0.03) / Math.PI);
    if (halves > this.done) { this.done = halves; return true; }
    if (halves < this.done) this.done = halves;
    return false;
  }
}
