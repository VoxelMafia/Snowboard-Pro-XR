/**
 * The stop, one law for the pad (LT), the phone (BRAKE) and the headset (look across the slope):
 * the board is thrown across the line of travel in about a third of a second and held there on
 * its uphill edge, the way a rider stops. No long turn up the hill.
 */
const DEG = Math.PI / 180;

/** Board angle across the line of travel in the full stop. Not quite 90: the leading end stays a touch ahead. */
export const STOP_ACROSS = 82 * DEG;

/**
 * The twist (RiderInputState.pivot scale, sign of `err`) that throws the board the last `err`
 * radians to where the stop wants it. Far off it is a hard throw (twice a steering pivot); there,
 * it keeps a light push on, so the physics knows the slide is still meant.
 */
export function stopThrow(err: number): number {
  const p = Math.max(-2, Math.min(2, err / (14 * DEG)));
  return Math.abs(p) < 0.35 ? (err < 0 ? -0.35 : 0.35) : p;
}
