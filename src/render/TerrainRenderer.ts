import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2, valueNoise2 } from '../core/Rng';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import { SUN_DIR } from './Environment';
import { createSnowMaterial } from './SnowMaterial';

export interface TerrainRendererOptions {
  seed: number;
  /** Chunks kept ahead of / behind the rider. */
  ahead?: number;
  behind?: number;
  /** Render grid spacing (coarser than physics), metres. */
  cell?: number;
  /** Visual width including off-piste banks, metres. */
  visualWidth?: number;
  treesPerChunk?: number;
  /** LOD ring: first chunk relative to the rider (default -behind). A far ring starts past the near one. */
  startOffset?: number;
  /** Drop this ring slightly so a coarse far ring tucks under the near ring at the seam, metres. */
  yBias?: number;
  /** Whether nearby chunks of this ring cast shadows. */
  shadows?: boolean;
}

interface Slot {
  mesh: THREE.Mesh;
  index: number;
  pos: Float32Array;
  uv: Float32Array;
  piste: Float32Array;
  color: Float32Array;
}

function makeTreeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, top: THREE.Color, bottom: THREE.Color) => {
    const p = g.getAttribute('position');
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    const cols = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const t = (p.getY(i) - bb.min.y) / Math.max(1e-3, bb.max.y - bb.min.y);
      c.copy(bottom).lerp(top, t);
      cols.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return g;
  };
  const trunk = new THREE.CylinderGeometry(0.12, 0.18, 1.4, 5).translate(0, 0.7, 0);
  parts.push(paint(trunk, new THREE.Color(0x3a2a20), new THREE.Color(0x2a1d16)));
  const green = new THREE.Color(0x1c3326);
  const snowy = new THREE.Color(0xc9d6e2);
  for (let k = 0; k < 3; k++) {
    const r = 1.7 - k * 0.45, h = 2.6 - k * 0.4, y = 1.0 + k * 1.35;
    const cone = new THREE.ConeGeometry(r, h, 7).translate(0, y + h / 2, 0);
    parts.push(paint(cone, green.clone().lerp(snowy, 0.35), green));
  }
  const merged = mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
  merged.computeVertexNormals();
  return merged;
}

/**
 * Streams pooled chunk meshes along the run. Slots are recycled: when the rider advances, the
 * slot that fell behind is rewritten in place for the next chunk ahead (no GPU buffer churn).
 * Vertices are written relative to the render origin (floating origin).
 */
export class TerrainRenderer {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly trees: THREE.InstancedMesh;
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
  private readonly wanted = new Set<number>();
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
    this.cell = opts.cell ?? 2;
    this.visualWidth = opts.visualWidth ?? 380;
    this.treesPerChunk = opts.treesPerChunk ?? 130;
    this.ns = Math.round(gen.chunkLength / this.cell) + 1;
    this.nl = Math.round(this.visualWidth / this.cell) + 1;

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
    const mat = createSnowMaterial(opts.seed);
    const count = this.ahead + this.behind + 1;
    const nv = this.ns * this.nl;
    for (let n = 0; n < count; n++) {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), piste = new Float32Array(nv), color = new Float32Array(nv * 3);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setAttribute('aPiste', new THREE.BufferAttribute(piste, 1));
      g.setAttribute('color', new THREE.BufferAttribute(color, 3));
      g.setIndex(index);
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.group.add(mesh);
      this.slots.push({ mesh, index: -1, pos, uv, piste, color });
    }

    this.trees = new THREE.InstancedMesh(
      makeTreeGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }),
      count * this.treesPerChunk,
    );
    this.trees.castShadow = this.shadows;
    this.trees.visible = this.treesPerChunk > 0;
    this.trees.frustumCulled = false;
    this.m4.makeScale(0, 0, 0);
    for (let i = 0; i < this.trees.count; i++) this.trees.setMatrixAt(i, this.m4);
    this.group.add(this.trees);
  }

  /** Height used for visuals: physics heightfield on the piste, rising banks beyond it. */
  visualHeight(s: number, l: number): number {
    const half = this.gen.width / 2;
    let h = this.gen.heightLocal(s, l);
    const out = Math.abs(l) - half;
    if (out > 0) h += out * 0.12 + valueNoise2(this.seed + 31, s * 0.03, l * 0.03) * Math.min(out * 0.3, 8);
    return h;
  }

  /** Call when the render origin moves (floating origin): every slot is rewritten. */
  setOrigin(o: THREE.Vector3): void {
    this.origin.copy(o);
    for (const s of this.slots) s.index = -1;
  }

  update(riderS: number): void {
    const cur = Math.floor(Math.max(0, riderS) / this.gen.chunkLength);
    const first = this.startOffset !== undefined ? cur + this.startOffset : Math.max(0, cur - this.behind);
    const last = this.startOffset !== undefined ? first + this.ahead + this.behind : cur + this.ahead;
    const wanted = this.wanted;
    wanted.clear();
    for (let i = first; i <= last; i++) wanted.add(i);
    for (const s of this.slots) if (s.index >= 0 && wanted.has(s.index)) wanted.delete(s.index);
    // Nearest missing chunks first; at most 2 rebuilds per frame to bound frame time.
    // Only the chunks inside the sun's shadow frustum cast (kickers and rollers throw shadows);
    // the rest skip the shadow pass entirely.
    for (const s of this.slots) s.mesh.castShadow = this.shadows && s.index >= cur && s.index <= cur + 2;
    let budget = 2;
    for (let i = first; i <= last && budget > 0; i++) {
      if (!wanted.has(i)) continue;
      const slot = this.slots.find((s) => s.index < first || s.index > last || s.index === -1);
      if (!slot) break;
      this.build(slot, i);
      wanted.delete(i);
      budget--;
    }
  }

  private build(slot: Slot, index: number): void {
    const gen = this.gen;
    const sp = gen.spline;
    const s0 = index * gen.chunkLength;
    const half = this.visualWidth / 2;
    const pisteHalf = gen.pisteHalfWidth;
    const o = this.origin;
    for (let i = 0; i < this.ns; i++) {
      const s = s0 + i * this.cell;
      for (let j = 0; j < this.nl; j++) {
        const l = -half + j * this.cell;
        sp.toWorldXZ(s, l, this.w);
        const k = i * this.nl + j;
        slot.pos[k * 3] = this.w[0]! - o.x;
        slot.pos[k * 3 + 1] = this.visualHeight(s, l) - o.y - this.yBias;
        slot.pos[k * 3 + 2] = this.w[1]! - o.z;
        slot.uv[k * 2] = l / 4;
        slot.uv[k * 2 + 1] = s / 4;
        const p = this.features ? this.features.groomed(s, l) : Math.min(1, Math.max(0, (pisteHalf + 2 - Math.abs(l)) / 4));
        slot.piste[k] = p;
        // Off-piste: wind-blown, slightly cooler and patchier.
        const tint = 0.94 + 0.06 * valueNoise2(this.seed + 5, s * 0.1, l * 0.1);
        const off = 1 - p;
        slot.color[k * 3] = tint - off * 0.04;
        slot.color[k * 3 + 1] = tint - off * 0.02;
        slot.color[k * 3 + 2] = tint;
      }
    }
    const g = slot.mesh.geometry;
    for (const name of ['position', 'uv', 'aPiste', 'color'] as const) g.getAttribute(name).needsUpdate = true;
    g.computeVertexNormals();
    // Bake a cool tint into faces turned away from the low sun (kicker in-runs, roller backs) so
    // terrain features read at a distance the way they do in the concept art.
    const nrm = g.getAttribute('normal');
    const col = slot.color;
    for (let k = 0; k < this.ns * this.nl; k++) {
      const ndl = nrm.getX(k) * SUN_DIR.x + nrm.getY(k) * SUN_DIR.y + nrm.getZ(k) * SUN_DIR.z;
      const lit = Math.min(1, Math.max(0, (ndl + 0.22) / 0.36));
      const sm = lit * lit * (3 - 2 * lit);
      col[k * 3] = col[k * 3]! * (0.74 + 0.26 * sm);
      col[k * 3 + 1] = col[k * 3 + 1]! * (0.82 + 0.18 * sm);
      // Snow can't hold on faces steeper than ~40 degrees: cliffs, rock bands and couloir walls show rock.
      const ny = nrm.getY(k);
      const rock = Math.min(1, Math.max(0, (0.8 - ny) / 0.12));
      if (rock > 0) {
        const rk = rock * rock * (3 - 2 * rock);
        col[k * 3] = col[k * 3]! + (0.27 - col[k * 3]!) * rk;
        col[k * 3 + 1] = col[k * 3 + 1]! + (0.27 - col[k * 3 + 1]!) * rk;
        col[k * 3 + 2] = col[k * 3 + 2]! + (0.31 - col[k * 3 + 2]!) * rk;
      }
    }
    g.getAttribute('color').needsUpdate = true;
    g.computeBoundingSphere();
    slot.index = index;
    slot.mesh.visible = true;
    this.placeTrees(this.slots.indexOf(slot), index);
    this.rebuilds++;
  }

  private placeTrees(slotIdx: number, chunk: number): void {
    const base = slotIdx * this.treesPerChunk;
    const s0 = chunk * this.gen.chunkLength;
    const pisteHalf = this.gen.pisteHalfWidth;
    let n = 0;
    // Trees inside the descent are real obstacles (shared with physics), placed first.
    if (this.features) {
      const sec = this.features.sectionLength;
      const s1 = s0 + this.gen.chunkLength;
      for (let k = Math.floor(s0 / sec); k <= Math.floor(s1 / sec) && n < this.treesPerChunk; k++) {
        const list = this.features.trees(k);
        for (let i = 0; i < list.length && n < this.treesPerChunk; i++) {
          const tr = list[i]!;
          if (tr.s < s0 || tr.s >= s1) continue;
          this.gen.spline.toWorldXZ(tr.s, tr.l, this.w);
          this.v.set(this.w[0]! - this.origin.x, this.visualHeight(tr.s, tr.l) - 0.3 - this.origin.y, this.w[1]! - this.origin.z);
          this.q.setFromAxisAngle(this.up, tr.s * 1.7);
          this.sc.set(tr.scale, tr.scale * 1.1, tr.scale);
          this.m4.compose(this.v, this.q, this.sc);
          this.trees.setMatrixAt(base + n++, this.m4);
        }
      }
    }
    // Valley-wall forest beyond the rideable descent (decoration only).
    for (let t = 0; t < this.treesPerChunk * 3 && n < this.treesPerChunk; t++) {
      const h = hash2(this.seed ^ chunk, t);
      const rs = (h & 0xffff) / 65536, rl = (h >>> 16) / 65536;
      const s = s0 + rs * this.gen.chunkLength;
      const side = t & 1 ? 1 : -1;
      const l = side * (pisteHalf + 6 + rl * (this.visualWidth / 2 - pisteHalf - 10));
      // Sparse clusters: only where low-frequency noise is high.
      if (valueNoise2(this.seed + 77, s * 0.025, l * 0.025) < 0.15) continue;
      if (this.features?.nearFeature(s, l, 6)) continue;
      this.gen.spline.toWorldXZ(s, l, this.w);
      const scale = 0.7 + ((h >>> 5) & 255) / 255 * 0.9;
      this.v.set(this.w[0]! - this.origin.x, this.visualHeight(s, l) - 0.3 - this.origin.y, this.w[1]! - this.origin.z);
      this.q.setFromAxisAngle(this.up, ((h >>> 9) & 255) / 40);
      this.sc.set(scale, scale * (0.9 + rl * 0.4), scale);
      this.m4.compose(this.v, this.q, this.sc);
      this.trees.setMatrixAt(base + n++, this.m4);
    }
    this.m4.makeScale(0, 0, 0);
    for (; n < this.treesPerChunk; n++) this.trees.setMatrixAt(base + n, this.m4);
    this.trees.instanceMatrix.needsUpdate = true;
  }
}
