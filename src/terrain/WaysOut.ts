import { WAYS } from './waysOutData';

/** Half the width of the bed, metres, how steep its sides stand (metres up per metre out) and how round they begin. */
export const BED = 8, SIDE = 2.2, ROUND = 9;
/** The edge of a cut is rounded over this many metres of height. */
const EDGE = 6;
/** No side of a cut reaches further out than this, metres. */
const REACH = 160;
const CELL = 64;
/** The mountain the ways were worked out on; on any other the hollows stay. */
export const WAYS_SEED = 1337;

/**
 * Hollows too shallow for the tool (it takes them from 7 m on) that held riders all the same, found by the test
 * loop and opened after the course was laid out: walls give way to them, hits, rails and trees stay where they are.
 */
export const SHALLOW: readonly (readonly number[])[] = [
  [2, 4698, 1217, -2413.4, 4722, 1205, -2416.8, 4746, 1203, -2420.2, 4774, 1205, -2425],
];

/**
 * Ways out of closed hollows. On the three new sides the gullies run into the great ribs here and there:
 * the snow rose on every side of a rider who came down there, and the ride was over. Water would fill such
 * a hollow up to its lowest rim and run on from there; it is let out that way: a bed from the bottom of the
 * hollow through the rim to where the mountain lies lower again, falling evenly all along.
 * Worked out once by tools/mountain/ways-out.ts (Barnes' Priority-Flood finds hollows and rims, and the way
 * goes round jumps and rails where it can).
 */
export class WaysOut {
  /** Per piece: from (s, u, height) to (s, u, height). */
  private readonly pieces: Float64Array;
  /** How many of them the course was laid out with (the shallow ones came later). */
  private readonly laid: number;
  /** Which pieces reach into a cell. */
  private readonly cells = new Map<number, Int32Array>();

  /** The ways of one side. u is metres right of the side's middle. */
  constructor(face: number) {
    const all: number[] = [], near = new Map<number, number[]>();
    let laid = 0;
    for (const way of [...WAYS, ...SHALLOW]) {
      if (way[0] !== face) continue;
      for (let i = 1; i + 5 < way.length; i += 3) {
        const n = all.length / 6, a = way.slice(i, i + 6) as [number, number, number, number, number, number];
        all.push(...a);
        const s0 = Math.floor((Math.min(a[0], a[3]) - REACH) / CELL), s1 = Math.floor((Math.max(a[0], a[3]) + REACH) / CELL);
        const u0 = Math.floor((Math.min(a[1], a[4]) - REACH) / CELL), u1 = Math.floor((Math.max(a[1], a[4]) + REACH) / CELL);
        for (let x = s0; x <= s1; x++) for (let y = u0; y <= u1; y++) {
          const key = x * 4096 + y + 2048, list = near.get(key);
          if (list) list.push(n); else near.set(key, [n]);
        }
        if (WAYS.includes(way)) laid = n + 1;
      }
    }
    this.laid = laid;
    this.pieces = Float64Array.from(all);
    for (const [key, list] of near) this.cells.set(key, Int32Array.from(list));
  }

  /** Height the snow is cut down to at (s, u), Infinity where no way is near. */
  floor(s: number, u: number): number {
    const list = this.cells.get(Math.floor(s / CELL) * 4096 + Math.floor(u / CELL) + 2048);
    if (!list) return Infinity;
    const p = this.pieces;
    let low = Infinity;
    for (let i = 0; i < list.length; i++) {
      const k = list[i]! * 6, ds = p[k + 3]! - p[k]!, du = p[k + 4]! - p[k + 1]!, as = s - p[k]!, au = u - p[k + 1]!;
      const t = Math.max(0, Math.min(1, (as * ds + au * du) / (ds * ds + du * du + 1e-9))), x = as - ds * t, y = au - du * t;
      const e = Math.sqrt(x * x + y * y) - BED, z = p[k + 2]! + (p[k + 5]! - p[k + 2]!) * t + (e > 0 ? SIDE * (Math.sqrt(e * e + ROUND * ROUND) - ROUND) : 0);
      if (z < low) low = z;
    }
    return low;
  }

  /** How far (s, u) is from the middle of the nearest way, metres (Infinity where none is near). `laying`: of those the course was laid out with. */
  off(s: number, u: number, laying: boolean): number {
    const list = this.cells.get(Math.floor(s / CELL) * 4096 + Math.floor(u / CELL) + 2048), p = this.pieces;
    let near = Infinity;
    if (list) for (let i = 0; i < list.length; i++) {
      if (laying && list[i]! >= this.laid) continue;
      const k = list[i]! * 6, ds = p[k + 3]! - p[k]!, du = p[k + 4]! - p[k + 1]!, as = s - p[k]!, au = u - p[k + 1]!;
      const t = Math.max(0, Math.min(1, (as * ds + au * du) / (ds * ds + du * du + 1e-9)));
      near = Math.min(near, Math.hypot(as - ds * t, au - du * t));
    }
    return near;
  }
}

/** The lower of the two, with the edge between them rounded. */
export function cutTo(h: number, floor: number): number {
  const d = floor - h;
  if (d >= EDGE) return h;
  if (d <= -EDGE) return floor;
  return Math.min(h, floor) - ((EDGE - Math.abs(d)) ** 2) / (4 * EDGE);
}
