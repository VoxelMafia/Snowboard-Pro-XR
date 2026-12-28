import type { Vector3 } from 'three';
import { valueNoise2 } from '../core/Rng';
import type { SurfaceType } from '../physics/SurfaceModel';
import type { Ground, GroundSample } from './Ground';
import type { SlopeSpline } from './SlopeSpline';

/** How deep the powder lies on a tunnel's floor, m (deep enough to plane and spray, not to bog down). */
const CAVE_POWDER = 0.35;
/** Two steps of a quarter metre that rise more differently than this lie either side of a kicker's cut edge, m. */
const EDGE_STEP = 0.15;

export interface ChunkOptions {
  seed: number;
  /** Chunk length along s, metres. */
  chunkLength?: number;
  /** Lateral extent of one chunk, metres. Chunks tile sideways without limit. */
  width?: number;
  /** Grid spacing, metres. */
  cell?: number;
  /** Called once per freshly generated chunk so features can edit its heightfield. */
  decorate?: (chunk: TerrainChunk, gen: ChunkGenerator) => void;
  /** The same edit as `decorate`, cut into small steps for prepare(). */
  decorateSteps?: (chunk: TerrainChunk, gen: ChunkGenerator) => Iterable<void>;
  /** Per-point snow surface (open-world mix); defaults to the chunk's surface. */
  surfaceAt?: (s: number, l: number) => SurfaceType;
  /** Per-point loose snow depth in metres (deep powder). */
  depthAt?: (s: number, l: number) => number;
  /**
   * Ground under a height (tunnels): the floor below y at (s, l) if it is not the plain surface h
   * there, else NaN. Read when a sample carries probeY.
   */
  floorUnder?: (s: number, l: number, y: number, h: number) => number;
  /** The snow on a tunnel's floor at (s, l), where it is not the soft powder the wind blows in (absent, or 'powder'). */
  tubeSnow?: (s: number, l: number) => SurfaceType;
  /** Is this point the take-off of a built jump? */
  lipAt?: (s: number, l: number) => boolean | 'track';
  /** Snow standing on the heightfield (see ChunkGenerator.wedgeAt): for a generator that is handed its chunks and never decorates one itself. */
  wedgeAt?: (s: number, l: number) => number;
  /** Is (s, l) on a lip nobody is to pop off by itself? */
  softLipAt?: (s: number, l: number) => boolean;
  /** Where two faces of the mountain meet (MountainShape): heights there are worked out exactly, so both sides agree. */
  seam?: { exact(s: number, l: number): number; bareOffset(s: number, l: number): number } | null;
}

/**
 * Heightfield in spline-local (s, lateral) coordinates, stored as offsets from the centerline
 * height. FeaturePlacer (kickers, rails, rollers) edits these grids directly. Chunks tile in both
 * directions: `index` down the fall line, `li` across it (lateral l0 .. l0 + width).
 */
export class TerrainChunk {
  constructor(
    readonly index: number,
    readonly li: number,
    readonly l0: number,
    readonly s0: number,
    readonly ns: number,
    readonly nl: number,
    readonly heights: Float32Array,
    public surface: SurfaceType,
  ) {}
  /** The eviction pass when ask() last wanted this chunk (see evictBefore). */
  asked = 0;
}

/** Makes chunks somewhere else and hands them to ChunkGenerator.deliver. */
export interface ChunkSource {
  readonly failed: boolean;
  wantChunk(index: number, li: number): void;
  /** Is all that is built on this stretch of ground known? If not it is asked for. */
  laidOut(s0: number, s1: number, l0: number, l1: number): boolean;
  /** A dropped chunk's heights, to be used again. */
  recycle(heights: Float32Array): void;
}

/** From this far off a ridge the ground of the face behind it is made ready, metres. */
const NEXT_FACE = 300;

export class ChunkGenerator implements Ground {
  readonly chunkLength: number;
  readonly width: number;
  readonly cell: number;
  private readonly chunks = new Map<number, TerrainChunk>();
  private readonly seed: number;
  private hintS = 0;
  private evictedAt = NaN;
  private evictedSize = -1;
  /** Counts evictBefore calls (one a frame): how recently ask() wanted a chunk. */
  private tick = 0;
  /** Bumps whenever a chunk is generated (renderers use it to notice new data). */
  version = 0;

  /** Number of cached chunks (for leak checks). */
  get cachedChunks(): number {
    return this.chunks.size;
  }
  private readonly local = new Float64Array(2);
  private readonly axes = new Float64Array(4);

  constructor(readonly spline: SlopeSpline, opts: ChunkOptions) {
    this.seed = opts.seed >>> 0;
    this.chunkLength = opts.chunkLength ?? 32;
    this.width = opts.width ?? 200;
    this.cell = opts.cell ?? 1;
    this.decorate = opts.decorate;
    this.decorateSteps = opts.decorateSteps;
    this.surfaceAt = opts.surfaceAt;
    this.depthAt = opts.depthAt;
    this.wedgeAt = opts.wedgeAt ?? null;
    this.lipAt = opts.lipAt;
    this.softLipAt = opts.softLipAt;
    this.floorUnder = opts.floorUnder;
    this.tubeSnow = opts.tubeSnow;
    this.seam = opts.seam ?? null;
  }

  private readonly seam: NonNullable<ChunkOptions['seam']> | null;

  private readonly surfaceAt: ((s: number, l: number) => SurfaceType) | undefined;
  private readonly depthAt: ((s: number, l: number) => number) | undefined;
  /** What stands on the heightfield with edges sharper than its grid, m: the kickers' wedges (FeaturePlacer.kickerWedge; its decorate pass sets this). */
  wedgeAt: ((s: number, l: number) => number) | null;
  private readonly lipAt: ((s: number, l: number) => boolean | 'track') | undefined;
  private readonly softLipAt: ((s: number, l: number) => boolean) | undefined;
  private readonly floorUnder: ((s: number, l: number, y: number, h: number) => number) | undefined;
  private readonly tubeSnow: ((s: number, l: number) => SurfaceType) | undefined;

  private readonly decorate: ((chunk: TerrainChunk, gen: ChunkGenerator) => void) | undefined;
  private readonly decorateSteps: ((chunk: TerrainChunk, gen: ChunkGenerator) => Iterable<void>) | undefined;

  /** Base relief: low-amplitude rolling noise, unbounded in both directions. Deterministic per seed. */
  /** The bare snowfield's offset from the spline before any relief or feature (ponds level to it). */
  baseOffset(s: number, l: number): number {
    return baseOffsetOf(this.seed, s, l);
  }

  /** Lateral chunk column containing l. */
  lateralIndex(l: number): number {
    return Math.floor((l + this.width / 2) / this.width);
  }

  private static key(index: number, li: number): number {
    return index * 65536 + (li + 32768);
  }

  getChunk(index: number, li = 0): TerrainChunk {
    const key = ChunkGenerator.key(index, li);
    const cached = this.chunks.get(key);
    if (cached) return cached;
    // (with a thread making the chunks, one made here stalls the frame: counted, should stay 0 while riding)
    if (this.source && !this.source.failed) this.syncBuilt++;
    const c = this.blank(index, li);
    c.asked = this.tick;
    this.chunks.set(key, c);
    this.decorate?.(c, this);
    this.version++;
    return c;
  }

  /** Chunks made on the calling thread although a source thread was there to make them (a stall). */
  syncBuilt = 0;
  /** A thread that makes this ground's chunks (MountainClient). Without one they are made here. */
  source: ChunkSource | null = null;
  /** The chunk ask() is making here, when there is no source. */
  private asked: Generator<void> | null = null;

  /** Numbers in one chunk's heightfield. */
  get chunkFloats(): number {
    return (Math.round(this.chunkLength / this.cell) + 1) * (Math.round(this.width / this.cell) + 1);
  }

  /**
   * Is the ground at (s, l) there to read? If not it is on its way: ask again next frame. The way to
   * read ground far from the rider, where heightLocal might have to make a whole chunk on the spot.
   */
  ask(s: number, l: number): boolean {
    const made = this.askChunk(Math.floor(Math.max(0, s) / this.chunkLength), this.lateralIndex(l));
    return (!this.source || this.source.laidOut(s - 34, s + 34, l, l)) && made;
  }

  private askChunk(index: number, li: number): boolean {
    const key = ChunkGenerator.key(index, li);
    const have = this.chunks.get(key);
    if (have) { have.asked = this.tick; return true; }
    if (this.source && !this.source.failed) { this.source.wantChunk(index, li); return false; }
    const until = performance.now() + 1;
    this.asked ??= this.prepare(index, li);
    while (performance.now() < until) if (this.asked.next().done) { this.asked = null; break; }
    return this.chunks.has(key);
  }

  /** Have the ground round the rider made in good time, nearest rows first (only with a source). */
  prefetch(s: number, l: number): void {
    if (!this.source || this.source.failed) return;
    const row = Math.floor(Math.max(0, s) / this.chunkLength), li = this.lateralIndex(l);
    // (Two columns either side: the boulders along a column's edge read the ground just past it.)
    // Near a ridge the next face's ground too, where it is ridden onto (it has addresses of its own):
    // after the rider's nearest rows, before the far ones.
    const n = this.spline.near(s, l, NEXT_FACE, this.nearby);
    for (let i = row > 0 ? -1 : 0; i < 14; i++) {
      if (i === 4) this.prefetchNext(n);
      this.askChunk(row + i, li);
      for (let c = 1; c <= 2; c++) { this.askChunk(row + i, li - c); this.askChunk(row + i, li + c); }
    }
  }

  /** For ground in chunks of kilometres: the one at (s, l) and those round it, on every face that reaches here. */
  prefetchRound(s: number, l: number): void {
    const n = this.spline.near(s, l, this.width, this.nearby);
    for (let q = 0; q < n; q++) {
      const row = Math.floor(this.nearby[q * 2]! / this.chunkLength), li = this.lateralIndex(this.nearby[q * 2 + 1]!);
      for (let i = Math.max(0, row - 1); i <= row + 1; i++) for (let c = li - 1; c <= li + 1; c++) this.askChunk(i, c);
    }
  }

  private prefetchNext(n: number): void {
    for (let q = 1; q < n; q++) {
      const r0 = Math.floor(this.nearby[q * 2]! / this.chunkLength), c0 = this.lateralIndex(this.nearby[q * 2 + 1]!);
      for (let i = -5; i <= 6; i++) for (let c = c0 - 1; c <= c0 + 1; c++) {
        const r = r0 + i, left = c * this.width - this.width / 2;
        if (r >= 0 && !this.spline.beyond(r * this.chunkLength, (r + 1) * this.chunkLength, left, left + this.width)) this.askChunk(r, c);
      }
    }
  }
  private readonly nearby = new Float64Array(8);

  /** A chunk from the source. False when it was made here in the meantime. */
  deliver(index: number, li: number, heights: Float32Array): boolean {
    const key = ChunkGenerator.key(index, li);
    if (this.chunks.has(key)) return false;
    const c = new TerrainChunk(index, li, li * this.width - this.width / 2, index * this.chunkLength,
      Math.round(this.chunkLength / this.cell) + 1, Math.round(this.width / this.cell) + 1, heights, 'groomer');
    c.asked = this.tick;
    this.chunks.set(key, c);
    this.version++;
    return true;
  }

  /** prepare() for the chunk that holds point (s, l); null when it is already there (the usual case, and free). */
  prepareAt(s: number, l: number): Generator<void> | null {
    const index = Math.floor(Math.max(0, s) / this.chunkLength), li = this.lateralIndex(l);
    return this.chunks.has(ChunkGenerator.key(index, li)) ? null : this.prepare(index, li);
  }

  /**
   * Generate a chunk a few rows at a time, so a renderer can spread the work over many frames.
   * getChunk stays the way to read it: a chunk needed before its last step is made whole at once.
   */
  *prepare(index: number, li = 0): Generator<void> {
    const key = ChunkGenerator.key(index, li);
    if (this.chunks.has(key)) return;
    const c = this.blank(index, li);
    yield;
    if (this.decorateSteps) yield* this.decorateSteps(c, this);
    else this.decorate?.(c, this);
    if (this.chunks.has(key)) return;
    c.asked = this.tick;
    this.chunks.set(key, c);
    this.version++;
  }

  /** A chunk with only the base snowfield in it. */
  private blank(index: number, li: number): TerrainChunk {
    const ns = Math.round(this.chunkLength / this.cell) + 1; // shared edge rows -> seamless
    const nl = Math.round(this.width / this.cell) + 1;
    const hts = new Float32Array(ns * nl);
    const s0 = index * this.chunkLength;
    const l0 = li * this.width - this.width / 2;
    for (let i = 0; i < ns; i++) {
      for (let j = 0; j < nl; j++) {
        hts[i * nl + j] = this.baseOffset(s0 + i * this.cell, l0 + j * this.cell);
      }
    }
    return new TerrainChunk(index, li, l0, s0, ns, nl, hts, 'groomer');
  }

  /** Drop chunks before s, (given the rider's lateral) columns far to the side, and rows more than `span` metres past s (left over from a run that ended further down). */
  evictBefore(s: number, l?: number, span = Infinity): void {
    this.tick++;
    const keep = Math.floor(s / this.chunkLength) - 1;
    // Nothing to look for until the rider has crossed into another chunk (this is called every frame).
    const at = keep * 64 + (l === undefined ? 0 : this.lateralIndex(l));
    if (at === this.evictedAt && this.chunks.size === this.evictedSize) return;
    const last = (s + span) / this.chunkLength;
    const li = l === undefined ? 0 : this.lateralIndex(l);
    for (const [key, c] of this.chunks) {
      // A chunk far to the side that something still asks for stays (a kicker or lift seen from afar): dropped,
      // it was asked for and made again over and over, the worker never free and the thing never drawn.
      const aside = c.index > last || (l !== undefined && Math.abs(c.li - li) > 2);
      if (c.index < keep || (aside && this.tick - c.asked > 120)) {
        this.chunks.delete(key);
        this.source?.recycle(c.heights);
      }
    }
    this.evictedAt = at;
    this.evictedSize = this.chunks.size;
  }

  /** Heightfield offset at local (s, l), bilinear. Unbounded laterally. */
  offsetAt(s: number, l: number): number {
    const c = this.getChunk(Math.floor(Math.max(0, s) / this.chunkLength), this.lateralIndex(l));
    const fi = (Math.max(0, s) - c.s0) / this.cell;
    const fj = (l - c.l0) / this.cell;
    const i = Math.min(c.ns - 2, Math.max(0, Math.floor(fi)));
    const j = Math.min(c.nl - 2, Math.max(0, Math.floor(fj)));
    const ti = fi - i;
    const tj = fj - j;
    const h = c.heights;
    const nl = c.nl;
    const a = h[i * nl + j]!;
    const b = h[i * nl + j + 1]!;
    const d = h[(i + 1) * nl + j]!;
    const e = h[(i + 1) * nl + j + 1]!;
    const at = (a + (b - a) * tj) * (1 - ti) + (d + (e - d) * tj) * ti;
    const x = this.seam ? this.seam.exact(s, l) : 0;
    return x > 0 ? at + (this.seam!.bareOffset(s, l) - at) * x : at;
  }

  heightLocal(s: number, l: number): number {
    // The snowpack is the top of the rideable surface, not only a drag coefficient.
    // This same height feeds collision, normals, and the renderer so deep powder has visible,
    // carveable volume instead of the rider appearing to skim a bare heightfield.
    const depth = this.depthAt?.(s, l) ?? 0, ground = this.offsetAt(s, l); // (first: laying a chunk out says whose wedges stand on it)
    return this.spline.y(s) + ground + depth + (this.wedgeAt === null ? 0 : this.wedgeAt(s, l));
  }

  sample(x: number, z: number, out: GroundSample): GroundSample {
    const loc = this.spline.project(x, z, this.hintS, this.local);
    const s = loc[0]!;
    const l = loc[1]!;
    this.hintS = Math.max(0, s);
    if (out.ifReady && !this.ask(s, l)) { out.height = NaN; return out; }
    out.height = this.heightLocal(s, l);
    out.roofed = false;
    if (this.floorUnder && out.probeY !== undefined) {
      const f = this.floorUnder(s, l, out.probeY, out.height);
      if (f === f) {
        out.height = f;
        out.roofed = true;
        if (out.heightOnly) return out;
        this.caveNormal(s, l, out.probeY, out.normal);
        // (a tunnel's floor is soft powder blown in through its mouths: the board planes and sprays)
        out.surface = this.tubeSnow ? this.tubeSnow(s, l) : 'powder';
        out.depth = out.surface === 'powder' ? CAVE_POWDER : 0.05;
        return out;
      }
    }
    if (out.heightOnly) return out;
    this.normalLocal(s, l, out.normal);
    out.surface = this.surfaceAt ? this.surfaceAt(s, l) : this.getChunk(Math.floor(Math.max(0, s) / this.chunkLength)).surface;
    if (this.depthAt) out.depth = this.depthAt(s, l);
    return out;
  }

  builtLip(x: number, z: number): boolean | 'track' {
    if (!this.lipAt) return false;
    const loc = this.spline.project(x, z, this.hintS, this.local);
    return this.lipAt(loc[0]!, loc[1]!);
  }

  softLip(x: number, z: number): boolean {
    if (!this.softLipAt) return false;
    const loc = this.spline.project(x, z, this.hintS, this.local);
    return this.softLipAt(loc[0]!, loc[1]!);
  }

  /** Ground under y (the tunnel floor where there is one, else the surface). */
  private under(s: number, l: number, y: number): number {
    const h = this.heightLocal(s, l), f = this.floorUnder!(s, l, y, h);
    return f === f ? f : h;
  }

  /** normalLocal for the ground under y. */
  private caveNormal(s: number, l: number, y: number, out: Vector3): Vector3 {
    const e = 0.25, sp = this.spline;
    const dhdx = (this.under(s + e, l, y) - this.under(s - e, l, y)) / (2 * e * Math.cos(sp.pitch(s)));
    const dhdl = (this.under(s, l + e, y) - this.under(s, l - e, y)) / (2 * e);
    const a = sp.axes(s, l, this.axes), tx = a[0]!, tz = a[1]!, rx = a[2]!, rz = a[3]!;
    return out.set(dhdl * tz - rz * dhdx, rz * tx - rx * tz, rx * dhdx - dhdl * tx).normalize();
  }

  /**
   * How much the snow rises from `es`, `el` before (s, l) to as far past it (`w`: the kicker's wedge there, m). Where the
   * wedge's cut edge lies in between, only the side up to it counts, twice: taken across it, the last hand's breadth of a
   * lip seemed to point down its cut face, and whoever touched it there was turned down into the ground.
   */
  private rise(w: number, s: number, l: number, es: number, el: number): number {
    const past = this.heightLocal(s + es, l + el), before = this.heightLocal(s - es, l - el);
    if (this.wedgeAt === null) return past - before;
    const up = this.wedgeAt(s + es, l + el) - w, down = w - this.wedgeAt(s - es, l - el);
    if (Math.abs(up - down) < EDGE_STEP) return past - before;
    const here = this.heightLocal(s, l);
    return 2 * (Math.abs(up) < Math.abs(down) ? past - here : here - before);
  }

  /** World-space unit normal from local finite differences. */
  normalLocal(s: number, l: number, out: Vector3): Vector3 {
    const e = 0.25;
    const sp = this.spline;
    // dh per horizontal metre along the fall line (s is arc length, horizontal = s*cos(pitch)).
    const w = this.wedgeAt === null ? 0 : this.wedgeAt(s, l);
    const dhdx = this.rise(w, s, l, e, 0) / (2 * e * Math.cos(sp.pitch(s))), dhdl = this.rise(w, s, l, 0, e) / (2 * e);
    const a = sp.axes(s, l, this.axes);
    const tx = a[0]!, tz = a[1]!; // downhill (horizontal)
    const rx = a[2]!, rz = a[3]!; // lateral (horizontal)
    // n = Tl x Ts, Tl=(rx,dhdl,rz), Ts=(tx,dhdx,tz)
    const nx = dhdl * tz - rz * dhdx;
    const ny = rz * tx - rx * tz;
    const nz = rx * dhdx - dhdl * tx;
    return out.set(nx, ny, nz).normalize();
  }
}

/** The bare snowfield's offset from the spline for a seed (ChunkGenerator.baseOffset; FeaturePlacer reads it to judge ground before any chunk exists). */
export function baseOffsetOf(seed: number, s: number, l: number): number {
  return valueNoise2(seed, s * 0.02, l * 0.02) * 1.2 + valueNoise2(seed + 7, s * 0.08, l * 0.08) * 0.25;
}
