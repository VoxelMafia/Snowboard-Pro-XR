/**
 * Where the campaign lies: on the sides of the giant mountain that today's free ride does not face
 * (MountainShape: faces 1 to 3; face 0 keeps every hit it ever had). A track is reached by standing
 * the rider there, like any restart, or through the air: no reload, and friends, ghosts and the
 * mountain threads just carry on. Where a track lies is data (TrackDef.face, off, at): moving one is
 * changing three numbers. The addresses are the same whether the mountain has four faces or is still
 * the one slope without an end.
 */
import { FACE_0_L, FACE_STRIP, FACES } from '../terrain/MountainShape';
import { SlopeSpline } from '../terrain/SlopeSpline';

/** A track has the mountain to itself this far to either side of its middle, metres (to the edge of a band). */
export const REACH = 300;
/** Seed of all that is the same for everybody on a track, whatever mountain the room is on. */
export const TRACK_SEED = 0x7ac3;

/** The lateral of a line `off` metres right of the middle of a face (off: a multiple of 200, the middle of a band). */
export function faceLine(face: number, off: number): number { return FACE_0_L + face * FACE_STRIP + off; }

/** The face lateral l lies on. */
export function faceOf(l: number): number {
  return Math.min(FACES - 1, Math.max(0, Math.round((l - FACE_0_L) / FACE_STRIP)));
}

let run: SlopeSpline | null = null;
/** The run every track is measured on (SlopeSpline is the same mountain pitch for every seed, and every face falls alike). */
export function trackSpline(): SlopeSpline { return (run ??= new SlopeSpline({ seed: 0 })); }
