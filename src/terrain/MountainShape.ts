import { hash2, valueNoise2 } from '../core/Rng';
import { GullyField } from './Gullies';
import type { Winding } from './Winding';
import { cutTo, WAYS_SEED, WaysOut } from './WaysOut';

/**
 * One mountain out of the endless slope. The slope is flat across: a wall without an end. Here it is
 * cut into strips and the strips are stood round one summit, each turned to face its own way, so the
 * mountain falls away in every direction. A strip is only turned, never bent or stretched: every
 * kicker, landing and rail keeps its exact size and lies straight down its own fall line.
 *
 * An address (s, l) stays what it always was, metres down the fall line and metres across, and is
 * unique over the whole mountain: face i has its middle at l = centre(i), FACE_STRIP metres apart.
 * Face 0 is the slope the game always had, in the same place in the world.
 *
 * Neighbouring faces fall equally steeply, so where they meet (the plane halfway between them) both
 * are equally high: a ridge from the summit to the valley. Near it the ground is made from the world
 * position only (never from one face's own noise), so both faces agree on it to the millimetre.
 */

/** Lateral distance between the middles of two faces, metres (a whole number of bands, and of chunks of every ring). */
export const FACE_STRIP = 40000;
/** The middle of today's face: the spawn line. */
export const FACE_0_L = -200;
/** Angles between neighbouring faces, degrees: today's face is the widest (as the Matterhorn's are, no two alike). */
const GAPS = [100, 80, 80, 100] as const;
export const FACES = GAPS.length;
const DEG = Math.PI / 180;

/** This far to either side of a face's middle its ground stays free of gullies: the lines and tracks run there, metres. */
const LINES = 700;
/** Above the lines the gullies run through the middle too, from here to here down the hill, m, and lead out of their depth at most this steep and are this deep there, m. */
const TOP_0 = 420, TOP_1 = 1150, CLIMB = 0.16, TOP_DEEP = 16;

/** Face 0 starts on the broad shoulder it always had; this far to either side of its middle that is as it was, metres. */
const SHOULDER = 340;
/** The summit stands behind that shoulder and over it: this far right of and behind the point the faces start from, its height over the slope and its reach. */
const PEAK_X = 25, PEAK_Z = 270, PEAK_H = 345, PEAK_R = 435;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** What the shape needs of the run: heights and distances down the fall line. */
export interface Profile {
  y(s: number): number;
  /** Slope position after f horizontal metres down the fall line (and its inverse). */
  sAt(f: number): number;
  fAt(s: number): number;
}

interface Face {
  /** Direction it falls, as a heading (0 = -Z), with its sine and cosine. */
  readonly heading: number;
  readonly sin: number;
  readonly cos: number;
  readonly centre: number;
  /** The ridges at its left (l below the centre) and right: half the angle to the neighbour. */
  readonly halfSin: readonly [number, number];
  readonly halfCos: readonly [number, number];
}

export class MountainShape {
  readonly faces: readonly Face[];
  /** World position of the point every face starts from. */
  readonly x0 = FACE_0_L;
  readonly z0 = 0;
  private profile: Profile | null = null;

  constructor(private readonly seed: number) {
    this.field = new GullyField(seed, (s, l) => this.great(s, l));
    // (a few degrees of its own for every mountain; the sum stays a full turn)
    const j = ((hash2(seed ^ 0x3a17, 1) & 255) / 255 - 0.5) * 8, k = ((hash2(seed ^ 0x3a17, 2) & 255) / 255 - 0.5) * 6;
    const gaps = [GAPS[0] + k, GAPS[1] + j, GAPS[2] - j, GAPS[3] - k];
    let at = 0;
    this.faces = gaps.map((gap, i) => {
      const h = at * DEG, left = (gaps[(i + FACES - 1) % FACES]! / 2) * DEG, right = (gap / 2) * DEG;
      at += gap;
      return { heading: h > Math.PI ? h - 2 * Math.PI : h, sin: Math.sin(h), cos: Math.cos(h), centre: FACE_0_L + i * FACE_STRIP,
        halfSin: [Math.sin(left), Math.sin(right)], halfCos: [Math.cos(left), Math.cos(right)] };
    });
  }

  /** Height of the plain slope's own start (FeaturePlacer.summit), which the summit runs out into. */
  shoulder: (s: number, l: number) => number = () => 0;

  /** How the world this mountain stands in is bent (MountainSpline.winding), null if it is not. */
  winding: Winding | null = null;
  /** What its bends add to the ground at (s, l), m: 0 on the line down a face, on its ridges and where nothing winds. */
  bends(s: number, l: number): number {
    if (!this.winding) return 0;
    const u = l - this.faces[this.faceOf(l)]!.centre;
    return Math.abs(u) > 700 ? 0 : this.winding.shoulder(this.profile!.fAt(s), u) * this.own(s, l);
  }

  bind(profile: Profile): void { this.profile = profile; }

  faceOf(l: number): number {
    return Math.min(FACES - 1, Math.max(0, Math.round((l - FACE_0_L) / FACE_STRIP)));
  }

  /** The face under a world point: the one that falls furthest toward it. */
  faceAt(x: number, z: number): number {
    const dx = x - this.x0, dz = z - this.z0;
    let best = 0, bf = -Infinity;
    for (let i = 0; i < FACES; i++) {
      const c = this.faces[i]!, f = dx * c.sin - dz * c.cos;
      if (f > bf + 1e-9) { bf = f; best = i; }
    }
    return best;
  }

  /** A world point as face i sees it: out[0] = horizontal metres down its fall line, out[1] = metres right of its middle. */
  toFace(i: number, x: number, z: number, out: Float64Array): Float64Array {
    const c = this.faces[i]!, dx = x - this.x0, dz = z - this.z0;
    out[0] = dx * c.sin - dz * c.cos;
    out[1] = dx * c.cos + dz * c.sin;
    return out;
  }

  toWorld(i: number, f: number, u: number, out: Float64Array): Float64Array {
    const c = this.faces[i]!;
    out[0] = this.x0 + f * c.sin + u * c.cos;
    out[1] = this.z0 - f * c.cos + u * c.sin;
    return out;
  }

  // --- The ridges ----------------------------------------------------------------------------

  /** Metres from (s, l) in to its face from the nearer ridge line (negative: past it, on the neighbour's side). */
  inside(s: number, l: number): number {
    const c = this.faces[this.faceOf(l)]!, u = l - c.centre, q = u < 0 ? 0 : 1;
    return this.profile!.fAt(s) * c.halfSin[q]! - Math.abs(u) * c.halfCos[q]!;
  }

  /** Metres down the ridge line, from the top, of the point of it nearest to (s, l). */
  private along(s: number, l: number): number {
    const c = this.faces[this.faceOf(l)]!, u = l - c.centre, q = u < 0 ? 0 : 1;
    return this.profile!.fAt(s) * c.halfCos[q]! + Math.abs(u) * c.halfSin[q]!;
  }

  /** The ridge itself (made from the world position alone) is this wide to either side, a metres down it. */
  private static bare(a: number): number { return Math.min(60, MountainShape.open(a) * 0.3); }
  /** From here inward the face is all its own again. (Up at the start the ridges are only a crease: the ground beside them is ridden, and there is little of it.) */
  private static open(a: number): number { return a <= 0 ? 0 : Math.min(320, a * 0.35, Math.max(38, (a - 420) * 0.7)); }
  /** How far in from its line a ridge stands over the face, before its crest wanders. */
  private static wide(a: number): number { return Math.min(1700, a * 0.44, Math.max(24, (a - 400) * 0.55)); }

  /** How much of the face's own ground is at (s, l): 0 on a ridge, 1 out on the face (where nothing at all changes). */
  own(s: number, l: number): number {
    const e = this.inside(s, l);
    if (e >= 320) return 1;
    const a = this.along(s, l), b = MountainShape.bare(a), o = MountainShape.open(a);
    return e <= b ? 0 : e >= o ? 1 : smooth((e - b) / (o - b));
  }

  /** 1 on the ridge line fading to 0 well inside the bare strip: there heights are read exactly, not off a grid. */
  exact(s: number, l: number): number {
    const e = this.inside(s, l);
    if (e >= 40) return 0;
    if (e <= 0) return 1;
    return 1 - smooth(e / (0.6 * MountainShape.bare(this.along(s, l)) + 1e-6));
  }

  /** Ground no hit, tree, rock or tunnel may stand on: a ridge, and everything past it. */
  onRidge(s: number, l: number, margin = 0): boolean {
    const e = this.inside(s, l) - margin;
    return e < 320 && e < MountainShape.open(this.along(s, l));
  }

  /** How far from its middle a face can be built on at s, to the left (side -1) or right (1), metres (0 = nowhere). */
  halfWidth(face: number, s: number, side: number): number {
    const c = this.faces[face]!;
    let lo = 0, hi = 30000;
    if (this.onRidge(s, c.centre)) return 0;
    for (let n = 0; n < 40; n++) { const m = (lo + hi) / 2; if (this.onRidge(s, c.centre + side * m)) hi = m; else lo = m; }
    return lo;
  }

  /** l, held to its own face (a hair past the ridge line, so two faces' edges overlap and no light shows between). */
  hold(s: number, l: number): number {
    const c = this.faces[this.faceOf(l)]!, u = l - c.centre, q = u < 0 ? 0 : 1;
    const max = this.profile!.fAt(s) * c.halfSin[q]! / c.halfCos[q]! + 0.05;
    return Math.abs(u) <= max ? l : c.centre + (u < 0 ? -max : max);
  }

  // --- Heights -------------------------------------------------------------------------------

  private readonly p = new Float64Array(2);
  private readonly q = new Float64Array(2);

  /** The summit and the shoulder below it that face 0 starts on: one shape in the world, the same from every face. */
  summit(s: number, l: number): number {
    const i = this.faceOf(l), pr = this.profile!;
    let f = pr.fAt(s), u = l - this.faces[i]!.centre;
    if (i !== 0) {
      this.toWorld(i, f, u, this.p);
      this.toFace(0, this.p[0]!, this.p[1]!, this.p);
      f = this.p[0]!; u = this.p[1]!;
    }
    // (on face 0 s itself: there and back over the horizontal distance loses up to a millimetre, and that face is to stay as it was)
    const s0 = i === 0 ? s : f >= 0 ? pr.sAt(f) : f * 1.064; // (behind the top the slope is 20 degrees)
    // The shoulder. Out to the sides, up here, it ends sooner than the endless slope's did: a mountain is narrow at its top.
    const out = smooth((Math.abs(u) - SHOULDER) / 280) * (1 - smooth((s0 - 260) / 440));
    return this.shoulder(s0, FACE_0_L + u) * (1 - out) + this.peak(u - PEAK_X, f + PEAK_Z);
  }

  /** The pointed top, (x, z) metres from its middle: arms run down off it to all sides. */
  private peak(x: number, z: number): number {
    const r = Math.hypot(x, z);
    if (r >= PEAK_R) return 0;
    const n = valueNoise2(this.seed + 771, (x / (r + 1e-6)) * 1.9 + 5, (z / (r + 1e-6)) * 1.9 + 5), rag = valueNoise2(this.seed + 773, x / 70, z / 70);
    const t = 1 - r / (PEAK_R * (0.76 + 0.24 * n));
    return t <= 0 ? 0 : PEAK_H * t ** 1.3 * smooth(t * 6) * (1 + 0.2 * rag * (1 - t));
  }

  /**
   * What the ridge at the nearer edge of the face adds to the plain slope at (s, l): the crease of the
   * two faces rounded, and over it a sharp crest that wanders from side to side, with notches and
   * towers, and spurs running down off it. 0 out on the middle of the face.
   */
  ridge(s: number, l: number): number {
    const i = this.faceOf(l), c = this.faces[i]!, u = l - c.centre, q = u < 0 ? 0 : 1, pr = this.profile!;
    const f = pr.fAt(s), e = f * c.halfSin[q]! - Math.abs(u) * c.halfCos[q]!, a = f * c.halfCos[q]! + Math.abs(u) * c.halfSin[q]!;
    const wide = MountainShape.wide(a), part = wide / (a * 0.44 + 1e-9);
    if (a <= 1 || e > wide + 140) return 0;
    let h = 0;
    // The crease: both faces' slopes, the lower one, blended over a few metres.
    const k = Math.min(60, a * 0.15, 2 + wide * 0.35);
    const next = (i + (q === 1 ? 1 : FACES - 1)) % FACES;
    this.toWorld(i, f, u, this.q);
    this.toFace(next, this.q[0]!, this.q[1]!, this.q);
    const d = (this.q[0]! > 0 ? pr.y(pr.sAt(this.q[0]!)) : 0) - pr.y(s);
    if (d < 0) h += d;
    if (Math.abs(d) < k) { const t = 1 - Math.abs(d) / k; h -= (t * t * k) / 4; }
    // The crest. Its own number and side, so both faces read the same noise.
    const n = q === 1 ? i : (i + FACES - 1) % FACES, side = q === 1 ? e : -e, sd = this.seed + 700 + n * 17;
    const wander = part * (Math.min(230, a * 0.1) * valueNoise2(sd, a / 900, 0.5) + Math.min(34, a * 0.03) * valueNoise2(sd + 1, a / 140, 0.5));
    const x = side + wander, t = (Math.sqrt(x * x + 36) - 6) / wide;
    if (t < 1) {
      const up = part * Math.min(520, a * 0.13) * (0.9 + 0.32 * valueNoise2(sd + 2, a / 620, 0.5) + 0.12 * valueNoise2(sd + 3, a / 170, 0.5));
      // Side ridges branch off it and run down and out, halfway between along the crest and straight down the face.
      const b = (a - 0.75 * Math.abs(x)) / Math.max(150, Math.min(420, a * 0.16)), bend = 0.45 * valueNoise2(sd + 6, a / 420, x / 420);
      const spur = 1 - Math.abs(valueNoise2(sd + 4, b + bend, x > 0 ? 0.5 : 7.5));
      h += up * ((1 - t) ** 2 + 1.5 * (spur * spur - 0.4) * t * (1 - t) ** 1.5);
    }
    return h;
  }

  /** The gullies and side ridges of the mountain, cut into its great forms. */
  private readonly field: GullyField;
  /** Asked for points far apart only (the menu's map). */
  sparse(): void { this.field.sparse = true; }
  private readonly cut = new Float64Array(2);

  /** out[0] = metres the gullies and side ridges add at (s, l), out[1] = gully bed (-1) to ridge (1). Nothing on a ridge line itself, so both faces agree there. */
  gully(s: number, l: number, out: Float64Array): Float64Array {
    const e = this.inside(s, l), on = e <= 0 || s < 200 ? 0 : smooth(e / (70 + 0.05 * Math.min(3000, this.along(s, l)))) * smooth((s - 200) / 300);
    if (on <= 0) { out[0] = out[1] = 0; return out; }
    this.field.at(s, l, out);
    out[0] = out[0]! * on; out[1] = out[1]! * on;
    return out;
  }

  /**
   * The same in the ground that is ridden, metres: on the three new faces, beside the lines that run down
   * their middle and above them. Face 0 keeps its ground: there the gullies are only seen from afar.
   * Up there they begin and end within a few hundred metres, and a bed 130 m deep would come up again
   * steeper than the run falls, as would the next rib where a gully bends across the way down: no deeper there than
   * TOP_DEEP, and than a slope of CLIMB leads out of.
   * `laid`: as deep as they were when the hits were laid out (FeaturePlacer.laidOffset).
   */
  carve(s: number, l: number, laid = false): number {
    const i = this.faceOf(l);
    if (i === 0) return 0;
    const u = Math.abs(l - this.faces[i]!.centre), side = smooth((u - LINES) / 380), top = smooth((s - TOP_0) / 260) * (1 - smooth((s - TOP_1 + 270) / 270));
    if (side <= 0 && top <= 0) return 0;
    const g = this.gully(s, l, this.cut)[0]!;
    if (laid || top <= side) return Math.max(side, top) * g;
    const room = Math.min(TOP_DEEP, CLIMB * Math.min(s - TOP_0, TOP_1 - s)), high = room * Math.tanh((top * Math.abs(g)) / room);
    return Math.sign(g) * Math.max(side * Math.abs(g), high);
  }

  private readonly ways: (WaysOut | null)[] = [];

  /**
   * h = what the mountain adds to the plain slope at (s, l), metres. The same with the ways out of its closed
   * hollows cut into it: only on the three new sides, out where their gullies are.
   */
  letOut(s: number, l: number, h: number): number {
    const i = this.faceOf(l), u = l - this.faces[i]!.centre;
    if (i === 0 || this.seed !== WAYS_SEED || Math.abs(u) < LINES) return h;
    const floor = (this.ways[i] ??= new WaysOut(i)).floor(s, u);
    return floor === Infinity ? h : cutTo(h, floor - this.profile!.y(s));
  }

  /** How far (s, l) is from the middle of the nearest way out of a hollow, metres; Infinity where none is near. */
  wayOff(s: number, l: number, laying = false): number {
    const i = this.faceOf(l), u = l - this.faces[i]!.centre;
    return i === 0 || this.seed !== WAYS_SEED || Math.abs(u) < LINES ? Infinity : (this.ways[i] ??= new WaysOut(i)).off(s, u, laying);
  }

  /** Does the mountain add nothing at (s, l) to the plain slope's own shape? (On today's face, round the line down its middle.) */
  private plain(s: number, l: number): boolean {
    return this.faceOf(l) === 0 && this.own(s, l) >= 1 && this.summit(s, l) === this.shoulder(s, l) && this.ridge(s, l) === 0 && this.ribs(s, l) === 0;
  }

  /**
   * Is the snow here, with all that stands on it, as it is on the plain slope? Beside a ridge other hits are laid, and
   * they reach some way in. This far from the middle none did on the game's own mountain (60,000 points), and on
   * seven others one point in two thousand at most.
   */
  asBefore(s: number, l: number): boolean { return Math.abs(l - FACE_0_L) <= Math.min(680, 190 + 0.4 * Math.max(0, s - 600)) && this.plain(s, l); }

  /** The mountain as made from the world position alone, over the plain slope: what stands on a ridge. */
  bareOffset(s: number, l: number): number {
    return this.letOut(s, l, this.summit(s, l) + this.ridge(s, l) + this.carve(s, l));
  }

  private great(s: number, l: number): number {
    return this.profile!.y(s) + this.summit(s, l) + this.ridge(s, l) + this.ribs(s, l);
  }

  /** The mountain as it is seen from afar, metres: summit, ridges, ribs and gullies, without the small shapes of the slope between them. */
  forms(s: number, l: number): number {
    const y = this.profile!.y(s);
    return y + this.letOut(s, l, this.great(s, l) - y + this.gully(s, l, this.cut)[0]!) + this.bends(s, l);
  }

  /**
   * How far the mountain's own great shapes reach here, 0..1: its ridges, its peak and the ribs. On today's face
   * the slope between them is as it always was, and looks it: snow, and ice where it is steep, never granite.
   */
  raised(s: number, l: number): number {
    if (this.faceOf(l) !== 0) return 1;
    const e = this.inside(s, l), wide = MountainShape.wide(this.along(s, l)), ridge = 1 - smooth((e - wide) / Math.min(140, wide + 1));
    if (ridge >= 1) return 1;
    // (the shoulder's sides, which only end sooner here, are the slope's own snow too)
    const peak = smooth(this.peak(l - FACE_0_L - PEAK_X, this.profile!.fAt(s) + PEAK_Z) / 30);
    return Math.max(ridge, peak, smooth((Math.abs(l - FACE_0_L) - 850) / 400) * smooth((e - 320) / 250));
  }

  /** Bare rock, 0..1, for a slope this steep (ny: the normal's height): the ridges and the steep sides of the great ribs. */
  rock(s: number, l: number, ny: number): number {
    if (ny >= 0.84) return 0; // (never that flat: most of the mountain)
    const e = this.inside(s, l), a = this.along(s, l), crest = 1 - smooth((e - 0.12 * Math.min(2500, a)) / (0.2 * Math.min(2500, a) + 60));
    const rag = valueNoise2(this.seed + 791, s / 90, l / 34) * 0.6 + valueNoise2(this.seed + 793, s / 26, l / 15) * 0.4;
    return smooth((0.66 + 0.09 * crest + 0.09 * rag - ny) / 0.07) * this.raised(s, l);
  }

  /**
   * Great ribs and hanging valleys running down the outer parts of a face, away from both its lines in
   * the middle (which stay as they are) and its ridges.
   */
  ribs(s: number, l: number): number {
    const c = this.faces[this.faceOf(l)]!, u = Math.abs(l - c.centre), on = smooth((u - 850) / 800);
    if (on <= 0) return 0;
    const e = this.inside(s, l), edge = smooth((e - 320) / 500);
    if (edge <= 0) return 0;
    // (they spread and bend on the way down: nothing on a mountain runs in straight, even rows)
    const w = l + (l > c.centre ? -1 : 1) * 0.22 * s + 420 * valueNoise2(this.seed + 781, s / 1700, l / 1700) + 90 * valueNoise2(this.seed + 787, s / 420, l / 420);
    const r = 1 - Math.abs(valueNoise2(this.seed + 783, w / 1500, s / 4200)), r2 = 1 - Math.abs(valueNoise2(this.seed + 785, w / 520, s / 1700));
    return on * edge * (330 * (r * r - 0.42) + 90 * (r2 * r2 - 0.4) * (0.4 + r));
  }
}
