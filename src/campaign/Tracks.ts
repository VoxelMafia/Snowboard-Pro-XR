import { faceLine, faceOf, REACH } from './Region';
import { HEAD, SECTION, TAIL, TrackBuilder, type Track, type TrackDef } from './TrackBuilder';
import { BIG_AIR } from './tracks/BigAir';
import { FINALS } from './tracks/Finals';
import { HALFPIPE } from './tracks/Halfpipe';
import { RACES } from './tracks/Races';
import { RAILS } from './tracks/Rails';
import { SLOPESTYLE } from './tracks/Slopestyle';
import { TUNNELS } from './tracks/Tunnels';

/** The levels in riding order (a track's `level` counts from 1). */
export const LEVELS: readonly string[] = ['Slopestyle', 'Big Air', 'Halfpipe', 'Rails and tubes', 'Bobsled tunnels', 'Races', 'Freeride finals'];

/** Every track, in riding order. */
export const TRACKS: readonly TrackDef[] = [...SLOPESTYLE, ...BIG_AIR, ...HALFPIPE, ...RAILS, ...TUNNELS, ...RACES, ...FINALS];

const built = new Map<number, Track | null>();
/** Track n, laid out the first time it is asked for; null where there is none. */
export function trackNo(n: number): Track | null {
  let t = built.get(n);
  if (t === undefined) {
    const def = TRACKS[n];
    if (def) {
      const b = new TrackBuilder(def, n);
      def.build(b);
      t = b.done();
    } else t = null;
    built.set(n, t);
  }
  return t;
}
/** The tracks of each face by the line they lie on, from the top down. */
const lines: { l: number; at: number; n: number }[][] = [];
TRACKS.forEach((d, n) => (lines[d.face] ??= []).push({ l: faceLine(d.face, d.off), at: d.at, n }));
for (const of of lines) of?.sort((a, b) => a.l - b.l || a.at - b.at);
/** The track that has the section of the mountain (s, l) lies in, null where it is the endless mountain's. */
export function trackOn(s: number, l: number): Track | null {
  const of = lines[faceOf(l)];
  if (!of) return null;
  const s0 = Math.floor(s / SECTION) * SECTION;
  // (the last one on this line that starts above here: only that one can reach so far, so only that one is laid out.
  // All of a face's at once stopped a ride for 0.15 seconds when it first came near them)
  let n = -1;
  for (let i = 0; i < of.length; i++) { const d = of[i]!; if (Math.abs(l - d.l) <= REACH && s0 + SECTION > d.at - HEAD) n = d.n; }
  if (n < 0) return null;
  const t = trackNo(n)!;
  return s0 < t.finish + TAIL ? t : null;
}
export function trackIndex(id: string | null): number { return TRACKS.findIndex((t) => t.id === id); }
