import * as THREE from 'three';
import { createSnowMaterial } from './SnowMaterial';
import { coarsen } from '../heli/HighView';
import type { TerrainRenderer } from './TerrainRenderer';
import type { TrailMap } from './TrailMap';

/** Where each terrain attribute goes in the table: four texels of four numbers per terrain vertex (see patchVertexGlsl). */
const FIELDS = [
  ['position', 3, 0], ['aPiste', 1, 3], ['normal', 3, 4], ['aRock', 1, 7], ['color', 3, 8], ['uv', 2, 12], ['aRelief', 2, 14],
] as const;
const STRIDE = 16;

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
 * `wide`: a second, coarser patch far round the first, so that old tracks ahead are real ruts too. It is laid by
 * depth, not by the stencil (only the first patch's pixels are skipped): the terrain sinks its own points out of
 * the picture under it, two cells in from the patch's edge and from any cell a tunnel's or a kicker's patch lays
 * (those keep their own shape). This patch draws only over the terrain's triangles that have such a point, so the two
 * never lie in the same place, and its ruts fade out over those two cells.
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
  private readonly builtOrigin = new THREE.Vector3(NaN, 0, 0);
  /** Distance from the rider the patch is guaranteed to reach, metres. */
  readonly reach: number;
  /** Wide: which of its cells a tunnel's or a kicker's patch lays, at which corners the terrain gives way, and where it lies for the terrain's shader. */
  private readonly cut: Uint8Array;
  private readonly own: Uint8Array;
  private readonly box = { value: new THREE.Vector4() };
  private readonly at = { value: new THREE.Vector2() };

  /**
   * @param cells terrain cells across the patch (even)
   * @param sub fine cells per terrain cell
   * @param fine metres round its middle in which all of them are drawn; further out, where no track is deep, every other one
   * @param wide the second patch round the first (see above)
   */
  constructor(private readonly terrain: TerrainRenderer, private readonly trail: TrailMap, seed: number, private readonly cells: number, sub: number, fine = Infinity, private readonly wide = false) {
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
    const mat = createSnowMaterial(seed, undefined, { table: this.table, cells, sub, step: terrain.grid.cell / sub, wide });
    mat.stencilWrite = true;
    mat.stencilRef = 1;
    mat.stencilFunc = wide ? THREE.NotEqualStencilFunc : THREE.AlwaysStencilFunc;
    if (wide) mat.stencilWriteMask = 0;
    else mat.stencilZPass = THREE.ReplaceStencilOp;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = wide ? -9 : -10; // before the terrain, which then skips the marked pixels
    this.mesh.visible = false;
    this.cut = new Uint8Array(wide ? cells * cells : 0);
    this.own = new Uint8Array(wide ? (cells + 1) * (cells + 1) : 0);
    const tm = terrain.material;
    if (wide) {
      // The terrain's own points under this patch go down out of the picture (see the class).
      const { ns, nl, cell } = terrain.grid, before = tm.onBeforeCompile.bind(tm), key = tm.customProgramCacheKey.bind(tm);
      tm.onBeforeCompile = (shader, renderer) => {
        before(shader, renderer);
        Object.assign(shader.uniforms, { uWideTable: { value: this.table }, uWideBox: this.box, uWideAt: this.at });
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform highp sampler2D uWideTable; uniform vec4 uWideBox; uniform vec2 uWideAt;')
          .replace('vSnowSL = uv * 4.0;', /* glsl */ `vSnowSL = uv * 4.0;
if (uWideBox.w > 0.5 && gl_VertexID < ${ns * nl}) {
  ivec2 wc = ivec2(round(vSnowSL.yx / ${cell.toFixed(4)})) - ivec2(uWideBox.xy); // (vSnowSL is (l, s))
  // (another face of the mountain has the same numbers somewhere else: only what lies here)
  if (wc.x >= 0 && wc.y >= 0 && wc.x <= ${cells} && wc.y <= ${cells} && mod(texelFetch(uWideTable, ivec2(wc.y * 4 + 2, wc.x), 0).w, 2.0) > 0.5
    && distance((modelMatrix * vec4(transformed, 1.0)).xz, uWideAt) < ${(cells * cell).toFixed(1)}) transformed.y -= 60.0;
}`);
      };
      tm.customProgramCacheKey = () => `${key()}-wide${cells}`;
      this.reach = (cells / 2 - 1) * terrain.grid.cell;
      return;
    }
    // The terrain draws everywhere the patch did not.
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
    if (this.wide) {
      // (laid by depth: any camera may look at it. With it on, the first patch's ruts run on into this one's.)
      const on = !Number.isNaN(this.builtI) && !this.hidden;
      this.mesh.visible = on;
      this.box.value.set(this.builtI - this.cells / 2, this.builtJ - this.cells / 2, 0, on ? 1 : 0);
      this.at.value.set(x, z);
      if (on) this.trail.uniforms.uTrailPatch.value.set(x, z, this.reach - 2.5, this.reach - 0.5);
      return;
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
        if (this.wide && a < cells && b < cells) {
          const boxes = tile!.userData.cut as Float32Array | undefined, col = j0 + b - li * (nl - 1);
          let hit = 0;
          if (boxes) for (let q = 0; q < 16 && !hit; q += 4) if (boxes[q]! >= 0 && row >= boxes[q]! && row <= boxes[q + 1]! && col >= boxes[q + 2]! && col <= boxes[q + 3]!) hit = 1;
          this.cut[a * cells + b] = hit;
        }
      }
    }
    if (this.wide) {
      // In the one free number of each corner: 1 where the terrain gives way to this patch (every cell within two of the
      // corner is the plain grid's, and the patch's), plus 2 and 4 where the first and the second triangle of the cell
      // that begins at it have such a corner: those the terrain no longer lays, and this patch does.
      const { cut, own } = this, w = cells + 1;
      for (let a = 0; a <= cells; a++) for (let b = 0; b <= cells; b++) {
        let o = a >= 2 && b >= 2 && a <= cells - 2 && b <= cells - 2 ? 1 : 0;
        for (let p = a - 2; p <= a + 1 && o; p++) for (let q = b - 2; q <= b + 1 && o; q++) if (cut[p * cells + q]) o = 0;
        own[a * w + b] = o;
      }
      for (let a = 0; a <= cells; a++) for (let b = 0; b <= cells; b++) {
        const at = a * w + b, in2 = a < cells && b < cells, side = in2 ? own[at + 1]! | own[at + w]! : 0;
        data[at * STRIDE + 11] = own[at]! + (in2 && (own[at]! | side) ? 2 : 0) + (in2 && (own[at + w + 1]! | side) ? 4 : 0);
      }
    }
    this.table.needsUpdate = true;
    return true;
  }
}
