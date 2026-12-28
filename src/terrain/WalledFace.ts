import { BAND, type Feature, type FeaturePlacer } from './FeaturePlacer';
import { buildIceWall, type IceWall, type IceWallPlan } from './IceWalls';
import type { MountainShape } from './MountainShape';
import { SECTIONS_KEPT } from './Tunnels';
import { trailAt } from './WildLines';

/**
 * A face of the giant mountain with walls of its own on it (GlacierFace's ice, CanyonFace's black rock).
 * They are laid after every hit, flow line and tunnel, only on ground those left free: nothing laid
 * before them moves. Every section is laid out alone, from what the sections round it have (never from
 * their walls), so it does not matter which is asked for first. Reads the seed-made ground only.
 */

/** The grid a section's free ground is kept on, m, and how far into the next face it reaches (its walls may stand on the seam). */
export const CELL = 2, OVER = 10;
/** Walls keep this far off their section's ends; and to the left and right this far off its bounds, so no two sections' walls stand closer than a ramp. */
export const ENDS = 9, LEFT = 28;
/** Between two walls there is always a ramp this wide, m, or they are one. */
export const RAMP = 18;
/** Half the open lane down every band (round its corridor, which wanders), m. */
const LANE = 12.5;
/** A wall's blocks reach this far past half its thickness: they jut and lean, and pieces lie at its foot, m. */
export const FOOT = 2;
/** Half the way that stays open down every bed that lets a hollow out (WaysOut), m: between walls, and beside a rail. */
const BED_WALL = 13, BED_RAIL = 9, BED_CUT = 6;
/** A wall's gap reaches so far to either side of where it has to be, m. */
export const GAP = FOOT + BED_CUT;
/** From this far above, m, a wall has to be in sight, from an eye this high. */
export const SIGHT = 90;
const EYE = 1.9;

const NO_WALLS: readonly IceWall[] = [];
/** `on` (first or last of a path): the wall does not end there but goes on in the next section, from the very same point. `g`: height of the snow, m, where the crest is to run on in one line whatever the ground does. */
export interface Point { s: number; l: number; h: number; w: number; on?: boolean; g?: number }
/** How high a short piece of stone stands, over its length, and the shortest there is, m. */
const OUTCROP = 0.3, STUMP = 16;
const NO_DAMS: readonly Point[] = [];
/** Where a gorge begins, how long it is, and the line half way between its walls. */
export interface Gorge { sa: number; long: number; mid: (s: number) => number }
/** What a face adds to a section's hits, and walls that belong to those. */
export interface Own { hits: Feature[]; fins: Point[][] }
/** What is laid out for one section, over the hits it was laid out round. */
interface Sheet { base: readonly Feature[]; list: readonly Feature[]; fins: readonly Point[][] | null; walls: readonly IceWall[] | null; plans: readonly IceWallPlan[] | null }

export const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** The ground of one section, cell by cell: taken where something already stands, is flown over or ridden up to. */
export class Free {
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

export abstract class WalledFace {
  private readonly sheets = new Map<number, Sheet>();

  constructor(protected readonly fp: FeaturePlacer, protected readonly shape: MountainShape, protected readonly seed: number) {}

  /** Are its walls of black rock (else of ice)? */
  protected readonly stone: boolean = false;
  /** Its walls stand this far from a campaign track's sections, m; its hits may come nearer. */
  protected readonly trackClear: number = 62;
  /** Is all it lays laid clear of the ways out of the hollows (else only its walls are cut there, and its hits stay where they were before there were any)? */
  protected readonly minds: boolean = true;
  /** Section (k, b)'s own hits, and the walls that belong to them. */
  protected abstract own(k: number, b: number): Own;
  /** The section's walls round these hits, into `lines` (which has its fins already). */
  protected abstract raise(k: number, b: number, hits: readonly Feature[], lines: Point[][]): void;

  /** The ground has changed: all of it is laid out anew. */
  forget(): void { this.sheets.clear(); }

  protected static key(k: number, b: number): number { return k * 65536 + (b + 32768); }

  // --- One section, kept ------------------------------------------------------------------------------

  /** Section (k, b)'s hits, `base` as the slope laid them and the face's own behind them. */
  dress(k: number, b: number, base: readonly Feature[]): readonly Feature[] { return this.sheet(k, b, base).list; }

  /** Its walls. */
  walls(k: number, b: number): readonly IceWall[] {
    if (k < 1) return NO_WALLS;
    const sheet = this.sheet(k, b, this.fp.lined(k, b));
    return (sheet.walls ??= this.built(this.plansOf(k, b, sheet).flatMap((p) => buildIceWall(this.seed, p))));
  }

  /** Its pieces as they are to be drawn. */
  protected built(pieces: IceWall[]): readonly IceWall[] { return pieces; }

  /** The same as the lines they are built from. */
  plans(k: number, b: number): readonly IceWallPlan[] { return k < 1 ? [] : this.plansOf(k, b, this.sheet(k, b, this.fp.lined(k, b))); }

  /** Is section (k, b) laid out here, over these hits, with its walls? */
  has(k: number, b: number, base: readonly Feature[]): boolean {
    const got = this.sheets.get(WalledFace.key(k, b));
    return got !== undefined && got.base === base && got.walls !== null;
  }

  /** Section (k, b) as laid out on the mountain thread. */
  adopt(k: number, b: number, base: readonly Feature[], own: readonly Feature[], walls: readonly IceWall[]): void {
    if (!this.has(k, b, base)) this.keep(WalledFace.key(k, b), { base, list: own.length ? [...base, ...own] : base, fins: null, walls, plans: null });
  }

  private sheet(k: number, b: number, base: readonly Feature[]): Sheet {
    const key = WalledFace.key(k, b), got = this.sheets.get(key);
    if (got && got.base === base) return got;
    const { hits, fins } = this.own(k, b);
    const sheet: Sheet = { base, list: hits.length ? [...base, ...hits] : base, fins, walls: null, plans: null };
    this.keep(key, sheet);
    return sheet;
  }

  /** The face's own hits in section (k, b), and the walls that belong to them. */
  protected laid(k: number, b: number): { hits: readonly Feature[]; fins: readonly Point[][] } {
    const { list, base, fins } = this.sheet(k, b, this.fp.lined(k, b));
    return { hits: list.slice(base.length), fins: fins ?? this.own(k, b).fins };
  }

  private keep(key: number, sheet: Sheet): void {
    if (this.sheets.size > SECTIONS_KEPT && !this.sheets.has(key)) this.sheets.delete(this.sheets.keys().next().value!);
    this.sheets.set(key, sheet);
  }

  // --- The ground that is free ------------------------------------------------------------------------

  /** Is this section the face's own at all (no track over all of it, not up on a ridge)? */
  protected open(k: number, b: number): boolean {
    const s = (k + 0.5) * this.fp.sectionLength, l = this.fp.bandCenter(b);
    return this.fp.wildGround(s, l) && (!this.shape.onRidge(s + 100, l) || !this.shape.onRidge(s + 100, l - 70) || !this.shape.onRidge(s + 100, l + 70));
  }

  /** Everything laid out that reaches section (k, b): the face's own, and what stands across its two seams. */
  protected around(k: number, b: number): Feature[] {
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

  /** The section's ground: `wall` as a wall needs it (clear of run-ins, flights and run-outs), else as a crevasse or a rail does. `lane`: half the way down that stays open, m. `reach`: from and to where, m past the section's start (walls that go on from section to section), and no edge of it is kept free. `closer`: how much nearer than others a wall may come to the sides of plain hits, m. */
  protected ground(k: number, b: number, hits: readonly Feature[], wall: boolean, lane = LANE, reach?: readonly [number, number], closer = 0): Free {
    const fp = this.fp, s0 = k * fp.sectionLength + (reach ? reach[0] : 0), L = reach ? reach[1] - reach[0] : fp.sectionLength, bc = fp.bandCenter(b), free = new Free(s0, bc - BAND / 2, L), l0 = free.l0, l1 = l0 + BAND + OVER;
    for (const f of hits) {
      if (f.kind === 'glade') {
        // (the trees are gone, so a glade is open ground, but a trail through one stays a line)
        if (f.trail) for (let u = 0; u < f.length; u += CELL) { const c = trailAt(f.trail, u); free.take(f.s + u, f.s + u + CELL, c - 9, c + 9); }
        continue;
      }
      const [before, after, side] = berth(f), skew = Math.abs(f.skew ?? 0) / 2;
      if (wall) { const beside = (side < f.width / 2 + 7 ? Math.max(side - closer, f.width / 2 + 4) : side) + skew; free.take(f.s - before, f.s + f.length + after, f.lateral - beside, f.lateral + beside); }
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
    for (let i = 0; i < free.ns; i++) { const s = s0 + i * CELL, c = fp.corridorCenter(s + CELL / 2, b); free.take(s, s + CELL, c - lane, c + lane); }
    // Roads, ridges and the campaign's tracks, in patches.
    const patch: Feature = { ...PATCH }, step = 8, clear = wall ? this.trackClear : 25;
    for (let s = s0; s < s0 + L; s += step) for (let l = l0; l < l1; l += step) {
      if (free.none(s, s + step, l, l + step)) continue;
      patch.s = s + step / 2; patch.lateral = l + step / 2; patch.width = step;
      if (!fp.wildGround(patch.s, patch.lateral, clear) || fp.blocked(patch, 2) || this.shape.own(patch.s, patch.lateral) < 0.75) free.take(s, s + step, l, l + step);
    }
    // The ways out of the hollows: a wall across one would close it again.
    if (this.minds) for (let i = 0; i < free.ns; i++) for (let j = 0; j < free.nl; j++) {
      const s = s0 + (i + 0.5) * CELL, l = l0 + (j + 0.5) * CELL;
      if (this.shape.wayOff(s, l, true) < (wall ? BED_WALL : BED_RAIL)) free.take(s - 1, s + 1, l - 1, l + 1);
    }
    for (const p of fp.peaks) free.take(p.s - 60, p.s + 60, p.l - 70, p.l + 70);
    if (wall && !reach) {
      free.take(s0, s0 + ENDS, l0, l1); free.take(s0 + L - ENDS, s0 + L, l0, l1);
      free.take(s0, s0 + L, l0, l0 + LEFT);
    }
    return free;
  }

  /** The snow's height at (s, l) with the hits laid there, m. */
  protected snow(hits: readonly Feature[], s: number, l: number): number {
    let h = this.fp.runY(s) + this.fp.groundOffset(s, l);
    for (let i = 0; i < hits.length; i++) {
      const f = hits[i]!;
      if (s > f.s && s < f.s + f.length && f.kind !== 'rail' && f.kind !== 'box' && f.kind !== 'glade' && Math.abs(l - f.lateral) < f.width / 2 + 45) h += this.fp.heightAt(f, s - f.s, l);
    }
    return h;
  }

  /** Can a rider at (from, l) see something `top` metres high at (s, at)? */
  protected seen(hits: readonly Feature[], from: number, l: number, s: number, at: number, top: number): boolean {
    const y0 = this.snow(hits, from, l) + EYE, y1 = this.snow(hits, s, at) + top;
    for (let i = 1; i < 12; i++) { const t = i / 12; if (this.snow(hits, from + (s - from) * t, l + (at - l) * t) + 0.3 > y0 + (y1 - y0) * t) return false; }
    return true;
  }

  // --- Walls -------------------------------------------------------------------------------------------

  private plansOf(k: number, b: number, sheet: Sheet): readonly IceWallPlan[] {
    if (sheet.plans) return sheet.plans;
    const lines: Point[][] = [], own = sheet.fins ? { hits: sheet.list.slice(sheet.base.length), fins: sheet.fins } : this.own(k, b);
    lines.push(...own.fins);
    if (this.open(k, b)) this.raise(k, b, [...this.around(k, b), ...own.hits], lines);
    // (what is left of a cut wall keeps its number, so the walls that stay are the same as ever)
    const plans: IceWallPlan[] = [];
    const gaps = this.dams(lines);
    let n = lines.length;
    lines.forEach((path, i) => this.cut(path, gaps).forEach((run, q) => plans.push({ id: (k * 64 + (q === 0 ? i : n++)) * 65536 + (b + 32768), path: run, ...(this.stone ? { stone: true } : {}), ...(path[0]!.on || path.at(-1)!.on ? { on: [path[0]!.on === true && run[0]!.s === path[0]!.s, path.at(-1)!.on === true && run.at(-1)!.s === path.at(-1)!.s] as const } : {}) })));
    return (sheet.plans = plans);
  }

  /** Where the section's walls would shut the way down and have to have a gap. */
  protected dams(_lines: readonly (readonly Point[])[]): readonly Point[] { return NO_DAMS; }

  /** What is left of a wall where the ways out of the hollows, and its own gaps, go through it: the pieces beside them. */
  private cut(path: Point[], gaps: readonly Point[]): Point[][] {
    const all = between(path);
    const clear = (p: Point): boolean => this.shape.wayOff(p.s, p.l) >= p.w / 2 + FOOT + BED_CUT && gaps.every((g) => Math.hypot(p.s - g.s, p.l - g.l) >= GAP);
    if (all.every(clear)) return [path];
    const runs: Point[][] = [[]];
    for (const p of all) if (clear(p)) runs.at(-1)!.push(p); else if (runs.at(-1)!.length) runs.push([]);
    // (of stone a short piece left standing by itself is an outcrop, no tower, and a stump is none at all)
    const alone = (r: readonly Point[]): boolean => !(r[0] === all[0] && path[0]!.on) && !(r.at(-1) === all.at(-1) && path.at(-1)!.on);
    return runs.filter((r) => r.length >= 4 && !(this.stone && alone(r) && r.at(-1)!.s - r[0]!.s < STUMP)).map((r) => {
      const most = OUTCROP * Math.hypot(r.at(-1)!.s - r[0]!.s, r.at(-1)!.l - r[0]!.l);
      return this.stone && alone(r) && r.some((p) => p.h > most) ? r.map((p) => ({ ...p, h: Math.min(p.h, most) })) : r;
    });
  }

  /**
   * A gorge: two walls 25 m apart or up to `gaps` times 4 m more, winding like the lane they stand round, or like a line of their own beside it, as long
   * (of `longs`, m) and as little broken as goes: where a hit needs the ground of a wall that wall has a gap, but each has to be `least` m long. How it runs, or null.
   */
  protected gorge(k: number, b: number, free: Free, add: (path: Point[]) => void, { w, h, swing, phase, longs, gaps = 5, least: enough = 50, every = 10 }: { w: number; h: number; swing: number; phase: number; longs: readonly number[]; gaps?: number; least?: number; every?: number }): Gorge | null {
    const fp = this.fp, L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b);
    const middles: ((s: number) => number)[] = [(s) => fp.corridorCenter(s, b)];
    for (let i = 0; i < 26; i++) middles.push((s) => bc - 60 + i * 5 + (i & 1) * swing * Math.sin(s / 38 + phase));
    let best: Point[][] = [], score = 0, found: Gorge | null = null;
    for (const mid of middles) for (const long of longs) for (let sa = s0 + ENDS + 8; sa + long <= s0 + L - 34; sa += every) {
      const sides = [-1, 1].map((sd) => this.bank(free, sa, long, mid, sd, w, h, gaps));
      const [a, c] = sides as [typeof sides[0], typeof sides[0]], least = Math.min(a.sum, c.sum), v = least * 2 + a.sum + c.sum - 12 * (a.runs.length + c.runs.length);
      if (least < 0.5 * long || least < enough || v <= score) continue;
      score = v; best = [...a.runs, ...c.runs]; found = { sa, long, mid };
    }
    // (its two walls stand closer to each other than any others may: both are measured before either takes its ground)
    best.forEach((p) => add(p));
    return found;
  }

  /** One wall of a canyon, on side sd of its middle: 12 m off it or up to GAPS times 2 m more, wherever between that leaves it the least broken. Its pieces, and how many metres they are. */
  protected bank(free: Free, sa: number, long: number, mid: (s: number) => number, sd: number, w: number, h: number, GAPS: number): { runs: Point[][]; sum: number } {
    const STEP_S = 5, n = Math.round(long / STEP_S), best = new Float32Array((n + 1) * GAPS), from = new Int8Array(best.length), ok = new Uint8Array(best.length), off = (g: number): number => 12.5 + g * 2;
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
  protected thread(free: Free, r: number, least: number, most: number, where: number): Point[] | null {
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
export function between(path: readonly Point[]): Point[] {
  const out: Point[] = [path[0]!];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, n = Math.ceil(Math.hypot(b.s - a.s, b.l - a.l) / 4);
    for (let q = 1; q <= n; q++) { const t = q / n; out.push({ s: a.s + (b.s - a.s) * t, l: a.l + (b.l - a.l) * t, h: a.h + (b.h - a.h) * t, w: a.w + (b.w - a.w) * t, ...(a.g !== undefined && b.g !== undefined ? { g: a.g + (b.g - a.g) * t } : {}) }); }
  }
  return out;
}
