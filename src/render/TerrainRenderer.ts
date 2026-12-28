import * as THREE from 'three';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import { BAND, ROCKS_PER_ROW, type FeaturePlacer } from '../terrain/FeaturePlacer';
import type { TileSource } from '../terrain/MountainClient';
import { FACE_0_L, FACE_STRIP } from '../terrain/MountainShape';
import { MORE_BOXES, TILE, TileBaker, tileLayout, tunnelIdxCap, type TileGrid, type TileLayout } from '../terrain/TileBaker';
import { createSnowMaterial } from './SnowMaterial';
import { addSnowCap } from './SnowCap';
import { DrawnTiles } from './DrawnTiles';
import { JoinedTiles } from './JoinedTiles';
import { birchBark } from './BirchBark';
import { birchGeometry, boulderGeometry, isModelDetail, seracBlockGeometry, spruceGeometry, stumpGeometry } from './Models';
import { makeIceMaterial } from './IceMaterial';
import { makesWay } from './SeeThrough';
import { spruceMaterial } from './SpruceMaterial';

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
  /** The finer rings, whose tiles this one leaves out. */
  under?: readonly TerrainRenderer[];
  /** With `under`: sink this ring under them, by its vertices, instead of cutting it out pixel by pixel. */
  sinks?: boolean;
  /** Coarse outer ring: draw all trees with the light far-LOD mesh and skip tiny boulders. */
  farLodOnly?: boolean;
  /** Keep every Nth tree on coarse distant rings (default 1 = every obstacle tree). */
  treeStride?: number;
  /** The headset: tiles also carry their kickers from fewer triangles, for when they are drawn far off (HighView). */
  farKickers?: boolean;
  /** Faces the mountain has (MountainShape): near a ridge the ring also draws the ones beside the rider's. Default 1. */
  faces?: number;
  /** Bare rings only: tiles further than this from the rider (m) are drawn with a quarter of the triangles. */
  coarseFrom?: number;
  /** All tiles in one draw call (bare ground without cliffs and tunnels only: with `farLodOnly`, without shadows). */
  joined?: boolean;
  /** Spread tile builds over frames (the game). Off, each update finishes up to two whole tiles (tools, tests). */
  spread?: boolean;
}

/** Where a tile's kickers stand in its own list of triangles (on the mesh as userData.kickers; null: it has none). */
export interface KickerPart { index: THREE.BufferAttribute; start: number; count: number }

/**
 * A tile's kickers from fewer triangles (KickerPatch): the last `full` indices of the tile's own list are the kickers
 * as laid, and `list` (its first `count`) draws the same from far off. count < 0: this tile has none such.
 */
export interface KickerFar { full: number; count: number; list: Uint32Array }

interface Slot {
  mesh: THREE.Mesh;
  /** Own index buffer, made the first time a tunnel patch lands in this slot (else the shared one). */
  ownIndex: THREE.BufferAttribute | null;
  /** The tile's kickers as drawn far off (on the mesh as userData.kickerFar), made with the own index where tiles carry them. */
  kickerFar: KickerFar | null;
  index: number;
  /** Lateral tile column (covers l in [li * tileWidth, (li + 1) * tileWidth]). */
  li: number;
  /** This tile's tree matrices, colours and (s, l) coords (packed into the shared instanced mesh). */
  treeMats: Float32Array;
  treeCols: Float32Array;
  treeSL: Float32Array;
  /** 1 where the tree is a bare birch (drawn by the birch meshes), 0 for a spruce. */
  treeBirch: Float32Array;
  treeN: number;
  /** Boulders/outcrops sitting on this tile's rock faces. */
  rockMats: Float32Array;
  rockCols: Float32Array;
  /** What each boulder slot holds: 0 granite, 1 glacier ice, 2 a snow-capped stump (each its own meshes). */
  rockKind: Float32Array;
  rockN: number;
  /** The tile's vertex attributes, in the order of `attrsAt`. */
  attrs: THREE.BufferAttribute[];
  /** Height of the tile's highest point over its own place (mesh.position), metres. */
  top: number;
}

/** The attribute that carries the kickers' marked edges (terrain/Dye). */
const DYE = 'aDye';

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
/** The headset draws a spruce further off than this with half the triangles of the light one, m. */
const TREE_SPECK = 80;
/** ...and further off than this with the lightest one, 20 triangles, m: a tree is then under 5 degrees tall, 110 pixels of a headset. */
const TREE_DOT = 130;
/** ...but on the headset no more of them than this, the nearest (a timber stand on the forest side has twice as many that near). */
const NEAR_MOST = 26;
/**
 * Headset: the trees that cast no shadow are packed only where the camera looks (`look`). The cone they are kept in is
 * wider than the picture by LOOK_TURN, rad, and every tree counts as LOOK_MOVE metres larger than it is: the camera may
 * turn and move that far before the trees are packed again, and no tree in the picture is missing. (LOOK_SLACK more:
 * a headset's two eyes need not look quite the same way.)
 */
const LOOK_TURN = 0.26, LOOK_SLACK = 0.03, LOOK_MOVE = 8;
/** Missing tiles of a face the rider isn't on wait as if they lay this much further off (rows count two, columns one). */
const OTHER_FACE = 6;
/** Boulders per terrain tile, at most. */
function copyFloats(to: Float32Array, from: Float32Array, at: number, n: number): void {
  for (let k = 0; k < n; k++) to[k] = from[at + k]!;
}

/** Greatest height among `n` points (x, y, z) in `d` from `at` on. */
function highest(d: Float32Array, at: number, n: number): number {
  let y = -Infinity;
  for (let k = at + 1; k < at + n * 3; k += 3) if (d[k]! > y) y = d[k]!;
  return y;
}

/**
 * Triangles of a grid of ns x nl points drawn over every `step`th of them (step even, and dividing both
 * sides). Along the outline every point is kept, so tiles of any step meet without a gap.
 */
export function thinGrid(ns: number, nl: number, step: number): Uint32Array {
  const out: number[] = [], ring: number[] = [], h = ns - 1, w = nl - 1;
  for (let i = 0; i < h; i += step) for (let j = 0; j < w; j += step) {
    // Once round the cell; between its corners only where that side is the tile's own edge.
    ring.length = 0;
    const side = (i0: number, j0: number, di: number, dj: number, edge: boolean): void => {
      for (let q = 0; q < step; q += edge ? 1 : step) ring.push((i0 + di * q) * nl + j0 + dj * q);
    };
    side(i, j, 0, 1, i === 0);
    side(i, j + step, 1, 0, j + step === w);
    side(i + step, j + step, 0, -1, i + step === h);
    side(i + step, j, -1, 0, j === 0);
    if (ring.length === 4) { out.push(ring[0]!, ring[1]!, ring[3]!, ring[1]!, ring[2]!, ring[3]!); continue; }
    const hub = (i + step / 2) * nl + j + step / 2;
    for (let r = 0; r < ring.length; r++) out.push(hub, ring[r]!, ring[(r + 1) % ring.length]!);
  }
  return new Uint32Array(out);
}

/** Shift n instance matrices. */
function moveItems(mats: Float32Array, n: number, dx: number, dy: number, dz: number): void {
  for (let k = 12; k < n * 16; k += 16) { mats[k]! += dx; mats[k + 1]! += dy; mats[k + 2]! += dz; }
}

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
  /** Those beyond TREE_SPECK on the headset (elsewhere always empty). */
  private readonly treesSpeck: THREE.InstancedMesh;
  private readonly speckFrom = isModelDetail() ? Infinity : TREE_SPECK;
  /** Those beyond TREE_DOT on the headset (elsewhere always empty). */
  private readonly treesDot: THREE.InstancedMesh;
  private readonly dotFrom = isModelDetail() ? Infinity : TREE_DOT;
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
  /** Where the camera is and looks, and the half angle of the cone round its picture (π: all round, as long as `look` was never called). */
  private readonly lookEye = new THREE.Vector3();
  private readonly lookDir = new THREE.Vector3(0, 0, -1);
  private lookCone = Math.PI;
  /** ...as the trees were last packed for. */
  private readonly packEye = new THREE.Vector3();
  private readonly packDir = new THREE.Vector3(0, 0, -1);
  private packCone = Math.PI;
  /** A tree as a ball: its middle's height over its foot and its radius, for a tree of scale 1 (the largest of the tree models). */
  private treeMid = 0;
  private treeBall = 0;
  private readonly riderPos = new THREE.Vector3();
  private readonly ahead: number;
  private readonly behind: number;
  private readonly cell: number;
  private readonly visualWidth: number;
  private readonly treesPerChunk: number;
  private readonly ns: number;
  private readonly nl: number;
  private readonly origin = new THREE.Vector3();
  private readonly w = new Float64Array(2);
  private readonly startOffset: number | undefined;
  private readonly yBias: number;
  private readonly shadows: boolean;
  private readonly groundShadows: boolean;
  private readonly under: readonly DrawnTiles[];
  /** Their versions when the trees were last picked. */
  private seen = 0;
  private readonly farLodOnly: boolean;
  private readonly treeStride: number;
  private readonly spread: boolean;
  /** The tile being built, a few rows per frame. */
  private job: { key: number; steps: Generator<void> } | null = null;
  private baker: TileBaker | null = null;
  private baked: Float32Array | null = null;
  /** The mountain thread that bakes this ring's tiles; without one they are baked here. */
  source: TileSource | null = null;
  /**
   * More threads while all of the ring is missing: the mountain with every face has two or three times the snow of the
   * plain slope to lay before the first ride. Each takes whole faces (tiles side by side share half their work, so dealt
   * out one by one three threads were no faster than one), `source` the rider's own. Once all lies there they go.
   */
  helpers: TileSource[] = [];

  /** Whose tile this is: 0 the source, else that helper. */
  private share(k: number): number {
    if (this.helpers.length === 0) return 0;
    const l = ((k % 65536) - 32767.5) * this.tileWidth, face = Math.round((l - FACE_0_L) / FACE_STRIP), own = Math.round((this.patches[0]!.at.y - FACE_0_L) / FACE_STRIP);
    return face === own ? 0 : 1 + ((face < own ? face : face - 1) % this.helpers.length);
  }

  private dismiss(): void {
    for (const h of this.helpers) h.stop?.();
    this.helpers = [];
    this.pending.clear(); // (what a stopped one was asked for: once more)
  }
  /** Tiles asked of it and not back yet. */
  private readonly pending = new Set<number>();
  private readonly ext = new THREE.Vector4();
  /**
   * The ring as each face of the mountain has it, the rider's own face first: where the rider is by
   * that face's address, the tile rows and columns in range there at the last update, the rider's
   * row, and the patch of it that is drawn. The plain slope has one.
   */
  private readonly patches: { at: THREE.Vector2; ring: THREE.Vector4; cur: number; covered: THREE.Vector4 }[];
  private readonly charts = new Float64Array(16);
  /** Adds one more (empty) slot, up to slotCap of them. */
  private readonly makeSlot: () => void;
  private readonly slotCap: number;
  private readonly joined: JoinedTiles | null = null;
  readonly grid: TileGrid;
  private readonly layout: TileLayout;
  /** Where each of a slot's attributes lies in a baked tile. */
  private readonly attrsAt: number[];
  private readonly wanted = new Set<number>();
  private readonly inRange = new Set<number>();
  private readonly tileWidth: number;
  private readonly cols: number;
  private readonly treeCap: number;
  private readonly treePool: number;
  /** Rocks one tile can hold: every collidable boulder in it. */
  private readonly rockCap: number;
  /** Indices of a tile's snow grid; its cliff blocks follow them. */
  private readonly gridIndices: number;
  private readonly sharedIndex: THREE.BufferAttribute;
  private readonly cragCap: number;
  private readonly tunnelCap: number;
  private readonly rows: number;
  /** Tile length along the fall line, metres. */
  private readonly tileLength: number;
  /** Slope-space patch this ring fully covers right now (sMin, sMax, lMin, lMax); zero until every tile is built. */
  readonly covered: THREE.Vector4;
  /** The tiles drawn right now, wherever they lie. */
  readonly drawn: DrawnTiles;
  /** Chunk rebuilds performed (diagnostics). */
  rebuilds = 0;
  /** The snow material every tile of this ring draws with (PowderPatch stencils itself out of it). */
  readonly material: THREE.MeshStandardMaterial;

  constructor(
    private readonly gen: ChunkGenerator,
    private readonly features: FeaturePlacer | null,
    opts: TerrainRendererOptions,
  ) {
    this.ahead = opts.ahead ?? 22;
    this.behind = opts.behind ?? 2;
    this.startOffset = opts.startOffset;
    this.yBias = opts.yBias ?? 0;
    this.shadows = opts.shadows ?? true;
    this.groundShadows = opts.groundShadows ?? this.shadows;
    this.under = (opts.under ?? []).map((r) => r.drawn);
    const faces = opts.faces ?? 1;
    this.patches = Array.from({ length: faces }, () => ({ at: new THREE.Vector2(), ring: new THREE.Vector4(NaN, NaN, NaN, NaN), cur: 0, covered: new THREE.Vector4() }));
    this.covered = this.patches[0]!.covered;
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

    // Spare vertices behind the grid hold the rock blocks of this tile's cliffs (CliffCrags):
    // drawn by the same call as the snow, only as many as the tile has (draw range).
    const cragCap = (this.cragCap = this.farLodOnly ? 0 : this.cell < 1.9 ? 1512 : 960);
    // And after those, the tunnels' Surface Nets patch (TunnelMesher), welded to the grid.
    const tunnelCap = (this.tunnelCap = this.farLodOnly ? 0 : 2400); // (spare vertices for a tunnel patch: two spurs in one tile fit)
    // And after those, the kickers' finer patches (KickerPatch: a row of kickers in one tile).
    const kickerCap = this.farLodOnly ? 0 : this.cell < 1.9 ? 2400 : 1400;
    this.gridIndices = (this.ns - 1) * (this.nl - 1) * 6;
    const idx = new Uint32Array(this.gridIndices + cragCap);
    for (let c = 0; c < cragCap; c++) idx[this.gridIndices + c] = this.ns * this.nl + c;
    let k = 0;
    for (let i = 0; i < this.ns - 1; i++) {
      for (let j = 0; j < this.nl - 1; j++) {
        const a = i * this.nl + j, b = a + 1, d = a + this.nl, e = d + 1;
        idx[k++] = a; idx[k++] = b; idx[k++] = d;
        idx[k++] = b; idx[k++] = e; idx[k++] = d;
      }
    }
    const index = (this.sharedIndex = new THREE.BufferAttribute(idx, 1));
    this.drawn = new DrawnTiles(this.tileLength, this.tileWidth);
    const mat = createSnowMaterial(opts.seed, undefined, undefined, this.under.length > 0 ? { rings: this.under, cell: this.cell, deep: opts.sinks ?? false } : undefined);
    this.material = mat;
    // (near a ridge other faces' tiles come on top, each partly used: slots for those are made when first needed.
    // Beside the summit up to 2.6 times as many: tests/ring-room.test.ts. A tile without a slot is asked for again and again.)
    const base = (Math.ceil((this.ahead + this.behind + 1) / this.rows) + 1) * this.cols;
    const count = (this.slotCap = faces > 1 ? Math.ceil(base * 2.8) : base);
    const nv = this.ns * this.nl + cragCap + tunnelCap + kickerCap;
    // Trees and rocks are obstacles: the buffers hold every one a full ring can carry, so none
    // is ever dropped from the draw (only the packed, live instances cost anything). A tile
    // spans `rows` terrain rows and up to two bands (three if it is wider than a band).
    this.treePool = Math.max(1, this.treeCap * count);
    const ROCK_CAP = (this.rockCap = this.farLodOnly ? 0 : ROCKS_PER_ROW * this.rows * (Math.ceil(this.tileWidth / BAND) + 1));
    this.grid = {
      seed: opts.seed, cell: this.cell, ns: this.ns, nl: this.nl, tileLength: this.tileLength, tileWidth: this.tileWidth,
      yBias: this.yBias, treeCap: this.treeCap, treeStride: this.treeStride, rockCap: ROCK_CAP, cragCap, tunnelCap, kickerCap,
      kickerFar: !this.farLodOnly && !!opts.farKickers,
    };
    const at = (this.layout = tileLayout(this.grid));
    this.attrsAt = [at.position, at.normal, at.uv, at.piste, at.rock, at.relief, at.color];
    if (kickerCap > 0) this.attrsAt.push(at.dye);
    this.makeSlot = () => {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), piste = new Float32Array(nv), color = new Float32Array(nv * 3), rock = new Float32Array(nv), relief = new Float32Array(nv * 2);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setAttribute('aPiste', new THREE.BufferAttribute(piste, 1));
      g.setAttribute('aRock', new THREE.BufferAttribute(rock, 1));
      g.setAttribute('aRelief', new THREE.BufferAttribute(relief, 2));
      g.setAttribute('color', new THREE.BufferAttribute(color, 3));
      // (the kickers' blue edges, terrain/Dye: only where kickers are drawn finer. Without it the snow has none)
      const names = ['position', 'normal', 'uv', 'aPiste', 'aRock', 'aRelief', 'color'];
      if (kickerCap > 0) {
        const dye = new THREE.BufferAttribute(new Uint8Array(nv * 4), 4, true);
        dye.name = DYE;
        g.setAttribute(DYE, dye);
        names.push(DYE);
      }
      g.setIndex(index);
      g.setDrawRange(0, this.gridIndices);
      if (this.joined) for (const name in g.attributes) g.setAttribute(name, this.joined.part(name, this.slots.length));
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.visible = false;
      if (!this.joined) this.group.add(mesh);
      this.slots.push({
        mesh, ownIndex: null, kickerFar: null, index: -1, li: 0, attrs: names.map((name) => g.getAttribute(name) as THREE.BufferAttribute),
        treeMats: new Float32Array(this.treeCap * 16), treeCols: new Float32Array(this.treeCap * 3), treeSL: new Float32Array(this.treeCap * 2), treeBirch: new Float32Array(this.treeCap), treeN: 0,
        rockMats: new Float32Array(ROCK_CAP * 16), rockCols: new Float32Array(ROCK_CAP * 3), rockKind: new Float32Array(ROCK_CAP), rockN: 0, top: Infinity,
      });
    };
    this.coarseFrom = opts.coarseFrom ?? Infinity;
    if (this.coarseFrom < Infinity) for (const step of [2, 4]) this.thin.push(new THREE.BufferAttribute(thinGrid(this.ns, this.nl, step), 1));
    if (opts.joined) {
      // (with `coarseFrom` no more than the four tiles round a corner are drawn in full)
      this.joined = new JoinedTiles(mat, nv, count, this.thin.length > 0 ? 4 * this.gridIndices + count * this.thin[0]!.count : count * this.gridIndices);
      this.group.add(this.joined);
    }
    for (let n = 0; n < base; n++) this.makeSlot();

    this.trees = new THREE.InstancedMesh(
      spruceGeometry(),
      makesWay(spruceMaterial()),
      this.treePool,
    );
    this.trees.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.treePool * 3).fill(1), 3);
    this.trees.castShadow = this.shadows;
    if (!isModelDetail()) {
      // (on the headset a tree throws the shadow of its plain shape: a third of its boughs)
      const plain = this.trees.geometry.userData['plain'] as number;
      this.trees.onBeforeShadow = (_r, _o, _c, _s, geometry) => geometry.setDrawRange(0, plain);
      this.trees.onAfterShadow = (_r, _o, _c, _s, geometry) => geometry.setDrawRange(0, Infinity);
    }
    this.trees.visible = this.treeCap > 0 && !this.farLodOnly;
    this.trees.frustumCulled = false;
    this.trees.count = 0;
    this.group.add(this.trees);
    this.treesFar = new THREE.InstancedMesh(
      spruceGeometry(7, 'far'),
      spruceMaterial(true),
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
    this.treesSpeck = new THREE.InstancedMesh(spruceGeometry(1063, 'speck'), this.treesFar.material, isModelDetail() ? 1 : this.treePool);
    this.treesSpeck.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.treesSpeck.count * 3).fill(1), 3);
    this.treesSpeck.frustumCulled = this.treesSpeck.visible = false;
    this.treesSpeck.count = 0;
    this.group.add(this.treesSpeck);
    this.treesDot = new THREE.InstancedMesh(spruceGeometry(1063, 'dot'), this.treesFar.material, isModelDetail() ? 1 : this.treePool);
    this.treesDot.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.treesDot.count * 3).fill(1), 3);
    this.treesDot.frustumCulled = this.treesDot.visible = false;
    this.treesDot.count = 0;
    this.group.add(this.treesDot);
    // (White bark in the snow's bounce light never goes dark, even against the sun.)
    const birchMat = makesWay(birchBark(addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, emissive: 0x3a3c44, emissiveIntensity: 1 }), 0.55, 'birch')));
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
    for (const m of [this.treesFar, this.treesSpeck, this.treesDot, this.birchesFar]) {
      m.geometry.computeBoundingBox();
      this.treeMid = Math.max(this.treeMid, m.geometry.boundingBox!.max.y / 2);
    }
    for (const m of [this.treesFar, this.treesSpeck, this.treesDot, this.birchesFar]) {
      const b = m.geometry.boundingBox!, wide = Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z);
      this.treeBall = Math.max(this.treeBall, Math.hypot(wide * Math.SQRT2, Math.max(this.treeMid - b.min.y, b.max.y - this.treeMid)));
    }
    const rockMat = addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, flatShading: true }), 0.3, 'rock', true);
    const rockPool = Math.max(1, ROCK_CAP * count);
    this.rocks = new THREE.InstancedMesh(boulderGeometry(3), rockMat, rockPool);
    this.rocksFar = new THREE.InstancedMesh(boulderGeometry(3, 'far'), rockMat, rockPool);
    // Glacier ice: the same as in the ice walls.
    const iceMat = makeIceMaterial({ desktop: isModelDetail() });
    this.iceBlocks = new THREE.InstancedMesh(seracBlockGeometry(), iceMat, rockPool);
    this.iceBlocksFar = new THREE.InstancedMesh(seracBlockGeometry(undefined, 'far'), iceMat, rockPool);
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

  /** The built tile mesh with row `index` and column `li`, or null (PowderPatch lays a finer mesh over its triangles). */
  tileMesh(index: number, li: number): THREE.Mesh | null {
    for (const slot of this.slots) if (slot.index === index && slot.li === li) return slot.mesh;
    return null;
  }

  /** True if the near ring draws the tile holding slope point (s, l) (built and shown). */
  drawnAt(s: number, l: number): boolean {
    return this.drawn.at(s, l);
  }

  /**
   * How much bare stone this ring draws at slope point (s, l), 0..1 (ice and water are none), under somebody at height `y`
   * (render space): nothing if what is drawn there lies well below them (a roof, a bridge).
   */
  stoneUnder(s: number, l: number, y: number): number {
    if (!this.drawn.at(s, l)) return 0;
    const i = Math.floor(s / this.tileLength), c = Math.floor(l / this.tileWidth);
    for (let q = 0; q < this.slots.length; q++) {
      const slot = this.slots[q]!;
      if (slot.index !== i || slot.li !== c) continue;
      const u = (s - i * this.tileLength) / this.cell, v = (l - c * this.tileWidth) / this.cell;
      const a = Math.min(this.ns - 2, Math.floor(u)), b = Math.min(this.nl - 2, Math.floor(v)), fu = u - a, fv = v - b;
      const k = a * this.nl + b, rock = slot.attrs[4]!.array, at = slot.attrs[0]!.array;
      const stone = (rock[k]! * (1 - fv) + rock[k + 1]! * fv) * (1 - fu) + (rock[k + this.nl]! * (1 - fv) + rock[k + this.nl + 1]! * fv) * fu;
      if (stone <= 0) return 0;
      const top = Math.max(at[k * 3 + 1]!, at[k * 3 + 4]!, at[(k + this.nl) * 3 + 1]!, at[(k + this.nl) * 3 + 4]!) + slot.mesh.position.y;
      return y > top + 1 ? 0 : Math.min(1, stone);
    }
    return 0;
  }

  private static key(index: number, li: number): number {
    return index * 65536 + (li + 32768);
  }

  /**
   * Does the snow stand at (s, l) and `ahead` metres down from there, for somebody about to be put down there? What is
   * missing is made before everything else: ask again next frame. (Till then the coarser ring is drawn there, and in
   * it no tunnel has a mouth, or walls.)
   */
  there(s: number, l: number, ahead = 90): boolean {
    const g = this.goal, len = this.tileLength, wide = this.tileWidth;
    g.i0 = Math.floor(Math.max(0, s - 10) / len); g.i1 = Math.floor((s + ahead) / len);
    g.c0 = Math.floor((l - 15) / wide); g.c1 = Math.floor((l + 15) / wide);
    g.frames = 3;
    let all = true;
    for (let i = g.i0; i <= g.i1; i++) for (let c = g.c0; c <= g.c1; c++) {
      if (this.tileMesh(i, c) || this.gen.spline.beyond(i * len, (i + 1) * len, c * wide, (c + 1) * wide)) continue;
      all = false;
      const k = TerrainRenderer.key(i, c);
      this.inRange.add(k);
      this.wanted.add(k);
    }
    return all;
  }
  /** The tiles `there` was last asked about, and for how many more frames they go first. */
  private readonly goal = { i0: 0, i1: 0, c0: 0, c1: 0, frames: 0 };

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
      moveItems(slot.treeMats, slot.treeN, dx, dy, dz);
      moveItems(slot.rockMats, slot.rockN, dx, dy, dz);
    }
    if (this.joined) { const p = this.joined.mesh.position; p.set(p.x + dx, p.y + dy, p.z + dz); }
    this.origin.copy(o);
    this.lookEye.x += dx; this.lookEye.y += dy; this.lookEye.z += dz; // (the camera moves with the rest)
    this.packTrees();
  }

  /**
   * Headset only: where the picture is taken from. Trees outside it are then left out of the pack (those that cast a
   * shadow stay), which draws about half of a forest's far trees. Every frame, with the camera's world matrix as the
   * picture will be taken and its projection (in a headset: the one that takes in both eyes); the trees are packed again
   * only when it has turned or moved further than they were packed for.
   */
  look(world: THREE.Matrix4, projection: THREE.Matrix4): void {
    if (isModelDetail()) return;
    const e = world.elements, p = projection.elements;
    this.lookEye.set(e[12]!, e[13]!, e[14]!);
    this.lookDir.set(-e[8]!, -e[9]!, -e[10]!).normalize();
    // (the picture's corner furthest off its middle: in a headset both eyes' pictures as one, and not the same to every side)
    const x = Math.max(Math.abs(1 + p[8]!), Math.abs(1 - p[8]!)) / p[0]!, y = Math.max(Math.abs(1 + p[9]!), Math.abs(1 - p[9]!)) / p[5]!;
    this.lookCone = Math.min(Math.PI, Math.atan(Math.hypot(x, y)) + LOOK_TURN + LOOK_SLACK);
    if (this.lookCone > this.packCone + 0.01 || this.lookDir.dot(this.packDir) < Math.cos(LOOK_TURN) ||
      this.lookEye.distanceToSquared(this.packEye) > (LOOK_MOVE - 1) * (LOOK_MOVE - 1)) this.packTrees(); // (a metre short: a frame's way at speed)
  }

  /** How much of the snow in range stands, 0..1. */
  get built(): number { return this.inRange.size > 0 ? 1 - this.wanted.size / this.inRange.size : 0; }

  update(riderS: number, riderL = 0): void {
    const spline = this.gen.spline, inRange = this.inRange, wanted = this.wanted;
    const n = this.patches.length > 1 ? spline.charts(riderS, riderL, this.charts) : 1;
    let moved = false;
    for (let q = 0; q < this.patches.length; q++) {
      const p = this.patches[q]!;
      if (q === 0) p.at.set(riderS, riderL);
      else if (q < n) p.at.set(this.charts[q * 2]!, this.charts[q * 2 + 1]!);
      if (this.place(p)) moved = true;
    }
    if (this.goal.frames > 0) this.goal.frames--;
    const cur = this.patches[0]!.cur;
    // What is in range, and missing, only changes when the rider crosses into another tile.
    if (moved) {
      inRange.clear();
      for (const { ring: r } of this.patches) {
        for (let i = r.x; i <= r.y; i++) for (let c = r.z; c <= r.w; c++) {
          // (past the edge of its face there is nothing to draw: the next face draws there)
          if (!spline.beyond(i * this.tileLength, (i + 1) * this.tileLength, c * this.tileWidth, (c + 1) * this.tileWidth)) inRange.add(TerrainRenderer.key(i, c));
        }
      }
      wanted.clear();
      for (const k of inRange) wanted.add(k);
      for (const s of this.slots) if (s.index >= 0) wanted.delete(TerrainRenderer.key(s.index, s.li));
      // (asked for and not begun, and the rider is gone from there, put down elsewhere: it must not hold up the snow here)
      for (const k of this.pending) if (!wanted.has(k) && this.unask(Math.floor(k / 65536), (k % 65536) - 32768)) this.pending.delete(k);
    }
    // Only the rows inside the sun's shadow frustum cast (kickers and rollers throw shadows).
    for (const s of this.slots) s.mesh.castShadow = this.groundShadows && s.index >= cur - 1 && s.index <= cur + 3;
    if (this.job && !wanted.has(this.job.key)) this.job = null; // out of range again (a restart elsewhere)
    // While tiles are missing the covered patch is the run of whole rows built around the rider's row. Shrinking the last patch instead never grew back
    // while the ring kept streaming: kickers then thought no near snow was drawn under them.
    if (wanted.size > 0) for (const { ring: r, cur: row, covered } of this.patches) {
      const from = Math.min(r.y, Math.max(r.x, row));
      if (r.y < r.x || !this.rowBuilt(from, r.z, r.w)) covered.set(0, 0, 0, 0);
      else {
        let lo = from, hi = from;
        while (lo > r.x && this.rowBuilt(lo - 1, r.z, r.w)) lo--;
        while (hi < r.y && this.rowBuilt(hi + 1, r.z, r.w)) hi++;
        this.extent(covered, lo, hi, r.z, r.w);
      }
    }
    const before = this.rebuilds;
    if (this.helpers.length > 0 && (wanted.size === 0 || !this.source || this.source.failed || this.helpers.some((h) => h.failed))) this.dismiss();
    if (this.source && !this.source.failed) {
      this.collect(this.source, 0);
      for (let q = 0; q < this.helpers.length; q++) this.collect(this.helpers[q]!, q + 1);
    }
    else this.bakeHere(riderS, riderL, (this.lastChunk + 1 - Math.floor(Math.max(0, riderS) / this.gen.chunkLength)) * this.gen.chunkLength);
    // Once every tile in range is built, publish the covered patch.
    if (wanted.size === 0) for (const { ring: r, covered } of this.patches) {
      if (r.y < r.x) covered.set(0, 0, 0, 0); else this.extent(covered, r.x, r.y, r.z, r.w);
    }
    if (this.rebuilds !== before) {
      // (all of them: also those out of range, up until another tile needs their slot)
      this.drawn.clear();
      for (const s of this.slots) if (s.index >= 0) this.drawn.add(s.index, s.li);
    }
    if (this.thin.length > 0) this.thinOut();
    // Re-split trees into near/far LOD once the rider has moved a few metres.
    this.gen.spline.toWorldXZ(riderS, riderL, this.w);
    this.riderPos.set(this.w[0]! - this.origin.x, 0, this.w[1]! - this.origin.z);
    let seen = 0;
    for (const u of this.under) seen += u.version;
    if (this.rebuilds !== before || seen !== this.seen || this.riderPos.distanceToSquared(this.packAt) > 64) this.packTrees();
  }

  /** Tiles further off than `coarseFrom` (bare ground only) are drawn over every other point, from six times that every fourth. */
  private readonly coarseFrom: number;
  private readonly thin: THREE.BufferAttribute[] = [];

  private thinOut(): void {
    const len = this.tileLength, wide = this.tileWidth;
    for (const slot of this.slots) {
      if (slot.index < 0) continue;
      let d = Infinity;
      for (const p of this.patches) {
        const at = p.at, s0 = slot.index * len, l0 = slot.li * wide;
        // (in full only on the rider's own face: round the summit all four are beside them)
        d = Math.min(d, Math.max(s0 - at.x, at.x - s0 - len, l0 - at.y, at.y - l0 - wide, p === this.patches[0] ? 0 : this.coarseFrom));
      }
      const g = slot.mesh.geometry, index = d < this.coarseFrom ? this.sharedIndex : this.thin[d < 6 * this.coarseFrom ? 0 : 1]!;
      if (g.index === index) continue;
      g.setIndex(index);
      g.setDrawRange(0, index === this.sharedIndex ? this.gridIndices : index.count);
    }
  }

  /** Tiles that lie wholly below this height (scene metres; under the sea of clouds) are not drawn. Once a frame, after `update`. */
  hideUnder(height: number): void {
    for (const s of this.slots) if (s.index >= 0) s.mesh.visible = s.mesh.position.y + s.top >= height;
  }

  /** Rider row and ring extent of one face, in chunks and then tile rows (rowsPerTile chunks each). True when it moved. */
  private place(p: { at: THREE.Vector2; ring: THREE.Vector4; cur: number }): boolean {
    const own = p === this.patches[0], len = this.gen.chunkLength;
    const curChunk = Math.floor((own ? Math.max(0, p.at.x) : p.at.x) / len);
    const firstChunk = Math.max(0, this.startOffset !== undefined ? curChunk + this.startOffset : curChunk - this.behind);
    // (another face is only drawn as far off as this ring reaches to the side: its own fall line leads away from the rider's)
    const lastChunk = !own ? Math.min(curChunk + this.ahead + Math.max(0, this.startOffset ?? 0), curChunk + Math.ceil((this.visualWidth * 0.55) / len))
      : this.startOffset !== undefined ? firstChunk + this.ahead + this.behind : curChunk + this.ahead;
    if (own) this.lastChunk = lastChunk;
    p.cur = Math.floor(curChunk / this.rows);
    const first = Math.floor(firstChunk / this.rows), last = Math.floor(lastChunk / this.rows);
    const c0 = Math.floor((p.at.y - this.visualWidth / 2) / this.tileWidth), c1 = c0 + this.cols - 1, r = p.ring;
    if (first === r.x && last === r.y && c0 === r.z && c1 === r.w) return false;
    r.set(first, last, c0, c1);
    return true;
  }
  private lastChunk = 0;

  /** Nearest tile still missing and not already asked for, as its key; -1 when there is none. */
  private nearest(share = 0): number {
    let best = -1, bd = Infinity;
    const g = this.goal;
    for (const k of this.wanted) {
      if (this.pending.has(k) || this.share(k) !== share) continue;
      // (only the tile's own face has it near: by the others' addresses it is tens of kilometres off)
      let d = Infinity;
      // (and the rider's own face goes first: it is ridden, the game waits for it, and round the summit all four lie side by side)
      for (const p of this.patches) d = Math.min(d, Math.abs(Math.floor(k / 65536) - p.cur) * 2 + Math.abs((k % 65536) - 32768 - Math.floor(p.at.y / this.tileWidth)) + (p === this.patches[0] ? 0 : OTHER_FACE));
      const i = Math.floor(k / 65536), c = (k % 65536) - 32768;
      if (g.frames > 0 && i >= g.i0 && i <= g.i1 && c >= g.c0 && c <= g.c1) d = i - g.i1 - 1;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  private unask(index: number, li: number): boolean {
    return this.source?.drop?.(index, li) === true || this.helpers.some((h) => h.drop?.(index, li) === true);
  }

  /** Put up what the mountain thread has finished and ask it for the nearest missing tiles. */
  private collect(source: TileSource, share: number): void {
    for (let d = source.take(); d; d = source.take()) {
      const key = TerrainRenderer.key(d[TILE.index]!, d[TILE.li]!);
      this.pending.delete(key);
      if (this.wanted.has(key) && this.apply(d)) this.wanted.delete(key);
      source.release(d);
    }
    for (;;) {
      const k = this.nearest(share);
      if (k < 0 || !source.want(Math.floor(k / 65536), (k % 65536) - 32768)) return;
      this.pending.add(k);
    }
  }

  /**
   * Bake on this thread. Nearest missing tiles first; at most 2 per frame, and (spread) only a slice
   * of one while it is still far off, so a new row of mountain never holds up a frame.
   */
  private bakeHere(riderS: number, riderL: number, reach: number): void {
    this.pending.clear();
    const wanted = this.wanted;
    const limit = this.spread ? this.buildTime(riderS, riderL, reach) : Infinity;
    const started = performance.now();
    for (let budget = 2; budget > 0 && wanted.size > 0; ) {
      if (!this.job) {
        const key = this.nearest();
        this.baker ??= new TileBaker(this.gen, this.features, this.grid);
        this.baked ??= new Float32Array(this.layout.size);
        this.job = { key, steps: this.baker.bake(this.baked, Math.floor(key / 65536), (key % 65536) - 32768) };
      }
      let done = false;
      do done = this.job.steps.next().done === true; while (!done && performance.now() - started < limit);
      if (!done) break;
      if (this.apply(this.baked!)) wanted.delete(this.job.key);
      this.job = null;
      budget--;
    }
  }

  /** Every tile of row i, columns c0..c1, is built. */
  private rowBuilt(i: number, c0: number, c1: number): boolean {
    for (let c = c0; c <= c1; c++) if (this.wanted.has(TerrainRenderer.key(i, c))) return false;
    return true;
  }

  /** Slope-space rectangle of a block of tiles, a little less than all of it. */
  private extent(out: THREE.Vector4, first: number, last: number, c0: number, c1: number): THREE.Vector4 {
    const inset = 24;
    return out.set(first * this.tileLength + inset, (last + 1) * this.tileLength - inset, c0 * this.tileWidth + inset, (c1 + 1) * this.tileWidth - inset);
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

  /** Put a baked tile (TileBaker) into a slot whose own tile is out of range. */
  private apply(d: Float32Array): boolean {
    const index = d[TILE.index]!, li = d[TILE.li]!, at = this.layout;
    let slot: Slot | null = null;
    for (const s of this.slots) if (s.index === -1 || !this.inRange.has(TerrainRenderer.key(s.index, s.li))) { slot = s; break; }
    if (!slot) {
      if (this.slots.length >= this.slotCap) return false;
      this.makeSlot();
      slot = this.slots[this.slots.length - 1]!;
      slot.mesh.position.set(0, 0, 0);
    }
    const dx = d[TILE.x]! - this.origin.x, dy = d[TILE.y]! - this.origin.y, dz = d[TILE.z]! - this.origin.z;
    const g = slot.mesh.geometry;
    slot.mesh.position.set(dx, dy, dz);
    // Only the vertices the tile uses are copied and sent (most tiles have no tunnel in their spares).
    const tv = d[TILE.tunnelVerts]!, used = this.ns * this.nl + (tv > 0 ? this.cragCap + tv : d[TILE.crags]!);
    for (let i = 0; i < slot.attrs.length; i++) {
      const a = slot.attrs[i]!, n = used * a.itemSize;
      if (a.name === DYE) (a.array as Uint8Array).set(new Uint8Array(d.buffer, d.byteOffset + 4 * this.attrsAt[i]!, n));
      else copyFloats(a.array as Float32Array, d, this.attrsAt[i]!, n);
      a.clearUpdateRanges();
      a.addUpdateRange(0, n);
      a.needsUpdate = true;
    }
    (g.boundingSphere ??= new THREE.Sphere()).center.set(d[TILE.sphere]!, d[TILE.sphere + 1]!, d[TILE.sphere + 2]!);
    g.boundingSphere.radius = d[TILE.sphere + 3]!;
    slot.top = highest(d, this.attrsAt[0]!, used);
    this.setIndex(slot, d);
    this.joined?.placed(this.slots.indexOf(slot), slot.mesh);
    slot.index = index;
    slot.li = li;
    slot.treeN = d[TILE.trees]!;
    slot.rockN = d[TILE.rocks]!;
    copyFloats(slot.treeMats, d, at.treeMats, slot.treeN * 16);
    copyFloats(slot.treeCols, d, at.treeCols, slot.treeN * 3);
    copyFloats(slot.treeSL, d, at.treeSL, slot.treeN * 2);
    copyFloats(slot.treeBirch, d, at.treeBirch, slot.treeN);
    copyFloats(slot.rockMats, d, at.rockMats, slot.rockN * 16);
    copyFloats(slot.rockCols, d, at.rockCols, slot.rockN * 3);
    copyFloats(slot.rockKind, d, at.rockKind, slot.rockN);
    moveItems(slot.treeMats, slot.treeN, dx, dy, dz);
    moveItems(slot.rockMats, slot.rockN, dx, dy, dz);
    slot.mesh.visible = true;
    this.rebuilds++;
    return true;
  }

  /** True if grid quad (i, j) is re-laid by one of the tile's further patch boxes (KickerPatch). */
  private inMoreBox(d: Float32Array, i: number, j: number): boolean {
    for (let q = TILE.moreBoxes; q < TILE.moreBoxes + MORE_BOXES; q += 4) {
      if (d[q]! >= 0 && i >= d[q]! && i <= d[q + 1]! && j >= d[q + 2]! && j <= d[q + 3]!) return true;
    }
    return false;
  }

  /**
   * The tile's triangles: the shared grid index, or (where a tunnel runs) the grid without the
   * quads its patch re-lays, then the crags, then the patch (TunnelMesher).
   */
  private setIndex(slot: Slot, d: Float32Array): void {
    const g = slot.mesh.geometry, cragN = d[TILE.crags]!, tris = d[TILE.tunnelTris]!;
    if (slot.kickerFar) slot.kickerFar.count = -1;
    slot.mesh.userData.kickers = null;
    if (tris <= 0) {
      if (g.index !== this.sharedIndex) g.setIndex(this.sharedIndex);
      g.setDrawRange(0, this.gridIndices + cragN);
      return;
    }
    slot.ownIndex ??= new THREE.BufferAttribute(new Uint32Array(this.gridIndices + this.cragCap + tunnelIdxCap(this.grid)), 1);
    const idx = slot.ownIndex.array as Uint32Array, nl = this.nl, ns = this.ns;
    const qi0 = d[TILE.tunnelBox]!, qi1 = d[TILE.tunnelBox + 1]!, qj0 = d[TILE.tunnelBox + 2]!, qj1 = d[TILE.tunnelBox + 3]!;
    let k = 0;
    for (let i = 0; i < ns - 1; i++) {
      const rowIn = i >= qi0 && i <= qi1;
      for (let j = 0; j < nl - 1; j++) {
        if (rowIn && j >= qj0 && j <= qj1) continue;
        if (this.inMoreBox(d, i, j)) continue;
        const a = i * nl + j, b = a + 1, dd = a + nl, e = dd + 1;
        idx[k++] = a; idx[k++] = b; idx[k++] = dd;
        idx[k++] = b; idx[k++] = e; idx[k++] = dd;
      }
    }
    for (let c = 0; c < cragN; c++) idx[k++] = ns * nl + c;
    const at = this.layout.tunnelIdx;
    for (let q = 0; q < tris * 3; q++) idx[k++] = d[at + q]!;
    const farN = this.grid.kickerFar ? d[TILE.kickerFar]! * 3 : -1;
    if (farN > 0) {
      const far = (slot.kickerFar ??= slot.mesh.userData.kickerFar = { full: 0, count: -1, list: new Uint32Array(0) });
      // (a slot keeps the longest list it ever needed)
      if (far.list.length < farN) far.list = new Uint32Array(Math.ceil(farN / 4096) * 4096);
      for (let q = 0; q < farN; q++) far.list[q] = d[at + tris * 3 + q]!;
      far.full = d[TILE.kickerTris]! * 3; far.count = farN;
    }
    if (d[TILE.kickerTris]! > 0) slot.mesh.userData.kickers = { index: slot.ownIndex, start: k - d[TILE.kickerTris]! * 3, count: d[TILE.kickerTris]! * 3 } satisfies KickerPart;
    slot.ownIndex.needsUpdate = true;
    if (g.index !== slot.ownIndex) g.setIndex(slot.ownIndex);
    g.setDrawRange(0, k);
  }

  /** The square of the distance within which no more than NEAR_MOST spruces stand, at most `most`. */
  private crowd(most: number): number {
    const best = this.nearBest.fill(most);
    for (const s of this.slots) {
      if (s.index < 0) continue;
      const m = s.treeMats;
      for (let i = 0; i < s.treeN; i++) {
        if (s.treeBirch[i]) continue;
        const dx = m[i * 16 + 12]! - this.riderPos.x, dz = m[i * 16 + 14]! - this.riderPos.z, d = dx * dx + dz * dz;
        if (d >= best[NEAR_MOST]!) continue;
        let q = NEAR_MOST;
        for (; q > 0 && best[q - 1]! > d; q--) best[q] = best[q - 1]!;
        best[q] = d;
      }
    }
    return best[NEAR_MOST]!;
  }
  /** The nearest spruces' squared distances, in order. */
  private readonly nearBest = new Float64Array(NEAR_MOST + 1);

  /**
    * Pack every live tile's trees into the LOD instanced meshes (full spruce within TREE_NEAR
    * of the rider, light spruce beyond, on the headset lighter ones still from TREE_SPECK and TREE_DOT); only packed instances are drawn.
    */
  private packTrees(): void {
    this.seen = 0;
    for (const u of this.under) this.seen += u.version;
    this.packAt.copy(this.riderPos);
    this.packEye.copy(this.lookEye); this.packDir.copy(this.lookDir); this.packCone = this.lookCone;
    const look = this.lookCone < Math.PI, cosC = Math.cos(this.lookCone), sinC = Math.sin(this.lookCone);
    const ex = this.lookEye.x, ey = this.lookEye.y, ez = this.lookEye.z, gx = this.lookDir.x, gy = this.lookDir.y, gz = this.lookDir.z;
    const mid = this.treeMid, ball = this.treeBall;
    const near2 = isModelDetail() ? TREE_NEAR : TREE_NEAR * 0.6;
    const r2 = this.farLodOnly ? -1 : near2 * near2, tree2 = r2 < 0 || isModelDetail() ? r2 : this.crowd(r2);
    const under = this.under;
    // Spruces and birches share the tree list; each goes to its own near or far mesh.
    const meshes = [this.trees, this.treesFar, this.birches, this.birchesFar, this.treesSpeck, this.treesDot];
    const counts = [0, 0, 0, 0, 0, 0], speck2 = this.speckFrom * this.speckFrom, dot2 = this.dotFrom * this.dotFrom;
    let total = 0;
    for (const s of this.slots) {
      if (s.index < 0 || s.treeN === 0) continue;
      const m = s.treeMats, c = s.treeCols, sl = s.treeSL;
      for (let i = 0; i < s.treeN && total < this.treePool; i++) {
        let cut = false;
        for (let q = 0; q < under.length && !cut; q++) cut = under[q]!.at(sl[i * 2]!, sl[i * 2 + 1]!);
        if (cut) continue;
        const dx = m[i * 16 + 12]! - this.riderPos.x, dz = m[i * 16 + 14]! - this.riderPos.z;
        const d2 = dx * dx + dz * dz, j = s.treeBirch[i] ? (d2 < r2 ? 2 : 3) : d2 < tree2 ? 0 : d2 < speck2 ? 1 : d2 < dot2 ? 4 : 5;
        if (look && j !== 0 && j !== 2) {
          // Out of the picture's cone by more than its own size (near spruces and birches stay: their shadows reach into it).
          const o = i * 16, ux = m[o + 4]!, uy = m[o + 5]!, uz = m[o + 6]!, rx = m[o]!, ry = m[o + 1]!, rz = m[o + 2]!;
          const size = Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, rx * rx + ry * ry + rz * rz));
          const vx = m[o + 12]! + ux * mid - ex, vy = m[o + 13]! + uy * mid - ey, vz = m[o + 14]! + uz * mid - ez;
          const along = vx * gx + vy * gy + vz * gz, off = Math.sqrt(Math.max(0, vx * vx + vy * vy + vz * vz - along * along));
          if (off * cosC - along * sinC > ball * size + LOOK_MOVE) continue;
        }
        const mesh = meshes[j]!, n = counts[j]!++;
        copyItem(mesh.instanceMatrix.array as Float32Array, n, m, i, 16);
        copyItem(mesh.instanceColor!.array as Float32Array, n, c, i, 3);
        total++;
      }
    }
    for (let j = 0; j < 6; j++) {
      uploadInstances(meshes[j]!, counts[j]!);
    }
    // (a tree mesh with nothing in it costs no draw call)
    this.trees.visible = this.trees.count > 0 && this.treeCap > 0 && !this.farLodOnly;
    this.treesFar.visible = this.treesFar.count > 0 && this.treeCap > 0;
    this.treesSpeck.visible = this.treesSpeck.count > 0;
    this.treesDot.visible = this.treesDot.count > 0;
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
