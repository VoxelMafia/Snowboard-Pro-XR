import { type Cave, read, wide } from './Cave';

/**
 * Where a hall changes hands. Its two open cuts are part of the snow's tiles, welded to them
 * (TunnelMesher); all between them is a mesh of its own (HallMesher). The two share OVERLAP rows, on
 * the same lattice, so neither can end in sight of the other.
 */
const OVERLAP = 2;
/** The cut changes the snow this much further than its vault is wide, m (the soft rim round it). */
const RIM = 6;
/** The dusk of a hall begins this far before its whole roof, m: under the last of the open cut. */
const DUSK = 22;

/** Where cut `end` (0: the way in, 1: the ways out) lies: from and to u, from and to x, into `out`. */
export function cutSpan(c: Cave, end: 0 | 1, out: Float64Array): Float64Array {
  const u0 = end === 0 ? -RIM : c.roofed[1], u1 = end === 0 ? c.roofed[0] : c.len + RIM;
  let x0 = Infinity, x1 = -Infinity;
  for (const { lane } of c.ways) for (let u = Math.max(0, Math.floor(u0) - 4); u <= Math.min(c.len, Math.ceil(u1) + 4); u += 2) {
    if (u < lane.from - 2 || u > lane.to + 2) continue;
    const m = read(lane.c, u), w = wide(c, lane, u) + RIM;
    x0 = Math.min(x0, m - w); x1 = Math.max(x1, m + w);
  }
  out[0] = u0; out[1] = u1; out[2] = x0; out[3] = x1;
  return out;
}

/** The last row of cells the tiles draw of cut `end`, as a whole number of cells down the hill. */
export function cutRows(c: Cave, end: 0 | 1, cell: number): number {
  return end === 0 ? Math.ceil((c.sa + c.roofed[0]) / cell) + OVERLAP : Math.floor((c.sa + c.roofed[1]) / cell) - OVERLAP + 1;
}
/** First and last row of cells of the hall's own mesh. */
export function deepRows(c: Cave, cell: number): readonly [number, number] {
  return [Math.ceil((c.sa + c.roofed[0]) / cell), Math.floor((c.sa + c.roofed[1]) / cell)];
}

/** How far in from its open cuts u lies, m (below 0: out in one of them). */
export function fromCuts(c: Cave, u: number): number { return Math.min(u - c.roofed[0], c.roofed[1] - u) + DUSK; }
