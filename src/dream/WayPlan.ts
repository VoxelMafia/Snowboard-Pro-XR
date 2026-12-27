import type { Spot, Stretch, WayDef } from './Line';

export const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Stretches ease in and out over this much, m. */
const ENDS = 14;

/**
 * A smooth curve through points, read every metre: monotone between them (Fritsch, Carlson), so a way
 * never swings out further than its own points.
 */
export function curve(path: readonly Spot[]): Float32Array {
  const n = path.length, m = new Float64Array(n), d = new Float64Array(n);
  for (let i = 0; i + 1 < n; i++) d[i] = (path[i + 1]![1] - path[i]![1]) / (path[i + 1]![0] - path[i]![0]);
  // (straight on at both ends: it meets the next part there)
  for (let i = 1; i + 1 < n; i++) {
    const a = d[i - 1]!, b = d[i]!, x = path[i]![0] - path[i - 1]![0], y = path[i + 1]![0] - path[i]![0];
    m[i] = a * b <= 0 ? 0 : (3 * (x + y)) / ((2 * y + x) / a + (y + 2 * x) / b);
  }
  const s0 = path[0]![0], out = new Float32Array(Math.round(path[n - 1]![0] - s0) + 1);
  for (let k = 0, i = 0; k < out.length; k++) {
    const s = s0 + k;
    while (i + 2 < n && s > path[i + 1]![0]) i++;
    const a = path[i]!, b = path[i + 1]!, h = b[0] - a[0], t = (s - a[0]) / h, q = t * t, c = q * t;
    out[k] = (2 * c - 3 * q + 1) * a[1] + (c - 2 * q + t) * h * m[i]! + (3 * q - 2 * c) * b[1] + (c - q) * h * m[i + 1]!;
  }
  return out;
}

/** One way, ready to ask: where it runs at every metre. */
export class WayPlan {
  readonly from: number;
  readonly to: number;
  private readonly mid: Float32Array;

  constructor(readonly def: WayDef, /** Its part's place in the line, and its own in that part. */ readonly part: number, readonly index: number) {
    this.from = def.path[0]![0];
    this.to = def.path[def.path.length - 1]![0];
    this.mid = curve(def.path);
  }

  /** Metres right of the side's middle at s (its end's beyond its ends). */
  off(s: number): number {
    const u = Math.max(0, Math.min(this.mid.length - 1.001, s - this.from)), i = Math.floor(u);
    return this.mid[i]! + (this.mid[i + 1]! - this.mid[i]!) * (u - i);
  }

  /** 0..1: is s in one of these stretches? */
  static within(of: readonly Stretch[] | undefined, s: number): number {
    if (!of) return 0;
    let m = 0;
    for (let i = 0; i < of.length; i++) m = Math.max(m, smooth((s - of[i]![0]) / ENDS) * smooth((of[i]![1] - s) / ENDS));
    return m;
  }
}
