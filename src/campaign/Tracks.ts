import { columnAt } from './Region';
import { HEAD, SECTION, TAIL, TrackBuilder, type Track, type TrackDef } from './TrackBuilder';
import { RACES } from './tracks/Races';
import { SLOPESTYLE } from './tracks/Slopestyle';

/** The levels in riding order (a track's `level` counts from 1). */
export const LEVELS: readonly string[] = ['Slopestyle', 'Big Air', 'Halfpipe', 'Rails and tubes', 'Bobsled tunnels', 'Races', 'Freeride finals'];

/** Every track, in riding order. */
export const TRACKS: readonly TrackDef[] = [...SLOPESTYLE, ...RACES];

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
/** The tracks of each column, laid out when the first question about it comes. */
const columns = new Map<number, readonly Track[]>();
/** The track that has the section of the mountain (s, l) lies in, null where it is the endless mountain's. */
export function trackOn(s: number, l: number): Track | null {
  const col = columnAt(l);
  if (col === 0) return null;
  let list = columns.get(col);
  if (!list) columns.set(col, (list = TRACKS.flatMap((d, n) => (d.col === col ? [trackNo(n)!] : []))));
  const s0 = Math.floor(s / SECTION) * SECTION;
  for (let i = 0; i < list.length; i++) {
    const t = list[i]!;
    if (s0 < t.finish + TAIL && s0 + SECTION > t.start - HEAD) return t;
  }
  return null;
}
export function trackIndex(id: string | null): number { return TRACKS.findIndex((t) => t.id === id); }
