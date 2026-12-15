import type { Ground, GroundSample } from '../terrain/Ground';

/** What getting up needs to know about the mountain (FeaturePlacer, SlopeSpline and ChunkGenerator fit). */
export interface GetUpWorld {
  toWorldXZ(s: number, l: number, out: Float64Array): unknown;
  obstacleAt(x: number, z: number, radius: number): unknown;
  ground: Ground;
}

/** Clear run-out wanted below the rider, metres, and how finely it is looked over. */
const AHEAD = 18, STEP = 1.5;
/** Steepest traverse a rider gets up into, rad off the fall line: flatter ones would leave them standing. */
const MAX_ANGLE = 1.05;
const xz = new Float64Array(2);

/** Metres of open snow from (s, l), heading `angle` off the fall line (+ = right): no tree, rock, water or drop. */
export function openRun(w: GetUpWorld, s: number, l: number, angle: number, g: GroundSample): number {
  const down = Math.cos(angle), across = Math.sin(angle);
  let last = -Infinity;
  for (let d = 0; d <= AHEAD; d += STEP) {
    w.toWorldXZ(s + d * down, l + d * across, xz);
    if (w.obstacleAt(xz[0]!, xz[1]!, 1)) return d;
    w.ground.sample(xz[0]!, xz[1]!, g);
    if (g.surface === 'water' || last - g.height > STEP * 2) return d;
    last = g.height;
  }
  return AHEAD + STEP;
}

/**
 * Where a fallen rider gets back on the board: where they lie, still going the way they were going
 * (`angle` off the fall line). Only with something in the way do they turn further down the hill, and
 * only then step to the nearest open snow beside it, a few metres at most: the rider must never seem
 * to vanish and turn up elsewhere. Writes (s, l, angle) into `out`.
 */
export function getUpSpot(w: GetUpWorld, s: number, l: number, angle: number, g: GroundSample, out: Float64Array): Float64Array {
  const want = Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, angle));
  let best = -1;
  for (let i = 0; i <= 10; i++) {
    const side = Math.ceil(i / 2) * 2 * (i % 2 ? 1 : -1);
    for (let turn = 1; turn >= 0; turn -= 0.5) {
      const open = openRun(w, s, l + side, want * turn, g);
      if (open > best) { best = open; out[0] = s; out[1] = l + side; out[2] = want * turn; }
      if (open > AHEAD) return out;
    }
  }
  return out;
}
