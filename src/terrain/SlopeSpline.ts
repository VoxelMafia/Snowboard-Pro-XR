import { Rng } from '../core/Rng';

const DEG = Math.PI / 180;
/**
 * The pitch of the mountain runs the same for every seed (the seed makes the landforms on it): the
 * campaign's fixed tracks are cut to the metre, and a room on another mountain must ride the same ones.
 */
const PITCH_SEED = 1337;

export interface SlopeSplineOptions {
  seed: number;
  /** Sample spacing along the centerline in metres. */
  ds?: number;
  startPitchDeg?: number;
  /** Metres of run over which pitch escalates from start to maxPitchDeg. */
  escalationLength?: number;
  maxPitchDeg?: number;
}

/**
 * Endless arc-length-parametrised fall line. Stored as dense samples (x, y, z, heading, pitch)
 * so lookups are O(1) and features can address terrain by (s, lateral).
 * Heading 0 = downhill along -Z; lateral axis is +X at heading 0.
 */
export class SlopeSpline {
  readonly ds: number;
  private xs: Float64Array;
  private ys: Float64Array;
  private zs: Float64Array;
  private hs: Float64Array;
  private ps: Float64Array;
  private count = 0;
  private readonly rng: Rng;
  private curv = 0;
  private curvTarget = 0;
  private pitchJitter = 0;
  private readonly start: number;
  private readonly esc: number;
  private readonly max: number;

  constructor(opts: SlopeSplineOptions) {
    this.ds = opts.ds ?? 1;
    this.rng = new Rng(PITCH_SEED).fork(0x51);
    this.start = (opts.startPitchDeg ?? 20) * DEG; // drop in on a real pitch, not a bunny slope
    this.esc = opts.escalationLength ?? 3000;
    this.max = (opts.maxPitchDeg ?? 34) * DEG;
    const cap = 1024;
    this.xs = new Float64Array(cap);
    this.ys = new Float64Array(cap);
    this.zs = new Float64Array(cap);
    this.hs = new Float64Array(cap);
    this.ps = new Float64Array(cap);
    this.push(0, 0, 0, 0, this.start);
  }

  get length(): number {
    return (this.count - 1) * this.ds;
  }

  /** Grow the spline so that s is covered. Allocates only when capacity doubles (not per frame). */
  ensure(s: number): void {
    while (this.length < s) this.extendOne();
  }

  private extendOne(): void {
    const i = this.count - 1;
    const s = i * this.ds;
    if (i % 40 === 0) {
      // The fall line runs straight so (s, lateral) stays a true grid however far the rider
      // traverses sideways (a curving line folds over itself a few hundred metres off-centre).
      // The draw is kept so the pitch sequence per seed is unchanged.
      this.rng.range(-1, 1);
      this.curvTarget = 0;
      this.pitchJitter = this.rng.range(-3, 3) * DEG;
    }
    this.curv += (this.curvTarget - this.curv) * 0.05;
    const base = this.start + (this.max - this.start) * Math.min(1, s / this.esc);
    const prevP = this.ps[i]!;
    const pitch = prevP + (base + this.pitchJitter - prevP) * 0.03;
    const h = this.hs[i]! + this.curv * this.ds;
    const run = this.ds * Math.cos(pitch);
    this.push(
      this.xs[i]! + Math.sin(h) * run,
      this.ys[i]! - this.ds * Math.sin(pitch),
      this.zs[i]! - Math.cos(h) * run,
      h,
      pitch,
    );
  }

  private push(x: number, y: number, z: number, h: number, p: number): void {
    if (this.count === this.xs.length) {
      const grow = (a: Float64Array) => {
        const b = new Float64Array(a.length * 2);
        b.set(a);
        return b;
      };
      this.xs = grow(this.xs);
      this.ys = grow(this.ys);
      this.zs = grow(this.zs);
      this.hs = grow(this.hs);
      this.ps = grow(this.ps);
    }
    const c = this.count++;
    this.xs[c] = x;
    this.ys[c] = y;
    this.zs[c] = z;
    this.hs[c] = h;
    this.ps[c] = p;
  }

  /** Ensure coverage first (may reallocate arrays), then read the current array. */
  private lerp(which: 0 | 1 | 2 | 3 | 4, s: number): number {
    this.ensure(s + this.ds);
    const a = which === 0 ? this.xs : which === 1 ? this.ys : which === 2 ? this.zs : which === 3 ? this.hs : this.ps;
    const f = Math.max(0, s) / this.ds;
    const i = Math.floor(f);
    const t = f - i;
    return a[i]! + (a[i + 1]! - a[i]!) * t;
  }

  x(s: number): number { return this.lerp(0, s); }
  y(s: number): number { return this.lerp(1, s); }
  z(s: number): number { return this.lerp(2, s); }
  /** Heading of the fall line at (s, l). (The plain slope falls one way; a mountain's faces each their own: MountainSpline.) */
  heading(s: number, _l = 0): number { return this.lerp(3, s); }
  pitch(s: number): number { return this.lerp(4, s); }

  /**
   * Project world (x, z) to spline-local (s, lateral). `hintS` makes the search O(1) per frame.
   * Writes out[0]=s, out[1]=lateral.
   */
  project(x: number, z: number, hintS: number, out: Float64Array): Float64Array {
    let i = Math.max(0, Math.round(hintS / this.ds));
    // Hill-climb to the nearest sample; the spline is near-straight locally.
    for (;;) {
      this.ensure((i + 2) * this.ds);
      const here = this.d2(i, x, z);
      if (this.d2(i + 1, x, z) < here) i++;
      else if (i > 0 && this.d2(i - 1, x, z) < here) i--;
      else break;
    }
    const h = this.hs[i]!;
    const dx = x - this.xs[i]!;
    const dz = z - this.zs[i]!;
    const along = dx * Math.sin(h) - dz * Math.cos(h);
    out[0] = i * this.ds + along / Math.cos(this.ps[i]!);
    out[1] = dx * Math.cos(h) + dz * Math.sin(h);
    return out;
  }

  private d2(k: number, x: number, z: number): number {
    const dx = x - this.xs[k]!;
    const dz = z - this.zs[k]!;
    return dx * dx + dz * dz;
  }

  /** World (x, z) of local (s, lateral). */
  toWorldXZ(s: number, lateral: number, out: Float64Array): Float64Array {
    const h = this.heading(s);
    out[0] = this.x(s) + Math.cos(h) * lateral;
    out[1] = this.z(s) + Math.sin(h) * lateral;
    return out;
  }

  /** What one horizontal metre down the run (out[0], out[1] = x, z) and one across it (out[2], out[3]) are in the world at (s, l). */
  axes(s: number, l: number, out: Float64Array): Float64Array {
    const h = this.heading(s, l), sin = Math.sin(h), cos = Math.cos(h);
    out[0] = sin; out[1] = -cos; out[2] = cos; out[3] = sin;
    return out;
  }

  // --- One slope or several faces (MountainSpline) --------------------------------------------

  /** The face under a world point. */
  faceAt(_x: number, _z: number): number { return 0; }
  /** l held to the face it is on (the plain slope has no edge). */
  hold(_s: number, l: number): number { return l; }
  /** Is (s, l) out on its face, clear of the ridges by `margin`? */
  open(_s: number, _l: number, _margin: number): boolean { return true; }
  /** Is this patch wholly past the edge of its face, where another face draws? */
  beyond(_s0: number, _s1: number, _l0: number, _l1: number): boolean { return false; }
  /** The addresses of the point (s, l) as every face has it, its own first: pairs in `out`; returns how many. */
  charts(s: number, l: number, out: Float64Array): number { out[0] = s; out[1] = l; return 1; }
  /** The same, but only of the faces that begin within `reach` metres of the point. */
  near(s: number, l: number, _reach: number, out: Float64Array): number { out[0] = s; out[1] = l; return 1; }
}
