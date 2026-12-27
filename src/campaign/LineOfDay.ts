import type { FlagStore } from '../flow/DreamPolicy';
import { hash2 } from '../core/Rng';
import { shown, timed } from './ScoreBook';
import type { Today, TodaySource } from '../menu/TrackMenu';
import type { TrackDef } from './TrackBuilder';
import { LEVELS, trackIndex, TRACKS } from './Tracks';

/**
 * The line of the day: one track that everybody in the world rides for 24 hours. It follows from the date alone, so it
 * needs no server and works offline. A week has one line of every kind, and three weeks go by before one comes back.
 *
 * Days are counted in UTC: the line changes at the same moment everywhere (1:00 in the morning in Berlin, 2:00 in summer).
 */
export const DAY = 86400_000;
export const dayOf = (ms: number): number => Math.floor(ms / DAY);

/**
 * The lines, a row for each kind. Written down here and not read from TRACKS: a track added there must not change what
 * is ridden today. To change them, append a pool that starts on a day that has not come yet.
 */
interface Pool { readonly from: number; readonly kinds: readonly (readonly string[])[] }
const POOLS: readonly Pool[] = [{ from: 0, kinds: [
  ['sunset-triple', 'timber-line', 'twin-lips'],
  ['crevasse', 'the-long-one', 'hip-king'],
  ['glow-pipe', 'double-barrel', 'the-wall'],
  ['gorge-rail', 'ropeway', 'neon-tubes'],
  ['skylight', 'corkscrew', 'three-mouths'],
  ['boardercross', 'canyon-race', 'avalanche-race'],
  ['spine-wall', 'pillow-drop', 'the-last-line'],
] }];
export const LINES: readonly string[] = POOLS.flatMap((p) => p.kinds.flat());

/** The order of the kinds in week w. */
function shuffled(w: number, n: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = hash2(w, 0x51de + i) % (i + 1); [order[i], order[j]] = [order[j]!, order[i]!]; }
  return order;
}

/** The id of the line ridden on a day. */
export function lineOn(day: number): string {
  const { kinds } = POOLS.filter((p) => day >= p.from).at(-1) ?? POOLS[0]!, n = kinds.length, w = Math.floor(day / n), week = shuffled(w, n);
  // (never the same kind two days running, over the end of a week either)
  if (week[0] === shuffled(w - 1, n)[n - 1]) [week[0], week[1]] = [week[1]!, week[0]!];
  const kind = week[day - w * n]!, of = kinds[kind]!;
  return of[(w + kind) % of.length]!;
}

const KEPT = 'sbx.today';

export class LineOfDay implements TodaySource {
  /** Today's finished runs on this device. */
  private kept = { day: -1, value: 0, runs: 0 };

  constructor(private readonly store: FlagStore, private readonly now: () => number = Date.now) {
    try {
      const o = JSON.parse(store.get(KEPT) ?? '{}') as Partial<typeof this.kept>;
      if ([o.day, o.value, o.runs].every((v) => Number.isInteger(v) && v! > 0)) this.kept = { day: o.day!, value: o.value!, runs: o.runs! };
    } catch { /* damaged: a new day */ }
  }

  get day(): number { return dayOf(this.now()); }
  get track(): TrackDef { return TRACKS[trackIndex(lineOn(this.day))]!; }

  today(): Today {
    const { track: t, kept, day } = this, mine = kept.day === day, min = Math.ceil(((day + 1) * DAY - this.now()) / 60000);
    return {
      id: t.id, name: t.name, kind: LEVELS[t.level - 1]!, highlight: t.highlight, left: min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`,
      best: mine ? shown(t, kept.value) : '', runs: mine ? kept.runs : 0,
    };
  }

  /** The address that opens today's line, whatever day it is opened on. */
  address(url: string): string {
    const u = new URL(url);
    u.search = '?today';
    return u.toString();
  }

  /**
   * A track was finished, however it was picked. It counts for the day it was begun on (`seconds` ago). Returns what
   * the result card says about it, '' when it was not the line of the day.
   */
  finished(track: TrackDef, value: number, seconds: number): string {
    const day = dayOf(this.now() - seconds * 1000);
    if (track.id !== lineOn(day) || day < this.kept.day || !(value > 0)) return '';
    const was = this.kept.day === day ? this.kept : null, better = !was || (timed(track) ? value < was.value : value > was.value);
    this.kept = { day, value: better ? value : was!.value, runs: (was?.runs ?? 0) + 1 };
    this.store.set(KEPT, JSON.stringify(this.kept));
    return !was ? 'Line of the day done' : better ? 'Your best today' : `Your best today: ${shown(track, was.value)}`;
  }
}
