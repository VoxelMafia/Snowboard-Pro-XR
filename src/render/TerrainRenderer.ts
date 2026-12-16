import * as THREE from 'three';
import { hash2, valueNoise2 } from '../core/Rng';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import { BAND, ROCKS_PER_ROW, type FeaturePlacer } from '../terrain/FeaturePlacer';
import { SUN_DIR } from './Environment';
import { createSnowMaterial } from './SnowMaterial';
import { addSnowCap } from './SnowCap';
import { birchGeometry, boulderGeometry, isModelDetail, seracBlockGeometry, spruceGeometry, stumpGeometry } from './Models';

export interface TerrainRendererOptions {
  seed: number;
  /** Chunks kept ahead of / behind the rider. */
  ahead?: number;
  behind?: number;
  /** Render grid spacing (coarser than physics), metres. */
  cell?: number;
  /** Width of terrain drawn across the fall line, centred on the rider, metres. */
  visualWidth?: number;
  treesPerChunk?: number;
  /** LOD ring: first chunk relative to the rider (default -behind). A far ring starts past the near one. */
  startOffset?: number;
  /** Drop this ring slightly so a coarse far ring tucks under the near ring at the seam, metres. */
  yBias?: number;
  /** Tile width = visualWidth / tileSplit (default 2 -> 3 columns drawn); 1 -> 2 columns. */
  tileSplit?: number;
  /** Chunks per tile along the fall line (a coarse far ring groups rows to save draw calls). */
  rowsPerTile?: number;
    /** Whether nearby chunks of this ring cast shadows. */
  shadows?: boolean;
  /** Whether the ground itself casts (kickers and rollers throwing shadows); trees and rocks follow `shadows`. */
  groundShadows?: boolean;
  /** Cut-out (see createSnowMaterial): the patch another, finer ring already draws. */
  hole?: THREE.Vector4;
  /** Coarse outer ring: draw all trees with the light far-LOD mesh and skip tiny boulders. */
  farLodOnly?: boolean;
  /** Keep every Nth tree on coarse distant rings (default 1 = every obstacle tree). */
  treeStride?: number;
  /** Spread tile builds over frames (the game). Off, each update finishes up to two whole tiles (tools, tests). */
  spread?: boolean;
}

interface Slot {
  mesh: THREE.Mesh;
  index: number;
  /** Lateral tile column (covers l in [li * tileWidth, (li + 1) * tileWidth]). */
  li: number;
  /** This tile's tree matrices, colours and (s, l) coords (packed into the shared instanced mesh). */
  treeMats: Float32Array;
  treeCols: Float32Array;
  treeSL: Float32Array;
  /** 1 where the tree is a bare birch (drawn by the birch meshes), 0 for a spruce. */
  treeBirch: Uint8Array;
  treeN: number;
  /** Boulders/outcrops sitting on this tile's rock faces. */
  rockMats: Float32Array;
  rockCols: Float32Array;
  /** What each boulder slot holds: 0 granite, 1 glacier ice, 2 a snow-capped stump (each its own meshes). */
  rockKind: Uint8Array;
  rockN: number;
  pos: Float32Array;
  uv: Float32Array;
  piste: Float32Array;
  /** 0 = snow holds, 1 = bare rock (too steep), -1..0 = glacier ice, -2..-1 = open water; the snow shader draws granite, blue ice or water there. */
  rock: Float32Array;
  /** (concavity curvature, wind/ridge exposure) per vertex for 3D snow & rock shading. */
  relief: Float32Array;
  color: Float32Array;
}

/** Copies item i of `from` to place n of `to` (no subarray: this runs thousands of times while riding). */
function copyItem(to: Float32Array, n: number, from: Float32Array, i: number, size: number): void {
  for (let k = 0; k < size; k++) to[n * size + k] = from[i * size + k]!;
}

/**
 * Streams pooled terrain tiles around the rider: rows down the fall line, columns across it, so
 * the mountain draws endlessly downhill and sideways. Slots are recycled: a tile that falls out
 * of range is rewritten in place for one coming into range (no GPU buffer churn).
 * Vertices are written relative to the render origin (floating origin).
 */
/** Trees closer than this (m, horizontal) draw with the full-detail spruce. */
const TREE_NEAR = 70;
/** Boulders per terrain tile, at most. */
/** Upload only the first n instances: the pools are sized for the worst case, many times what is drawn. */
function uploadInstances(mesh: THREE.InstancedMesh, n: number): void {
  mesh.count = n;
  if (n === 0) return;
  for (const a of [mesh.instanceMatrix, mesh.instanceColor!]) {
    a.clearUpdateRanges();
    a.addUpdateRange(0, n * a.itemSize);
    a.needsUpdate = true;
  }
}

export class TerrainRenderer {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly trees: THREE.InstancedMesh;
  /** Far LOD: trees beyond TREE_NEAR metres draw with a ~50-triangle spruce. */
  private readonly treesFar: THREE.InstancedMesh;
  /** Bare white mountain birches (the tree powder world): the same tree list, its own model. */
  private readonly birches: THREE.InstancedMesh;
  private readonly birchesFar: THREE.InstancedMesh;
  private readonly rocks: THREE.InstancedMesh;
  private readonly rocksFar: THREE.InstancedMesh;
  /** Tumbled serac blocks of an icefall: the same boulder list, drawn as blue glacier ice. */
  private readonly iceBlocks: THREE.InstancedMesh;
  private readonly iceBlocksFar: THREE.InstancedMesh;
  /** Snow-capped burn stumps (the course world): drawn from the same list, so every one you can hit shows. */
  private readonly stumps: THREE.InstancedMesh;
  private readonly stumpsFar: THREE.InstancedMesh;
  private readonly packAt = new THREE.Vector3(Infinity, 0, 0);
  private readonly riderPos = new THREE.Vector3();
  private readonly ahead: number;
  private readonly behind: number;
  private readonly cell: number;
  /** Glacier ice per vertex of the tile being built (FeaturePlacer.iceAt). */
  private ice = new Float32Array(0);
  /** Open water per vertex of the tile being built (FeaturePlacer.waterAt). */
  private water = new Float32Array(0);
  private readonly visualWidth: number;
  private readonly treesPerChunk: number;
  private readonly ns: number;
  private readonly nl: number;
  private readonly origin = new THREE.Vector3();
  private readonly w = new Float64Array(2);
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly eul = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly sc = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly seed: number;
  private readonly startOffset: number | undefined;
  private readonly yBias: number;
  private readonly shadows: boolean;
  private readonly groundShadows: boolean;
  private readonly hole: THREE.Vector4 | undefined;
  private readonly farLodOnly: boolean;
  private readonly treeStride: number;
  private readonly spread: boolean;
  /** The tile being built, a few rows per frame. */
  private job: { slot: Slot; key: number; steps: Generator<void> } | null = null;
  private readonly wanted = new Set<number>();
  private readonly inRange = new Set<number>();
  private readonly tileWidth: number;
  private readonly cols: number;
  private readonly treeCap: number;
  private readonly treePool: number;
  /** Rocks one tile can hold: every collidable boulder in it. */
  private readonly rockCap: number;
  private readonly rows: number;
  /** Tile length along the fall line, metres. */
  private readonly tileLength: number;
  /** Slope-space patch this ring fully covers right now (sMin, sMax, lMin, lMax); zero until every tile is built. */
  readonly covered = new THREE.Vector4();
  /** Chunk rebuilds performed (diagnostics). */
  rebuilds = 0;
  /** The snow material every tile of this ring draws with (PowderPatch stencils itself out of it). */
  readonly material: THREE.MeshStandardMaterial;

  constructor(
    private readonly gen: ChunkGenerator,
    private readonly features: FeaturePlacer | null,
    opts: TerrainRendererOptions,
  ) {
    this.seed = opts.seed;
    this.ahead = opts.ahead ?? 22;
    this.behind = opts.behind ?? 2;
    this.startOffset = opts.startOffset;
    this.yBias = opts.yBias ?? 0;
    this.shadows = opts.shadows ?? true;
    this.groundShadows = opts.groundShadows ?? this.shadows;
    this.hole = opts.hole;
    this.farLodOnly = opts.farLodOnly ?? false;
    this.treeStride = Math.max(1, Math.round(opts.treeStride ?? 1));
    this.spread = opts.spread ?? false;
    this.cell = opts.cell ?? 2;
    this.visualWidth = opts.visualWidth ?? 380;
    this.treesPerChunk = opts.treesPerChunk ?? 130;
    // Each tile is a draw call, so tiles are wide: the near ring is 3 columns, a coarse far ring 2.
    const split = opts.tileSplit ?? 2;
    this.tileWidth = Math.max(this.cell, Math.round(this.visualWidth / split / this.cell) * this.cell);
    this.cols = Math.ceil(this.visualWidth / this.tileWidth) + 1;
    // Every real tree in a tile must be drawn (they are physics obstacles): 7 m cells, at most one each.
    const rawTreeCap = Math.ceil((gen.chunkLength * Math.max(1, Math.round(opts.rowsPerTile ?? 1))) / 7 + 1) * Math.ceil(this.tileWidth / 7 + 1);
    this.treeCap = this.treesPerChunk > 0 ? Math.ceil(rawTreeCap / this.treeStride) + 4 : 0;
    this.rows = Math.max(1, Math.round(opts.rowsPerTile ?? 1));
    this.tileLength = gen.chunkLength * this.rows;
    this.ns = Math.round(this.tileLength / this.cell) + 1;
    this.nl = Math.round(this.tileWidth / this.cell) + 1;
    this.ice = new Float32Array(this.ns * this.nl);
    this.water = new Float32Array(this.ns * this.nl);

    const idx = new Uint32Array((this.ns - 1) * (this.nl - 1) * 6);
    let k = 0;
    for (let i = 0; i < this.ns - 1; i++) {
      for (let j = 0; j < this.nl - 1; j++) {
        const a = i * this.nl + j, b = a + 1, d = a + this.nl, e = d + 1;
        idx[k++] = a; idx[k++] = b; idx[k++] = d;
        idx[k++] = b; idx[k++] = e; idx[k++] = d;
      }
    }
    const index = new THREE.BufferAttribute(idx, 1);
    const mat = createSnowMaterial(opts.seed, opts.hole);
    this.material = mat;
    const count = (Math.ceil((this.ahead + this.behind + 1) / this.rows) + 1) * this.cols;
    const nv = this.ns * this.nl;
    // Trees and rocks are obstacles: the buffers hold every one a full ring can carry, so none
    // is ever dropped from the draw (only the packed, live instances cost anything). A tile
    // spans `rows` terrain rows and up to two bands (three if it is wider than a band).
    this.treePool = Math.max(1, this.treeCap * count);
    const ROCK_CAP = (this.rockCap = this.farLodOnly ? 0 : ROCKS_PER_ROW * this.rows * (Math.ceil(this.tileWidth / BAND) + 1));
    for (let n = 0; n < count; n++) {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), piste = new Float32Array(nv), color = new Float32Array(nv * 3), rock = new Float32Array(nv), relief = new Float32Array(nv * 2);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setAttribute('aPiste', new THREE.BufferAttribute(piste, 1));
      g.setAttribute('aRock', new THREE.BufferAttribute(rock, 1));
      g.setAttribute('aRelief', new THREE.BufferAttribute(relief, 2));
      g.setAttribute('color', new THREE.BufferAttribute(color, 3));
      g.setIndex(index);
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.group.add(mesh);
      this.slots.push({
        mesh, index: -1, li: 0, pos, uv, piste, color, rock, relief,
        treeMats: new Float32Array(this.treeCap * 16), treeCols: new Float32Array(this.treeCap * 3), treeSL: new Float32Array(this.treeCap * 2), treeBirch: new Uint8Array(this.treeCap), treeN: 0,
        rockMats: new Float32Array(ROCK_CAP * 16), rockCols: new Float32Array(ROCK_CAP * 3), rockKind: new Uint8Array(ROCK_CAP), rockN: 0,
      });
    }

    this.trees = new THREE.InstancedMesh(
      spruceGeometry(),
      addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }), 0.45, 'tree'),
      this.treePool,
    );
    this.trees.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.treePool * 3).fill(1), 3);
    this.trees.castShadow = this.shadows;
    this.trees.visible = this.treeCap > 0 && !this.farLodOnly;
    this.trees.frustumCulled = false;
    this.trees.count = 0;
    this.group.add(this.trees);
    this.treesFar = new THREE.InstancedMesh(
      spruceGeometry(7, 'far'),
      addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), 0.46, 'treeFar'),
      this.treePool,
    );
    this.treesFar.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.treePool * 3).fill(1), 3);
    // Far LOD instances (> 70 m from rider) sit outside the sun's 56 m shadow frustum, so skipping
    // their shadow pass saves ~150k redundant shadow triangles with identical visual shadows.
    this.treesFar.castShadow = false;
    this.treesFar.visible = this.treeCap > 0;
    this.treesFar.frustumCulled = false;
    this.treesFar.count = 0;
    this.group.add(this.treesFar);
    // (White bark in the snow's bounce light never goes dark, even against the sun.)
    const birchMat = addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, emissive: 0x3a3c44, emissiveIntensity: 1 }), 0.55, 'birch');
    this.birches = new THREE.InstancedMesh(birchGeometry(), birchMat, this.treePool);
    this.birchesFar = new THREE.InstancedMesh(birchGeometry(5, 'far'), birchMat, this.treePool);
    for (const m of [this.birches, this.birchesFar]) {
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.treePool * 3).fill(1), 3);
      m.castShadow = m === this.birches && this.shadows;
      m.frustumCulled = false;
      m.count = 0;
      m.visible = false;
      this.group.add(m);
    }
    const rockMat = addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, flatShading: true }), 0.3, 'rock', true);
    const rockPool = Math.max(1, ROCK_CAP * count);
    this.rocks = new THREE.InstancedMesh(boulderGeometry(3), rockMat, rockPool);
    this.rocksFar = new THREE.InstancedMesh(boulderGeometry(3, 'far'), rockMat, rockPool);
    // Glacier ice: glassy, cold, faintly lit from within where the sun comes through it, with
    // the snow that fell on the blocks after they tumbled still lying on their tops.
    const iceMat = addSnowCap(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0, flatShading: true, emissive: 0x1d5a80, emissiveIntensity: 0.45 }),
      0.8, 'ice',
    );
    this.iceBlocks = new THREE.InstancedMesh(seracBlockGeometry(11), iceMat, rockPool);
    this.iceBlocksFar = new THREE.InstancedMesh(seracBlockGeometry(11, 'far'), iceMat, rockPool);
    const stumpMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    this.stumps = new THREE.InstancedMesh(stumpGeometry(), stumpMat, rockPool);
    this.stumpsFar = new THREE.InstancedMesh(stumpGeometry('far'), stumpMat, rockPool);
    for (const m of [this.rocks, this.rocksFar, this.iceBlocks, this.iceBlocksFar, this.stumps, this.stumpsFar]) {
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(rockPool * 3).fill(1), 3);
      m.castShadow = (m === this.rocks || m === this.iceBlocks || m === this.stumps) && this.shadows;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      m.visible = this.treeCap > 0 && ROCK_CAP > 0;
      this.group.add(m);
    }
  }

  /** Tile grid: cell size (m), vertices along and across a tile, tile length and width (m). */
  get grid(): { cell: number; ns: number; nl: number; tileLength: number; tileWidth: number } {
    return { cell: this.cell, ns: this.ns, nl: this.nl, tileLength: this.tileLength, tileWidth: this.tileWidth };
  }

  /** The built tile mesh with row `index` and column `li`, or null (PowderPatch lays a finer mesh over its triangles). */
  tileMesh(index: number, li: number): THREE.Mesh | null {
    for (const slot of this.slots) if (slot.index === index && slot.li === li) return slot.mesh;
    return null;
  }

  /** Height used for visuals: the physics heightfield (the mountain has no edges). */
  visualHeight(s: number, l: number): number {
    return this.gen.heightLocal(s, l);
  }

  private static key(index: number, li: number): number {
    return index * 65536 + (li + 32768);
  }

  /** Call when the render origin moves; shift cached tiles and instances without rebuilding them. */
  setOrigin(o: THREE.Vector3): void {
    const dx = this.origin.x - o.x;
    const dy = this.origin.y - o.y;
    const dz = this.origin.z - o.z;
    if (dx === 0 && dy === 0 && dz === 0) return;
    // Keep streamed terrain in place across an origin shift. Invalidating every slot here made
    // each new run rebuild the whole visible mountain over several frames (and hitch repeatedly).
    for (const slot of this.slots) {
      if (slot.index < 0) continue;
      slot.mesh.position.x += dx;
      slot.mesh.position.y += dy;
      slot.mesh.position.z += dz;
      for (let i = 0; i < slot.treeN; i++) {
        const k = i * 16;
        slot.treeMats[k + 12] = slot.treeMats[k + 12]! + dx;
        slot.treeMats[k + 13] = slot.treeMats[k + 13]! + dy;
        slot.treeMats[k + 14] = slot.treeMats[k + 14]! + dz;
      }
      for (let i = 0; i < slot.rockN; i++) {
        const k = i * 16;
        slot.rockMats[k + 12] = slot.rockMats[k + 12]! + dx;
        slot.rockMats[k + 13] = slot.rockMats[k + 13]! + dy;
        slot.rockMats[k + 14] = slot.rockMats[k + 14]! + dz;
      }
    }
    this.origin.copy(o);
    this.job = null; // a half-built tile was laid out for the old origin: start it again
    this.packTrees();
  }

  update(riderS: number, riderL = 0): void {
    // Rider row and ring extent in chunks, then converted to tile rows (rowsPerTile chunks each).
    const curChunk = Math.floor(Math.max(0, riderS) / this.gen.chunkLength);
    const firstChunk = Math.max(0, this.startOffset !== undefined ? curChunk + this.startOffset : curChunk - this.behind);
    const lastChunk = this.startOffset !== undefined ? firstChunk + this.ahead + this.behind : curChunk + this.ahead;
    const cur = Math.floor(curChunk / this.rows);
    const first = Math.floor(firstChunk / this.rows), last = Math.floor(lastChunk / this.rows);
    const c0 = Math.floor((riderL - this.visualWidth / 2) / this.tileWidth);
    const c1 = c0 + this.cols - 1;
    const inRange = this.inRange, wanted = this.wanted;
    inRange.clear();
    for (let i = first; i <= last; i++) for (let c = c0; c <= c1; c++) inRange.add(TerrainRenderer.key(i, c));
    wanted.clear();
    for (const k of inRange) wanted.add(k);
    for (const s of this.slots) if (s.index >= 0) wanted.delete(TerrainRenderer.key(s.index, s.li));
    // Only the rows inside the sun's shadow frustum cast (kickers and rollers throw shadows).
    for (const s of this.slots) s.mesh.castShadow = this.groundShadows && s.index >= cur - 1 && s.index <= cur + 3;
    if (this.job && !wanted.has(this.job.key)) this.job = null; // out of range again (a restart elsewhere)
    // Rows and columns about to be recycled leave the covered patch now, so the coarser ring fills in under them.
    if (wanted.size > 0) {
      const c = this.covered, [sMin, sMax, lMin, lMax] = this.extent(first, last, c0, c1);
      c.set(Math.max(c.x, sMin), Math.min(c.y, sMax), Math.max(c.z, lMin), Math.min(c.w, lMax));
    }
    // Nearest missing tiles first; at most 2 rebuilds per frame, and (spread) only a slice of one
    // while it is still far off, so a new row of mountain never holds up a frame.
    const ci = Math.floor(riderL / this.tileWidth);
    const limit = this.spread ? this.buildTime(riderS, riderL, (lastChunk + 1 - curChunk) * this.gen.chunkLength) : Infinity;
    const started = performance.now();
    let budget = 2;
    while (budget > 0 && wanted.size > 0) {
      if (this.job) {
        const { slot, key, steps } = this.job;
        let done = false;
        do done = steps.next().done === true; while (!done && performance.now() - started < limit);
        if (!done) break;
        this.job = null;
        wanted.delete(key);
        budget--;
        continue;
      }
      let best = -1, bi = 0, bc = 0, bd = Infinity;
      for (const k of wanted) {
        const i = Math.floor(k / 65536), c = (k % 65536) - 32768;
        const d = Math.abs(i - cur) * 2 + Math.abs(c - ci);
        if (d < bd) { bd = d; best = k; bi = i; bc = c; }
      }
      const slot = this.slots.find((s) => s.index === -1 || !inRange.has(TerrainRenderer.key(s.index, s.li)));
      if (!slot) break;
      slot.index = -1;
      slot.mesh.visible = false;
      slot.treeN = slot.rockN = 0;
      this.job = { slot, key: best, steps: this.build(slot, bi, bc) };
    }
    // Once every tile in range is built, publish the covered patch, inset so a coarser ring overlaps underneath.
    if (wanted.size === 0) {
      this.covered.set(...this.extent(first, last, c0, c1));
    }
    // Re-split trees into near/far LOD once the rider has moved a few metres.
    this.gen.spline.toWorldXZ(riderS, riderL, this.w);
    this.riderPos.set(this.w[0]! - this.origin.x, 0, this.w[1]! - this.origin.z);
    if (this.riderPos.distanceToSquared(this.packAt) > 64) this.packTrees();
  }

  /** Slope-space rectangle of a block of tiles, inset so a coarser ring overlaps underneath. */
  private extent(first: number, last: number, c0: number, c1: number): [number, number, number, number] {
    const inset = 24;
    return [first * this.tileLength + inset, (last + 1) * this.tileLength - inset, c0 * this.tileWidth + inset, (c1 + 1) * this.tileWidth - inset];
  }

  /**
   * Milliseconds this frame may spend on tiles. A tile streams in at the edge of the ring, seconds
   * before the rider gets there, so a sliver per frame is enough; the closer the nearest gap, the
   * more it gets, down to a hole right by the rider, which is filled at once.
   */
  private buildTime(riderS: number, riderL: number, reach: number): number {
    if (this.wanted.size * 2 > this.inRange.size) return 24; // a new place: the whole mountain is missing
    let near = 1;
    for (const k of this.wanted) {
      const s0 = Math.floor(k / 65536) * this.tileLength, l0 = ((k % 65536) - 32768) * this.tileWidth;
      const ds = Math.max(0, s0 - riderS, riderS - s0 - this.tileLength);
      const dl = Math.max(0, l0 - riderL, riderL - l0 - this.tileWidth);
      near = Math.min(near, Math.max(ds / reach, dl / (this.visualWidth / 2)));
    }
    return near > 0.6 ? 2 : near > 0.4 ? 4 : near > 0.2 ? 8 : Infinity;
  }

  /** Build one tile, yielding every few rows. The tile shows (and counts as built) only at the end. */
  private *build(slot: Slot, index: number, li: number): Generator<void> {
    // A recycled tile is authored relative to the current floating origin.
    slot.mesh.position.set(0, 0, 0);
    const gen = this.gen;
    const sp = gen.spline;
    const s0 = index * this.tileLength;
    const l0 = li * this.tileWidth;
    const o = this.origin;
    // The heightfield under the tile first (its last row reads the next chunk down).
    for (let c = Math.floor(s0 / gen.chunkLength); c <= Math.floor((s0 + this.tileLength) / gen.chunkLength); c++) {
      for (let q = gen.lateralIndex(l0); q <= gen.lateralIndex(l0 + this.tileWidth); q++) yield* gen.prepare(c, q);
    }
    for (let i = 0; i < this.ns; i++) {
      yield;
      const s = i === this.ns - 1 ? s0 + this.tileLength : s0 + i * this.cell;
      for (let j = 0; j < this.nl; j++) {
        const l = j === this.nl - 1 ? l0 + this.tileWidth : l0 + j * this.cell;
        sp.toWorldXZ(s, l, this.w);
        const k = i * this.nl + j;
        slot.pos[k * 3] = this.w[0]! - o.x;
        slot.pos[k * 3 + 1] = this.visualHeight(s, l) - o.y - this.yBias;
        slot.pos[k * 3 + 2] = this.w[1]! - o.z;
        slot.uv[k * 2] = l / 4;
        slot.uv[k * 2 + 1] = s / 4;
        const p = this.features ? this.features.groomed(s, l) : 0;
        slot.piste[k] = p;
        const off = 1 - p;
        slot.relief[k * 2] = 0;
        slot.relief[k * 2 + 1] = this.features ? this.features.ridge(s, l) * off : 0;
        // Off-piste: wind-blown, slightly cooler and patchier.
        const tint = 0.94 + 0.06 * valueNoise2(this.seed + 5, s * 0.1, l * 0.1);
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
        this.water[k] = this.features ? this.features.waterAt(s, l) : 0;
        if (ice > 0) {
          slot.color[k * 3] = slot.color[k * 3]! * (1 - 0.3 * ice);
          slot.color[k * 3 + 1] = slot.color[k * 3 + 1]! * (1 - 0.1 * ice);
        }
      }
    }
    // Topographic curvature (+ in concave couloirs/gullies/transitions, - on convex ridge crests/lips).
    const pos = slot.pos, rel = slot.relief, ns = this.ns, nl = this.nl;
    const invScale = 1 / Math.max(2.5, this.cell * 1.45);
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
    const g = slot.mesh.geometry;
    for (const name of ['position', 'uv', 'aPiste', 'aRelief', 'color'] as const) g.getAttribute(name).needsUpdate = true;
    g.computeVertexNormals();
    yield;
    // Bake a cool tint into faces turned away from the low sun + ambient sky occlusion in concave gullies,
    // couloirs and pillow pockets so landforms read with crisp 3D depth near and far.
    const nrm = g.getAttribute('normal');
    const col = slot.color;
    slot.rockN = 0;
    for (let k = 0; k < ns * nl; k++) {
      if (k % (nl * 4) === 0) yield;
      const ndl = nrm.getX(k) * SUN_DIR.x + nrm.getY(k) * SUN_DIR.y + nrm.getZ(k) * SUN_DIR.z;
      const lit = Math.min(1, Math.max(0, (ndl + 0.22) / 0.36));
      const sm = lit * lit * (3 - 2 * lit);
      const curv = rel[k * 2]!;
      const exp = rel[k * 2 + 1]!;
      const pocketAO = Math.min(0.20, Math.max(0, curv * 0.22));
      col[k * 3] = col[k * 3]! * (0.73 + 0.27 * sm) * (1 - pocketAO * 0.85);
      col[k * 3 + 1] = col[k * 3 + 1]! * (0.81 + 0.19 * sm) * (1 - pocketAO * 0.55);
      col[k * 3 + 2] = col[k * 3 + 2]! * (1 - pocketAO * 0.22);
      // Snow sheds earlier off convex wind-scoured crests/noses and holds deeper in concave couloirs.
      const ny = nrm.getY(k);
      // Deep mid-winter cover: only very steep convex faces shed to stone. This keeps
      // rideable 30–40° powder slopes white instead of turning them into noisy blue rock.
      const rockStart = 0.58 + Math.max(0, -curv) * 0.04 * exp - Math.max(0, curv) * 0.05;
      // (Shaped park snow is packed: berms, pipe walls and lips stay white however steep.)
      slot.rock[k] = Math.min(1, Math.max(0, (rockStart - ny) / 0.16)) * (1 - slot.piste[k]!);
      // Cliff and rock-band faces are bare granite even where the mesh is too coarse to show them steep.
      if (this.features) {
        const cs = slot.uv[k * 2 + 1]! * 4, cl = slot.uv[k * 2]! * 4;
        // An Alaska spine wall is plastered white to about 65 degrees: only its cliffs show stone.
        const plaster = this.features.plasteredAt(cs, cl);
        if (plaster > 0) slot.rock[k] = slot.rock[k]! * (1 - plaster) + Math.min(1, Math.max(0, (0.42 - ny) / 0.12)) * plaster;
        slot.rock[k] = Math.max(slot.rock[k]!, this.features.rockFaceAt(cs, cl));
        // The shredverse's kickers and wall-ride walls are shaped snow: white however steep.
        if (slot.rock[k]! > 0 && this.features.snowShapedAt(cs, cl)) slot.rock[k] = 0;
        // Glacier ice rides the same channel, negative: the snow shader draws banded blue ice there.
        if (this.ice[k]! > 0.05) slot.rock[k] = -this.ice[k]!;
        // Open water below that again: -1 to -2 (a vertex between water and snow reads as an icy rim).
        if (this.water[k]! > 0) slot.rock[k] = -1 - this.water[k]!;
      }
    }
    g.getAttribute('color').needsUpdate = true;
    g.getAttribute('aRock').needsUpdate = true;
    g.computeBoundingSphere();
    yield;
    if (this.features && this.treeCap > 0) {
      // Plant the sections this tile shows one at a time (the first visit to each is the slow one).
      const fp = this.features;
      for (let k = Math.floor(s0 / fp.sectionLength); k <= Math.floor((s0 + this.tileLength) / fp.sectionLength); k++) {
        for (let b = fp.bandOf(l0); b <= fp.bandOf(l0 + this.tileWidth); b++) yield* fp.plant(k, b);
      }
    }
    slot.index = index;
    slot.li = li;
    slot.mesh.visible = true;
    if (this.features && this.rockCap > 0) {
      for (let c = Math.floor(s0 / gen.chunkLength); c < Math.ceil((s0 + this.tileLength) / gen.chunkLength); c++) {
        for (let b = this.features.bandOf(l0); b <= this.features.bandOf(l0 + this.tileWidth); b++) yield* this.features.layRocks(c, b);
      }
    }
    this.placeRocks(slot, index, l0); // before placeTrees, which packs trees and rocks
    this.placeTrees(this.slots.indexOf(slot), index, l0);
    this.rebuilds++;
  }

  /** Boulders on this tile's rock faces: the same list physics collides with (FeaturePlacer.rocks). */
  private placeRocks(slot: Slot, tile: number, l0: number): void {
    slot.rockN = 0;
    const fp = this.features;
    if (!fp || this.rockCap <= 0) return;
    const s0 = tile * this.tileLength, s1 = s0 + this.tileLength, l1 = l0 + this.tileWidth;
    const cl = this.gen.chunkLength;
    for (let c = Math.floor(s0 / cl); c < Math.ceil(s1 / cl); c++) {
      for (let b = fp.bandOf(l0); b <= fp.bandOf(l1); b++) {
        const list = fp.rocks(c, b);
        for (let i = 0; i < list.length && slot.rockN < this.rockCap; i++) {
          const r = list[i]!;
          if (r.s < s0 || r.s >= s1 || r.l < l0 || r.l >= l1) continue;
          const h = hash2(this.seed ^ 0x51c3, Math.round(r.s * 10) * 4099 + Math.round(r.l * 10));
          this.gen.spline.toWorldXZ(r.s, r.l, this.w);
          if (r.stump) {
            // Stood upright on the snow, as tall as the feature says, a little thicker or thinner.
            this.v.set(this.w[0]! - this.origin.x, this.visualHeight(r.s, r.l) - this.origin.y - this.yBias, this.w[1]! - this.origin.z);
            this.q.setFromEuler(this.eul.set(0, r.yaw, 0));
            const girth = 1.3 + ((h >>> 8) & 31) / 31 * 0.35;
            this.sc.set(girth, r.scale, girth);
            const n = slot.rockN++;
            this.m4.compose(this.v, this.q, this.sc).toArray(slot.rockMats, n * 16);
            slot.rockKind[n] = 2;
            slot.rockCols[n * 3] = slot.rockCols[n * 3 + 1] = slot.rockCols[n * 3 + 2] = 0.94 + ((h >>> 16) & 15) / 15 * 0.08;
            continue;
          }
          // Bedded in the snow: on a steep face the downhill side of a boulder set at the surface
          // hangs in the air, so it sinks by half the drop of the ground across its own width.
          const hr = this.visualHeight(r.s, r.l);
          const fall = Math.max(Math.abs(this.visualHeight(r.s + r.scale, r.l) - this.visualHeight(r.s - r.scale, r.l)), Math.abs(this.visualHeight(r.s, r.l + r.scale) - this.visualHeight(r.s, r.l - r.scale))) * 0.5;
          this.v.set(this.w[0]! - this.origin.x, hr - r.scale * Math.min(0.8, 0.35 + 0.5 * fall / Math.max(0.2, r.scale)) - this.origin.y - this.yBias, this.w[1]! - this.origin.z);
          // Varied geological dip & tilt so outcrops cleave at natural bedding angles.
          // (Ice blocks tumbled down the icefall, so they lie further askew.)
          const tip = r.ice ? 0.6 : 0.24;
          const rx = (((h >>> 4) & 63) / 63 - 0.5) * tip;
          const rz = (((h >>> 10) & 63) / 63 - 0.5) * tip;
          this.q.setFromEuler(this.eul.set(rx, r.yaw, rz));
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

  private placeTrees(slotIdx: number, chunk: number, l0: number): void {
    const slot = this.slots[slotIdx]!;
    slot.treeN = 0;
    const cap = this.treeCap;
    if (cap > 0 && this.features) {
      // Trees are real obstacles (shared with physics): draw every one in this tile (or thinned on farView).
      const fp = this.features;
      const s0 = chunk * this.tileLength, s1 = s0 + this.tileLength;
      const l1 = l0 + this.tileWidth;
      const sec = fp.sectionLength;
      for (let k = Math.floor(s0 / sec); k <= Math.floor(s1 / sec); k++) {
        for (let b = fp.bandOf(l0); b <= fp.bandOf(l1); b++) {
          const list = fp.trees(k, b);
          for (let i = 0; i < list.length && slot.treeN < cap; i += this.treeStride) {
            const tr = list[i]!;
            if (tr.s < s0 || tr.s >= s1 || tr.l < l0 || tr.l >= l1) continue;
            const h = hash2(this.seed ^ 0x3f89, Math.round(tr.s * 10) * 2053 + Math.round(tr.l * 10));
            this.gen.spline.toWorldXZ(tr.s, tr.l, this.w);
            this.v.set(this.w[0]! - this.origin.x, this.visualHeight(tr.s, tr.l) - 0.3 - this.origin.y - this.yBias, this.w[1]! - this.origin.z);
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
    this.packTrees();
  }

  /**
    * Pack every live tile's trees into the two LOD instanced meshes (full spruce within TREE_NEAR
    * of the rider, light spruce beyond); only packed instances are drawn.
    */
  private packTrees(): void {
    this.packAt.copy(this.riderPos);
    const near2 = isModelDetail() ? TREE_NEAR : TREE_NEAR * 0.6;
    const r2 = this.farLodOnly ? -1 : near2 * near2;
    const hole = this.hole;
    const hasHole = hole !== undefined && hole.y > hole.x;
    // Spruces and birches share the tree list; each goes to its own near or far mesh.
    const meshes = [this.trees, this.treesFar, this.birches, this.birchesFar];
    const counts = [0, 0, 0, 0];
    let total = 0;
    for (const s of this.slots) {
      if (s.index < 0 || s.treeN === 0) continue;
      const m = s.treeMats, c = s.treeCols, sl = s.treeSL;
      for (let i = 0; i < s.treeN && total < this.treePool; i++) {
        if (hasHole) {
          const ts = sl[i * 2]!, tl = sl[i * 2 + 1]!;
          if (ts > hole.x && ts < hole.y && tl > hole.z && tl < hole.w) continue;
        }
        const dx = m[i * 16 + 12]! - this.riderPos.x, dz = m[i * 16 + 14]! - this.riderPos.z;
        const j = (s.treeBirch[i] ? 2 : 0) + (dx * dx + dz * dz < r2 ? 0 : 1);
        const mesh = meshes[j]!, n = counts[j]!++;
        copyItem(mesh.instanceMatrix.array as Float32Array, n, m, i, 16);
        copyItem(mesh.instanceColor!.array as Float32Array, n, c, i, 3);
        total++;
      }
    }
    for (let j = 0; j < 4; j++) {
      uploadInstances(meshes[j]!, counts[j]!);
    }
    // (a birch mesh with nothing in it costs no draw call; the spruces keep their own switch)
    this.birches.visible = this.birches.count > 0 && !this.farLodOnly;
    this.birchesFar.visible = this.birchesFar.count > 0;
    if (this.rockCap <= 0) return;
    // Granite, glacier ice and stumps share the boulder list; each goes to its own near or far mesh.
    const rockMeshes = [this.rocks, this.rocksFar, this.iceBlocks, this.iceBlocksFar, this.stumps, this.stumpsFar];
    const rockCounts = [0, 0, 0, 0, 0, 0];
    for (const s of this.slots) {
      if (s.index < 0) continue;
      const m = s.rockMats, c = s.rockCols;
      for (let i = 0; i < s.rockN; i++) {
        const dx = m[i * 16 + 12]! - this.riderPos.x, dz = m[i * 16 + 14]! - this.riderPos.z;
        const j = s.rockKind[i]! * 2 + (dx * dx + dz * dz < r2 ? 0 : 1);
        const mesh = rockMeshes[j]!, n = rockCounts[j]!++;
        copyItem(mesh.instanceMatrix.array as Float32Array, n, m, i, 16);
        copyItem(mesh.instanceColor!.array as Float32Array, n, c, i, 3);
      }
    }
    for (let j = 0; j < rockMeshes.length; j++) {
      const mesh = rockMeshes[j]!;
      mesh.visible = this.treeCap > 0 && rockCounts[j]! > 0; // (an empty one costs no draw call)
      uploadInstances(mesh, rockCounts[j]!);
    }
  }
}
