import { type Cave, cave, type Lane, through } from './Cave';

/**
 * Ice tunnels that wind (?winds=1): one way in, one way out, and nobody sees from the one to the other. Meltwater
 * cuts its way through a glacier in bends that swing regularly from side to side and lean over into the ice on their outside
 * (Austre Brøggerbreen in Svalbard: 122 m of it bend 2.7 times as long as the straight way). Ridden at 25 m/s
 * the bends have to be far wider than those; what is kept is that they follow each other without a straight between, that
 * the floor dips and rises, and that the ice opens into a room once on the way.
 *
 * They run under all that is built on the snow. Their mouths needed open ground: found by trying every place down to
 * 6 km (s, l, length and way round), on the game's own mountain.
 */
interface Site {
  sa: number; l: number; len: number;
  /** Which way the first bend goes. */
  turn: 1 | -1;
  /** How far its bends swing, if not SWING, m. */
  wide?: number;
  /** The lowest snow over it, m over the run, every 20 m down its line. */
  snow: readonly number[];
}

/** So far a bend swings off the line, m, and about so long is one, m. The first begins, and the last ends, this far from the mouths. */
const SWING = 25, BEND = 135, STRAIGHT = 52;
/** Half-width and height of the tube, m; the room's; how far that reaches up and down from its middle. */
const W = 7, H = 8.5, ROOM_W = 15, ROOM_H = 15, ROOM_HALF = 48;
/** The floor lies so deep under the snow, and dips so far, about this often, m. */
const DEEP = 20, DIP = 2.2, DIP_LONG = 94;
/** And never less deep than this, all told, m. */
const ROOFED = 15;

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** How far a bend is off the line, u metres in, m. */
export function swing(site: { len: number; turn: number; wide?: number }, u: number): number {
  const long = site.len - 2 * STRAIGHT, n = Math.round(long / BEND);
  return u <= STRAIGHT || u >= site.len - STRAIGHT ? 0 : site.turn * (site.wide ?? SWING) * Math.sin((Math.PI * n * (u - STRAIGHT)) / long) * smooth((u - STRAIGHT) / 50) * smooth((site.len - STRAIGHT - u) / 50);
}

export function winder(site: Site): Cave {
  const { sa, l, len, snow } = site, every = (at: (u: number) => number): Float64Array => Float64Array.from({ length: len + 1 }, (_, u) => at(u));
  const over = through(len, 13, ...snow.map((y, i) => [Math.min(len, i * 20), y] as const));
  // The floor runs on evenly where the snow over it does not: as smooth as it can lie with that much snow over it everywhere.
  const even = through(len, 34, ...snow.map((y, i) => [Math.min(len, i * 20), y] as const));
  let low = 0;
  for (let u = 70; u < len - 90; u++) low = Math.max(low, even[u]! - over[u]! - (DEEP - ROOFED));
  const inside = (u: number): number => smooth((u - 4) / 90) * smooth((len - 4 - u) / 120);
  const dips = Math.round((len - 180) / DIP_LONG);
  const way: Lane = {
    from: 0, to: len, c: every((u) => swing(site, u)),
    f: every((u) => over[u]! + (even[u]! - low - DEEP - over[u]!) * inside(u) - (u < 90 || u > len - 90 ? 0 : DIP * (0.5 - 0.5 * Math.cos((2 * Math.PI * dips * (u - 90)) / (len - 180))))),
    w: through(len, 8, [0, 13], [26, 12], [66, W], [len, W]),
    ht: through(len, 8, [0, 12], [40, 11], [70, H], [len, H]),
  };
  const mid = Math.round(len * 0.52), a = mid - ROOM_HALF, b = mid + ROOM_HALF;
  const room: Lane = {
    from: a, to: b, c: way.c, f: way.f,
    w: through(len, 8, [0, W], [a, W], [mid - 14, ROOM_W], [mid + 14, ROOM_W], [b, W], [len, W]),
    ht: through(len, 8, [0, H], [a, H], [mid - 14, ROOM_H], [mid + 14, ROOM_H], [b, H], [len, H]),
  };
  return cave({
    sa, l, len, left: -SWING - W - 14, right: SWING + W + 14, ways: [{ name: 'calm', lane: way }],
    room: { lane: room, lanes: [way], part: [mid + 10, b - 6] }, flat: 5, clearing: [80, 90], soft: [mid - 30, mid + 30], roofed: [72, len - 62],
  });
}

const SITES: readonly Site[] = [
  // Sunset
  { sa: 2104, l: -294, len: 540, turn: 1, snow: [10.7, 9.3, 8.4, 5.9, 2, -1.7, -7.4, -9.5, -10.6, -7.9, -7.9, -9.1, -12, -12.7, -15.1, -18.1, -19.4, -19.6, -20.5, -19.7, -18.6, -18.5, -14, -10.4, -6.1, -5.9, -8.4, -10.6] },
  // Canyon
  { sa: 1036, l: 79898, len: 390, turn: 1, snow: [-10, -8.8, -5.1, -0.2, 2.4, 5.8, 6.7, 8.2, 9.7, 10.3, 6.9, 8.2, 7.8, 6.1, 9.4, 16.2, 18.8, 21.3, 22.8, 22.2] },
  // Forest
  { sa: 924, l: 119898, len: 520, turn: 1, wide: 15, snow: [-17, -16.2, -17.5, -18.9, -22.5, -25.4, -24, -21.4, -15.4, -9.7, -6.6, -7, -8.9, -10.5, -5.7, -5, -0.7, 1.9, 2.4, 2.2, 4.2, 4, 3.8, 1.9, 1.8, 0.6, -1.7] },
];
/** (the glacier has the Heart, whose ways wind too) */
export const WINDERS: readonly Cave[] = SITES.map(winder);
