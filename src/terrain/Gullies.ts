import { hash2 } from '../core/Rng';

/**
 * What water, ice and avalanches cut out of a mountainside: gullies running down the slope, the sharp
 * ridges left standing between them, and smaller ones branching off those. No erosion is simulated:
 * waves are laid along the slope there already is, each finer set along the slope the coarser ones
 * made, so they turn, split and join as real ones do (the idea is Clay John's and Rune Skovbo
 * Johansen's erosion filter; written from the description).
 *
 * Only what lies at a point decides about it, so every thread and every player gets the same mountain.
 */

/** Distance between two ridges in every set, metres, and how high they stand over their gullies' middle. */
const SETS = [[1250, 104], [540, 38], [250, 14], [120, 4.5]] as const;
/** Cells the waves are laid in, against the distance of the ridges: about how far one runs before it splits. */
const CELL = 1.25;

/** The sixteen middles of the waves round the last point of every set: a reader walks, so they are mostly the same again. */
const near = SETS.map(() => ({ seed: NaN, ix: NaN, iy: NaN, off: new Float64Array(32) }));
function middles(seed: number, o: number, ix: number, iy: number): Float64Array {
  const c = near[o]!;
  if (c.ix === ix && c.iy === iy && c.seed === seed) return c.off;
  c.seed = seed; c.ix = ix; c.iy = iy;
  for (let i = -1, k = 0; i <= 2; i++) for (let j = -1; j <= 2; j++) {
    const r = hash2(seed + 911 + o * 13, (ix + i) * 73856093 ^ (iy + j) * 19349663);
    c.off[k++] = ((r & 1023) / 1023 - 0.5) * 0.9; c.off[k++] = (((r >>> 10) & 1023) / 1023 - 0.5) * 0.9;
  }
  return c.off;
}

/**
 * The gullies at (s, l) on a slope rising (gs, gl) metres per metre. out[0] = metres to add,
 * out[1] = where it is between a gully's bed (-1) and the ridge over it (1).
 */
export function gullies(seed: number, s: number, l: number, gs: number, gl: number, out: Float64Array): Float64Array {
  let h = 0, high = 0, weight = 0;
  // (on the flat nothing runs anywhere: no gullies there)
  const t = Math.min(1, Math.hypot(gs, gl) / 0.45), steep = 1 - (1 - t) * (1 - t);
  for (let o = 0; o < SETS.length; o++) {
    const [apart, tall] = SETS[o]!, g = Math.hypot(gs, gl) + 1e-9, as = -gl / g, al = gs / g; // (square to the slope)
    const size = apart * CELL, x = s / size, y = l / size, ix = Math.floor(x), iy = Math.floor(y);
    const off = middles(seed, o, ix, iy);
    let c = 0, n = 0, w = 0, m = 0;
    for (let i = -1; i <= 2; i++) for (let j = -1; j <= 2; j++) {
      const dx = x - (ix + i) - off[m++]!, dy = y - (iy + j) - off[m++]!;
      const k = Math.exp(-2.2 * (dx * dx + dy * dy)), a = 2 * Math.PI * CELL * (dx * as + dy * al);
      c += k * Math.cos(a); n += k * Math.sin(a); w += k;
    }
    c /= w; n /= w;
    const len = Math.hypot(c, n), up = Math.min(2, 1 / (len + 1e-9));
    c *= up; n *= up;
    // Sharp on top, round in the bed.
    const v = 1 - 2 * Math.sqrt(Math.max(0, (1 - c) / 2) + 0.004);
    h += tall * steep * v;
    const e = -((2 * Math.PI * tall) / apart) * steep * Math.max(-1, Math.min(1, n * 1.3)) * 0.8;
    gs += e * as; gl += e * al;
    const q = 0.5 ** o;
    high += q * v; weight += q;
  }
  out[0] = h; out[1] = high / weight;
  return out;
}

/** Metres between the points the gullies are worked out at, and points in a block's side. */
const STEP = 16, SIDE = 16;

/** The gullies of one mountain, worked out on a lattice and read smoothly in between (they are far too dear for every point of the snow). */
export class GullyField {
  private readonly blocks = new Map<number, Float32Array>();
  private readonly g = new Float64Array(2);
  private lastKey = NaN;
  private last: Float32Array | null = null;

  /** base: the height of the slope they are cut into. */
  constructor(private readonly seed: number, private readonly base: (s: number, l: number) => number) {}

  /** Asked for points far apart (the menu's map): each worked out by itself, instead of 256 of the lattice round it. */
  sparse = false;

  /** out[0] = metres to add at (s, l), out[1] = gully (-1) to ridge (1). */
  at(s: number, l: number, out: Float64Array): Float64Array {
    if (this.sparse) return this.cut(s, l, out);
    const x = s / STEP, y = l / STEP, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    let h = 0, r = 0;
    for (let i = 0; i < 4; i++) {
      const wx = spline(i, fx);
      for (let j = 0; j < 4; j++) {
        const w = wx * spline(j, fy), a = ix + i - 1, b = iy + j - 1, bx = Math.floor(a / SIDE), by = Math.floor(b / SIDE);
        const d = this.block(bx, by), k = ((a - bx * SIDE) * SIDE + b - by * SIDE) * 2;
        h += w * d[k]!; r += w * d[k + 1]!;
      }
    }
    out[0] = h; out[1] = r;
    return out;
  }

  private cut(s: number, l: number, out: Float64Array): Float64Array {
    const D = 30;
    return gullies(this.seed, s, l, (this.base(s + D, l) - this.base(s - D, l)) / (2 * D), (this.base(s, l + D) - this.base(s, l - D)) / (2 * D), out);
  }

  private block(bx: number, by: number): Float32Array {
    const key = bx * 65536 + by + 32768;
    if (key === this.lastKey) return this.last!;
    let d = this.blocks.get(key);
    if (!d) {
      if (this.blocks.size > 3000) this.blocks.delete(this.blocks.keys().next().value!);
      d = new Float32Array(SIDE * SIDE * 2);
      for (let i = 0; i < SIDE; i++) for (let j = 0; j < SIDE; j++) {
        const s = (bx * SIDE + i) * STEP, l = (by * SIDE + j) * STEP, k = (i * SIDE + j) * 2;
        this.cut(s, l, this.g);
        d[k] = this.g[0]!; d[k + 1] = this.g[1]!;
      }
      this.blocks.set(key, d);
    }
    this.lastKey = key; this.last = d;
    return d;
  }
}

/** Weight of the i-th of four lattice points round t (cubic B-spline). */
function spline(i: number, t: number): number {
  const u = 1 - t;
  return i === 0 ? (u * u * u) / 6 : i === 3 ? (t * t * t) / 6 : i === 1 ? (4 - 6 * t * t + 3 * t * t * t) / 6 : (4 - 6 * u * u + 3 * u * u * u) / 6;
}

