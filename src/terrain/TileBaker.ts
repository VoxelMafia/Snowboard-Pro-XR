import * as THREE from 'three';
import { hash2, valueNoise2 } from '../core/Rng';
import { SUN_HOME, sunTurn, turnSun } from '../render/Sun';
import type { ChunkGenerator } from './ChunkGenerator';
import type { FeaturePlacer } from './FeaturePlacer';
import type { MountainShape } from './MountainShape';
import { MountainSpline } from './MountainSpline';
import { cliffCrags, ICE_FULL } from './CliffCrags';
import { TunnelMesher } from './TunnelMesher';
import { KickerPatcher, MAX_BOXES } from './KickerPatch';
import { packDye } from './Dye';
import { LipRows } from './LipRows';
import { bedded, rockHash, tipX, tipZ } from './SeracBlock';

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** The shape of one ring's tiles. Plain numbers, so it can be sent to the mountain thread. */
export interface TileGrid {
  seed: number;
  cell: number;
  /** Vertices along and across a tile. */
  ns: number;
  nl: number;
  tileLength: number;
  tileWidth: number;
  yBias: number;
  treeCap: number;
  treeStride: number;
  rockCap: number;
  /** Spare vertices after the grid's, for the rock blocks of cliffs (CliffCrags). 0: none. */
  cragCap?: number;
  /** Spare vertices after the crags' for the tunnels' Surface Nets patch (TunnelMesher). 0: none. */
  tunnelCap?: number;
  /** Spare vertices after the tunnels' for the kickers' finer patches (KickerPatch): never the tunnels'. 0: none. */
  kickerCap?: number;
  /** Also bake those patches from fewer triangles, for tiles drawn far off (the headset: KickerPatch, HighView). */
  kickerFar?: boolean;
}

/** Where things lie in a baked tile: one Float32Array, so it crosses threads (and comes back) as one buffer. */
export interface TileLayout {
  position: number; normal: number; uv: number; piste: number; rock: number; relief: number; color: number; dye: number;
  treeMats: number; treeCols: number; treeSL: number; treeBirch: number;
  rockMats: number; rockCols: number; rockKind: number;
  tunnelIdx: number;
  size: number;
}

/** Head of a baked tile. Everything in it is placed relative to the anchor, a whole-metre world point. */
export const TILE = { index: 0, li: 1, x: 2, y: 3, z: 4, trees: 5, rocks: 6, sphere: 7, crags: 11, tunnelTris: 12, tunnelBox: 13, tunnelVerts: 17, moreBoxes: 18, kickerTris: 38, kickerFar: 39, head: 40 } as const;
/** Numbers at TILE.moreBoxes: a tile's finer boxes after the first, four each (-1 where none). */
export const MORE_BOXES = 4 * (MAX_BOXES - 1);

/** Triangle indices a tile's tunnel patch may write (its new faces and the grid quads it re-lays). */
/**
 * Room for a tunnel patch's triangle indices: it can re-lay every quad of the tile (two tunnels at
 * either side of it make one box across the whole tile), plus the walls on its own spare vertices.
 * (A patch that does not fit is dropped, and the tunnel then stands open at that tile's edge.)
 */
export function tunnelIdxCap(g: TileGrid): number { return g.tunnelCap ? tunnelOwnIdx(g) + 8 * (g.kickerCap ?? 0) : 0; }
/** The tunnels' own share of those indices (the kickers' patches follow theirs, KickerPatch). */
function tunnelOwnIdx(g: TileGrid): number { return 6 * (g.ns - 1) * (g.nl - 1) + 6 * (g.tunnelCap ?? 0); }

export function tileLayout(g: TileGrid): TileLayout {
  const nv = g.ns * g.nl + (g.cragCap ?? 0) + (g.tunnelCap ?? 0) + (g.kickerCap ?? 0);
  let at = TILE.head;
  const take = (n: number): number => { const o = at; at += n; return o; };
  return {
    position: take(nv * 3), normal: take(nv * 3), uv: take(nv * 2), piste: take(nv), rock: take(nv), relief: take(nv * 2), color: take(nv * 3), dye: take(nv),
    treeMats: take(g.treeCap * 16), treeCols: take(g.treeCap * 3), treeSL: take(g.treeCap * 2), treeBirch: take(g.treeCap),
    rockMats: take(g.rockCap * 16), rockCols: take(g.rockCap * 3), rockKind: take(g.rockCap),
    tunnelIdx: take(tunnelIdxCap(g)),
    size: at,
  };
}

/** Views into a baked tile (the baker writes through them). */
export class TileViews {
  readonly pos: Float32Array; readonly normal: Float32Array; readonly uv: Float32Array; readonly piste: Float32Array;
  readonly rock: Float32Array; readonly relief: Float32Array; readonly color: Float32Array; readonly dye: Uint8Array;
  readonly treeMats: Float32Array; readonly treeCols: Float32Array; readonly treeSL: Float32Array; readonly treeBirch: Float32Array;
  readonly rockMats: Float32Array; readonly rockCols: Float32Array; readonly rockKind: Float32Array;
  readonly tunnelIdx: Float32Array;
  treeN = 0;
  rockN = 0;
  constructor(readonly data: Float32Array, a: TileLayout) {
    this.pos = data.subarray(a.position, a.normal); this.normal = data.subarray(a.normal, a.uv); this.uv = data.subarray(a.uv, a.piste);
    this.piste = data.subarray(a.piste, a.rock); this.rock = data.subarray(a.rock, a.relief); this.relief = data.subarray(a.relief, a.color);
    this.color = data.subarray(a.color, a.dye); this.dye = new Uint8Array(data.buffer, data.byteOffset + 4 * a.dye, 4 * (a.treeMats - a.dye));
    this.treeMats = data.subarray(a.treeMats, a.treeCols); this.treeCols = data.subarray(a.treeCols, a.treeSL);
    this.treeSL = data.subarray(a.treeSL, a.treeBirch); this.treeBirch = data.subarray(a.treeBirch, a.rockMats);
    this.rockMats = data.subarray(a.rockMats, a.rockCols); this.rockCols = data.subarray(a.rockCols, a.rockKind);
    this.rockKind = data.subarray(a.rockKind, a.tunnelIdx);
    this.tunnelIdx = data.subarray(a.tunnelIdx, a.size);
  }
}

/** The coarsest cell, metres, whose rows are laid along the lips. */
const LIP_CELL = 2;

/**
 * Bakes one tile of mountain: vertices, shading channels, trees and boulders, as numbers only. Runs
 * on the mountain thread (MountainWorker) so the riding thread makes none of it, or in slices on
 * the riding thread where there is no worker (tools, tests).
 */
export class TileBaker {
  readonly layout: TileLayout;
  private readonly ice: Float32Array;
  /** The mountain's own shape (null: the plain slope). */
  private readonly shape: MountainShape | null;
  private readonly water: Float32Array;
  /** 1 for a vertex pulled in to its face's ridge line (its own triangles may have no area to light it by). */
  private readonly held: Uint8Array;
  private readonly w = new Float64Array(2);
  private readonly edge = new Float32Array(4);
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly eul = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly sc = new THREE.Vector3();
  private readonly o = new THREE.Vector3();
  private mesher: TunnelMesher | null = null;
  private kickerPatcher: KickerPatcher | null = null;
  /** Rows laid along the take-offs' edges (null: a ring too coarse to show one). */
  private readonly lips: LipRows | null;

  constructor(private readonly gen: ChunkGenerator, private readonly features: FeaturePlacer | null, private readonly grid: TileGrid) {
    this.layout = tileLayout(grid);
    this.shape = gen.spline instanceof MountainSpline ? gen.spline.shape : null;
    this.lips = features && grid.cell <= LIP_CELL ? new LipRows(features) : null;
    this.ice = new Float32Array(grid.ns * grid.nl);
    this.water = new Float32Array(grid.ns * grid.nl);
    this.held = new Uint8Array(grid.ns * grid.nl);
  }

  /**
   * Up on a ridge between the big mountain's faces, or hard by one (but not on today's slope beside it, at the start): above zero,
   * and steep ground is stone; below zero it is ice. Between them both run out into snow along a wandering line. (Changed over from one
   * vertex to the next, the border followed the triangles in saw teeth.)
   */
  private onRidge(slot: TileViews, k: number): number {
    if (!this.shape) return -1;
    const s = slot.uv[k * 2 + 1]! * 4, l = slot.uv[k * 2]! * 4, seed = this.grid.seed;
    const e = 406 - this.shape.inside(s, l), wander = Math.abs(e) < 80 ? 26 * valueNoise2(seed + 213, s / 60, l / 60) + 10 * valueNoise2(seed + 214, s / 22, l / 22) : 0;
    return Math.max(-1, Math.min(1, (e + wander) / (e + wander > 0 ? 18 : 9), (this.shape.raised(s, l) - 0.3) / 0.15));
  }

  private readonly heightAt = (s: number, l: number): number => this.height(s, l);
  private height(s: number, l: number): number {
    return this.gen.heightLocal(s, l);
  }

  /**
   * The whole mountain is lit mostly by its great forms. The slope's own gullies stay in its shape
   * (it must meet the finer rings), but from the air they would read as one even row of stripes.
   */
  private readonly cut = new Float64Array(2);

  private lightForms(shape: MountainShape, slot: TileViews, k: number): void {
    const s = slot.uv[k * 2 + 1]! * 4, l = slot.uv[k * 2]! * 4, e = shape.inside(s, l), on = Math.min(1, (e - 200) / 400) * (this.features ? 0.35 : 0.62);
    if (on <= 0 || s < 64) return;
    const D = 40, sp = this.gen.spline, v = this.v, n = slot.normal;
    sp.toWorldXZ(s + D, l, this.w); let ax = this.w[0]!, az = this.w[1]!;
    sp.toWorldXZ(s - D, l, this.w); ax -= this.w[0]!; az -= this.w[1]!;
    sp.toWorldXZ(s, l + D, this.w); let bx = this.w[0]!, bz = this.w[1]!;
    sp.toWorldXZ(s, l - D, this.w); bx -= this.w[0]!; bz -= this.w[1]!;
    const ay = shape.forms(s + D, l) - shape.forms(s - D, l), by = shape.forms(s, l + D) - shape.forms(s, l - D);
    // (right x down the slope = up)
    v.set(by * az - bz * ay, bz * ax - bx * az, bx * ay - by * ax).normalize();
    if (v.y < 0) v.negate();
    v.set(n[k * 3]! * (1 - on) + v.x * on, n[k * 3 + 1]! * (1 - on) + v.y * on, n[k * 3 + 2]! * (1 - on) + v.z * on).normalize().toArray(n, k * 3);
    // (snow lies in the beds of the gullies, the ridges between them are blown bare)
    slot.relief[k * 2] = slot.relief[k * 2]! * (1 - on) - shape.gully(s, l, this.cut)[1]! * on;
  }

  /**
   * The slope and hollowness at the tile's edges, by the ground on both sides of them: from its own triangles alone each
   * tile bent the light at the edge its own way, and wherever the ground curves the seam showed as a straight line.
   */
  private edges(slot: TileViews): void {
    const { ns, nl, cell } = this.grid, sp = this.gen.spline, bend = 1 / Math.max(2.5, cell * 1.45), v = this.v, p = this.near;
    for (let k = 0; k < ns * nl; k++) {
      const i = Math.floor(k / nl), j = k % nl;
      if (this.held[k] || (i > 0 && i < ns - 1 && j > 0 && j < nl - 1)) continue;
      const s = slot.uv[k * 2 + 1]! * 4, l = slot.uv[k * 2]! * 4;
      for (let q = 0; q < 4; q++) {
        const ss = s + (q === 0 ? cell : q === 1 ? -cell : 0), ll = sp.hold(ss, l + (q === 2 ? cell : q === 3 ? -cell : 0));
        sp.toWorldXZ(ss, ll, this.w);
        p[q * 3] = this.w[0]!; p[q * 3 + 1] = this.height(ss, ll); p[q * 3 + 2] = this.w[1]!;
      }
      const ax = p[0]! - p[3]!, ay = p[1]! - p[4]!, az = p[2]! - p[5]!, bx = p[6]! - p[9]!, by = p[7]! - p[10]!, bz = p[8]! - p[11]!;
      // (right x down the slope = up)
      v.set(by * az - bz * ay, bz * ax - bx * az, bx * ay - by * ax).normalize();
      if (v.y < 0) v.negate();
      v.toArray(slot.normal, k * 3);
      slot.relief[k * 2] = Math.max(-1.2, Math.min(1.2, (p[1]! + p[4]! + p[7]! + p[10]! - 4 * this.height(s, l)) * bend));
    }
  }
  private readonly near = new Float64Array(12);

  /** The way to the sun of the face being baked (render/Sun.sunTurn). */
  private readonly sun = SUN_HOME.clone();

  /** Bake tile (index, li) into `data` (layout.size floats), yielding every few rows. */
  *bake(data: Float32Array, index: number, li: number): Generator<void> {
    const slot = new TileViews(data, this.layout);
    slot.dye.fill(0); // (the buffer comes back from another tile)
    const gen = this.gen, grid = this.grid, sp = gen.spline;
    const s0 = index * grid.tileLength;
    const l0 = li * grid.tileWidth;
    const o = this.o, face = this.shape ? this.shape.faceOf(l0 + grid.tileWidth / 2) : 0;
    turnSun(SUN_HOME, this.shape ? sunTurn(face, this.shape.faces[face]!.heading) : 0, this.sun);
    // The heightfield under the tile first (its last row reads the next chunk down).
    // (and a cell round it, for the slope at its edges)
    for (let c = Math.floor((s0 - grid.cell) / gen.chunkLength); c <= Math.floor((s0 + grid.tileLength + grid.cell) / gen.chunkLength); c++) {
      for (let q = gen.lateralIndex(l0 - grid.cell); q <= gen.lateralIndex(l0 + grid.tileWidth + grid.cell); q++) yield* gen.prepare(c, q);
    }
    this.lips?.read(s0, s0 + grid.tileLength, l0, l0 + grid.tileWidth, 2 * grid.cell);
    sp.toWorldXZ(s0, l0, this.w);
    o.set(Math.round(this.w[0]!), Math.round(this.height(s0, l0)), Math.round(this.w[1]!));
    for (let i = 0; i < this.grid.ns; i++) {
      yield;
      const row = i === this.grid.ns - 1 ? s0 + this.grid.tileLength : s0 + i * this.grid.cell;
      for (let j = 0; j < this.grid.nl; j++) {
        const lg = j === this.grid.nl - 1 ? l0 + this.grid.tileWidth : l0 + j * this.grid.cell;
        const s = this.lips ? this.lips.at(row, lg, grid.cell, false) : row;
        // (on a mountain's face the grid ends at its ridge line: what lies past it is drawn up to that line)
        const l = sp.hold(s, lg);
        sp.toWorldXZ(s, l, this.w);
        const k = i * this.grid.nl + j;
        this.held[k] = l === lg ? 0 : 1;
        slot.pos[k * 3] = this.w[0]! - o.x;
        slot.pos[k * 3 + 1] = this.height(s, l) - o.y - this.grid.yBias;
        slot.pos[k * 3 + 2] = this.w[1]! - o.z;
        slot.uv[k * 2] = l / 4;
        slot.uv[k * 2 + 1] = s / 4;
        const g = this.features ? this.features.groomed(s, l) : 0, kp = this.features ? this.features.kickerPacked(s, l) : 0;
        // (a kicker's packed snow reads as piste, but hand-smoothed: below 0 it carries no corduroy, and between it and the
        // powder beside it nothing in between does)
        const p = Math.max(g, kp);
        slot.piste[k] = kp > g ? -kp : g;
        if (this.features && kp > 0) packDye(slot.dye, k, this.features.kickerEdge(s, l, this.edge));
        const off = 1 - p;
        slot.relief[k * 2] = 0;
        slot.relief[k * 2 + 1] = this.features ? this.features.ridge(s, l) * off : 0;
        // Off-piste: wind-blown, slightly cooler and patchier.
        const tint = 0.94 + 0.06 * valueNoise2(this.grid.seed + 5, s * 0.1, l * 0.1);
        slot.color[k * 3] = tint - off * 0.04;
        slot.color[k * 3 + 1] = tint - off * 0.02;
        slot.color[k * 3 + 2] = tint;
        // Park dye: blue shaper's lines on lips, berm tops and copings.
        const dye = this.features ? this.features.paintAt(s, l) : 0;
        if (dye > 0) {
          slot.color[k * 3] = tint * (1 - 0.88 * dye);
          slot.color[k * 3 + 1] = tint * (1 - 0.6 * dye);
          slot.color[k * 3 + 2] = tint * (1 - 0.05 * dye);
        }
        // Glacier ice: serac faces and crevasse walls (blue in the snow shader; a cool cast here too).
        const ice = this.features ? this.features.iceAt(s, l) : 0;
        this.ice[k] = ice;
        // Open water, as the snow shader reads it (negative in the rock channel): the shallow edge of
        // the shore 0..1 (snow turning to a rim of ice), open water 1..2, and up to one more where deep.
        const wet = this.features ? this.features.waterAt(s, l) : 0;
        this.water[k] = wet <= 0 ? 0 : wet < 0.3 ? wet / 0.3 : 1 + (wet - 0.3) / 0.7 * (1 + this.features!.waterDepthAt(s, l));
        if (ice > 0) {
          slot.color[k * 3] = slot.color[k * 3]! * (1 - 0.3 * ice);
          slot.color[k * 3 + 1] = slot.color[k * 3 + 1]! * (1 - 0.1 * ice);
        }
      }
    }
    // Topographic curvature (+ in concave couloirs/gullies/transitions, - on convex ridge crests/lips).
    const pos = slot.pos, rel = slot.relief, ns = this.grid.ns, nl = this.grid.nl;
    const invScale = 1 / Math.max(2.5, this.grid.cell * 1.45);
    for (let i = 0; i < ns; i++) {
      const ci = Math.min(ns - 2, Math.max(1, i));
      for (let j = 0; j < nl; j++) {
        const cj = Math.min(nl - 2, Math.max(1, j));
        const ck = ci * nl + cj;
        const h0 = pos[ck * 3 + 1]!;
        const d2s = pos[(ck - nl) * 3 + 1]! + pos[(ck + nl) * 3 + 1]! - 2 * h0;
        const d2l = pos[(ck - 1) * 3 + 1]! + pos[(ck + 1) * 3 + 1]! - 2 * h0;
        rel[(i * nl + j) * 2] = Math.max(-1.2, Math.min(1.2, (d2s + d2l) * invScale));
      }
    }
    yield;
    tileNormals(pos, slot.normal, ns, nl);
    for (let k = 0; k < ns * nl; k++) if (this.held[k]) {
      gen.normalLocal(slot.uv[k * 2 + 1]! * 4, slot.uv[k * 2]! * 4, this.v).toArray(slot.normal, k * 3);
      rel[k * 2] = 0;
    }
    yield;
    this.edges(slot);
    // (the ring next to it a little too: else its edge shows from the air as a line across the face)
    if (this.shape && grid.cell >= 8) for (let k = 0; k < ns * nl; k++) {
      if (k % (nl * 4) === 0) yield;
      this.lightForms(this.shape, slot, k);
    }
    yield;
    // Bake a cool tint into faces turned away from the low sun + ambient sky occlusion in concave gullies,
    // couloirs and pillow pockets so landforms read with crisp 3D depth near and far.
    const nrm = slot.normal;
    const col = slot.color, sun = this.sun;
    slot.rockN = 0;
    for (let k = 0; k < ns * nl; k++) {
      if (k % (nl * 4) === 0) yield;
      const ndl = nrm[k * 3]! * sun.x + nrm[k * 3 + 1]! * sun.y + nrm[k * 3 + 2]! * sun.z;
      const lit = Math.min(1, Math.max(0, (ndl + 0.22) / 0.36));
      const sm = lit * lit * (3 - 2 * lit);
      const curv = rel[k * 2]!;
      const exp = rel[k * 2 + 1]!;
      const pocketAO = Math.min(0.20, Math.max(0, curv * 0.22));
      col[k * 3] = col[k * 3]! * (0.73 + 0.27 * sm) * (1 - pocketAO * 0.85);
      col[k * 3 + 1] = col[k * 3 + 1]! * (0.81 + 0.19 * sm) * (1 - pocketAO * 0.55);
      col[k * 3 + 2] = col[k * 3 + 2]! * (1 - pocketAO * 0.22);
      // Snow sheds earlier off convex wind-scoured crests/noses and holds deeper in concave couloirs.
      const ny = nrm[k * 3 + 1]!;
      // Deep mid-winter cover: only very steep convex faces shed to stone. This keeps
      // rideable 30–40° powder slopes white instead of turning them into noisy blue rock.
      const rockStart = 0.58 + Math.max(0, -curv) * 0.04 * exp - Math.max(0, curv) * 0.05;
      // (Shaped park snow is packed: berms, pipe walls and lips stay white however steep.)
      slot.rock[k] = Math.min(1, Math.max(0, (rockStart - ny) / 0.16)) * (1 - Math.abs(slot.piste[k]!));
      if (this.shape) slot.rock[k] = Math.max(slot.rock[k]!, this.shape.rock(slot.uv[k * 2 + 1]! * 4, slot.uv[k * 2]! * 4, ny) * (1 - Math.abs(slot.piste[k]!)));
      let ridge = slot.rock[k]! > 0 ? this.onRidge(slot, k) : NaN;
      const sandy = this.features?.sandy(slot.uv[k * 2]! * 4) ?? false;
      if (slot.rock[k]! > 0 && !sandy) slot.rock[k] = slot.rock[k]! * smooth(Math.abs(ridge));
      // Cliff and rock-band faces are bare even where the mesh is too coarse to show them steep.
      if (this.features) {
        const cs = slot.uv[k * 2 + 1]! * 4, cl = slot.uv[k * 2]! * 4;
        // An Alaska spine wall is plastered white to about 65 degrees: only its cliffs show stone.
        const plaster = this.features.plasteredAt(cs, cl);
        if (plaster > 0) slot.rock[k] = slot.rock[k]! * (1 - plaster) + Math.min(1, Math.max(0, (0.42 - ny) / 0.12)) * plaster;
        // A steep side is not one sheet of ice: snow sticks to most of it and leaves the ice bare in places.
        if (slot.rock[k]! > 0 && ridge <= 0) {
          const bare = 0.62 * valueNoise2(this.grid.seed + 211, cs * 0.045, cl * 0.05) + 0.38 * valueNoise2(this.grid.seed + 212, cs * 0.12, cl * 0.13);
          slot.rock[k] = slot.rock[k]! * Math.min(1, Math.max(0.05, (bare + 0.12) / 0.4));
        }
        // (the canyon side keeps its snow but where it is steep as a wall: bare rock is for the cliffs)
        if (slot.rock[k]! > 0 && sandy && ridge < 1) slot.rock[k] = slot.rock[k]! * Math.min(1, Math.max(0, (0.56 - ny) / 0.14, ridge));
        slot.rock[k] = Math.max(slot.rock[k]!, this.features.rockFaceAt(cs, cl));
        if (slot.rock[k]! > 0 && Number.isNaN(ridge)) ridge = this.onRidge(slot, k);
        // The shredverse's kickers and wall-ride walls are shaped snow: white however steep.
        if (slot.rock[k]! > 0 && this.features.snowShapedAt(cs, cl)) slot.rock[k] = 0;
        if (slot.rock[k]! > 0) slot.rock[k] = slot.rock[k]! * (1 - this.features.shapedSnowRound(cs, cl));
      }
      // The cliffs on the slopes are glacier ice; only the mountain's ridges are bare granite, and the canyon side's are black rock. Ice rides
      // the same channel, negative (short of -1, where the shader begins to see open water).
      const steep = slot.rock[k]!, ice = Math.max(this.ice[k]!, ridge <= 0 && !sandy ? steep : 0);
      if (ice > 0.05) slot.rock[k] = -ICE_FULL * ice;
      if (this.features) {
        // Open water below that again: -1 to -2 (its shallow edge -0..-1 is a rim of ice), down to -3
        // out where it is deep.
        if (this.water[k]! > 0) slot.rock[k] = -this.water[k]!;
      }
    }
    yield;
    if (this.features && this.grid.treeCap > 0) {
      // Plant the sections this tile shows one at a time (the first visit to each is the slow one).
      const fp = this.features;
      for (let k = Math.floor(s0 / fp.sectionLength); k <= Math.floor((s0 + this.grid.tileLength) / fp.sectionLength); k++) {
        for (let b = fp.bandOf(l0); b <= fp.bandOf(l0 + this.grid.tileWidth); b++) yield* fp.plant(k, b);
      }
    }
    if (this.features && this.grid.rockCap > 0) {
      for (let c = Math.floor(s0 / gen.chunkLength); c < Math.ceil((s0 + this.grid.tileLength) / gen.chunkLength); c++) {
        for (let b = this.features.bandOf(l0); b <= this.features.bandOf(l0 + this.grid.tileWidth); b++) yield* this.features.layRocks(c, b);
      }
    }
    // Cliff walls: real blocks of ice in the spare vertices behind the grid's.
    const cragCap = grid.cragCap ?? 0;
    const cragN = this.features && cragCap > 0
      ? cliffCrags(this.features, (s, l) => this.height(s, l), (s, l, out) => sp.toWorldXZ(s, l, out), {
        seed: grid.seed, cell: grid.cell, s0, l0, tileLength: grid.tileLength, tileWidth: grid.tileWidth,
        ox: o.x, oy: o.y, oz: o.z, yBias: grid.yBias, base: ns * nl, cap: cragCap, sun: this.sun, sandy: this.features!.sandy(l0 + grid.tileWidth / 2),
      }, slot)
      : 0;
    data[TILE.crags] = cragN;
    // Tunnels: the Surface Nets patch, welded to this grid's own vertices.
    const tunnelCap = grid.tunnelCap ?? 0;
    const tt = { cell: grid.cell, s0, l0, ns, nl, ox: o.x, oy: o.y, oz: o.z, yBias: grid.yBias, base: ns * nl + cragCap, cap: tunnelCap };
    let patch = this.features && tunnelCap > 0
      ? (this.mesher ??= new TunnelMesher(this.features.tunnels, (s, l) => this.height(s, l), (s, l, out) => sp.toWorldXZ(s, l, out))).mesh(tt, slot, slot.tunnelIdx.subarray(0, tunnelOwnIdx(grid)))
      : null;
    // (and the same patches from fewer triangles for far off, written behind all the tile's triangles: -1 = none)
    let kickerTris = 0, kickerFar = -1;
    // The kickers' wedges, laid finer in the same slots (after a tunnel's, round it): each kicker is
    // the snow itself (KickerPatch).
    // (in slots of their own after the tunnel's, so a kicker never takes a tunnel's room, nor its box)
    const kickerCap = grid.kickerCap ?? 0;
    if (this.features && tunnelCap > 0 && kickerCap > 0) {
      const kp = (this.kickerPatcher ??= new KickerPatcher(this.features, (s, l) => this.height(s, l), (s, l, out) => sp.toWorldXZ(s, l, out), this.lips));
      const used = patch ? patch.verts : 0, kt = { ...tt, base: tt.base + used, cap: tunnelCap + kickerCap - used };
      const more = kp.mesh(kt, slot, slot.tunnelIdx.subarray(patch ? patch.tris * 3 : 0), patch, grid.kickerFar);
      if (more) {
        kickerTris = more.tris;
        kickerFar = more.far ?? -1;
        patch = patch
          ? { ...patch, verts: patch.verts + more.verts, tris: patch.tris + more.tris, more: [...(patch.more ?? []), more.qi0, more.qi1, more.qj0, more.qj1, ...(more.more ?? [])] }
          : more;
      }
    }
    data[TILE.kickerTris] = kickerTris;
    data[TILE.kickerFar] = kickerFar;
    data[TILE.tunnelTris] = patch ? patch.tris : 0;
    data[TILE.tunnelVerts] = patch ? patch.verts : 0;
    data[TILE.tunnelBox] = patch ? patch.qi0 : -1; data[TILE.tunnelBox + 1] = patch ? patch.qi1 : -1;
    data[TILE.tunnelBox + 2] = patch ? patch.qj0 : -1; data[TILE.tunnelBox + 3] = patch ? patch.qj1 : -1;
    for (let q = 0; q < MORE_BOXES; q++) data[TILE.moreBoxes + q] = patch?.more && q < patch.more.length ? patch.more[q]! : -1;
    tileSphere(pos.subarray(0, (ns * nl + cragN) * 3), data, TILE.sphere);
    if (patch) growSphere(pos, ns * nl + cragCap, patch.verts, data, TILE.sphere);
    this.placeRocks(slot, index, l0);
    this.placeTrees(slot, index, l0);
    data[TILE.index] = index; data[TILE.li] = li;
    data[TILE.x] = o.x; data[TILE.y] = o.y; data[TILE.z] = o.z;
    data[TILE.trees] = slot.treeN; data[TILE.rocks] = slot.rockN;
  }

  /** Boulders on this tile's rock faces: the same list physics collides with (FeaturePlacer.rocks). */
  private placeRocks(slot: TileViews, tile: number, l0: number): void {
    slot.rockN = 0;
    const fp = this.features;
    if (!fp || this.grid.rockCap <= 0) return;
    const s0 = tile * this.grid.tileLength, s1 = s0 + this.grid.tileLength, l1 = l0 + this.grid.tileWidth;
    const cl = this.gen.chunkLength;
    for (let c = Math.floor(s0 / cl); c < Math.ceil(s1 / cl); c++) {
      for (let b = fp.bandOf(l0); b <= fp.bandOf(l1); b++) {
        const list = fp.rocks(c, b);
        for (let i = 0; i < list.length && slot.rockN < this.grid.rockCap; i++) {
          const r = list[i]!;
          if (r.s < s0 || r.s >= s1 || r.l < l0 || r.l >= l1) continue;
          const h = rockHash(this.grid.seed, r);
          this.gen.spline.toWorldXZ(r.s, r.l, this.w);
          if (r.stump) {
            // Stood upright on the snow, as tall as the feature says, a little thicker or thinner.
            this.v.set(this.w[0]! - this.o.x, this.height(r.s, r.l) - this.o.y - this.grid.yBias, this.w[1]! - this.o.z);
            this.q.setFromEuler(this.eul.set(0, r.yaw, 0));
            const girth = 1.3 + ((h >>> 8) & 31) / 31 * 0.35;
            this.sc.set(girth, r.scale, girth);
            const n = slot.rockN++;
            this.m4.compose(this.v, this.q, this.sc).toArray(slot.rockMats, n * 16);
            slot.rockKind[n] = 2;
            slot.rockCols[n * 3] = slot.rockCols[n * 3 + 1] = slot.rockCols[n * 3 + 2] = 0.94 + ((h >>> 16) & 15) / 15 * 0.08;
            continue;
          }
          this.v.set(this.w[0]! - this.o.x, this.height(r.s, r.l) - bedded(r, this.heightAt) - this.o.y - this.grid.yBias, this.w[1]! - this.o.z);
          this.q.setFromEuler(this.eul.set(tipX(h, !!r.ice), r.yaw, tipZ(h, !!r.ice)));
          this.sc.set(r.sx, r.sy, r.scale);
          const n = slot.rockN++;
          this.m4.compose(this.v, this.q, this.sc).toArray(slot.rockMats, n * 16);
          slot.rockKind[n] = r.ice ? 1 : 0;
          if (r.ice) {
            // Old ice is deep blue, fresh breaks bleach toward white, and one block in eight
            // still carries the moraine grit it scraped off the bed.
            const fresh = ((h >>> 16) & 63) / 63, grit = ((h >>> 22) & 7) === 0 ? 0.55 : 0;
            const ir = 0.22 + 0.5 * fresh, ig = 0.52 + 0.36 * fresh, ib = 0.84 + 0.14 * fresh;
            slot.rockCols[n * 3] = ir + (0.5 - ir) * grit;
            slot.rockCols[n * 3 + 1] = ig + (0.46 - ig) * grit;
            slot.rockCols[n * 3 + 2] = ib + (0.42 - ib) * grit;
            continue;
          }
          const tone = 0.84 + ((h >>> 16) & 63) / 63 * 0.30;
          const warm = (((h >>> 22) & 31) / 31 - 0.5) * 0.08;
          slot.rockCols[n * 3] = tone + warm;
          slot.rockCols[n * 3 + 1] = tone;
          slot.rockCols[n * 3 + 2] = tone - warm * 0.8;
        }
      }
    }
  }

  private placeTrees(slot: TileViews, chunk: number, l0: number): void {
    slot.treeN = 0;
    const cap = this.grid.treeCap;
    if (cap > 0 && this.features) {
      // Trees are real obstacles (shared with physics): draw every one in this tile (or thinned on farView).
      const fp = this.features;
      const s0 = chunk * this.grid.tileLength, s1 = s0 + this.grid.tileLength;
      const l1 = l0 + this.grid.tileWidth;
      const sec = fp.sectionLength;
      for (let k = Math.floor(s0 / sec); k <= Math.floor(s1 / sec); k++) {
        for (let b = fp.bandOf(l0); b <= fp.bandOf(l1); b++) {
          const list = fp.trees(k, b);
          for (let i = 0; i < list.length && slot.treeN < cap; i += this.grid.treeStride) {
            const tr = list[i]!;
            if (tr.s < s0 || tr.s >= s1 || tr.l < l0 || tr.l >= l1) continue;
            const h = hash2(this.grid.seed ^ 0x3f89, Math.round(tr.s * 10) * 2053 + Math.round(tr.l * 10));
            this.gen.spline.toWorldXZ(tr.s, tr.l, this.w);
            this.v.set(this.w[0]! - this.o.x, this.height(tr.s, tr.l) - 0.3 - this.o.y - this.grid.yBias, this.w[1]! - this.o.z);
            // Natural crown habit variation (slender spire firs vs broader spruces) + subtle wind lean.
            const leanX = (((h >>> 3) & 31) / 31 - 0.5) * 0.06;
            const leanZ = (((h >>> 8) & 31) / 31 - 0.5) * 0.06;
            this.q.setFromEuler(this.eul.set(leanX, tr.s * 1.7 + (h & 7) * 0.4, leanZ));
            // Half the conifers are subalpine firs: narrow spires, taller for their girth, the
            // way they stand in an interior BC timber line (the rest broad, snow-heavy spruces).
            const fir = !tr.birch && h >>> 31 === 1;
            const widthVar = fir ? 0.5 + ((h >>> 13) & 63) / 63 * 0.16 : 0.84 + ((h >>> 13) & 63) / 63 * 0.30;
            const heightVar = fir ? 1.12 + ((h >>> 19) & 63) / 63 * 0.3 : 0.98 + ((h >>> 19) & 63) / 63 * 0.28;
            this.sc.set(tr.scale * widthVar, tr.scale * heightVar, tr.scale * widthVar);
            const n = slot.treeN++;
            this.m4.compose(this.v, this.q, this.sc).toArray(slot.treeMats, n * 16);
            slot.treeSL[n * 2] = tr.s;
            slot.treeSL[n * 2 + 1] = tr.l;
            slot.treeBirch[n] = tr.birch ? 1 : 0;
            if (tr.birch) {
              const shade = 0.9 + ((h >>> 25) & 31) / 31 * 0.14;
              slot.treeCols[n * 3] = slot.treeCols[n * 3 + 1] = slot.treeCols[n * 3 + 2] = shade;
              continue;
            }
            const shade = 0.86 + ((h >>> 25) & 31) / 31 * 0.24;
            const spruceBlue = ((h & 15) / 15 - 0.5) * 0.07;
            slot.treeCols[n * 3] = shade - spruceBlue;
            slot.treeCols[n * 3 + 1] = shade;
            slot.treeCols[n * 3 + 2] = shade + spruceBlue * 1.1;
          }
        }
      }
    }
  }
}

/** Area-weighted vertex normals of a tile (what BufferGeometry.computeVertexNormals makes of its triangles). */
function tileNormals(pos: Float32Array, nrm: Float32Array, ns: number, nl: number): void {
  nrm.fill(0);
  const face = (a: number, b: number, c: number): void => {
    const bx = pos[b * 3]!, by = pos[b * 3 + 1]!, bz = pos[b * 3 + 2]!;
    const ux = pos[c * 3]! - bx, uy = pos[c * 3 + 1]! - by, uz = pos[c * 3 + 2]! - bz;
    const vx = pos[a * 3]! - bx, vy = pos[a * 3 + 1]! - by, vz = pos[a * 3 + 2]! - bz;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    nrm[a * 3]! += x; nrm[a * 3 + 1]! += y; nrm[a * 3 + 2]! += z;
    nrm[b * 3]! += x; nrm[b * 3 + 1]! += y; nrm[b * 3 + 2]! += z;
    nrm[c * 3]! += x; nrm[c * 3 + 1]! += y; nrm[c * 3 + 2]! += z;
  };
  for (let i = 0; i < ns - 1; i++) {
    for (let j = 0; j < nl - 1; j++) {
      const a = i * nl + j, b = a + 1, d = a + nl, e = d + 1;
      face(a, b, d);
      face(b, e, d);
    }
  }
  for (let k = 0; k < nrm.length; k += 3) {
    const n = Math.sqrt(nrm[k]! ** 2 + nrm[k + 1]! ** 2 + nrm[k + 2]! ** 2) || 1;
    nrm[k]! /= n; nrm[k + 1]! /= n; nrm[k + 2]! /= n;
  }
}

/** Widen the tile's culling ball (kept centred) to take in `n` more vertices from `from`. */
function growSphere(pos: Float32Array, from: number, n: number, out: Float32Array, at: number): void {
  const cx = out[at]!, cy = out[at + 1]!, cz = out[at + 2]!;
  let r2 = out[at + 3]! ** 2;
  for (let v = from; v < from + n; v++) r2 = Math.max(r2, (pos[v * 3]! - cx) ** 2 + (pos[v * 3 + 1]! - cy) ** 2 + (pos[v * 3 + 2]! - cz) ** 2);
  out[at + 3] = Math.sqrt(r2) + 0.01;
}

/** Centre and radius of a ball round the tile, for culling. */
function tileSphere(pos: Float32Array, out: Float32Array, at: number): void {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity, r = 0;
  for (let k = 0; k < pos.length; k += 3) {
    const x = pos[k]!, y = pos[k + 1]!, z = pos[k + 2]!;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
  for (let k = 0; k < pos.length; k += 3) r = Math.max(r, (pos[k]! - cx) ** 2 + (pos[k + 1]! - cy) ** 2 + (pos[k + 2]! - cz) ** 2);
  out[at] = cx; out[at + 1] = cy; out[at + 2] = cz; out[at + 3] = Math.sqrt(r) + 0.01;
}
