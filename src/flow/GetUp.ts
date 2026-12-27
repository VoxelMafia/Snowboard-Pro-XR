import type { Ground, GroundSample } from '../terrain/Ground';

/** What getting up needs to know about the mountain (FeaturePlacer, SlopeSpline and ChunkGenerator fit). */
export interface GetUpWorld {
  toWorldXZ(s: number, l: number, out: Float64Array): unknown;
  /** (`at`: the height of whoever asks, or left out: whatever stands there counts, however far above or below) */
  obstacleAt(x: number, z: number, radius: number, at?: number): unknown;
  ground: Ground;
}

/** Clear run-out wanted below the rider, metres, and how finely it is looked over. */
const AHEAD = 18, STEP = 1.5;
/** Steepest traverse a rider gets up into, rad off the fall line: flatter ones would leave them standing. */
const MAX_ANGLE = 1.05;
/** A roof is at least this far over the snow under it, metres. */
const ROOF = 1.5;
/** Room over the floor a rider needs to stand up, metres. */
const STANDING = 1.9;
const xz = new Float64Array(2);

/** Is somebody at (s, l), at height y, under a roof (in a tunnel, or in the snow of its walls)? */
export function underRoof(w: GetUpWorld, s: number, l: number, y: number, g: GroundSample): boolean {
  w.toWorldXZ(s, l, xz);
  g.probeY = undefined;
  return y < w.ground.sample(xz[0]!, xz[1]!, g).height - ROOF;
}

/** The floor at (s, l) under the roof over somebody at height y, or NaN where there is none with room to stand up on. */
export function floorUnderRoof(w: GetUpWorld, s: number, l: number, y: number, g: GroundSample): number {
  if (!underRoof(w, s, l, y, g)) return NaN;
  const top = g.height;
  g.probeY = y + 1;
  const floor = w.ground.sample(xz[0]!, xz[1]!, g).height;
  g.probeY = floor + STANDING;
  const clear = w.ground.sample(xz[0]!, xz[1]!, g).height;
  g.probeY = undefined;
  return floor < top - ROOF && Math.abs(clear - floor) < 0.1 ? floor : NaN;
}

/**
 * Metres of open snow from (s, l), heading `angle` off the fall line (+ = right): no tree, rock, water or drop.
 * With `floor` (floorUnderRoof) it goes along the tunnel's floor, up to its wall, and what stands on the roof is in nobody's way.
 */
export function openRun(w: GetUpWorld, s: number, l: number, angle: number, g: GroundSample, floor = NaN): number {
  const down = Math.cos(angle), across = Math.sin(angle);
  const roofed = floor === floor;
  let last = roofed ? floor : -Infinity;
  g.probeY = undefined;
  for (let d = 0; d <= AHEAD; d += STEP) {
    w.toWorldXZ(s + d * down, l + d * across, xz);
    if (w.obstacleAt(xz[0]!, xz[1]!, 1, roofed ? last : undefined)) return d;
    if (roofed) g.probeY = last + 1;
    w.ground.sample(xz[0]!, xz[1]!, g);
    g.probeY = undefined;
    if (g.surface === 'water' || last - g.height > STEP * 2 || (roofed && g.height - last > STEP * 2)) return d;
    last = g.height;
  }
  return AHEAD + STEP;
}

/**
 * Where a fallen rider gets back on the board: where they lie, still going the way they were going
 * (`angle` off the fall line). Only with something in the way do they turn further down the hill, and
 * only then step to the nearest open snow beside it, a few metres at most: the rider must never seem
 * to vanish and turn up elsewhere. Writes (s, l, angle) into `out`.
 *
 * `y`: how high the rider lies. In a tunnel they get up in the tunnel, not on its roof.
 */
export function getUpSpot(w: GetUpWorld, s: number, l: number, angle: number, g: GroundSample, out: Float64Array, y = Infinity): Float64Array {
  const want = Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, angle));
  let best = -1;
  // (lying in the snow of a wall there is no floor right under them, but there is a roof over them)
  const roofed = underRoof(w, s, l, y, g);
  out[0] = s; out[1] = l; out[2] = want;
  for (let i = 0; i <= 10; i++) {
    const side = Math.ceil(i / 2) * 2 * (i % 2 ? 1 : -1);
    const floor = roofed ? floorUnderRoof(w, s, l + side, y, g) : NaN;
    // (nor halfway up the wall)
    if (roofed && !(floor < y + 1 + Math.abs(side) * 0.5)) continue;
    for (let turn = 1; turn >= 0; turn -= 0.5) {
      const open = openRun(w, s, l + side, want * turn, g, floor);
      if (open > best) { best = open; out[0] = s; out[1] = l + side; out[2] = want * turn; }
      if (open > AHEAD) return out;
    }
  }
  return out;
}
