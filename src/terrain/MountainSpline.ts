import { FACES, MountainShape } from './MountainShape';
import { SlopeSpline, type SlopeSplineOptions } from './SlopeSpline';
import { Winding } from './Winding';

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

  /** How the world the faces stand in is bent (null: every face straight, as they are laid out). */
  readonly winding: Winding | null;

  constructor(opts: SlopeSplineOptions, winding = false) {
    super(opts);
    this.winding = winding ? new Winding() : null;
    this.shape = new MountainShape(opts.seed);
    this.shape.winding = this.winding;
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
    if (this.winding) { this.axes(s, l, this.ax); return Math.atan2(this.ax[0]!, -this.ax[1]!); }
    const i = this.shape.faceOf(l);
    return i === 0 ? super.heading(s) : this.shape.faces[i]!.heading;
  }

  /** In a bend the rows lie at a slant to the way down out toward the ridges: measured, not reckoned from the heading. */
  override axes(s: number, l: number, out: Float64Array): Float64Array {
    if (!this.winding) return super.axes(s, l, out);
    const e = 0.5, s0 = Math.max(0, s - e), w = this.aw, run = -this.z(s + e) + this.z(s0);
    this.toWorldXZ(s + e, l, w); const ax = w[0]!, az = w[1]!;
    this.toWorldXZ(s0, l, w); out[0] = (ax - w[0]!) / run; out[1] = (az - w[1]!) / run;
    this.toWorldXZ(s, l + e, w); const bx = w[0]!, bz = w[1]!;
    this.toWorldXZ(s, l - e, w); out[2] = (bx - w[0]!) / (2 * e); out[3] = (bz - w[1]!) / (2 * e);
    return out;
  }
  private readonly ax = new Float64Array(4);
  private readonly aw = new Float64Array(2);
  private readonly flat = new Float64Array(2);

  override toWorldXZ(s: number, l: number, out: Float64Array): Float64Array {
    const i = this.shape.faceOf(l), wind = this.winding;
    if (wind) {
      const f = -this.z(s), u = l - this.shape.faces[i]!.centre;
      this.shape.toWorld(i, wind.tilted(f, u), u, out);
      out[0] = out[0]! - this.shape.x0; out[1] = out[1]! - this.shape.z0;
      wind.wind(out);
      out[0] = out[0]! + this.shape.x0; out[1] = out[1]! + this.shape.z0;
      return out;
    }
    return i === 0 ? super.toWorldXZ(s, l, out) : this.shape.toWorld(i, -this.z(s), l - this.shape.faces[i]!.centre, out);
  }

  /** A world point where it lay before the world was bent (rows still tilted). */
  private straight(x: number, z: number): Float64Array {
    const p = this.flat;
    p[0] = x - this.shape.x0; p[1] = z - this.shape.z0;
    this.winding?.unwind(p);
    p[0] = p[0]! + this.shape.x0; p[1] = p[1]! + this.shape.z0;
    return p;
  }

  override faceAt(x: number, z: number): number {
    if (this.winding) { const p = this.straight(x, z); return this.shape.faceAt(p[0]!, p[1]!); }
    return this.shape.faceAt(x, z);
  }

  override project(x: number, z: number, hintS: number, out: Float64Array): Float64Array {
    const i = this.faceAt(x, z);
    return i === 0 && !this.winding ? super.project(x, z, hintS, out) : this.onFace(i, x, z, hintS, out);
  }

  /** The address of a world point as face i has it, wherever the point is (also far off that face). */
  private onFace(i: number, x: number, z: number, hintS: number, out: Float64Array): Float64Array {
    const p = this.straight(x, z);
    this.shape.toFace(i, p[0]!, p[1]!, this.t);
    const u = this.t[1]!, f = this.winding ? this.winding.level(this.t[0]!, u) : this.t[0]!;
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
    // The three rings of drawn ground and the snow made ahead all ask for the rider's place in the same frame:
    // worked out once (each address on another face is a search down the fall line).
    const kept = this.kept;
    if (s === this.keptS && l === this.keptL) {
      for (let i = 0; i < this.keptN * 2; i++) out[i] = kept[i]!;
      return this.keptN;
    }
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
    for (let i = 0; i < n * 2; i++) kept[i] = out[i]!;
    this.keptS = s; this.keptL = l; this.keptN = n;
    return n;
  }
  private readonly c = new Float64Array(2);
  private readonly kept = new Float64Array(2 * FACES);
  private keptS = NaN;
  private keptL = NaN;
  private keptN = 0;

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
