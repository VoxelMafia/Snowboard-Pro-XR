import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { GroundSample } from '../terrain/Ground';
import { BAND, type Feature, type FeaturePlacer, type Tree } from '../terrain/FeaturePlacer';
import type { IceWall } from '../terrain/IceWalls';
import type { MountainShape } from '../terrain/MountainShape';
import type { Tunnel, Tunnels } from '../terrain/Tunnels';
import { archesOf } from './arches';
import { bandOf, build, number, type Placed, placed } from './LineHits';
import type { LinePlan } from './LinePlan';
import { LINE_SEED, lineAt, lineOf, LINES } from './Lines';

const NONE: readonly never[] = [];
/** Snow left loose where a way is packed, m. */
const PACKED = 0.05;
const keyOf = (k: number, b: number): number => k * 65536 + b + 32768;

/**
 * The mountain with the dream lines on it: whatever it had, and over that each line's new hits and the
 * snow moved for it. Everything the mountain lays out by itself (hits, tunnels, walls) is laid out as if there
 * were no line, so nothing of it moves; tests/dream/lineRules.ts holds every line to that.
 */
export const withLines = <T extends new (...args: any[]) => FeaturePlacer & { readonly shape: MountainShape }>(Mountain: T) => class extends Mountain {
  private readonly lined1337: boolean;
  /** Above 0 while the mountain lays something out: it reads its snow without the lines. */
  private lineOff = 0;
  /** One of the line's own hits is being built: it sees the mountain's, and none of the line's. */
  private lineBuilding = false;
  private lineTunnels: Tunnels | undefined;
  private readonly lineHits = new Map<number, readonly Feature[]>();
  private readonly lineLists = new Map<number, { base: readonly Feature[]; list: readonly Feature[] }>();
  private readonly lineKicks = new Map<number, { base: readonly Feature[]; list: readonly Feature[] }>();
  private readonly lineWoods = new Map<number, { base: readonly Tree[]; list: readonly Tree[] }>();
  private readonly lineArches = new Map<number, { base: readonly Tunnel[]; list: readonly Tunnel[] }>();
  /** Every line's hits by the section that keeps them. */
  private readonly lineSpots = new Map<LinePlan, Map<number, Placed[]>>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- (what a mixin's constructor has to take)
  constructor(...of: any[]) {
    super(...of);
    this.lined1337 = of[0] === LINE_SEED;
  }

  private lineFor(l: number): LinePlan | null { return this.lined1337 ? lineAt(l) : null; }
  /** From here to `lineEnd` the mountain lays out what is its own, and the last answers about hits near a point count no more. */
  private lineBegin(): void { if (this.lineOff++ === 0) this.forgetNear(); }
  private lineEnd(): void { if (--this.lineOff === 0) this.forgetNear(); }

  // --- The snow -----------------------------------------------------------------------------------

  private readonly lineBare = (s: number, l: number): number => super.mountainRelief(s, l);
  override mountainRelief(s: number, l: number): number {
    const h = super.mountainRelief(s, l);
    if (this.laying || !this.lined1337 || this.lineOff > 0) return h;
    const line = lineAt(l);
    return line ? h + line.over(s, l, h, this.lineBare) : h;
  }
  /** What the line adds to the snow at (s, l), m. */
  lineSnow(s: number, l: number): number {
    const line = this.lineFor(l);
    return line ? line.over(s, l, super.mountainRelief(s, l), this.lineBare) : 0;
  }
  private lineFirm(s: number, l: number): number {
    if (this.lineOff > 0) return 0;
    const line = this.lineFor(l);
    return line ? line.firm(s, l) : 0;
  }
  override snowDepth(s: number, l: number): number {
    const d = super.snowDepth(s, l), m = this.lineFirm(s, l);
    return m > 0 ? d + (Math.min(d, PACKED) - d) * m : d;
  }
  override surfaceAt(s: number, l: number): GroundSample['surface'] {
    const was = super.surfaceAt(s, l);
    return was === 'powder' && this.lineFirm(s, l) > 0.5 ? 'groomer' : was;
  }

  override attach(gen: ChunkGenerator): void {
    super.attach(gen);
    if (this.lineRun === gen.spline) return;
    // (the mountain's small shapes follow the run: what was read before it was known counts no more)
    this.lineRun = gen.spline;
    for (const d of LINES) lineOf(d.face)!.forget();
  }
  private lineRun: ChunkGenerator['spline'] | null = null;

  // --- What stands on it --------------------------------------------------------------------------

  /** The line's own hits in section (k, b). */
  private lineOwn(k: number, b: number): readonly Feature[] {
    const line = this.lineFor(b * BAND);
    if (!line || (k + 1) * this.sectionLength < line.from || k * this.sectionLength > line.to) return NONE;
    const key = keyOf(k, b);
    let got = this.lineHits.get(key);
    if (got) return got;
    let by = this.lineSpots.get(line);
    if (!by) {
      this.lineSpots.set(line, (by = new Map()));
      for (const h of placed(line)) {
        const at = keyOf(Math.floor(h.s / this.sectionLength), bandOf(h.l)), list = by.get(at);
        if (list) list.push(h); else by.set(at, [h]);
      }
    }
    const out: Feature[] = [];
    this.lineBuilding = true;
    for (const h of by.get(key) ?? []) { const f = build(this, h); number(f, b, h.n); out.push(...f); }
    this.lineBuilding = false;
    this.forgetNear();
    const trees = this.lineTimber(line, k, b);
    if (trees) out.push(trees);
    this.lineHits.set(key, (got = out.length ? out : NONE));
    return got;
  }
  /** The line's own trees in section (k, b), as a stand that names each of them. */
  private lineTimber(line: LinePlan, k: number, b: number): Feature | null {
    const all = line.def.trees, L = this.sectionLength, t: number[] = [];
    for (let i = 0; all && i + 2 < all.length; i += 3) if (Math.floor(all[i]! / L) === k && bandOf(line.centre + all[i + 1]!) === b) t.push(all[i]!, line.centre + all[i + 1]!, all[i + 2]!);
    if (t.length === 0) return null;
    return {
      kind: 'glade', id: 2 ** 49 + (2 ** 14 + k) * 64 * 65536 + (b + 32768), s: k * L, lateral: b * BAND, length: L, width: BAND, height: 0, inRun: 0, deck: 0, landing: 0, knuckleHeight: 0, count: 0, side: 1,
      topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true, dream: true, timber: Float32Array.from(t),
    };
  }

  override section(k: number, b = 0): readonly Feature[] {
    // (nothing is laid out for a section that is there: this is asked many times a step)
    if (!this.lineHits || !this.lineFor(b * BAND)) return super.section(k, b);
    let base: readonly Feature[];
    if (super.sectionReady(k, b)) base = super.section(k, b);
    else { this.lineBegin(); try { base = super.section(k, b); } finally { this.lineEnd(); } }
    if (this.lineOff > 0 || this.lineBuilding) return base;
    const own = this.lineOwn(k, b);
    if (own.length === 0) return base;
    const key = keyOf(k, b), got = this.lineLists.get(key);
    if (got && got.base === base) return got.list;
    const list = [...base, ...own];
    this.lineLists.set(key, { base, list });
    return list;
  }
  override kickers(k: number, b: number): readonly Feature[] {
    if (!this.lineHits || !this.lineFor(b * BAND)) return super.kickers(k, b);
    let base: readonly Feature[];
    if (super.sectionReady(k, b)) base = super.kickers(k, b);
    else { this.lineBegin(); try { base = super.kickers(k, b); } finally { this.lineEnd(); } }
    // (a kicker of the line is shaped on the snow as the mountain's own kickers left it)
    if (this.lineOff > 0 || this.lineBuilding || k < 1) return base;
    const own = this.lineOwn(k, b);
    if (own.length === 0) return base;
    const key = keyOf(k, b), got = this.lineKicks.get(key);
    if (got && got.base === base) return got.list;
    const list = own.some((f) => f.runIn !== undefined) ? [...base, ...own.filter((f) => f.runIn !== undefined)] : base;
    this.lineKicks.set(key, { base, list });
    return list;
  }
  override adoptSection(k: number, b: number, list: Feature[], tunnels?: Tunnel[], walls?: IceWall[]): void {
    const own = list.filter((f) => f.dream);
    // (what the build laid out round the start knows of no line: then its hits are built here, once)
    if (own.length && !this.lineHits.has(keyOf(k, b))) this.lineHits.set(keyOf(k, b), own);
    super.adoptSection(k, b, own.length ? list.filter((f) => !f.dream) : list, tunnels?.some((t) => t.dream) ? tunnels.filter((t) => !t.dream) : tunnels, walls);
  }
  override iceWalls(k: number, b: number): readonly IceWall[] {
    if (!this.lineHits || !this.lineFor(b * BAND) || super.sectionReady(k, b)) return super.iceWalls(k, b);
    this.lineBegin();
    try { return super.iceWalls(k, b); } finally { this.lineEnd(); }
  }
  override laidOut(k: number, b = 0): readonly Feature[] {
    if (!this.lineHits || !this.lineFor(b * BAND) || super.sectionReady(k, b)) return super.laidOut(k, b);
    this.lineBegin();
    try { return super.laidOut(k, b); } finally { this.lineEnd(); }
  }
  override get tunnels(): Tunnels {
    const own = super.tunnels;
    if (own && this.lineHits && this.lineTunnels !== own) {
      this.lineTunnels = own;
      const lay = own.tunnels.bind(own);
      own.tunnels = (k, b) => {
        const line = this.lineFor(b * BAND);
        if (!line) return lay(k, b);
        let base: readonly Tunnel[];
        if (own.ready(k, b)) base = lay(k, b);
        else { this.lineBegin(); try { base = lay(k, b); } finally { this.lineEnd(); } }
        // (the mountain's hits and walls go round its own tunnels only: they stay where they were without the arches)
        if (!line.def.arches || this.lineOff > 0 || this.lineBuilding) return base;
        return this.withArches(line, k, b, base);
      };
    }
    return own;
  }

  /** Section (k, b)'s tunnels and the line's arches in it: joined once, for this is asked many times a step. */
  private withArches(line: LinePlan, k: number, b: number, base: readonly Tunnel[]): readonly Tunnel[] {
    const key = keyOf(k, b), got = this.lineArches.get(key);
    if (got && got.base === base) return got.list;
    const own = archesOf(line.def, line.centre, this.sectionLength, k, b), list = own.length ? [...base, ...own] : base;
    this.lineArches.set(key, { base, list });
    return list;
  }

  override onWay(s: number, l: number): boolean {
    return super.onWay(s, l) || (this.lineFor(l)?.passes(s, l, 2) ?? false);
  }

  override trees(k: number, b = 0): readonly Tree[] {
    const base = super.trees(k, b), line = this.lineFor(b * BAND);
    if (!line || base.length === 0) return base;
    const key = keyOf(k, b), got = this.lineWoods.get(key);
    if (got && got.base === base) return got.list;
    const list = base.some((t) => line.cut(t.s, t.l)) ? base.filter((t) => !line.cut(t.s, t.l)) : base;
    if (this.lineWoods.size > 256) this.lineWoods.delete(this.lineWoods.keys().next().value!);
    this.lineWoods.set(key, { base, list });
    return list;
  }
};
