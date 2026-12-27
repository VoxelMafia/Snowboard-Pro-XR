/**
 * The way the whole mountain winds. The faces of MountainShape are laid out straight; here the world they stand in
 * is bent: rings round the summit are turned against each other, now one way, now the other. So every line down
 * the mountain swings from side to side, the ridges between the faces swing with it, and the ground of a face still
 * has its one address (s, l), its kickers, tunnels and trees.
 *
 * Bending a line with a grid square to it folds the grid over itself on the inside of the bend. Turning rings never
 * folds, however far out: a ring only slides along its neighbour. What that leaves undone is that the slope
 * would still fall straight away from the summit, across the line. So near the middle of a face its rows are tilted
 * too (tilt), just as much as makes them square to the line there. Out toward the ridges that fades to nothing, and
 * the faces fit together as before.
 */

/** Above this the mountain is as it was (the summit, the start), metres from the summit; the bends have grown to all they are BUILD further down. */
const FROM = 430, BUILD = 520;
/** Two swings laid over each other, so that no bend is quite like the last: how far the line turns to either side, radians, and metres from a bend to the next one like it. */
const WIDE = 0.55, WIDE_LONG = 2300, SHORT = 0.17, SHORT_LONG = 1370;
/** Out to about here from a face's middle its rows are square to the line, metres. */
const CORE = 300;
/** The tilt has faded away this far out, as a share of the way down (the ridges stand at 0.78 at least), and this far at most. */
const EDGE = 0.66, EDGE_MAX = 1700;
/** A shoulder stands on the inside of every bend: so high in the sharpest, m; it begins BESIDE m off the line, has its crest CREST m off and has run out OUTER m off. On the outside the snow curls up this share of it. */
const TALL = 40, BESIDE = 45, CREST = 270, OUTER = 660, CURL = 0.35;
/** Radians a metre the line turns where it turns hardest. */
const SHARPEST = 0.0022;
/** Past here the mountain winds no more, metres. (Nobody has ridden a quarter of it.) */
const END = 80000;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export class Winding {
  /** For every metre r of the straight mountain: metres from the summit here, and how far that ring is turned, radians. */
  private readonly out = new Float64Array(END + 2);
  private readonly turn = new Float64Array(END + 2);

  constructor() {
    for (let r = 0; r <= END; r++) {
      // (the line points where swing() says; what the rings above have turned already need not be turned again)
      const o = this.out[r]!, a = this.swing(r + 0.5) - this.turn[r]!;
      this.out[r + 1] = o + Math.cos(a);
      this.turn[r + 1] = this.turn[r]! + Math.sin(a) / (o + 0.5);
    }
  }

  /** Where the line down the middle of a face points r metres down it, radians to the right of straight. */
  swing(r: number): number {
    if (r <= FROM) return 0;
    const x = r - FROM, on = smooth(x / BUILD) * (1 - smooth((r - END + 4000) / 3000));
    return on * (WIDE * Math.sin((x * 2 * Math.PI) / WIDE_LONG) + SHORT * Math.sin((x * 2 * Math.PI) / SHORT_LONG));
  }

  /**
   * What the bends add to the ground f metres down a face and u metres right of its middle, m. The mountain has a
   * reason to turn: a shoulder comes down from the side it turns to, the way goes round its foot, and what lies
   * behind it is seen only from there. Nothing beside the line itself, nor out where the gullies begin.
   */
  shoulder(f: number, u: number): number {
    const a = Math.abs(u);
    if (a <= BESIDE || a >= OUTER || f <= FROM) return 0;
    const bend = ((this.swing(f + 20) - this.swing(f - 20)) / 40 / SHARPEST) * Math.sign(u), tall = TALL * Math.min(1, Math.abs(bend)) * (bend > 0 ? 1 : CURL);
    // (its crest wanders, or it would stand there like a dam)
    const crest = CREST + 45 * Math.sin(f / 97 + (u > 0 ? 0 : 2)) + 25 * Math.sin(f / 41);
    return tall * (a < crest ? smooth((a - BESIDE) / (crest - BESIDE)) : 1 - smooth((a - crest) / (OUTER - crest)));
  }

  /** The same against the ring it crosses there. */
  private off(r: number): number { return this.swing(r) - this.read(this.turn, r); }

  private read(a: Float64Array, r: number): number {
    if (r >= END) return a[END]! + (a === this.out ? r - END : 0);
    const i = Math.floor(r);
    return a[i]! + (a[i + 1]! - a[i]!) * (r - i);
  }

  /** How much further up the hill (f less) the straight point u metres right of a face's middle lies: this tilts the rows. */
  private tilt(f: number, u: number): number {
    if (f <= FROM) return 0;
    const edge = Math.min(EDGE_MAX, EDGE * f), a = Math.abs(u);
    if (a >= edge) return 0;
    return CORE * Math.tanh(u / CORE) * (1 - smooth(a / edge)) * Math.sin(this.off(f)) * (this.read(this.out, f) / f);
  }

  /** The straight point (f down, u right of the middle of a face) with its row tilted. */
  tilted(f: number, u: number): number { return f - this.tilt(f, u); }

  /** And back again. */
  level(f: number, u: number): number {
    if (f <= FROM - CORE) return f;
    let a = f, b = f + this.tilt(f, u);
    let ea = this.tilted(a, u) - f, eb = this.tilted(b, u) - f;
    for (let n = 0; n < 12 && Math.abs(eb) > 1e-8 && eb !== ea; n++) {
      const c = b - (eb * (b - a)) / (eb - ea);
      a = b; ea = eb; b = c; eb = this.tilted(c, u) - f;
    }
    return b;
  }

  /** A point of the straight world, (x, z) from the summit, in the winding one: in place. */
  wind(p: Float64Array): Float64Array {
    const r = Math.hypot(p[0]!, p[1]!);
    if (r <= FROM) return p;
    return this.spin(p, this.read(this.out, r) / r, this.read(this.turn, r));
  }

  unwind(p: Float64Array): Float64Array {
    const o = Math.hypot(p[0]!, p[1]!);
    if (o <= FROM) return p;
    const r = this.back(o);
    return this.spin(p, r / o, -this.read(this.turn, r));
  }

  private back(o: number): number {
    const last = this.out[END]!;
    if (o >= last) return END + o - last;
    let a = Math.floor(o), b = END;
    // (never further than a fifth more: the line is nowhere steeper off than that)
    b = Math.min(b, Math.ceil(o * 1.5) + 1);
    while (b - a > 1) { const m = (a + b) >> 1; if (this.out[m]! <= o) a = m; else b = m; }
    return a + (o - this.out[a]!) / (this.out[a + 1]! - this.out[a]!);
  }

  /** (Headings turn right: x = sin, z = -cos.) */
  private spin(p: Float64Array, grow: number, by: number): Float64Array {
    const x = p[0]! * grow, z = p[1]! * grow, c = Math.cos(by), s = Math.sin(by);
    p[0] = x * c - z * s; p[1] = x * s + z * c;
    return p;
  }
}
