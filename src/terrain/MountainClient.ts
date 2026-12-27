import type { Trials } from '../dream/Trials';
import type { SlopeSpline } from './SlopeSpline';
import type { ChunkGenerator, ChunkSource } from './ChunkGenerator';
import { BAND, type Feature, type FeaturePlacer } from './FeaturePlacer';
import type { Cave } from './halls/Cave';
import type { HallPiece } from './halls/HallMesher';
import type { IceWall } from './IceWalls';
import type { TileGrid } from './TileBaker';
import { tileLayout } from './TileBaker';
import type { Tunnel } from './Tunnels';

export interface MountainConfig {
  seed: number;
  /** The ring's own ground grid: spacing and chunk width, metres. */
  cell: number;
  width: number;
  /** Deep loose snow lies on this ring's ground (the near ring, which is the ground physics rides). */
  loose: boolean;
  grid: TileGrid;
  /** The slope stood round a summit, several faces of it (MountainShape), not the plain slope. */
  mountain?: boolean;
  /** The sections round the start, as the build laid them out (StartSections). */
  laid?: string;
  /** The far view of the whole mountain: bare ground only, in chunks this long, metres. */
  whole?: number;
  /** What the address asks for that is not on every mountain yet (dream lines, ice halls). */
  trials?: Trials;
}

/** A job out, and the same message back with the buffer filled. */
export interface MountainMessage { tile: boolean; index: number; li: number; s: number; l: number; buffer: ArrayBuffer }

/**
 * A section of features and its tunnels: asked for with k and b only, sent back with its list. Laying out a section
 * (its kickers, monster and wild layer) takes tens of milliseconds, too long for a riding frame.
 */
export interface SectionMessage { section: true; k: number; b: number; list?: Feature[]; tunnels?: Tunnel[]; walls?: IceWall[] }

/** A stretch of a hall's deep part (halls/HallMesher): asked for with the hall and the piece's number, sent back with it. */
export interface HallMessage { hall: Cave; k: number; cell: number; got?: HallPiece }

/**
 * How many jobs the thread itself holds, one in work and one to go on with. It takes them in the order they come, so the
 * rest wait here, where the nearest to the rider can still be chosen. (All sent at once, the snow under the rider waited
 * behind every section of a campaign track: twelve seconds and more.)
 */
const SENT = 2;
/** Snow on a face the rider is not on counts as this much further off, m. */
const OTHER_FACE = 200;
/** How many section requests may be out at once. */
const SECTIONS_OUT = 2;
/** Beside a ridge: what is ridden in the next ten seconds comes first, on both faces, m. */
const SOON = 300;
/** How far a section's hits reach past its band, metres (FeaturePlacer's REACH, less half a band). */
const SECTION_REACH = 66;

/** Where a TerrainRenderer gets finished tiles from. */
export interface TileSource {
  /** Gone: the renderer bakes its own tiles again. */
  readonly failed: boolean;
  /** Ask for a tile. False when it is busy enough already: ask again next frame. */
  want(index: number, li: number): boolean;
  /** Not needed after all: true if it had not been begun, and is not coming. */
  drop?(index: number, li: number): boolean;
  /** The next finished tile (see TILE, tileLayout), or null. Give it back with release(). */
  take(): Float32Array | null;
  release(data: Float32Array): void;
  /** It is not needed any more. */
  stop?(): void;
}

/** A job not sent yet, with the stretch of slope it is for. */
interface Held { kind: 'ground' | 'tile' | 'section'; a: number; b: number; buffer: ArrayBuffer | null; s0: number; s1: number; l0: number; l1: number }

/**
 * The riding thread's end of one mountain thread. Buffers go back and forth and are used again, and
 * only a few jobs are out at a time, so what is needed next is always chosen late.
 */
export class MountainClient implements TileSource, ChunkSource {
  failed = false;
  private readonly worker: Worker;
  private readonly tiles: ArrayBuffer[] = [];
  private readonly chunks: ArrayBuffer[] = [];
  private readonly done: Float32Array[] = [];
  private readonly chunksOut = new Set<number>();
  private readonly out: MountainMessage = { tile: true, index: 0, li: 0, s: 0, l: 0, buffer: new ArrayBuffer(0) };
  private readonly transfer: Transferable[] = [];
  /** The ground whose chunks this thread also makes (near ring only). */
  private ground: ChunkGenerator | null = null;
  /** The placer the sections laid out over there are handed to (near ring only). */
  private placer: FeaturePlacer | null = null;
  private readonly asked = new Set<number>();
  private sectionsOut = 0;
  private readonly ask: SectionMessage = { section: true, k: 0, b: 0 };
  private readonly held: Held[] = [];
  private sent = 0;
  /** How many addresses of the rider `nearby` holds (0: not known yet, first come first served). */
  private near = 0;
  /** The place `there` was last asked about, and for how many more frames that counts. */
  private readonly goal = { s: 0, l: 0, frames: 0 };
  private readonly tileLength: number;
  private readonly tileWidth: number;

  constructor(config: MountainConfig, private readonly tilesOut = 3) {
    this.tileLength = config.grid.tileLength;
    this.tileWidth = config.grid.tileWidth;
    const bytes = tileLayout(config.grid).size * 4;
    for (let i = 0; i < tilesOut; i++) this.tiles.push(new ArrayBuffer(bytes));
    this.worker = new Worker(new URL('./MountainWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<MountainMessage | SectionMessage | HallMessage>) => { if ('hall' in e.data) this.hallDone(e.data); else this.receive(e.data); };
    this.worker.onerror = (e) => {
      console.warn('mountain thread stopped, building on the riding thread', e.message);
      this.failed = true;
      this.worker.terminate();
    };
    this.worker.postMessage(config);
  }

  /** Make this ground's chunks too: `ground` then asks here and only builds what it cannot wait for. */
  serve(ground: ChunkGenerator): void {
    this.ground = ground;
    ground.source = this;
  }

  private ahead = 0;
  private side = 0;

  /**
   * Lay this placer's sections out over there, before the rider needs them: `ahead` metres down
   * the slope and `side` metres to either side (as far as the kicker view looks).
   */
  design(placer: FeaturePlacer, spline: SlopeSpline, ahead: number, side: number): void {
    this.spline = spline;
    this.placer = placer;
    this.ahead = ahead;
    this.side = side;
  }

  /** Where the rider is (what lies far behind is dropped over there too). */
  follow(s: number, l: number): void {
    this.out.s = s;
    this.out.l = l;
    const fp = this.placer;
    if (!fp || this.failed) return;
    // Near a ridge the next face is in view and soon ridden: its sections too, those by the ridge before
    // the ones far down the rider's own face (which are asked for all the time).
    const n = (this.near = this.spline!.near(s, l, this.side, this.nearby));
    if (this.goal.frames > 0) this.goal.frames--;
    if (n > 1) for (let q = 0; q < n; q++) this.aheadOf(fp, this.nearby[q * 2]!, this.nearby[q * 2 + 1]!, SOON);
    this.aheadOf(fp, s, l, this.ahead);
    // (the other faces' far ones once no snow round the rider is waiting: at the start they held it up by half its time)
    if (this.tiles.length === this.tilesOut) for (let q = 1; q < n; q++) this.aheadOf(fp, this.nearby[q * 2]!, this.nearby[q * 2 + 1]!, this.ahead);
    this.plantNear(fp, n);
  }

  /** Plants the trees round the rider, by a ridge on both faces, a little each frame: whoever asks what stands there gets it at once. */
  private plantNear(fp: FeaturePlacer, n: number, ms = 0.7): void {
    const until = performance.now() + ms, L = fp.sectionLength;
    for (;;) {
      if (!this.planting) {
        for (let q = 0; q < n && !this.planting; q++) {
          const k0 = Math.floor(this.nearby[q * 2]! / L), l = this.nearby[q * 2 + 1]!;
          for (let k = k0 - 1; k <= k0 + 2 && !this.planting; k++) for (let b = fp.bandOf(l - 60); b <= fp.bandOf(l + 60); b++) {
            if (k < 1 || fp.sectionPlanted(k, b) || !this.plantable(fp, k, b, q === 0 ? Infinity : SECTIONS_OUT)) continue;
            this.planting = fp.plant(k, b);
            break;
          }
        }
        if (!this.planting) return;
      }
      while (!this.planting.next().done) if (performance.now() > until) return;
      this.planting = null;
      if (performance.now() > until) return;
    }
  }
  private planting: Generator<void> | null = null;
  /** Are the trees from s0 to s1 between l0 and l1 planted? What is not is planted a little each frame (plantNear): for whoever builds there long before the rider comes. */
  woods(s0: number, s1: number, l0: number, l1: number): boolean {
    const fp = this.placer;
    if (!fp || this.failed) return true;
    let all = true;
    for (let k = Math.max(1, Math.floor(s0 / fp.sectionLength)); k <= Math.floor(s1 / fp.sectionLength); k++) for (let b = fp.bandOf(l0); b <= fp.bandOf(l1); b++) {
      if (fp.sectionPlanted(k, b)) continue;
      all = false;
      if (!this.planting && this.plantable(fp, k, b, SECTIONS_OUT)) this.planting = fp.plant(k, b);
    }
    return all;
  }

  /**
   * Can a rider be put down at (s, l) without a stall? Asks for what physics and the views look at in their first
   * frame there, the rider's own ground first, and plants the trees a little each call: whoever asked first (the
   * rails' view, the crowns, the board) would lay it all out at once, a second and more. Ask again next frame.
   */
  there(s: number, l: number): boolean {
    const fp = this.placer;
    if (!fp || this.failed) return true;
    this.aim(s, l);
    this.ground?.ask(s, l);
    if (!this.laidOut(s - 34, s + 60, l - 30, l + 30) || !this.laidOut(s - 220, s + 350, l - 250, l + 250)) return false;
    this.nearby[0] = s; this.nearby[1] = l; this.near = 1;
    this.plantNear(fp, 1, 6);
    const k0 = Math.floor(s / fp.sectionLength);
    for (let k = Math.max(1, k0 - 1); k <= k0 + 2; k++) for (let b = fp.bandOf(l - 60); b <= fp.bandOf(l + 60); b++) if (!fp.sectionPlanted(k, b)) return false;
    return true;
  }

  /** Somebody is about to be put down at (s, l): what is asked for there comes first, for the next three frames. */
  aim(s: number, l: number): void { this.goal.s = s; this.goal.l = l; this.goal.frames = 3; }

  /** Is everything a planted section looks at laid out (its own hits, those reaching in, the tunnels)? What is not is asked for, while fewer than `most` are out. */
  private plantable(fp: FeaturePlacer, k: number, b: number, most: number): boolean {
    let all = true;
    for (let q = Math.max(1, k - 1); q <= k + 1; q++) for (let c = b - 1; c <= b + 1; c++) if (!fp.sectionReady(q, c) || (c === b && !fp.tunnels.ready(q, c))) { all = false; if (this.sectionsOut < most) this.askSection(q, c); }
    // (its last row of trees may stand just past its end, where the tunnels one section on are asked about)
    if (!fp.tunnels.ready(k + 2, b)) { all = false; if (this.sectionsOut < most) this.askSection(k + 2, b); }
    return all;
  }

  private readonly nearby = new Float64Array(8);
  private spline: SlopeSpline | null = null;

  /**
   * Is every section reaching into this stretch laid out? Those that are not are asked for: ask again
   * next frame. The snow's depth reads its section too: ground whose chunk is made but whose section is
   * not laid out is not ready, reading it laid whole sections out in mid-ride (a quarter of a second and
   * more for a lift a kilometre ahead).
   */
  laidOut(s0: number, s1: number, l0: number, l1: number): boolean {
    const fp = this.placer;
    if (!fp || this.failed) return true;
    const L = fp.sectionLength, k0 = Math.max(1, Math.floor(s0 / L) - 1), k1 = Math.floor(s1 / L), b0 = fp.bandOf(l0 - SECTION_REACH), b1 = fp.bandOf(l1 + SECTION_REACH);
    let all = true;
    // (a tunnel reaches out of its section: one more down the slope)
    for (let k = k0; k <= k1 + 1; k++) for (let b = b0; b <= b1; b++) if (!this.ready(fp, k, b)) { all = false; this.askSection(k, b); }
    return all;
  }

  /** Section (k, b) with its tunnels. */
  private ready(fp: FeaturePlacer, k: number, b: number): boolean {
    return fp.sectionReady(k, b) && fp.tunnels.ready(k, b);
  }

  private askSection(k: number, b: number): void {
    const key = k * 4096 + b + 2048;
    if (this.asked.has(key)) return;
    this.asked.add(key);
    this.sectionsOut++;
    const L = this.placer!.sectionLength;
    this.hold({ kind: 'section', a: k, b, buffer: null, s0: k * L, s1: (k + 1) * L, l0: (b - 0.5) * BAND, l1: (b + 0.5) * BAND });
  }

  /** Asks for the next sections the rider will reach that are not laid out yet, nearest first. */
  private aheadOf(fp: FeaturePlacer, s: number, l: number, ahead: number): void {
    if (this.sectionsOut >= SECTIONS_OUT) return;
    const L = fp.sectionLength, bc = fp.bandOf(l), reach = Math.max(1, fp.bandOf(l + this.side) - bc + 1);
    const k0 = Math.max(1, Math.floor(s / L) - 1), k1 = Math.floor((s + ahead) / L) + 1;
    // Nearest first: down the slope section by section, from the rider's face outward. From the section before the
    // rider's own: its hits reach into this one, so all ground here reads it (FeaturePlacer.featuresIn), and whoever
    // comes over a ridge has never been there.
    for (let k = k0; k <= k1; k++) for (let i = 0; i <= 2 * reach; i++) {
      if (this.sectionsOut >= SECTIONS_OUT) return;
      const b = bc + (i & 1 ? (i + 1) >> 1 : -(i >> 1));
      if (!this.ready(fp, k, b)) this.askSection(k, b);
    }
  }

  /** Ends the thread: nothing more comes from it. */
  stop(): void { this.worker.terminate(); }

  want(index: number, li: number): boolean {
    const b = this.tiles.pop();
    if (!b) return false;
    const L = this.tileLength, W = this.tileWidth;
    this.hold({ kind: 'tile', a: index, b: li, buffer: b, s0: index * L, s1: (index + 1) * L, l0: li * W, l1: (li + 1) * W });
    return true;
  }

  drop(index: number, li: number): boolean {
    const i = this.held.findIndex((j) => j.kind === 'tile' && j.a === index && j.b === li);
    if (i < 0) return false;
    this.tiles.push(this.held.splice(i, 1)[0]!.buffer!);
    return true;
  }

  take(): Float32Array | null {
    return this.done.length > 0 ? this.done.shift()! : null;
  }

  release(data: Float32Array): void {
    this.tiles.push(data.buffer as ArrayBuffer);
  }

  wantChunk(index: number, li: number): void {
    const key = index * 65536 + li + 32768;
    if (!this.ground || this.chunksOut.size >= 3 || this.chunksOut.has(key)) return;
    this.chunksOut.add(key);
    const L = this.ground.chunkLength, W = this.ground.width;
    this.hold({ kind: 'ground', a: index, b: li, buffer: this.chunks.pop() ?? new ArrayBuffer(this.ground.chunkFloats * 4), s0: index * L, s1: (index + 1) * L, l0: (li - 0.5) * W, l1: (li + 0.5) * W });
  }

  /** Heights of a dropped chunk: the next one is written over them. */
  recycle(heights: Float32Array): void {
    if (this.chunks.length < 64) this.chunks.push(heights.buffer as ArrayBuffer);
  }

  private hold(j: Held): void { this.held.push(j); this.pump(); }

  /** Sends the thread its next jobs, the nearest to the rider first. */
  private pump(): void {
    while (this.sent < SENT && this.held.length > 0) {
      let best = 0, least = Infinity;
      for (let i = 0; i < this.held.length; i++) { const d = this.far(this.held[i]!); if (d < least) { least = d; best = i; } }
      const j = this.held.splice(best, 1)[0]!;
      this.sent++;
      if (j.kind === 'section') { this.ask.k = j.a; this.ask.b = j.b; this.worker.postMessage(this.ask); }
      else this.send(j.kind === 'tile', j.a, j.b, j.buffer!);
    }
  }

  /**
   * How long this job can wait, as metres from the rider, or from where the rider is about to be put down. Equally near,
   * the ground physics rides on comes first; of a tile and a section equally near the tile goes first (baking it lays out the
   * sections it stands on, so it never waits for one behind it, and that section is then only sent across).
   */
  private far(j: Held): number {
    const later = j.kind === 'section' ? 0.5 : j.kind === 'ground' ? -0.5 : 0;
    if (this.goal.frames > 0) return away(j, this.goal.s, this.goal.l) + later;
    if (this.near === 0) return 0;
    let d = Infinity;
    for (let q = 0; q < this.near; q++) d = Math.min(d, away(j, this.nearby[q * 2]!, this.nearby[q * 2 + 1]!) + (q > 0 ? OTHER_FACE : 0));
    return d + later;
  }

  private send(tile: boolean, index: number, li: number, buffer: ArrayBuffer): void {
    const m = this.out;
    m.tile = tile; m.index = index; m.li = li; m.buffer = buffer;
    this.transfer[0] = buffer;
    this.worker.postMessage(m, this.transfer);
  }

  /** One piece of a hall at a time, long before it is needed: beside the queue, for no snow waits on it. */
  askHall(hall: Cave, k: number, cell: number, done: (p: HallPiece) => void): void {
    this.hallTaker = done;
    this.worker.postMessage({ hall, k, cell } satisfies HallMessage);
  }
  private hallTaker: ((p: HallPiece) => void) | null = null;
  private hallDone(m: HallMessage): void { this.hallTaker?.(m.got!); }

  private receive(m: MountainMessage | SectionMessage): void {
    this.sent--;
    this.pump();
    if ('section' in m) {
      this.sectionsOut--;
      this.asked.delete(m.k * 4096 + m.b + 2048); // (dropped later on, it can be asked for again)
      if (m.list) this.placer?.adoptSection(m.k, m.b, m.list, m.tunnels, m.walls);
      return;
    }
    const data = new Float32Array(m.buffer);
    if (m.tile) { this.done.push(data); return; }
    this.chunksOut.delete(m.index * 65536 + m.li + 32768);
    if (!this.ground?.deliver(m.index, m.li, data)) this.recycle(data);
  }
}

/** Metres from (s, l) to a job's stretch of slope; what lies behind counts double. */
const away = (j: Held, s: number, l: number): number => Math.max(0, j.s0 - s, 2 * (s - j.s1)) + Math.max(0, j.l0 - l, l - j.l1);
