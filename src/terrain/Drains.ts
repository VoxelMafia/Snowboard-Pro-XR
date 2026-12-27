/**
 * Where water would run from a place on the snow, and how deep it would stand before it gets away: whoever rides down into
 * a hollow with walls round it comes out only where it would. A small Priority-Flood (Barnes, Lehman, Mulla) round one place.
 */

/** The grid it is worked out on, m, and how many cells of it out to each side: whoever has come so far is away. */
const CELL = 4, REACH = 24, N = 2 * REACH + 1;

export interface Drain {
  /** How far the water rises over the lowest snow it has reached before it runs on, m. */
  depth: number;
  /** The way it takes from there, s and l by turns. */
  way: number[];
}

/** Lets water run from (s, l) over the snow at `height`, not where `solid`. It stops looking once it stands `enough` deep. */
export function drain(s: number, l: number, height: (s: number, l: number) => number, solid: ((s: number, l: number) => boolean) | null, enough = Infinity): Drain {
  const h = new Float64Array(N * N).fill(NaN), from = new Int32Array(N * N).fill(-1), heap: number[] = [], mid = REACH * N + REACH;
  const at = (c: number, along: boolean): number => (along ? s + (Math.floor(c / N) - REACH) * CELL : l + ((c % N) - REACH) * CELL);
  const push = (c: number): void => {
    let i = heap.push(c) - 1;
    while (i > 0) { const up = (i - 1) >> 1; if (h[heap[up]!]! <= h[c]!) break; heap[i] = heap[up]!; i = up; }
    heap[i] = c;
  };
  const pop = (): number => {
    const first = heap[0]!, c = heap.pop()!;
    if (heap.length === 0) return first;
    let i = 0;
    for (;;) {
      let q = 2 * i + 1;
      if (q >= heap.length) break;
      if (q + 1 < heap.length && h[heap[q + 1]!]! < h[heap[q]!]!) q++;
      if (h[heap[q]!]! >= h[c]!) break;
      heap[i] = heap[q]!; i = q;
    }
    heap[i] = c;
    return first;
  };
  h[mid] = height(s, l); from[mid] = mid; push(mid);
  let depth = 0, low = Infinity, last = mid;
  while (heap.length > 0) {
    const c = last = pop(), i = Math.floor(c / N), j = c % N;
    low = Math.min(low, h[c]!); depth = Math.max(depth, h[c]! - low);
    if (i === 0 || j === 0 || i === N - 1 || j === N - 1 || depth > enough) break;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const e = c + a * N + b;
      if (from[e] !== -1) continue;
      from[e] = c;
      if (solid?.(at(e, true), at(e, false))) continue;
      h[e] = height(at(e, true), at(e, false)); push(e);
    }
  }
  // (shut in on all sides)
  if (heap.length === 0 && depth <= enough) depth = Infinity;
  const way: number[] = [];
  for (let c = last; ; c = from[c]!) { way.push(at(c, true), at(c, false)); if (c === mid) break; }
  const n = way.length / 2, out: number[] = [];
  for (let q = n - 1; q >= 0; q--) out.push(way[q * 2]!, way[q * 2 + 1]!);
  return { depth, way: out };
}
