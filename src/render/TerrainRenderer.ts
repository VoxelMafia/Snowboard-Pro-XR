import * as THREE from 'three';
import { hash2, valueNoise2 } from '../core/Rng';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import { BAND, ROCKS_PER_ROW, type FeaturePlacer } from '../terrain/FeaturePlacer';
import { SUN_DIR } from './Environment';
import { createSnowMaterial } from './SnowMaterial';
import { addSnowCap } from './SnowCap';
import { boulderGeometry, isModelDetail, spruceGeometry } from './Models';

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
}

interface Slot {
  mesh: THREE.Mesh;
  index: number;
  /** Lateral tile column (covers l in [li * tileWidth, (li + 1) * tileWidth]). */
  li: number;
  /** This tile's tree matrices (packed into the shared instanced mesh after each rebuild). */
  treeMats: Float32Array;
  treeN: number;
  /** Boulders/outcrops sitting on this tile's rock faces. */
  rockMats: Float32Array;
  rockN: number;
  pos: Float32Array;
  uv: Float32Array;
  piste: Float32Array;
  /** 0 = snow holds, 1 = bare rock (too steep); the snow shader draws granite there. */
  rock: Float32Array;
  color: Float32Array;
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

export class TerrainRenderer {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly trees: THREE.InstancedMesh;
  /** Far LOD: trees beyond TREE_NEAR metres draw with a ~50-triangle spruce. */
  private readonly treesFar: THREE.InstancedMesh;
  private readonly rocks: THREE.InstancedMesh;
  private readonly rocksFar: THREE.InstancedMesh;
  private readonly packAt = new THREE.Vector3(Infinity, 0, 0);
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
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly sc = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly seed: number;
  private readonly startOffset: number | undefined;
  private readonly yBias: number;
  private readonly shadows: boolean;
  private readonly groundShadows: boolean;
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
    this.cell = opts.cell ?? 2;
    this.visualWidth = opts.visualWidth ?? 380;
    this.treesPerChunk = opts.treesPerChunk ?? 130;
    // Each tile is a draw call, so tiles are wide: the near ring is 3 columns, a coarse far ring 2.
    const split = opts.tileSplit ?? 2;
    this.tileWidth = Math.max(this.cell, Math.round(this.visualWidth / split / this.cell) * this.cell);
    this.cols = Math.ceil(this.visualWidth / this.tileWidth) + 1;
    // Every real tree in a tile must be drawn (they are physics obstacles): 7 m cells, at most one each.
    this.treeCap = this.treesPerChunk > 0 ? Math.ceil((gen.chunkLength * Math.max(1, Math.round(opts.rowsPerTile ?? 1))) / 7 + 1) * Math.ceil(this.tileWidth / 7 + 1) : 0;
    this.rows = Math.max(1, Math.round(opts.rowsPerTile ?? 1));
    this.tileLength = gen.chunkLength * this.rows;
    this.ns = Math.round(this.tileLength / this.cell) + 1;
    this.nl = Math.round(this.tileWidth / this.cell) + 1;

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
    const count = (Math.ceil((this.ahead + this.behind + 1) / this.rows) + 1) * this.cols;
    const nv = this.ns * this.nl;
    // Trees and rocks are obstacles: the buffers hold every one a full ring can carry, so none
    // is ever dropped from the draw (only the packed, live instances cost anything). A tile
    // spans `rows` terrain rows and up to two bands (three if it is wider than a band).
    this.treePool = Math.max(1, this.treeCap * count);
    const ROCK_CAP = (this.rockCap = ROCKS_PER_ROW * this.rows * (Math.ceil(this.tileWidth / BAND) + 1));
    for (let n = 0; n < count; n++) {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), piste = new Float32Array(nv), color = new Float32Array(nv * 3), rock = new Float32Array(nv);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setAttribute('aPiste', new THREE.BufferAttribute(piste, 1));
      g.setAttribute('aRock', new THREE.BufferAttribute(rock, 1));
      g.setAttribute('color', new THREE.BufferAttribute(color, 3));
      g.setIndex(index);
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.group.add(mesh);
      this.slots.push({ mesh, index: -1, li: 0, pos, uv, piste, color, rock, treeMats: new Float32Array(this.treeCap * 16), treeN: 0, rockMats: new Float32Array(ROCK_CAP * 16), rockN: 0 });
    }

    this.trees = new THREE.InstancedMesh(
      spruceGeometry(),
      addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), 0.3, 'tree'),
      this.treePool,
    );
    this.trees.castShadow = this.shadows;
    this.trees.visible = this.treeCap > 0;
    this.trees.frustumCulled = false;
    this.trees.count = 0;
    this.group.add(this.trees);
    this.treesFar = new THREE.InstancedMesh(
      spruceGeometry(7, 'far'),
      addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), 0.3, 'treeFar'),
      this.treePool,
    );
    this.treesFar.castShadow = this.shadows;
    this.treesFar.visible = this.treeCap > 0;
    this.treesFar.frustumCulled = false;
    this.treesFar.count = 0;
    this.group.add(this.treesFar);
    const rockMat = addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }), 0.5, 'rock');
    const rockPool = ROCK_CAP * count;
    this.rocks = new THREE.InstancedMesh(boulderGeometry(3), rockMat, rockPool);
    this.rocksFar = new THREE.InstancedMesh(boulderGeometry(3, 'far'), rockMat, rockPool);
    for (const m of [this.rocks, this.rocksFar]) {
      m.castShadow = this.shadows;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      m.visible = this.treeCap > 0;
      this.group.add(m);
    }
  }

  /** Height used for visuals: the physics heightfield (the mountain has no edges). */
  visualHeight(s: number, l: number): number {
    return this.gen.heightLocal(s, l);
  }

  private static key(index: number, li: number): number {
    return index * 65536 + (li + 32768);
  }

  /** Call when the render origin moves (floating origin): every slot is rewritten. */
  setOrigin(o: THREE.Vector3): void {
    this.origin.copy(o);
    for (const s of this.slots) s.index = -1;
    this.covered.set(0, 0, 0, 0);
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
    // Nearest missing tiles first; at most 2 rebuilds per frame to bound frame time.
    const ci = Math.floor(riderL / this.tileWidth);
    let budget = 2;
    while (budget > 0 && wanted.size > 0) {
      let best = -1, bi = 0, bc = 0, bd = Infinity;
      for (const k of wanted) {
        const i = Math.floor(k / 65536), c = (k % 65536) - 32768;
        const d = Math.abs(i - cur) * 2 + Math.abs(c - ci);
        if (d < bd) { bd = d; best = k; bi = i; bc = c; }
      }
      const slot = this.slots.find((s) => s.index === -1 || !inRange.has(TerrainRenderer.key(s.index, s.li)));
      if (!slot) break;
      this.build(slot, bi, bc);
      wanted.delete(best);
      budget--;
    }
    // Once every tile in range is built, publish the covered patch, inset so a coarser ring overlaps underneath.
    if (wanted.size === 0) {
      const inset = 24;
      this.covered.set(first * this.tileLength + inset, (last + 1) * this.tileLength - inset, c0 * this.tileWidth + inset, (c1 + 1) * this.tileWidth - inset);
    }
    // Re-split trees into near/far LOD once the rider has moved a few metres.
    this.gen.spline.toWorldXZ(riderS, riderL, this.w);
    this.riderPos.set(this.w[0]! - this.origin.x, 0, this.w[1]! - this.origin.z);
    if (this.riderPos.distanceToSquared(this.packAt) > 64) this.packTrees();
  }

  private build(slot: Slot, index: number, li: number): void {
    const gen = this.gen;
    const sp = gen.spline;
    const s0 = index * this.tileLength;
    const l0 = li * this.tileWidth;
    const o = this.origin;
    for (let i = 0; i < this.ns; i++) {
      const s = s0 + i * this.cell;
      for (let j = 0; j < this.nl; j++) {
        const l = l0 + j * this.cell;
        sp.toWorldXZ(s, l, this.w);
        const k = i * this.nl + j;
        slot.pos[k * 3] = this.w[0]! - o.x;
        slot.pos[k * 3 + 1] = this.visualHeight(s, l) - o.y - this.yBias;
        slot.pos[k * 3 + 2] = this.w[1]! - o.z;
        slot.uv[k * 2] = l / 4;
        slot.uv[k * 2 + 1] = s / 4;
        const p = this.features ? this.features.groomed(s, l) : 0;
        slot.piste[k] = p;
        // Off-piste: wind-blown, slightly cooler and patchier.
        const tint = 0.94 + 0.06 * valueNoise2(this.seed + 5, s * 0.1, l * 0.1);
        const off = 1 - p;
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
      }
    }
    const g = slot.mesh.geometry;
    for (const name of ['position', 'uv', 'aPiste', 'color'] as const) g.getAttribute(name).needsUpdate = true;
    g.computeVertexNormals();
    // Bake a cool tint into faces turned away from the low sun (kicker in-runs, roller backs) so
    // terrain features read at a distance the way they do in the concept art.
    const nrm = g.getAttribute('normal');
    const col = slot.color;
    slot.rockN = 0;
    for (let k = 0; k < this.ns * this.nl; k++) {
      const ndl = nrm.getX(k) * SUN_DIR.x + nrm.getY(k) * SUN_DIR.y + nrm.getZ(k) * SUN_DIR.z;
      const lit = Math.min(1, Math.max(0, (ndl + 0.22) / 0.36));
      const sm = lit * lit * (3 - 2 * lit);
      col[k * 3] = col[k * 3]! * (0.74 + 0.26 * sm);
      col[k * 3 + 1] = col[k * 3 + 1]! * (0.82 + 0.18 * sm);
      // Snow can't hold on faces steeper than ~40 degrees: cliffs, rock bands and couloir walls show rock.
      const ny = nrm.getY(k);
      // (Shaped park snow is packed: berms, pipe walls and lips stay white however steep.)
      slot.rock[k] = Math.min(1, Math.max(0, (0.84 - ny) / 0.16)) * (1 - slot.piste[k]!);
    }
    g.getAttribute('color').needsUpdate = true;
    g.getAttribute('aRock').needsUpdate = true;
    g.computeBoundingSphere();
    slot.index = index;
    slot.li = li;
    slot.mesh.visible = true;
    this.placeRocks(slot, index, l0); // before placeTrees, which packs trees and rocks
    this.placeTrees(this.slots.indexOf(slot), index, l0);
    this.rebuilds++;
  }

  /** Boulders on this tile's rock faces: the same list physics collides with (FeaturePlacer.rocks). */
  private placeRocks(slot: Slot, tile: number, l0: number): void {
    slot.rockN = 0;
    const fp = this.features;
    if (!fp) return;
    const s0 = tile * this.tileLength, s1 = s0 + this.tileLength, l1 = l0 + this.tileWidth;
    const cl = this.gen.chunkLength;
    for (let c = Math.floor(s0 / cl); c < Math.ceil(s1 / cl); c++) {
      for (let b = fp.bandOf(l0); b <= fp.bandOf(l1); b++) {
        const list = fp.rocks(c, b);
        for (let i = 0; i < list.length && slot.rockN < this.rockCap; i++) {
          const r = list[i]!;
          if (r.s < s0 || r.s >= s1 || r.l < l0 || r.l >= l1) continue;
          this.gen.spline.toWorldXZ(r.s, r.l, this.w);
          this.v.set(this.w[0]! - this.origin.x, this.visualHeight(r.s, r.l) - r.scale * 0.35 - this.origin.y - this.yBias, this.w[1]! - this.origin.z);
          this.q.setFromAxisAngle(this.up, r.yaw);
          this.sc.set(r.sx, r.sy, r.scale);
          this.m4.compose(this.v, this.q, this.sc).toArray(slot.rockMats, slot.rockN++ * 16);
        }
      }
    }
  }

  private placeTrees(slotIdx: number, chunk: number, l0: number): void {
    const slot = this.slots[slotIdx]!;
    slot.treeN = 0;
    const cap = this.treeCap;
    if (cap > 0 && this.features) {
      // Trees are real obstacles (shared with physics): draw every one in this tile.
      const fp = this.features;
      const s0 = chunk * this.tileLength, s1 = s0 + this.tileLength;
      const l1 = l0 + this.tileWidth;
      const sec = fp.sectionLength;
      for (let k = Math.floor(s0 / sec); k <= Math.floor(s1 / sec); k++) {
        for (let b = fp.bandOf(l0); b <= fp.bandOf(l1); b++) {
          const list = fp.trees(k, b);
          for (let i = 0; i < list.length && slot.treeN < cap; i++) {
            const tr = list[i]!;
            if (tr.s < s0 || tr.s >= s1 || tr.l < l0 || tr.l >= l1) continue;
            this.gen.spline.toWorldXZ(tr.s, tr.l, this.w);
            this.v.set(this.w[0]! - this.origin.x, this.visualHeight(tr.s, tr.l) - 0.3 - this.origin.y, this.w[1]! - this.origin.z);
            this.q.setFromAxisAngle(this.up, tr.s * 1.7);
            this.sc.set(tr.scale, tr.scale * 1.1, tr.scale);
            this.m4.compose(this.v, this.q, this.sc);
            this.m4.toArray(slot.treeMats, slot.treeN++ * 16);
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
    const near = this.trees.instanceMatrix.array as Float32Array;
    const far = this.treesFar.instanceMatrix.array as Float32Array;
    const near2 = isModelDetail() ? TREE_NEAR : TREE_NEAR * 0.6;
    const r2 = near2 * near2;
    let nn = 0, nf = 0;
    for (const s of this.slots) {
      if (s.index < 0 || s.treeN === 0) continue;
      const m = s.treeMats;
      for (let i = 0; i < s.treeN && nn + nf < this.treePool; i++) {
        const dx = m[i * 16 + 12]! - this.riderPos.x, dz = m[i * 16 + 14]! - this.riderPos.z;
        if (dx * dx + dz * dz < r2) near.set(m.subarray(i * 16, i * 16 + 16), nn++ * 16);
        else far.set(m.subarray(i * 16, i * 16 + 16), nf++ * 16);
      }
    }
    this.trees.count = nn;
    this.treesFar.count = nf;
    const rn = this.rocks.instanceMatrix.array as Float32Array, rf = this.rocksFar.instanceMatrix.array as Float32Array;
    let bn = 0, bf = 0;
    for (const s of this.slots) {
      if (s.index < 0) continue;
      const m = s.rockMats;
      for (let i = 0; i < s.rockN; i++) {
        const dx = m[i * 16 + 12]! - this.riderPos.x, dz = m[i * 16 + 14]! - this.riderPos.z;
        if (dx * dx + dz * dz < r2) rn.set(m.subarray(i * 16, i * 16 + 16), bn++ * 16);
        else rf.set(m.subarray(i * 16, i * 16 + 16), bf++ * 16);
      }
    }
    this.rocks.count = bn;
    this.rocksFar.count = bf;
    this.rocks.instanceMatrix.needsUpdate = this.rocksFar.instanceMatrix.needsUpdate = true;
    this.trees.instanceMatrix.needsUpdate = true;
    this.treesFar.instanceMatrix.needsUpdate = true;
  }
}
