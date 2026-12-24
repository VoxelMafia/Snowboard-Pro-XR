import { hash2 } from '../core/Rng';
import { BAND, type Feature, type FeaturePlacer } from './FeaturePlacer';
import { landingHit } from './Flight';
import { buildIceWall, type IceWall, type IceWallPlan } from './IceWalls';
import type { MountainShape } from './MountainShape';
import { SECTIONS_KEPT } from './Tunnels';
import { trailAt } from './WildLines';

/**
 * The glacier: what a face of ice has over the slope's own hits. A real one is calm where it lies
 * flat and breaks where the ground steepens, and it steps down like that again and again. So every
 * three sections of a face one breaks: into an icefall (ranks of ice walls with ramps between them)
 * or a blue canyon (two walls to ride between). The section above it opens in a pack of crevasses;
 * the rest is firn with a wall or a tower of ice here and there. At the top of the face lies the
 * bergschrund, the long crack where the ice tears away from the mountain.
 *
 * It is laid after every hit, flow line and tunnel, only on ground those left free: nothing laid
 * before it moves. Every section is laid out alone, from what the sections round it have (never from
 * their ice), so it does not matter which is asked for first. Reads the seed-made ground only.
 */

/** What a stretch of the glacier is. */
export type IceState = 'schrund' | 'firn' | 'roll' | 'icefall' | 'canyon';

/** Sections to one step of the glacier: one of them is broken ice. */
const STEP = 3;
/** The grid a section's free ground is kept on, m, and how far into the next face it reaches (its walls may stand on the seam). */
const CELL = 2, OVER = 10;
/** Walls keep this far off their section's ends; and to the left and right this far off its bounds, so no two sections' walls stand closer than a ramp. */
const ENDS = 9, LEFT = 28;
/** Between two walls there is always a ramp this wide, m, or they are one. */
const RAMP = 18;
/** Half the open lane down every band (round its corridor, which wanders), m. */
const LANE = 12.5;
/** Walls stand this far from a campaign track's snow, m; cracks may come nearer. */
const TRACK_CLEAR = 62;
/** A wall's blocks reach this far past half its thickness: they jut and lean, and pieces lie at its foot, m. */
const FOOT = 2;
/** Rider speeds a crevasse is flown at, m/s, and the hardest it may land at each (m/s into the slope: 5.4 is a drop of 1.5 m onto a flat). */
const SPEEDS: readonly number[] = [12, 16, 20, 24, 28], INTO: readonly number[] = [5.4, 5.4, 5.4, 6.4, 7.4];
/** The most snow that is moved to level a crevasse's ground, m. */
const LEVEL = 3;
/** Everybody has to come over a crevasse's far edge at least this high, m. */
const CLEAR = 0.35;
/** The hardest anybody may come down off a roll above or below one, m/s into the slope. */
const ROLL = 7.5;
/** Free ground above a crevasse's run-in, and from one of a pack to the next, m. */
const RUN_IN = 30, RUN_OUT = 20, APART = 6, PACK_FAR = 110;
/**
 * Crevasses, the biggest first: drop to the far edge, slot, run-in, landing, run-out, m. The slope's own have 2 m and
 * more of drop off 10 m of run-in, and throw most riders down harder than INTO; whoever rides off a lip without a jump
 * falls at twice their weight here (GlacierFace.flight), and that leaves about 1.2 m as the deepest drop that is soft for slow and fast.
 * The slot is as narrow as it may be: the board looks 2.5 m ahead for a lip, and over a shorter one sees only the far edge and follows the snow down.
 */
const CRACKS: readonly (readonly number[])[] = [[1.6, 3.9, 26, 16, 24], [1.3, 3.9, 26, 14, 24], [1.2, 3.9, 20, 14, 20], [1, 3.9, 20, 14, 16], [1, 3.9, 16, 16, 12]];
/** The ground is drawn a point a metre: with the lip this far past one a slot is as wide on the snow as it is here (and a tenth), not up to two metres more. */
const PAST_POINT = 0.05;
/** From this far above, m, an ice fin beside a crack has to be in sight, from an eye this high. */
const SIGHT = 90, EYE = 1.9;
/** The bergschrund runs across the face about here, m down it, and is looked for this far to either side of that line. */
const SCHRUND_S = 470, SCHRUND_NEAR = 170;

const NO_FEATURES: readonly Feature[] = [], NO_WALLS: readonly IceWall[] = [];
interface Point { s: number; l: number; h: number; w: number }
/** What is laid out for one section, over the hits it was laid out round. */
interface Sheet { base: readonly Feature[]; list: readonly Feature[]; fins: readonly Point[][] | null; walls: readonly IceWall[] | null; plans: readonly IceWallPlan[] | null }

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** The ground of one section, cell by cell: taken where something already stands, is flown over or ridden up to. */
class Free {
  readonly ns: number;
  readonly nl = (BAND + OVER) / CELL;
  private readonly bad: Uint8Array;
  /** How far each cell is from a taken one, m (NaN in the first: not measured since the last was taken), and how many are taken above and left of it. */
  private readonly far: Float32Array;
  private readonly sum: Uint32Array;
  private fresh = false;
  constructor(readonly s0: number, readonly l0: number, length: number) {
    this.ns = Math.ceil(length / CELL);
    this.bad = new Uint8Array(this.ns * this.nl);
    this.far = new Float32Array(this.bad.length);
    this.sum = new Uint32Array((this.ns + 1) * (this.nl + 1));
  }
  /** Takes the box. */
  take(sa: number, sb: number, la: number, lb: number): void {
    const i0 = Math.max(0, Math.round((sa - this.s0) / CELL)), i1 = Math.min(this.ns, Math.round((sb - this.s0) / CELL)), j0 = Math.max(0, Math.round((la - this.l0) / CELL)), j1 = Math.min(this.nl, Math.round((lb - this.l0) / CELL));
    if (j1 > j0) for (let i = i0; i < i1; i++) this.bad.fill(1, i * this.nl + j0, i * this.nl + j1);
    this.fresh = false;
  }
  /** Is nothing left of the box? */
  none(sa: number, sb: number, la: number, lb: number): boolean {
    const i0 = Math.max(0, Math.round((sa - this.s0) / CELL)), i1 = Math.min(this.ns, Math.round((sb - this.s0) / CELL)), j0 = Math.max(0, Math.round((la - this.l0) / CELL)), j1 = Math.min(this.nl, Math.round((lb - this.l0) / CELL));
    for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) if (!this.bad[i * this.nl + j]) return false;
    return true;
  }
  /** Takes all within r of a point. */
  round(s: number, l: number, r: number): void {
    const x = (s - this.s0) / CELL - 0.5, y = (l - this.l0) / CELL - 0.5, q = r / CELL;
    for (let i = Math.max(0, Math.ceil(x - q)); i <= Math.min(this.ns - 1, x + q); i++) for (let j = Math.max(0, Math.ceil(y - q)); j <= Math.min(this.nl - 1, y + q); j++) if ((i - x) ** 2 + (j - y) ** 2 < q * q) this.bad[i * this.nl + j] = 1;
    this.fresh = false;
  }
  /** Measures how far every cell is from the next taken one (or from the edge), there and back over the grid. */
  private measure(): void {
    if (this.fresh) return;
    this.fresh = true;
    const { ns, nl, bad, far, sum } = this, D = CELL, E = CELL * Math.SQRT2;
    const get = (i: number, j: number): number => (i < 0 || j < 0 || i >= ns || j >= nl ? 0 : far[i * nl + j]!);
    for (let i = 0; i < ns; i++) for (let j = 0, row = 0; j < nl; j++) {
      const c = i * nl + j;
      row += bad[c]!;
      sum[(i + 1) * (nl + 1) + j + 1] = sum[i * (nl + 1) + j + 1]! + row;
      far[c] = bad[c] ? 0 : Math.min(get(i - 1, j) + D, get(i, j - 1) + D, get(i - 1, j - 1) + E, get(i - 1, j + 1) + E);
    }
    for (let i = ns - 1; i >= 0; i--) for (let j = nl - 1; j >= 0; j--) {
      const c = i * nl + j;
      if (far[c]! > 0) far[c] = Math.min(far[c]!, get(i + 1, j) + D, get(i, j + 1) + D, get(i + 1, j + 1) + E, get(i + 1, j - 1) + E);
    }
  }
  /** How much is free round (s, l), m (outside the grid nothing is). */
  room(s: number, l: number): number {
    this.measure();
    const i = Math.floor((s - this.s0) / CELL), j = Math.floor((l - this.l0) / CELL);
    return i < 0 || j < 0 || i >= this.ns || j >= this.nl ? 0 : this.far[i * this.nl + j]! - CELL / 2;
  }
  /** Is all within r of a point free? */
  at(s: number, l: number, r: number): boolean { return this.room(s, l) >= r; }
  /** Is the box free? */
  box(sa: number, sb: number, la: number, lb: number): boolean {
    const i0 = Math.floor((sa - this.s0) / CELL + 0.01), i1 = Math.ceil((sb - this.s0) / CELL - 0.01), j0 = Math.floor((la - this.l0) / CELL + 0.01), j1 = Math.ceil((lb - this.l0) / CELL - 0.01), w = this.nl + 1;
    if (i0 < 0 || j0 < 0 || i1 > this.ns || j1 > this.nl) return false;
    this.measure();
    return this.sum[i1 * w + j1]! - this.sum[i0 * w + j1]! - this.sum[i1 * w + j0]! + this.sum[i0 * w + j0]! === 0;
  }
}

/** Ground a hit needs before it, behind it and to its sides, for a wall never to be in its way, m. */
function berth(f: Feature): readonly [number, number, number] {
  const half = f.width / 2;
  if (f.sculpt) return [30, 30, half + 32]; // (a monster's snow runs out wide)
  if (f.runIn !== undefined) return [20, 24, half + 5];
  switch (f.kind) {
    case 'rail': case 'box': return [20, 12, half + 5];
    case 'cliff': case 'rockBand': case 'crevasse': return [24, 12, half + 6];
    case 'couloir': return [24, 24, half + (f.deck > 0 ? f.deck : 28) + 4];
    case 'halfpipe': return [24, 20, Math.max(half, 22) + 6];
    case 'windLip': case 'quarter': case 'sideHit': case 'bank': return [16, 16, half + 10];
    case 'spine': case 'hip': return [22, 20, half + 7];
    case 'pond': return [22, 20, half + 8];
    case 'pillows': return [16, 14, half + 4];
    default: return [24, 22, half + 6];
  }
}

export class GlacierFace {
  private readonly sheets = new Map<number, Sheet>();

  constructor(private readonly fp: FeaturePlacer, private readonly shape: MountainShape, private readonly seed: number) {}

  /** The ground has changed: all of it is laid out anew. */
  forget(): void { this.sheets.clear(); this.steeps.clear(); }

  private static key(k: number, b: number): number { return k * 65536 + (b + 32768); }

  // --- One section, kept ------------------------------------------------------------------------------

  /** Section (k, b)'s hits, `base` as the slope laid them and the glacier's own behind them. */
  dress(k: number, b: number, base: readonly Feature[]): readonly Feature[] { return this.sheet(k, b, base).list; }

  /** Its walls of ice. */
  walls(k: number, b: number): readonly IceWall[] {
    if (k < 1) return NO_WALLS;
    const sheet = this.sheet(k, b, this.fp.lined(k, b));
    return (sheet.walls ??= this.plansOf(k, b, sheet).flatMap((p) => buildIceWall(this.seed, p)));
  }

  /** The same as the lines they are built from. */
  plans(k: number, b: number): readonly IceWallPlan[] { return k < 1 ? [] : this.plansOf(k, b, this.sheet(k, b, this.fp.lined(k, b))); }

  /** Is section (k, b) laid out here, over these hits, with its walls? */
  has(k: number, b: number, base: readonly Feature[]): boolean {
    const got = this.sheets.get(GlacierFace.key(k, b));
    return got !== undefined && got.base === base && got.walls !== null;
  }

  /** Section (k, b) as laid out on the mountain thread. */
  adopt(k: number, b: number, base: readonly Feature[], own: readonly Feature[], walls: readonly IceWall[]): void {
    if (!this.has(k, b, base)) this.keep(GlacierFace.key(k, b), { base, list: own.length ? [...base, ...own] : base, fins: null, walls, plans: null });
  }

  private sheet(k: number, b: number, base: readonly Feature[]): Sheet {
    const key = GlacierFace.key(k, b), got = this.sheets.get(key);
    if (got && got.base === base) return got;
    const { hits, fins } = this.cracks(k, b);
    const sheet: Sheet = { base, list: hits.length ? [...base, ...hits] : base, fins, walls: null, plans: null };
    this.keep(key, sheet);
    return sheet;
  }

  private keep(key: number, sheet: Sheet): void {
    if (this.sheets.size > SECTIONS_KEPT && !this.sheets.has(key)) this.sheets.delete(this.sheets.keys().next().value!);
    this.sheets.set(key, sheet);
  }

  // --- What the ice does where ------------------------------------------------------------------------

  private rnd(k: number, b: number, i: number): number { return (hash2(hash2(this.seed ^ 0x91ac1e, k * 8192 + b), i) >>> 8) / 16777216; }

  /** How far a section falls, metres a metre, by the great shapes of its ground. */
  private steep(k: number, b: number): number {
    const key = GlacierFace.key(k, b);
    let v = this.steeps.get(key);
    if (v === undefined) {
      const L = this.fp.sectionLength, s = k * L, l = this.fp.bandCenter(b), y = (at: number): number => {
        let sum = 0;
        for (let q = -1; q <= 1; q++) sum += this.fp.groundOffset(at, l + q * 50);
        return this.fp.runY(at) + sum / 3;
      };
      v = (y(s) - y(s + L)) / L;
      if (this.steeps.size > 1024) this.steeps.clear();
      this.steeps.set(key, v);
    }
    return v;
  }
  private readonly steeps = new Map<number, number>();

  /** Which section of a step breaks: the steepest, give or take. (Two faces side by side share their steps, so an icefall runs on across them.) */
  private breaks(step: number, b: number): number {
    const from = step * STEP - (hash2(this.seed ^ 0x57e9, b >> 1) % STEP);
    let at = from, most = -Infinity;
    for (let k = from; k < from + STEP; k++) {
      const v = k < 3 ? -1 : this.steep(k, b) + 0.12 * this.rnd(k, b >> 1, 3);
      if (v > most) { most = v; at = k; }
    }
    return at;
  }

  state(k: number, b: number): IceState {
    if (k * this.fp.sectionLength < SCHRUND_S + SCHRUND_NEAR && (k + 1) * this.fp.sectionLength > SCHRUND_S - SCHRUND_NEAR && k < 3) return 'schrund';
    const off = hash2(this.seed ^ 0x57e9, b >> 1) % STEP, step = Math.floor((k + off) / STEP);
    if (this.breaks(step, b) === k) {
      // (turn about down a face, and where one breaks its neighbour does the other)
      return ((step + b + (hash2(this.seed ^ 0x3f1d, step >> 2) & 1)) & 1) === 0 ? 'canyon' : 'icefall';
    }
    return this.breaks(Math.floor((k + 1 + off) / STEP), b) === k + 1 ? 'roll' : 'firn';
  }

  // --- The ground that is free ------------------------------------------------------------------------

  /** Everything laid out that reaches section (k, b): the face's own, and what stands across its two seams. */
  private around(k: number, b: number): Feature[] {
    const fp = this.fp, L = fp.sectionLength, l0 = fp.bandCenter(b) - BAND / 2, out: Feature[] = [];
    for (let q = Math.max(1, k - 1); q <= k + 1; q++) {
      out.push(...fp.lined(q, b));
      // (the lines that link hits stay inside their own band: laidOut has all that can reach over)
      for (const c of [b - 1, b + 1]) for (const f of fp.laidOut(q, c)) {
        const [, , side] = berth(f);
        if (f.lateral + side > l0 && f.lateral - side < l0 + BAND + OVER) out.push(f);
      }
    }
    return out.filter((f) => f.s < (k + 1) * L + 60 && f.s + f.length > k * L - 60);
  }

  /** The section's ground: `wall` as a wall needs it (clear of run-ins, flights and run-outs), else as a crevasse does. */
  private ground(k: number, b: number, hits: readonly Feature[], wall: boolean): Free {
    const fp = this.fp, L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b), free = new Free(s0, bc - BAND / 2, L), l0 = free.l0, l1 = l0 + BAND + OVER;
    for (const f of hits) {
      if (f.kind === 'glade') {
        // (the trees are gone, so a glade is open ground, but a trail through one stays a line)
        if (f.trail) for (let u = 0; u < f.length; u += CELL) { const c = trailAt(f.trail, u); free.take(f.s + u, f.s + u + CELL, c - 9, c + 9); }
        continue;
      }
      const [before, after, side] = berth(f), skew = Math.abs(f.skew ?? 0) / 2;
      if (wall) free.take(f.s - before, f.s + f.length + after, f.lateral - side - skew, f.lateral + side + skew);
      // (riders come off a crevasse straight, so beside one there need be no more than its own edge)
      else { const near = f.sculpt || f.kind === 'couloir' || f.kind === 'halfpipe' ? side - 2 : f.width / 2 + 3; free.take(f.s - 12, f.s + f.length + (f.runIn !== undefined || f.kind === 'cliff' ? 26 : 12), f.lateral - near - skew, f.lateral + near + skew); }
    }
    const tunnels = fp.tunnels;
    for (let q = Math.max(1, k - 1); q <= k + 1; q++) for (const t of tunnels.tunnels(q, b)) {
      const side = tunnels.sideOf(t) + 2, a = tunnels.at(t, t.routes[0]!, t.sa + (t.routes[0]!.from ?? 0)).c, e = t.end !== undefined ? t.l : tunnels.at(t, t.routes[0]!, t.sb).c;
      free.take(t.sa - 4, t.sb + 4, t.l - side, t.l + side);
      free.take(t.sa - 45, t.sa + 4, a - 13, a + 13);
      free.take(t.sb - 4, t.sb + 60, e - 13, e + 13);
    }
    // The open lane down the band.
    for (let i = 0; i < free.ns; i++) { const s = s0 + i * CELL, c = fp.corridorCenter(s + CELL / 2, b); free.take(s, s + CELL, c - LANE, c + LANE); }
    // Roads, ridges and the campaign's tracks, in patches.
    const patch: Feature = { ...PATCH }, step = 8, clear = wall ? TRACK_CLEAR : 25;
    for (let s = s0; s < s0 + L; s += step) for (let l = l0; l < l1; l += step) {
      if (free.none(s, s + step, l, l + step)) continue;
      patch.s = s + step / 2; patch.lateral = l + step / 2; patch.width = step;
      if (!fp.wildGround(patch.s, patch.lateral, clear) || fp.blocked(patch, 2) || this.shape.own(patch.s, patch.lateral) < 0.75) free.take(s, s + step, l, l + step);
    }
    for (const p of fp.peaks) free.take(p.s - 60, p.s + 60, p.l - 70, p.l + 70);
    if (wall) {
      free.take(s0, s0 + ENDS, l0, l1); free.take(s0 + L - ENDS, s0 + L, l0, l1);
      free.take(s0, s0 + L, l0, l0 + LEFT);
    }
    return free;
  }

  /** The snow's height at (s, l) with the hits laid there, m. */
  private snow(hits: readonly Feature[], s: number, l: number): number {
    let h = this.fp.runY(s) + this.fp.groundOffset(s, l);
    for (let i = 0; i < hits.length; i++) {
      const f = hits[i]!;
      if (s > f.s && s < f.s + f.length && f.kind !== 'rail' && f.kind !== 'box' && f.kind !== 'glade' && Math.abs(l - f.lateral) < f.width / 2 + 45) h += this.fp.heightAt(f, s - f.s, l);
    }
    return h;
  }

  /** Can a rider at (from, l) see something `top` metres high at (s, at)? */
  private seen(hits: readonly Feature[], from: number, l: number, s: number, at: number, top: number): boolean {
    const y0 = this.snow(hits, from, l) + EYE, y1 = this.snow(hits, s, at) + top;
    for (let i = 1; i < 12; i++) { const t = i / 12; if (this.snow(hits, from + (s - from) * t, l + (at - l) * t) + 0.3 > y0 + (y1 - y0) * t) return false; }
    return true;
  }

  // --- Crevasses ---------------------------------------------------------------------------------------

  private crack(k: number, b: number, lip: number, l: number, width: number, [D, slot, inRun, landing, deck]: readonly number[]): Feature {
    return {
      kind: 'crevasse', id: 2 ** 48 + k * 64 * 65536 + (b + 32768), s: lip - inRun!, lateral: l, length: inRun! + slot! + landing! + deck!, width, height: D!, inRun: inRun!, deck: deck!, landing: landing!, slot: slot!,
      knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true, glacier: true,
    };
  }

  /** Levels f's ground: false where that would take more than shovels, the mountain's own shape being too uneven there. */
  private level(f: Feature, bare: Map<number, number>): boolean {
    // (places tried lie on a grid of 2.5 by 25 cm, and one is asked for again and again as the widths are gone through)
    const o = (s: number, l: number): number => {
      const key = Math.round(s * 40) * 4194304 + Math.round(l * 4);
      let v = bare.get(key);
      if (v === undefined) bare.set(key, (v = this.fp.groundOffset(s, l)));
      return v;
    }, g: number[] = [];
    for (const s of [f.s, f.s + f.length / 2, f.s + f.length]) for (let q = -1; q <= 1; q++) { const l = f.lateral + (q * f.width) / 2; g.push((o(s - 5, l) + o(s, l) + o(s + 5, l) + o(s, l - 3) + o(s, l + 3)) / 5); }
    f.grade = g;
    for (let i = 1; i < 6; i++) for (let q = -2; q <= 2; q++) if (Math.abs(this.fp.levelled(f, (i / 6) * f.length, f.lateral + q * (f.width / 4 + 1))) > LEVEL) return false;
    return true;
  }

  /** The snow down one line, worked out once a metre (straight between). */
  private down(hits: readonly Feature[], from: number, l: number): (s: number) => number {
    const near = hits.filter((f) => Math.abs(l - f.lateral) < f.width / 2 + 45), kept = new Float64Array(420).fill(NaN), at = (i: number): number => {
      const v = kept[i];
      return v === undefined ? this.snow(near, from + i, l) : v === v ? v : (kept[i] = this.snow(near, from + i, l));
    };
    return (s) => { const x = s - from, i = Math.floor(x), t = x - i; return at(i) * (1 - t) + at(i + 1) * t; };
  }

  /**
   * Does everybody who comes straight down onto it, slow or fast, land softly beyond it, wherever on its run-in their board
   * leaves the snow, and does nobody fly off a roll beside it? `ground`: the snow on the line, dl off its middle, without it.
   */
  private rides(f: Feature, ground: (s: number) => number, dl: number): boolean {
    const lip = f.s + f.inRun, slot = f.slot!, cp = Math.cos(this.fp.pitchAt(lip)), l = f.lateral + dl;
    // (the slot itself is no ground to land on, so none to measure a slope over either: straight from lip to lip)
    const y = (s: number): number => {
      const u = s - f.s, v = u - f.inRun;
      return ground(s) + (u <= 0 || u >= f.length ? 0 : v >= 0 && v < slot ? f.height * (1 - (0.9 * v) / slot) + this.fp.levelled(f, u, l) : this.fp.heightAt(f, u, l));
    };
    const off = (g: (s: number) => number, s: number): number => Math.atan((g(s) - g(s - 3)) / (3 * cp)), edge = lip + slot + 0.1;
    /** How hard whoever leaves the snow at s with v lands: Infinity if they do not come clear over the far edge. */
    const lands = (s: number, v: number): number => this.flight(y, cp, s, off(y, s), v, lip, edge);
    // Off every spot of its run-in, and off any roll above it: they come down on it steeper than the slope is.
    for (let s = f.s - RUN_IN; ; s += 4) {
      const at = Math.min(s, lip - PAST_POINT);
      for (let i = 0; i < SPEEDS.length; i++) {
        const hit = lands(at, SPEEDS[i]!);
        if (hit <= INTO[i]!) continue;
        // (many a roll of the mountain throws a fast rider that hard by itself: the crevasse must not make it worse)
        if (hit === Infinity || s >= f.s || hit > Math.max(ROLL, this.flight(ground, cp, at, off(ground, at), SPEEDS[i]!) + 0.6)) return false;
      }
      if (s >= lip) break;
    }
    // Nor may its run-out throw them again harder than that, or the ground below it harder than it did.
    for (let s = lip + slot + 4; s < f.s + f.length + RUN_OUT; s += 4) for (let i = 0; i < SPEEDS.length; i += 2) {
      const hit = this.flight(y, cp, s, off(y, s), SPEEDS[i]!);
      if (hit > INTO[i]! && (s < f.s + f.length - 4 || hit > this.flight(ground, cp, s, off(ground, s), SPEEDS[i]!) + 0.3)) return false;
    }
    return true;
  }

  /**
   * How hard whoever rides off the snow y at s0 comes down on it, m/s into the slope. landingHit, but falling as riders do
   * who did not jump (SnowboardPhysics airHold): near the snow at twice their weight, from 5 m over it (and over the open
   * slot from lip to edge) at their own. Infinity: in the slot, or not clear over its edge.
   */
  private flight(y: (s: number) => number, cp: number, s0: number, a: number, v: number, lip = Infinity, edge = Infinity): number {
    const vx = v * Math.cos(a), dt = 0.04;
    let h = y(s0), vy = v * Math.sin(a), s = s0, snow = h;
    for (let i = 0; i < 75; i++) {
      const open = s > lip && s < edge ? 10 : 0, over = h - snow + open, before = s;
      vy -= 9.81 * (1 + Math.max(0, Math.min(1, (5 - over) / 3))) * dt;
      h += vy * dt; s += (vx * dt) / cp;
      snow = y(s);
      if (before < edge && s >= edge && h + ((edge - s) / (s - before)) * vy * dt < y(edge) + CLEAR) return Infinity;
      if (i < 2 || h > snow || (s > lip && s < edge)) continue;
      const slope = (y(s + 3) - y(s - 3)) / (6 * cp);
      return Math.abs(slope * vx - vy) / Math.hypot(slope, 1);
    }
    return Infinity;
  }

  /** Section (k, b)'s crevasses, and the fins of ice that mark their ends from afar. */
  private cracks(k: number, b: number): { hits: Feature[]; fins: Point[][] } {
    const out: Feature[] = [], fins: Point[][] = [], all = { hits: out, fins };
    if (k < 1 || !this.open(k, b)) return all;
    const state = this.state(k, b), schrund = state === 'schrund', most = state === 'roll' ? 3 : 2;
    const fp = this.fp, L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b), hits = this.around(k, b), free = this.ground(k, b, hits, false);
    let tall: Free | null = null; // (where walls may stand)
    type Laid = { f: Feature; fins: Point[][] };
    const bare = new Map<number, number>(), lines = new Map<number, (s: number) => number>(), line = (l: number): ((s: number) => number) => {
      let y = lines.get(l);
      if (!y) lines.set(l, (y = this.down(hits, s0 - 40, l)));
      return y;
    };
    /** One with its run-in starting at (s, l), as big and as wide as goes there. */
    const lay = (s: number, l: number): Laid | null => {
      for (const form of CRACKS) for (const width of schrund ? [90, 72, 56, 42, 30, 22, 17, 14] : [44, 36, 28, 22, 17, 14]) {
        const f = this.crack(k, b, s + form[2]!, l, width, form), lip = s + f.inRun, out = Math.round(width * 0.3), side = width / 2 + 6;
        if (Math.abs(l - bc) + side > 86 || f.s + f.length > s0 + L - 20 || !free.box(s, s + f.length, l - side, l + side) || fp.tunnels.overPullout(lip, l)) continue;
        // Its fins: at least one has to stand, and be in sight in time. (Asked before the ride, which costs far more.)
        const ends: Point[][] = [];
        for (const sd of [-1, 1]) for (const past of [8, 10, 13, 17, 22, 28]) {
          const c = l + sd * (width / 2 + past), fin = [-9, 1, 11].map((u, q): Point => ({ s: lip + u, l: c + (q - 1) * 1.5 * sd, h: 8, w: 6 }));
          if (fin.every((p) => free.at(p.s, p.l, 2.5)) && (tall ??= this.ground(k, b, hits, true)) && fin.every((p) => tall!.at(p.s, p.l, 1))) { ends.push(fin); break; }
        }
        if (!ends.length || !this.level(f, bare) || ![0, -out, out].every((dl) => this.rides(f, line(l + dl), dl))) continue;
        if (ends.some((fin) => [0, 10, 20].some((n) => this.seen(hits, lip - SIGHT + n, l, lip + 1, fin[1]!.l, 7)))) return { f, fins: ends };
      }
      return null;
    };
    // Down every line across the face, as many as fit one below the other; the line with the most is taken, then what is left beside it.
    const first = Math.floor(this.rnd(k, b, 11) * 41), shift = Math.floor(this.rnd(k, b, 12) * 4);
    const none = new Set<number>();
    for (let round = 0; round < 2 && out.length < most; round++) {
      let best: Laid[] = [], score = 0;
      for (let i = 0; i < 41; i++) {
        const l = bc + (((first + i * 11) % 41) - 20) * 4, got: Laid[] = [];
        for (let s = s0 + 14 + shift + PAST_POINT; s < s0 + L - 64 && got.length < most - out.length; ) {
          const last = got[got.length - 1]?.f;
          if (last && s > last.s + PACK_FAR) break;
          // (where none went in the first round none goes in the second: there is only less room)
          const c = none.has(s * 1024 + i) ? null : lay(s, l);
          if (!c) none.add(s * 1024 + i);
          if (c) { got.push(c); s += Math.ceil(c.f.length) + APART; } else s += 5;
        }
        const v = got.reduce((n, c) => n + 60 + c.f.width, 0);
        if (v > score) { score = v; best = got; }
      }
      if (!best.length) break;
      for (const c of best) {
        c.f.id += out.length * 65536; out.push(c.f); fins.push(...c.fins);
        free.take(c.f.s - 12, c.f.s + c.f.length + 12, c.f.lateral - c.f.width / 2 - 16, c.f.lateral + c.f.width / 2 + 16);
      }
    }
    return all;
  }

  /** Is this section the glacier's at all (no track over all of it, not up on a ridge)? */
  private open(k: number, b: number): boolean {
    const s = (k + 0.5) * this.fp.sectionLength, l = this.fp.bandCenter(b);
    return this.fp.wildGround(s, l) && (!this.shape.onRidge(s + 100, l) || !this.shape.onRidge(s + 100, l - 70) || !this.shape.onRidge(s + 100, l + 70));
  }

  // --- Walls -------------------------------------------------------------------------------------------

  private plansOf(k: number, b: number, sheet: Sheet): readonly IceWallPlan[] {
    if (sheet.plans) return sheet.plans;
    const lines: Point[][] = [], cracks = sheet.fins ? { hits: sheet.list.slice(sheet.base.length), fins: sheet.fins } : this.cracks(k, b);
    lines.push(...cracks.fins);
    if (this.open(k, b)) this.raise(k, b, [...this.around(k, b), ...cracks.hits], lines);
    let n = 0;
    return (sheet.plans = lines.map((path) => ({ id: (k * 64 + n++) * 65536 + (b + 32768), path })));
  }

  /** The section's walls, into `lines` (which has its fins already). */
  private raise(k: number, b: number, hits: readonly Feature[], lines: Point[][]): void {
    const fp = this.fp, L = fp.sectionLength, s0 = k * L, free = this.ground(k, b, hits, true), state = this.state(k, b), rnd = (i: number): number => this.rnd(k, b, 100 + i);
    const big = 0.85 + 0.35 * fp.difficulty(k);
    const taken = (path: readonly Point[]): void => { for (const p of between(path)) free.round(p.s, p.l, p.w / 2 + RAMP); };
    const fits = (path: readonly Point[]): boolean => between(path).every((p) => free.at(p.s, p.l, p.w / 2 + FOOT));
    const add = (path: Point[]): void => {
      for (const p of path) p.h *= 0.5 + 0.5 * smooth((this.shape.own(p.s, p.l) - 0.75) / 0.25); // (lower toward a ridge)
      lines.push(path);
      taken(path);
    };
    /** Is a wall this high at its start in sight in time for whoever comes straight down at it? */
    const shown = (p: Point): boolean => this.seen(hits, p.s - SIGHT, p.l, p.s, p.l, p.h * 0.8);
    lines.forEach(taken);
    // (where the hits leave no room for a canyon the ice breaks into a fall instead)
    const fall = state === 'icefall' || (state === 'canyon' && !this.canyon(k, b, free, fits, add, big));
    if (fall) {
      // Ranks across the face, their walls at a slant, so whoever comes at one is led along it into the ramp beside it.
      const high = Math.floor(rnd(1) * 3);
      for (let r = 0; r < 3; r++) {
        const at = s0 + 48 + r * 78 + (rnd(2 + r) - 0.5) * 16;
        let tall = r === high;
        for (let i = 0; i < 90; i++) {
          const small = Math.floor(i / 18), long = 42 - 6 * small, way = rnd(2000 + r * 100 + i) < 0.5 ? -1 : 1, slant = 0.5 + 0.45 * rnd(2400 + r * 100 + i);
          const l = free.l0 + LEFT + 5 + rnd(2800 + r * 100 + i) * (BAND + OVER - LEFT - 10), s = at + (rnd(3200 + r * 100 + i) - 0.5) * (30 + 8 * small), n = Math.max(1, Math.round(long / 13)), ds = long * slant / Math.hypot(1, slant), dl = long / Math.hypot(1, slant);
          const w = Math.max(6, 11 - small * 1.4 + 2 * rnd(3600 + r * 100 + i)), h = (10 + 6 * rnd(4000 + r * 100 + i)) * big, path: Point[] = [];
          for (let q = 0; q <= n; q++) path.push({ s: s + (ds * q) / n, l: l + way * (dl * q) / n + 1.6 * Math.sin(q * 2 + r), h, w });
          if (!fits(path) || !shown(path[0]!)) continue;
          if (tall) { tall = false; for (const p of path) { p.h *= 1.6; p.w = Math.min(14, p.w * 1.15); } }
          add(path);
        }
      }
    }
    // Walls down the fall line, winding between the hits, and single towers in what gaps are left.
    // (a fall is broken through and through: whatever its ranks left free has a tower on it)
    const along = fall ? 3 : state === 'canyon' ? 2 : 3, towers = fall ? 10 : 2, tries = fall ? 260 : 60;
    for (let i = 0; i < along; i++) {
      const wide = 7 + 2.5 * rnd(20 + i), w = i === 0 ? wide : 6, path = this.thread(free, w / 2 + FOOT, 28, 46 + 60 * rnd(30 + i), rnd(40 + i));
      if (path) { const h = (fall ? 12 + 5 * rnd(50 + i) : 8 + 5 * rnd(50 + i)) * big; add(path.map((p) => ({ ...p, h, w }))); }
    }
    for (let i = 0, n = 0; i < tries && n < towers; i++) {
      const w = Math.max(6, 11 - i * 0.12 + 2 * rnd(5000 + i)), h = (fall ? 12 + 7 * rnd(5300 + i) : 10 + 6 * rnd(5300 + i)) * big, s = s0 + 24 + rnd(5600 + i) * (L - 48), l = free.l0 + LEFT + 8 + rnd(5900 + i) * (BAND + OVER - LEFT - 16), t = (rnd(6200 + i) - 0.5) * 10;
      const path: Point[] = [-1, 0, 1].map((q) => ({ s: s + q * 8.5, l: l + q * t, h, w }));
      if (!fits(path) || !shown(path[0]!)) continue;
      add(path);
      n++;
    }
  }

  /**
   * A blue canyon: two walls 24 to 40 m apart, 80 to 150 m down the hill, winding like the lane they stand round,
   * or like a line of their own beside it. Where a hit needs the ground of a wall that wall has a gap.
   */
  private canyon(k: number, b: number, free: Free, fits: (path: readonly Point[]) => boolean, add: (path: Point[]) => void, big: number): boolean {
    const fp = this.fp, L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b), rnd = (i: number): number => this.rnd(k, b, 60 + i);
    const w = 7.5 + 2 * rnd(1), h = (10 + 5 * rnd(2)) * big, swing = 5 + 5 * rnd(3), phase = rnd(4) * 6.3;
    const middles: ((s: number) => number)[] = [(s) => fp.corridorCenter(s, b)];
    for (let i = 0; i < 26; i++) middles.push((s) => bc - 60 + i * 5 + (i & 1) * swing * Math.sin(s / 38 + phase));
    let best: Point[][] = [], score = 0;
    for (const mid of middles) for (const long of [150, 120, 90]) for (let sa = s0 + ENDS + 8; sa + long <= s0 + L - 34; sa += 10) {
      const sides = [-1, 1].map((sd) => this.bank(free, sa, long, mid, sd, w, h));
      const [a, c] = sides as [typeof sides[0], typeof sides[0]], least = Math.min(a.sum, c.sum), v = least * 2 + a.sum + c.sum - 12 * (a.runs.length + c.runs.length);
      if (least < 0.5 * long || least < 50 || v <= score) continue;
      score = v; best = [...a.runs, ...c.runs];
    }
    // (its two walls stand closer to each other than any others may: both are measured before either takes its ground)
    best.forEach((p) => add(p));
    return best.length > 0;
  }

  /** One wall of a canyon, on side sd of its middle: 12 to 20 m off it, wherever between that leaves it the least broken. Its pieces, and how many metres they are. */
  private bank(free: Free, sa: number, long: number, mid: (s: number) => number, sd: number, w: number, h: number): { runs: Point[][]; sum: number } {
    const STEP_S = 5, GAPS = 5, n = Math.round(long / STEP_S), best = new Float32Array((n + 1) * GAPS), from = new Int8Array(best.length), ok = new Uint8Array(best.length), off = (g: number): number => 12.5 + g * 2;
    for (let i = 0; i <= n; i++) for (let g = 0; g < GAPS; g++) {
      const c = i * GAPS + g, s = sa + i * STEP_S;
      ok[c] = free.at(s, mid(s) + sd * (off(g) + w / 2), w / 2 + FOOT) ? 1 : 0;
      let v = 0;
      if (i > 0) { v = -1; for (let q = Math.max(0, g - 1); q <= Math.min(GAPS - 1, g + 1); q++) { const x = best[c - GAPS + q - g]! - (q === g ? 0 : 0.1) + (ok[c] && ok[c - GAPS + q - g] ? 0.5 : 0); if (x > v) { v = x; from[c] = q; } } }
      best[c] = v + ok[c]!;
    }
    let g = 0;
    for (let q = 1; q < GAPS; q++) if (best[n * GAPS + q]! > best[n * GAPS + g]!) g = q;
    const runs: Point[][] = [];
    let run: Point[] = [], sum = 0;
    for (let i = n; i >= -1; i--) {
      if (i >= 0 && ok[i * GAPS + g]) run.unshift({ s: sa + i * STEP_S, l: mid(sa + i * STEP_S) + sd * (off(g) + w / 2), h, w });
      else {
        // (no piece shorter than a tower; every other point is enough to draw the line by)
        if (run.length >= 5) { sum += (run.length - 1) * STEP_S; runs.unshift(run.filter((_, q) => q % 2 === 0 || q === run.length - 1)); }
        run = [];
      }
      if (i > 0) g = from[i * GAPS + g]!;
    }
    return { runs, sum };
  }

  /** The way down through the free ground that is the longest and straightest, `r` clear to either side: at least `least` and at most `most` metres of it. */
  private thread(free: Free, r: number, least: number, most: number, where: number): Point[] | null {
    const { ns, nl } = free, far = new Float32Array(ns * nl), to = new Int8Array(ns * nl);
    let top = 0;
    for (let i = ns - 1; i >= 0; i--) for (let j = 0; j < nl; j++) {
      const c = i * nl + j;
      if (!free.at(free.s0 + (i + 0.5) * CELL, free.l0 + (j + 0.5) * CELL, r)) continue;
      let v = 0, d = 0;
      if (i + 1 < ns) for (let q = -1; q <= 1; q++) {
        const n = j + q;
        if (n < 0 || n >= nl) continue;
        // (it goes on the way it went; a bend costs a little of its length)
        const x = far[c + nl + q]! - (q === 0 ? 0 : 0.2) - (to[c + nl + q] === q ? 0 : 0.35);
        if (x > v) { v = x; d = q; }
      }
      far[c] = v + 1; to[c] = d;
      if (v + 1 > top) top = v + 1;
    }
    if (top * CELL < least) return null;
    // Any that is long enough will do as well as the longest: which one is the section's own choice.
    const good: number[] = [], enough = Math.min(top - 0.01, Math.max(least / CELL, Math.min(most / CELL, 0.8 * top)));
    for (let c = 0; c < far.length; c++) if (far[c]! >= enough) good.push(c);
    let c = good[Math.floor(where * good.length)]!;
    const cells: number[] = [c];
    while (cells.length * CELL < most && c + nl < far.length && far[c + nl + to[c]!]! > 0 && far[c]! > 1) cells.push((c += nl + to[c]!));
    const path: Point[] = [], n = Math.max(2, Math.round(((cells.length - 1) * CELL) / 12));
    for (let q = 0; q <= n; q++) {
      const at = (q / n) * (cells.length - 1), i = Math.round(at);
      let l = 0, m = 0;
      for (let e = Math.max(0, i - 1); e <= Math.min(cells.length - 1, i + 1); e++) { l += free.l0 + ((cells[e]! % nl) + 0.5) * CELL; m++; }
      path.push({ s: free.s0 + (Math.floor(cells[0]! / nl) + at + 0.5) * CELL, l: l / m, h: 0, w: 0 });
    }
    return path;
  }
}

const PATCH: Feature = {
  kind: 'roller', id: 0, s: 0, length: 0, lateral: 0, width: 0, height: 0, inRun: 0, deck: 0, landing: 0, knuckleHeight: 0, count: 0, side: 1,
  topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false,
};

/** A path's points with some between them, 4 m apart at most. */
function between(path: readonly Point[]): Point[] {
  const out: Point[] = [path[0]!];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, n = Math.ceil(Math.hypot(b.s - a.s, b.l - a.l) / 4);
    for (let q = 1; q <= n; q++) { const t = q / n; out.push({ s: a.s + (b.s - a.s) * t, l: a.l + (b.l - a.l) * t, h: a.h + (b.h - a.h) * t, w: a.w + (b.w - a.w) * t }); }
  }
  return out;
}
