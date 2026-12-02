/** Seeded, deterministic PRNG (mulberry32). Use this everywhere instead of Math.random. */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = seed >>> 0; }
  /** Uniform in [0, 1). */
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(min: number, max: number): number { return min + (max - min) * this.next(); }
  /** Derive an independent stream (e.g. per subsystem / per chunk). */
  fork(salt: number): Rng { return new Rng(hash2(this.s, salt)); }
}

/** Stateless integer hash for lattice noise (deterministic, allocation-free). */
export function hash2(a: number, b: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Smooth 2D value noise in roughly [-1, 1]. */
export function valueNoise2(seed: number, x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const c = (i: number, j: number) => (hash2(seed ^ hash2(i, j), 0x9e3779b9) / 4294967296) * 2 - 1;
  const a = c(xi, yi), b = c(xi + 1, yi), d = c(xi, yi + 1), e = c(xi + 1, yi + 1);
  return a + (b - a) * u + (d - a) * v + (a - b - d + e) * u * v;
}
