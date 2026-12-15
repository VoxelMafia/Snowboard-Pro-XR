import type { Ground, GroundSample } from '../terrain/Ground';

/** What getting up needs to know about the mountain (FeaturePlacer, SlopeSpline and ChunkGenerator fit). */
export interface GetUpWorld {
  toWorldXZ(s: number, l: number, out: Float64Array): unknown;
  obstacleAt(x: number, z: number, radius: number): unknown;
  ground: Ground;
}

/** Clear run-out wanted below the rider, metres, and how finely it is looked over. */
const AHEAD = 18, STEP = 1.5;
const xz = new Float64Array(2);

/** Metres of open snow straight down the hill from (s, l): no tree, rock, water or drop. */
export function openRun(w: GetUpWorld, s: number, l: number, g: GroundSample): number {
  let last = -Infinity;
  for (let d = 0; d <= AHEAD; d += STEP) {
    w.toWorldXZ(s + d, l, xz);
    if (w.obstacleAt(xz[0]!, xz[1]!, 1)) return d;
    w.ground.sample(xz[0]!, xz[1]!, g);
    if (g.surface === 'water' || last - g.height > STEP * 2) return d;
    last = g.height;
  }
  return AHEAD + STEP;
}

/**
 * Where a fallen rider gets back on the board: where they lie, or the nearest place beside it with
 * open snow below, so getting up never means straight into the next tree. Writes (s, l) into `out`.
 */
export function getUpSpot(w: GetUpWorld, s: number, l: number, g: GroundSample, out: Float64Array): Float64Array {
  let best = -1;
  for (let i = 0; i <= 24; i++) {
    const side = Math.ceil(i / 2) * 2.5 * (i % 2 ? 1 : -1);
    const open = openRun(w, s, l + side, g);
    if (open > best) { best = open; out[0] = s; out[1] = l + side; }
    if (open > AHEAD) break;
  }
  return out;
}
