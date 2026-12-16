import * as THREE from 'three';
import { createSnowMaterial } from './SnowMaterial';
import type { TerrainRenderer } from './TerrainRenderer';
import type { TrailMap } from './TrailMap';

const ATTRS = [
  ['position', 3], ['normal', 3], ['uv', 2], ['aPiste', 1], ['aRock', 1], ['aRelief', 2], ['color', 3],
] as const;

/**
 * One number over one terrain cell, along its two triangles (a, b, d) and (b, e, d). A function of
 * its own so the compiler has it fast after a few cells: inlined in build() the first patch of a
 * run took almost half a second.
 */
function fillCell(to: Float32Array, at: number, step: number, rowStep: number, sub: number, A: number, B: number, D: number, E: number): void {
  for (let vi = 0; vi <= sub; vi++) {
    const v = vi / sub;
    let o = at + vi * rowStep;
    let p = A + (D - A) * v, du = (B - A) / sub;
    const split = sub - vi;
    for (let vj = 0; vj <= split; vj++, o += step) to[o] = p + du * vj;
    p = E + (B - E) * (1 - v); du = (D - E) / sub;
    for (let vj = split + 1; vj <= sub; vj++, o += step) to[o] = p + du * (sub - vj);
  }
}

/**
 * Real depth for the board's track. The terrain mesh is far too coarse (2 m cells) to sink a
 * 30 cm trench into, and WebGL has no tessellation, so one dense grid rides along under the
 * rider: every terrain cell around them split `sub` times, each fine vertex laid exactly on the
 * terrain triangle beneath it with that triangle's interpolated normal, colour and snow
 * attributes. Undisturbed it is pixel-identical to the terrain; where the trail map is cut its
 * vertex shader pushes the snow down (see SnowMaterial `patch`).
 *
 * The patch draws first and marks its pixels in the stencil buffer; the terrain skips those, so
 * the old flat surface never covers the trench and the seam cannot crack. One draw call.
 * The vertices are fixed on the slope (the patch re-centres in whole terrain cells), so the
 * trench does not swim as the rider moves.
 */
export class PowderPatch {
  readonly mesh: THREE.Mesh;
  private readonly n: number;
  private readonly arrays: Float32Array[];
  private readonly attrs: THREE.BufferAttribute[];
  private readonly src: Float32Array[] = [];
  private builtI = NaN;
  private builtJ = NaN;
  private readonly builtOrigin = new THREE.Vector3(NaN, 0, 0);
  /** Distance from the rider the patch is guaranteed to reach, metres. */
  readonly reach: number;

  /**
   * @param cells terrain cells across the patch (even)
   * @param sub fine cells per terrain cell
   */
  constructor(private readonly terrain: TerrainRenderer, private readonly trail: TrailMap, seed: number, private readonly cells: number, private readonly sub: number) {
    const n = (this.n = cells * sub + 1);
    const g = new THREE.BufferGeometry();
    this.arrays = ATTRS.map(([, size]) => new Float32Array(n * n * size));
    this.attrs = ATTRS.map(([name, size], a) => {
      const attr = new THREE.BufferAttribute(this.arrays[a]!, size).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, attr);
      return attr;
    });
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
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = createSnowMaterial(seed, undefined, true);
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
    const on = !Number.isNaN(this.builtI) && !far;
    this.mesh.visible = on;
    this.trail.uniforms.uTrailPatch.value.set(x, z, on ? this.reach - 2.5 : 0, on ? this.reach - 0.5 : 0);
  }

  /** Lay the fine grid over the terrain cells around cell (ci, cj). False when a tile under it is not built yet. */
  private build(ci: number, cj: number): boolean {
    const { ns, nl } = this.terrain.grid;
    const { cells, sub, n, arrays, src } = this;
    const i0 = ci - cells / 2, j0 = cj - cells / 2;
    if (i0 < 0) return false;
    let tile: THREE.Mesh | null = null, ti = NaN, tj = NaN;
    for (let a = 0; a < cells; a++) {
      const gi = i0 + a;
      const index = Math.floor(gi / (ns - 1));
      const li0 = gi - index * (ns - 1);
      for (let b = 0; b < cells; b++) {
        const gj = j0 + b;
        const li = Math.floor(gj / (nl - 1));
        if (index !== ti || li !== tj) {
          tile = this.terrain.tileMesh(index, li);
          if (!tile) return false;
          ti = index; tj = li;
          for (let q = 0; q < ATTRS.length; q++) src[q] = tile.geometry.getAttribute(ATTRS[q]![0]).array as Float32Array;
        }
        const lj0 = gj - li * (nl - 1);
        const va = li0 * nl + lj0, vb = va + 1, vd = va + nl, ve = vd + 1;
        const off = tile!.position;
        for (let q = 0; q < ATTRS.length; q++) {
          const size = ATTRS[q]![1], from = src[q]!, to = arrays[q]!;
          const at = (a * sub * n + b * sub) * size;
          for (let c = 0; c < size; c++) {
            const add = q === 0 ? (c === 0 ? off.x : c === 1 ? off.y : off.z) : 0;
            fillCell(to, at + c, size, n * size, sub, add + from[va * size + c]!, add + from[vb * size + c]!, add + from[vd * size + c]!, add + from[ve * size + c]!);
          }
        }
      }
    }
    for (const attr of this.attrs) attr.needsUpdate = true;
    return true;
  }
}
