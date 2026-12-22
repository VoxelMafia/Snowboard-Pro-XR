/**
 * Where the campaign lies: on the flanks of the one mountain, to both sides of the free ride. The
 * flanks are cut into columns five faces (1000 m) wide, and in a column tracks lie one below the
 * other. A track is reached by standing the rider there, like any restart, or through the air: no
 * reload, and friends, ghosts and the mountain threads just carry on. Where a track lies is data
 * (TrackDef.col, TrackDef.at): moving one is changing two numbers.
 */
import { SlopeSpline } from '../terrain/SlopeSpline';

/** The flanks begin this far out, metres (the edge of a face). Between and beside the tracks they are the endless mountain like everywhere. */
const REGION_L = 1100;
/** The first column's middle, and how far apart they lie. */
const FIRST = 1600, COLUMN = 1000;
/** Seed of all that is the same for everybody on a track, whatever mountain the room is on. */
export const TRACK_SEED = 0x7ac3;

/** Middle of a column: 1, 2, 3.. to the rider's right of the free ride, -1, -2, -3.. to the left. */
export function columnCentre(col: number): number { return Math.sign(col) * (FIRST + COLUMN * (Math.abs(col) - 1)); }

/** The column lateral l lies in, 0 on the free ride. */
export function columnAt(l: number): number {
  const a = Math.abs(l);
  return a <= REGION_L ? 0 : Math.sign(l) * (1 + Math.max(0, Math.round((a - FIRST) / COLUMN)));
}

let run: SlopeSpline | null = null;
/** The run every track is measured on (SlopeSpline is the same mountain pitch for every seed). */
export function trackSpline(): SlopeSpline { return (run ??= new SlopeSpline({ seed: 0 })); }
