import { FACE_0_L, FACE_STRIP } from '../terrain/MountainShape';
import type { BankDef, BowlDef, LineDef, SnowDef } from './Line';
import { smooth, WayPlan } from './WayPlan';

/** Half a way's width where it says nothing, m, and how far its eased or packed snow fades out to the sides. */
export const HALF = 7, EDGE = 6;
/** An eased way keeps this much of a tilt to the side, m a metre, its middle runs even over this many metres, and its tilt is read this far out. */
const TILT = 0.1, EVEN = 16, ACROSS = 6;
/** A rider this far below the open snow is on the way that runs under, m. */
const UNDER = 3;

/** A bank with its middle line worked out. */
interface Bank { def: BankDef; way: WayPlan }
/** Snow of one stretch, eased: height and tilt of the even snow every metre from `s0`. */
interface Eased { s0: number; s1: number; way: WayPlan; half: number; y: Float32Array; tilt: Float32Array }

/** The mountain's own height at (s, l) as it is without the line, m over the plain slope. */
export type Bare = (s: number, l: number) => number;

/** A line laid out: where its ways run and what they add to the snow. Reading it makes no garbage. */
export class LinePlan {
  readonly centre: number;
  readonly from: number;
  readonly to: number;
  readonly ways: readonly WayPlan[];
  private readonly bowls: readonly BowlDef[];
  private readonly banks: readonly Bank[];
  private eased: Eased[] | null = null;
  /** No snow of the line reaches further from the middle than this, m. */
  private readonly reach: number;

  constructor(readonly def: LineDef) {
    this.centre = FACE_0_L + def.face * FACE_STRIP;
    this.ways = def.parts.flatMap((p, i) => (p.part === 'leg' ? [new WayPlan(p.way, i, 0)] : p.ways.map((w, j) => new WayPlan(w, i, j))));
    this.from = this.ways[0]!.from;
    this.to = this.ways[this.ways.length - 1]!.to;
    const snow = def.parts.flatMap((p): readonly SnowDef[] => p.snow ?? []);
    this.bowls = snow.filter((d) => d.kind === 'bowl');
    this.banks = snow.filter((d) => d.kind === 'bank').map((d) => ({ def: d, way: new WayPlan({ kind: 'calm', path: d.path }, -1, 0) }));
    let r = 0;
    for (const w of this.ways) for (const p of w.def.path) r = Math.max(r, Math.abs(p[1]) + (w.def.half ?? HALF) + EDGE);
    for (const b of this.bowls) r = Math.max(r, Math.abs(b.off) + b.wide / 2);
    for (const b of this.banks) for (const p of b.def.path) r = Math.max(r, Math.abs(p[1]) + b.def.wide);
    this.reach = r + 1;
  }

  /** Can anything of the line lie at (s, l)? */
  near(s: number, l: number): boolean { return s >= this.from - 60 && s <= this.to + 60 && Math.abs(l - this.centre) <= this.reach; }

  /**
   * The way a rider at (s, l) is on, by the nearest middle; null above and below the line. `deep`: how far below the
   * open snow they are, m (where one way runs under another).
   */
  wayAt(s: number, l: number, deep = 0): WayPlan | null {
    const off = l - this.centre;
    let best: WayPlan | null = null, least = Infinity;
    for (let i = 0; i < this.ways.length; i++) {
      const w = this.ways[i]!;
      if (s < w.from || s >= w.to) continue;
      const level = w.def.level, d = Math.abs(off - w.off(s)) + (level !== undefined && (level === 'under') !== deep > UNDER ? 1000 : 0);
      if (d < least) { least = d; best = w; }
    }
    return best;
  }

  /** What the line adds to the snow at (s, l), m, where the mountain's own height is `h`. `bare` is only read the first time. */
  over(s: number, l: number, h: number, bare: Bare): number {
    if (!this.near(s, l)) return 0;
    const off = l - this.centre;
    let add = 0;
    const eased = (this.eased ??= this.even(bare));
    let keep = 1, to = 0;
    for (let i = 0; i < eased.length; i++) {
      const e = eased[i]!;
      if (s <= e.s0 || s >= e.s1) continue;
      const dl = off - e.way.off(s), m = smooth((e.half + EDGE - Math.abs(dl)) / EDGE) * WayPlan.within(e.way.def.ease, s);
      if (m <= 0) continue;
      const u = s - e.s0, k = Math.floor(u), f = u - k, y = e.y[k]! + (e.y[k + 1]! - e.y[k]!) * f + (e.tilt[k]! + (e.tilt[k + 1]! - e.tilt[k]!) * f) * dl;
      // (where two eased ways part, the snow goes over from the one to the other)
      to += (y - h) * m * keep; keep *= 1 - m;
    }
    add += to;
    for (let i = 0; i < this.bowls.length; i++) {
      const b = this.bowls[i]!, r = Math.hypot((2 * (s - b.s)) / b.long, (2 * (off - b.off)) / b.wide);
      if (r < 1) add -= b.deep * smooth(1 - r);
    }
    for (let i = 0; i < this.banks.length; i++) {
      const { def, way } = this.banks[i]!;
      if (s <= way.from || s >= way.to) continue;
      const x = Math.abs(off - way.off(s)) / (def.wide / 2), end = Math.min(12, (way.to - way.from) / 3);
      if (x < 1) add += def.height * smooth(1 - x) * smooth((s - way.from) / end) * smooth((way.to - s) / end);
    }
    return add;
  }

  /** The mountain under it has changed: its eased snow is worked out anew. */
  forget(): void { this.eased = null; }

  /** How firmly the line's snow is packed at (s, l), 0..1. */
  firm(s: number, l: number): number { return this.lying(s, l, 'firm'); }
  /** Do trees keep off (s, l)? */
  cut(s: number, l: number): boolean { return this.lying(s, l, 'cut') > 0; }
  /** Does one of its ways run over (s, l), or within `beside` metres of it? */
  passes(s: number, l: number, beside: number): boolean {
    if (!this.near(s, l)) return false;
    for (let i = 0; i < this.ways.length; i++) {
      const w = this.ways[i]!;
      if (s > w.from - beside && s < w.to + beside && Math.abs(l - this.centre - w.off(s)) < (w.def.half ?? HALF) + beside) return true;
    }
    return false;
  }
  private lying(s: number, l: number, what: 'firm' | 'cut'): number {
    if (!this.near(s, l)) return 0;
    let m = 0;
    for (let i = 0; i < this.ways.length; i++) {
      const w = this.ways[i]!, of = w.def[what];
      if (!of || s <= w.from || s >= w.to) continue;
      const v = smooth(((w.def.half ?? HALF) + EDGE - Math.abs(l - this.centre - w.off(s))) / EDGE);
      if (v > 0) m = Math.max(m, v * WayPlan.within(of, s));
    }
    return m;
  }

  /** Works out the eased stretches from the mountain as it is. */
  private even(bare: Bare): Eased[] {
    const out: Eased[] = [];
    for (const way of this.ways) for (const [a, b] of way.def.ease ?? []) {
      const s0 = Math.floor(a), n = Math.ceil(b) - s0 + 2, raw = new Float64Array(n + 2 * EVEN), lean = new Float64Array(raw.length);
      for (let i = 0; i < raw.length; i++) {
        const s = s0 + i - EVEN, l = this.centre + way.off(s);
        raw[i] = (bare(s, l - 3) + bare(s, l) + bare(s, l + 3)) / 3;
        lean[i] = (bare(s, l + ACROSS) - bare(s, l - ACROSS)) / (2 * ACROSS);
      }
      const y = new Float32Array(n), tilt = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0, by = 0, tl = 0;
        for (let q = -EVEN; q <= EVEN; q++) { const w = 1 - Math.abs(q) / (EVEN + 1); sum += w; by += w * raw[i + EVEN + q]!; tl += w * lean[i + EVEN + q]!; }
        y[i] = by / sum;
        tilt[i] = Math.max(-TILT, Math.min(TILT, tl / sum));
      }
      out.push({ s0, s1: b, way, half: way.def.half ?? HALF, y, tilt });
    }
    return out;
  }
}
