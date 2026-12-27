import { hash2 } from '../core/Rng';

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
