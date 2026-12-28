import type { Vector3 } from 'three';
import { type HeliPeak, heliPeaks } from '../progress/Progress';
import { CanyonFace } from './CanyonFace';
import type { ChunkGenerator, TerrainChunk } from './ChunkGenerator';
import { characterOf } from './FaceCharacter';
import { turnLogs } from './FallenLogs';
import { softenRunouts } from './SoftRunouts';
import { type Feature, FeaturePlacer, SPAWN_L, SPAWN_S } from './FeaturePlacer';
import { ForestFace } from './ForestFace';
import { GlacierFace } from './GlacierFace';
import { type IceWall, inBlocks, pushFromIce } from './IceWalls';
import type { MountainShape } from './MountainShape';
import { MountainSpline } from './MountainSpline';
import { SlopeSpline } from './SlopeSpline';
import type { Tunnel, Tunnels } from './Tunnels';
import type { WalledFace } from './WalledFace';

/** Loose snow on a ridge, metres: the same from both its faces. */
const RIDGE_SNOW = 0.5;
const NO_TUNNELS: readonly Tunnel[] = [];
const NO_WALLS: readonly IceWall[] = [];
/** The blocks of a wall stand out over its outline by less than this, m. */
const BLOCKS_OUT = 4;

/**
 * The course designer on a mountain with several faces (MountainShape). Each face is laid out as the
 * slope always was; only the ridges between them stay bare: no hit, tree, rock or tunnel stands on one.
 */
export class MountainPlacer extends FeaturePlacer {
  private readonly bored: Tunnels;
  /** The faces that are glaciers (FaceCharacter); null: every face as the slope always was. */
  private glacier: GlacierFace | null;
  /** The same for those that are canyons. */
  private canyon: CanyonFace | null;
  /** And the sunny forest (it has no walls, but trees and pillow lines of its own). */
  private woods: ForestFace | null;

  constructor(seed: number, readonly shape: MountainShape) {
    super(seed);
    this.glacier = new GlacierFace(this, shape, seed);
    this.canyon = new CanyonFace(this, shape, seed);
    this.woods = new ForestFace(this, shape, seed);
    shape.shoulder = (s, l) => super.summit(s, l);
    const t = (this.bored = super.tunnels);
    // Tunnels keeps its systems by k * 64 + b + 32, which names one band only while |b| < 32: bands of
    // the other faces would be handed face 0's tunnels. (Belongs in Tunnels.key; changed from here
    // while that file has another thread's unfinished work in it.)
    const own = t as unknown as { key: (k: number, b: number) => number; sideOf: (t: Tunnel) => number };
    own.key = (k, b) => (b >= -32 && b < 32 ? k * 64 + (b + 32) : 2 ** 40 + k * 65536 + (b + 32768));
    const lay = t.zoned.bind(t);
    // (each by the ground it really takes: near the top a band is part open face, part ridge)
    const kept = new WeakMap<readonly Tunnel[], readonly Tunnel[]>();
    t.zoned = (k, b) => {
      const all = lay(k, b);
      if (all.length === 0) return NO_TUNNELS;
      let list = kept.get(all);
      if (!list) {
        list = all.every((q) => this.clear(q, own.sideOf(q))) ? all : all.filter((q) => this.clear(q, own.sideOf(q)));
        kept.set(all, list);
      }
      return list;
    };
    // (the face today's slope is on keeps what it has; the campaign's tracks take a third of each other one)
    t.fill = { here: (_k, b) => shape.faceOf(this.bandCenter(b)) !== 0, open: (q) => this.clear(q, own.sideOf(q)), again: (_k, b) => this.frozen(this.bandCenter(b)) };
    this.setKeepOut(null);
  }

  override get tunnels(): Tunnels { return this.bored ?? super.tunnels; }

  /** Does all of a tunnel, `side` metres to either side of its line, lie out on the open face? */
  private clear(t: Tunnel, side: number): boolean {
    // (a face widens down the hill, so its upper end is the narrow one)
    return !this.shape.onRidge(t.sa - 25, t.l - side) && !this.shape.onRidge(t.sa - 25, t.l + side);
  }

  override setKeepOut(test: ((s: number, l: number, margin: number) => boolean) | null): void {
    // (beside the start a wide rock band may run out onto the ridge's edge: without it the whole section would be laid out anew)
    this.forget();
    super.setKeepOut((s, l, m) => this.shape.onRidge(s, l, s < 330 ? m - 20 : m) || (test !== null && test(s, l, m)));
  }

  // --- The glacier, the canyon and the forest ----------------------------------------------------------------

  private forget(): void { this.glacier?.forget(); this.canyon?.forget(); this.woods?.forget(); }
  /** What lays more over the slope's own hits at lateral l, if anything does. */
  private dressAt(l: number): WalledFace | null {
    const c = characterOf(this.shape.faceOf(l));
    return c === 'glacier' ? this.glacier : c === 'canyon' ? this.canyon : c === 'forest' ? this.woods : null;
  }
  override frozen(l: number): boolean { return this.glacier !== null && characterOf(this.shape.faceOf(l)) === 'glacier'; }
  override sandy(l: number): boolean { return this.canyon !== null && characterOf(this.shape.faceOf(l)) === 'canyon'; }
  override walled(l: number): boolean { const face = this.dressAt(l); return face !== null && face !== this.woods; }

  override attach(gen: ChunkGenerator): void {
    // (what was laid out before the run was known is laid out again, as the slope's own hits are)
    if (!this.known) { this.known = true; this.forget(); }
    super.attach(gen);
    this.run = gen.spline;
  }
  private known = false;

  override lined(k: number, b: number): readonly Feature[] { return super.section(k, b); }
  override section(k: number, b = 0): readonly Feature[] {
    const base = super.section(k, b), face = this.dressAt(this.bandCenter(b)), laid = face ? face.dress(k, b, base) : base;
    // (last of all: the walls and the tunnels are laid out round the hits as they were designed)
    let list = this.turned.get(laid);
    if (!list) this.turned.set(laid, (list = softenRunouts(turnLogs(this, k, b, laid, (s0, s1, l) => this.built(k, b, s0, s1, l)), (s, l) => this.runY(s) + this.groundOffset(s, l), (f, u, l) => this.heightAt(f, u, l))));
    return list;
  }
  private readonly turned = new WeakMap<readonly Feature[], readonly Feature[]>();
  /** Does a wall or a tunnel stand within a few metres of the line from s0 to s1 at lateral l? */
  private built(k: number, b: number, s0: number, s1: number, l: number): boolean {
    for (const w of this.iceWalls(k, b)) if (w.s0 < s1 + 3 && w.s1 > s0 - 3 && w.l0 < l + 3 && w.l1 > l - 3) return true;
    for (let s = s0; s <= s1; s += 4) if (this.tunnels.onSystem(s, l, 3) || this.tunnels.inClearing(s, l, 3)) return true;
    return false;
  }
  override iceWalls(k: number, b: number): readonly IceWall[] { return this.dressAt(this.bandCenter(b))?.walls(k, b) ?? NO_WALLS; }
  override sectionReady(k: number, b: number): boolean {
    return super.sectionReady(k, b) && (this.dressAt(this.bandCenter(b))?.has(k, b, super.section(k, b)) ?? true);
  }
  override adoptSection(k: number, b: number, list: Feature[], tunnels?: Tunnel[], walls: IceWall[] = []): void {
    const face = this.dressAt(this.bandCenter(b));
    if (!face) { super.adoptSection(k, b, list, tunnels); return; }
    const own = list.filter((f) => f.glacier || f.canyon || f.forest);
    super.adoptSection(k, b, own.length ? list.filter((f) => !f.glacier && !f.canyon && !f.forest) : list, tunnels);
    face.adopt(k, b, super.section(k, b), own, walls);
  }

  override solidAt(x: number, z: number, radius: number, at?: number): 'tree' | 'rock' | 'obstacle' | null {
    return this.obstacleAt(x, z, radius, at) ?? (this.inWall(x, z, radius, at) ? 'rock' : null);
  }
  override inWall(x: number, z: number, radius: number, at = -Infinity): boolean {
    return this.wallsNear(x, z) && this.outOfWalls(radius, at) > 0;
  }
  override wallPush(x: number, z: number, radius: number, at: number, out: Vector3): number {
    if (!this.wallsNear(x, z)) return 0;
    const s = this.iceLoc[0]!, l = this.iceLoc[1]!, way = this.iceOut;
    let d = this.outOfWalls(radius, at);
    // (where blocks stand out over the outline: on the same way, until clear of them)
    for (let r = radius; r < BLOCKS_OUT && this.inBlocks(d > 0 ? s + way[0]! * d : s, d > 0 ? l + way[1]! * d : l, at); ) d = this.outOfWalls((r += 0.3), at);
    if (d <= 0) return 0;
    const hd = this.run!.heading(s, l), ns = way[0]!, nl = way[1]!;
    out.set(Math.sin(hd) * ns + Math.cos(hd) * nl, 0, -Math.cos(hd) * ns + Math.sin(hd) * nl);
    return d;
  }
  /** World (x, z) in iceLoc: is it on a face with walls? */
  private wallsNear(x: number, z: number): boolean {
    if (!this.run) return false;
    this.run.project(x, z, this.iceHint, this.iceLoc);
    this.iceHint = Math.max(0, this.iceLoc[0]!);
    return this.walled(this.iceLoc[1]!);
  }
  /** pushFromIce at iceLoc. (A wall stands inside its own section, or out over the seam to the right of it.) */
  private outOfWalls(radius: number, at: number): number {
    const s = this.iceLoc[0]!, l = this.iceLoc[1]!, k = Math.floor(s / this.sectionLength), b = this.bandOf(l);
    const d = this.sectionReady(k, b) ? pushFromIce(this.iceWalls(k, b), s, l, at, radius, this.snowAt, this.iceOut) : 0;
    return d > 0 || !this.sectionReady(k, b - 1) ? d : pushFromIce(this.iceWalls(k, b - 1), s, l, at, radius, this.snowAt, this.iceOut);
  }
  private inBlocks(s: number, l: number, at: number): boolean {
    const k = Math.floor(s / this.sectionLength), b = this.bandOf(l);
    for (let c = b - 1; c <= b; c++) if (this.sectionReady(k, c) && inBlocks(this.iceWalls(k, c), s, l, at, 0.25, this.snowAt)) return true;
    return false;
  }
  private run: ChunkGenerator['spline'] | null = null;
  private iceHint = 0;
  private readonly iceLoc = new Float64Array(2);
  private readonly iceOut = new Float64Array(2);
  private readonly snowAt = (s: number, l: number): number => this.surfaceHeight(s, l);

  protected override heliPeaks(): HeliPeak[] { return heliPeaks(SPAWN_S, SPAWN_L, true); }

  override summit(s: number, l: number): number { return this.shape.summit(s, l); }

  override mountainRelief(s: number, l: number): number {
    const h = super.mountainRelief(s, l) + this.shape.ridge(s, l) + this.shape.ribs(s, l) + this.shape.carve(s, l, this.laying);
    // (the hits were laid out before the hollows had their ways out, and stay where they are)
    return this.laying ? h : this.shape.letOut(s, l, h) + this.shape.bends(s, l);
  }

  override snowDepth(s: number, l: number): number {
    const own = this.shape.own(s, l);
    return own >= 1 ? super.snowDepth(s, l) : own <= 0 ? RIDGE_SNOW : RIDGE_SNOW + (super.snowDepth(s, l) - RIDGE_SNOW) * own;
  }
}

/** The run, the course on it and the shape it stands in: the same on every thread and for everyone in a room. */
export interface World<F extends FeaturePlacer = FeaturePlacer> {
  spline: SlopeSpline;
  features: F;
  /** null: the plain slope, as it always was. */
  shape: MountainShape | null;
  /** Last step of every chunk: on the ridges the face's own ground (and all built on it) gives way to the mountain's. */
  finish(chunk: TerrainChunk, gen: ChunkGenerator): void;
}

export function makeWorld(seed: number, mountain: boolean, winding?: boolean): World;
/** The same with another designer on it, one for the plain slope and one for the mountain (the campaign lays its tracks this way). */
export function makeWorld<F extends FeaturePlacer>(seed: number, mountain: boolean, slope: (seed: number) => F, faces: (seed: number, shape: MountainShape) => F, winding?: boolean): World<F>;
export function makeWorld(seed: number, mountain: boolean, slopeOr: ((seed: number) => FeaturePlacer) | boolean = false, faces = (sd: number, sh: MountainShape): FeaturePlacer => new MountainPlacer(sd, sh), wind = false): World {
  if (!mountain) return { spline: new SlopeSpline({ seed }), features: typeof slopeOr === 'function' ? slopeOr(seed) : new FeaturePlacer(seed), shape: null, finish: () => {} };
  const spline = new MountainSpline({ seed }, wind || slopeOr === true), shape = spline.shape;
  return { spline, features: faces(seed, shape), shape, finish: (c, g) => finishRidges(shape, c, g) };
}

function finishRidges(shape: MountainShape, chunk: TerrainChunk, gen: ChunkGenerator): void {
  const { s0, l0, ns, nl, heights } = chunk, s1 = s0 + gen.chunkLength, l1 = l0 + gen.width;
  // (inside() is smallest at the top row and at one of the two sides)
  if (Math.min(shape.inside(s0, l0), shape.inside(s0, l1), shape.inside(s1, l0), shape.inside(s1, l1)) > 321) return;
  for (let i = 0; i < ns; i++) {
    const s = s0 + i * gen.cell;
    for (let j = 0; j < nl; j++) {
      const l = l0 + j * gen.cell, own = shape.own(s, l);
      if (own >= 1) continue;
      const bare = shape.bareOffset(s, l), k = i * nl + j;
      heights[k] = bare + own * (heights[k]! - bare);
    }
  }
}

/** The mountain without anything built on it, for the coarse view of all of it (no section is ever laid out). */
export function bareDecorate(world: World): (chunk: TerrainChunk, gen: ChunkGenerator) => void {
  return (chunk, gen) => {
    world.features.attach(gen);
    for (let i = 0; i < chunk.ns; i++) for (let j = 0; j < chunk.nl; j++) {
      const k = i * chunk.nl + j;
      chunk.heights[k] = chunk.heights[k]! + world.features.mountainRelief(chunk.s0 + i * gen.cell, chunk.l0 + j * gen.cell);
    }
    world.finish(chunk, gen);
  };
}
