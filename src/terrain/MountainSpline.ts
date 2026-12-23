import { FACES, MountainShape } from './MountainShape';
import { SlopeSpline, type SlopeSplineOptions } from './SlopeSpline';

/**
 * The run, stood round a summit (MountainShape). Everything that asks where (s, l) lies in the world,
 * or what address a world point has, asks here, so the rest of the game rides on every face as it
 * rode on the one. On face 0 every answer is exactly the plain slope's.
 */
export class MountainSpline extends SlopeSpline {
  readonly shape: MountainShape;
  /** Slope position at every whole horizontal metre down the fall line. */
  private table = new Float64Array(4096);
  private filled = 1;
  private readonly t = new Float64Array(2);

  constructor(opts: SlopeSplineOptions) {
    super(opts);
    this.shape = new MountainShape(opts.seed);
    this.shape.bind({ y: (s) => this.y(s), sAt: (f) => this.sAt(f), fAt: (s) => -this.z(s) });
  }

  private sAt(f: number): number {
    const i = Math.max(0, Math.floor(f));
    while (this.filled < i + 2) {
      if (this.filled === this.table.length) { const b = new Float64Array(this.table.length * 2); b.set(this.table); this.table = b; }
      super.project(0, -this.filled, this.table[this.filled - 1]!, this.t);
      this.table[this.filled++] = this.t[0]!;
    }
    const a = this.table[i]!;
    return a + (this.table[i + 1]! - a) * Math.max(0, f - i);
  }

  override heading(s: number, l = 0): number {
    const i = this.shape.faceOf(l);
    return i === 0 ? super.heading(s) : this.shape.faces[i]!.heading;
  }

  override toWorldXZ(s: number, l: number, out: Float64Array): Float64Array {
    const i = this.shape.faceOf(l);
    return i === 0 ? super.toWorldXZ(s, l, out) : this.shape.toWorld(i, -this.z(s), l - this.shape.faces[i]!.centre, out);
  }

  override project(x: number, z: number, hintS: number, out: Float64Array): Float64Array {
    const i = this.shape.faceAt(x, z);
    return i === 0 ? super.project(x, z, hintS, out) : this.onFace(i, x, z, hintS, out);
  }

  /** The address of a world point as face i has it, wherever the point is (also far off that face). */
  private onFace(i: number, x: number, z: number, hintS: number, out: Float64Array): Float64Array {
    this.shape.toFace(i, x, z, this.t);
    const f = this.t[0]!, u = this.t[1]!;
    if (f < 0) out[0] = f * 1.064;
    else super.project(0, -f, hintS, out);
    out[1] = this.shape.faces[i]!.centre + u;
    return out;
  }

  override open(s: number, l: number, margin: number): boolean { return !this.shape.onRidge(s, l, margin); }

  override hold(s: number, l: number): number { return this.shape.hold(s, l); }

  override beyond(s0: number, s1: number, l0: number, l1: number): boolean {
    // (a face only gets wider down the hill: a patch past its edge at the bottom is past it everywhere)
    const c = this.shape.faces[this.shape.faceOf((l0 + l1) / 2)]!.centre;
    const near = l0 > c ? l0 : l1 < c ? l1 : c;
    return s1 <= 0 || (near !== c && this.shape.inside(Math.max(s0, s1), near) < -0.05);
  }

  override charts(s: number, l: number, out: Float64Array): number {
    this.toWorldXZ(s, l, out);
    const x = out[0]!, z = out[1]!, own = this.shape.faceOf(l);
    out[0] = s; out[1] = l;
    let n = 1;
    for (let i = 0; i < FACES; i++) {
      if (i === own) continue;
      this.onFace(i, x, z, s, this.c);
      out[n * 2] = this.c[0]!; out[n * 2 + 1] = this.c[1]!;
      n++;
    }
    return n;
  }
  private readonly c = new Float64Array(2);

  override near(s: number, l: number, reach: number, out: Float64Array): number {
    out[0] = s; out[1] = l;
    if (this.shape.inside(s, l) > reach) return 1; // (the usual case: out on a face)
    const all = this.charts(s, l, out);
    let n = 1;
    for (let i = 1; i < all; i++) {
      const cs = out[i * 2]!, cl = out[i * 2 + 1]!;
      if (this.shape.inside(cs, cl) < -reach) continue;
      out[n * 2] = cs; out[n * 2 + 1] = cl;
      n++;
    }
    return n;
  }
}
