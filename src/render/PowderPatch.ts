import * as THREE from 'three';
import { createSnowMaterial } from './SnowMaterial';
import { coarsen } from '../heli/HighView';
import { wedgeHalf } from '../terrain/BackcountryKickers';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { TerrainRenderer } from './TerrainRenderer';
import type { TrailMap } from './TrailMap';

/** Where each terrain attribute goes in the table: four texels of four numbers per terrain vertex (see patchVertexGlsl). */
const FIELDS = [
  ['position', 3, 0], ['aPiste', 1, 3], ['normal', 3, 4], ['aRock', 1, 7], ['color', 3, 8], ['uv', 2, 12], ['aRelief', 2, 14],
] as const;
const STRIDE = 16;
/** Kickers left out of the patch at a time: more never stand under it. */
const HOLES = 3;

/**
 * Real depth for the board's track. The terrain mesh is far too coarse (2 m cells) to sink a
 * 30 cm trench into, and WebGL has no tessellation, so one dense grid rides along under the
 * rider: every terrain cell around them split `sub` times, each fine vertex laid exactly on the
 * terrain triangle beneath it with that triangle's interpolated normal, colour and snow
 * attributes. Undisturbed it is pixel-identical to the terrain; where the trail map is cut its
 * vertex shader pushes the snow down (see SnowMaterial `patch`).
 *
 * The fine vertices exist only on the graphics card: it is sent the few hundred terrain vertices
 * under the patch (some 15 KB when the patch moves on) and splits their cells itself. Sending the
 * finished grid took 2.4 MB every few metres.
 *
 * The patch draws first and marks its pixels in the stencil buffer; the terrain skips those, so
 * the old flat surface never covers the trench and the seam cannot crack. One draw call.
 * The vertices are fixed on the slope (the patch re-centres in whole terrain cells), so the
 * trench does not swim as the rider moves.
 *
 * Kickers are left out: the terrain lays its own grid finer there (KickerPatch), and the plain grid under this one would
 * put a melted wedge over the sharp one just as the rider comes to it. Their snow is packed, no trench is cut in it.
 */
export class PowderPatch {
  readonly mesh: THREE.Mesh;
  private readonly data: Float32Array;
  private readonly table: THREE.DataTexture;
  private readonly src: Float32Array[] = [];
  private builtI = NaN;
  /** Hidden by the game (near a tunnel, whose mouths the plain grid would close). */
  hidden = false;
  private builtJ = NaN;
  /** What of the slope the patch leaves out: sMin, sMax, lMin, lMax each. */
  private readonly holes = Array.from({ length: HOLES }, () => new THREE.Vector4());
  private readonly builtOrigin = new THREE.Vector3(NaN, 0, 0);
  /** Distance from the rider the patch is guaranteed to reach, metres. */
  readonly reach: number;

  /**
   * @param cells terrain cells across the patch (even)
   * @param sub fine cells per terrain cell
   * @param fine metres round its middle in which all of them are drawn; further out, where no track is deep, every other one
   */
  constructor(private readonly terrain: TerrainRenderer, private readonly trail: TrailMap, seed: number, private readonly cells: number, sub: number, fine = Infinity, private readonly features: FeaturePlacer | null = null) {
    const n = cells * sub + 1;
    const g = new THREE.BufferGeometry();
    // Never read (the shader makes its own): without a normal three would shade every triangle flat.
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(3), 3));
    this.data = new Float32Array((cells + 1) * (cells + 1) * STRIDE);
    this.table = new THREE.DataTexture(this.data, (cells + 1) * STRIDE / 4, cells + 1, THREE.RGBAFormat, THREE.FloatType);
    const idx = new Uint32Array((n - 1) * (n - 1) * 6);
    let k = 0;
    // Same winding and diagonal as the terrain tiles.
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < n - 1; j++) {
        const a = i * n + j, b = a + 1, d = a + n, e = d + 1;
        idx[k++] = a; idx[k++] = b; idx[k++] = d;
        idx[k++] = b; idx[k++] = e; idx[k++] = d;
      }
    }
    if (fine < Infinity) {
      const out = new Uint32Array(idx.length), step = terrain.grid.cell / sub, mid = n / 2 - 1.5;
      k = coarsen(idx, k, n, n, out, 2, (i, j) => Math.hypot(i - mid, j - mid) * step < fine);
      g.setIndex(new THREE.BufferAttribute(out.slice(0, k), 1));
    } else g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = createSnowMaterial(seed, features ? this.holes : undefined, { table: this.table, cells, sub, step: terrain.grid.cell / sub });
    mat.stencilWrite = true;
    mat.stencilRef = 1;
    mat.stencilFunc = THREE.AlwaysStencilFunc;
    mat.stencilZPass = THREE.ReplaceStencilOp;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10; // before the terrain, which then skips the marked pixels
    this.mesh.visible = false;
    // The terrain draws everywhere the patch did not.
    const tm = terrain.material;
    tm.stencilWrite = true;
    tm.stencilWriteMask = 0;
    tm.stencilRef = 1;
    tm.stencilFunc = THREE.NotEqualStencilFunc;
    // The rider may drift one terrain cell off centre before the patch follows.
    this.reach = (cells / 2 - 1) * terrain.grid.cell;
  }

  /**
   * Follow the rider. (riderS, riderL) is their slope position, (x, z) their scene position,
   * `origin` the floating origin and `eye` the camera in scene space.
   */
  update(riderS: number, riderL: number, x: number, z: number, origin: THREE.Vector3, eye: THREE.Vector3): void {
    const { cell } = this.terrain.grid;
    const ci = Math.floor(riderS / cell), cj = Math.floor(riderL / cell);
    const stale = Number.isNaN(this.builtI) || Math.abs(ci - this.builtI) > 1 || Math.abs(cj - this.builtJ) > 1 ||
      !origin.equals(this.builtOrigin); // (a tile under the patch is never rewritten while it is in range)
    if (stale) {
      this.mesh.visible = this.build(ci, cj);
      this.builtI = this.mesh.visible ? ci : NaN;
      this.builtJ = cj;
      this.builtOrigin.copy(origin);
    }
    // A camera well outside the patch could see it through a ridge in front (the stencil mark has
    // no depth), so a far drone or crash camera falls back to the shaded, flat track.
    const far = Math.hypot(eye.x - x, eye.z - z) > this.reach;
    const on = !Number.isNaN(this.builtI) && !far && !this.hidden;
    this.mesh.visible = on;
    this.trail.uniforms.uTrailPatch.value.set(x, z, on ? this.reach - 2.5 : 0, on ? this.reach - 0.5 : 0);
  }

  /** Fill the table with the corners of the terrain cells around cell (ci, cj). False when a tile under it is not built yet. */
  private build(ci: number, cj: number): boolean {
    const { ns, nl } = this.terrain.grid;
    const { cells, data, src } = this;
    const i0 = ci - cells / 2, j0 = cj - cells / 2;
    if (i0 < 0) return false;
    let tile: THREE.Mesh | null = null, ti = NaN, tj = NaN;
    for (let a = 0; a <= cells; a++) {
      // The far edge is the last row (column) of the tile the cells before it lie on.
      const gi = i0 + Math.min(a, cells - 1), index = Math.floor(gi / (ns - 1));
      const row = i0 + a - index * (ns - 1);
      for (let b = 0; b <= cells; b++) {
        const gj = j0 + Math.min(b, cells - 1), li = Math.floor(gj / (nl - 1));
        if (index !== ti || li !== tj) {
          tile = this.terrain.tileMesh(index, li);
          if (!tile) return false;
          ti = index; tj = li;
          for (let q = 0; q < FIELDS.length; q++) src[q] = tile.geometry.getAttribute(FIELDS[q]![0]).array as Float32Array;
        }
        const v = row * nl + j0 + b - li * (nl - 1), to = (a * (cells + 1) + b) * STRIDE;
        for (let q = 0; q < FIELDS.length; q++) {
          const size = FIELDS[q]![1], at = to + FIELDS[q]![2], from = src[q]!;
          for (let c = 0; c < size; c++) data[at + c] = from[v * size + c]!;
        }
        const off = tile!.position;
        data[to] = data[to]! + off.x; data[to + 1] = data[to + 1]! + off.y; data[to + 2] = data[to + 2]! + off.z;
      }
    }
    this.table.needsUpdate = true;
    this.cut(i0, j0);
    return true;
  }

  /** Leaves out the kickers that stand under the patch, by the very cells the terrain lays finer (KickerPatcher.collect). */
  private cut(i0: number, j0: number): void {
    const fp = this.features;
    if (!fp) return;
    const { cell } = this.terrain.grid, size = this.cells * cell, s0 = i0 * cell, l0 = j0 * cell;
    let n = 0;
    for (let k = Math.floor(s0 / fp.sectionLength) - 1; k <= Math.floor((s0 + size) / fp.sectionLength); k++) {
      for (let b = fp.bandOf(l0) - 1; b <= fp.bandOf(l0 + size) + 1; b++) {
        for (const f of fp.kickers(k, b)) {
          if (f.runIn === undefined || n === HOLES) continue;
          const lip = f.s + f.inRun, hw = wedgeHalf(f);
          const a = Math.floor((f.s + f.runIn - cell) / cell) * cell, z = (Math.floor((lip + 0.8 + cell) / cell) + 1) * cell;
          const l = Math.floor((f.lateral - hw - cell) / cell) * cell, r = (Math.floor((f.lateral + hw + cell) / cell) + 1) * cell;
          if (z > s0 && a < s0 + size && r > l0 && l < l0 + size) this.holes[n++]!.set(a, z, l, r);
        }
      }
    }
    while (n < HOLES) this.holes[n++]!.set(0, -1, 0, -1);
  }
}
