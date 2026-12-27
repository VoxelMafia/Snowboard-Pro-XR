import * as THREE from 'three';
import { createSnowMaterial, PATCH_CUTS } from './SnowMaterial';
import { coarsen } from '../heli/HighView';
import { wedgeHalf } from '../terrain/BackcountryKickers';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { KickerPart, TerrainRenderer } from './TerrainRenderer';
import type { TrailMap } from './TrailMap';

/** Where each terrain attribute goes in the table: four texels of four numbers per terrain vertex (see patchVertexGlsl). */
const FIELDS = [
  ['position', 3, 0], ['aPiste', 1, 3], ['normal', 3, 4], ['aRock', 1, 7], ['color', 3, 8], ['uv', 2, 12], ['aRelief', 2, 14],
] as const;
const STRIDE = 16;
/** Kickers left out of the patch at a time: more never stand under it. */
const HOLES = PATCH_CUTS;
/** Tiles under the patch whose kickers are laid into the depth buffer before it. */
const SOLIDS = 4;
/** How far past the cell's corners its fine snow can reach, m: the trench sunk into it, and where a headset's two eyes stand apart from the one camera asked about. */
const CELL_SLACK = 1.2;
/** The four ways the triangles are listed in for `look`: along the fall line, across it, and along both diagonals (in fine cells; the last from n - 1 so that none is below 0). */
const ALONG = [(i: number, _j: number) => i, (_i: number, j: number) => j, (i: number, j: number) => i + j, (i: number, j: number, n: number) => i - j + n - 1] as const;
/**
 * From points of a grid of n x n to vertices of the terrain cells they lie in, `sub` fine cells across each: a cell has
 * all its corners to itself, so the shader can leave out a whole one (patchVertex counts the same way). In place.
 */
export function ownCells(index: Uint16Array | Uint32Array, n: number, cells: number, sub: number): void {
  const row = sub + 1;
  for (let t = 0; t < index.length; t += 3) {
    let i = Infinity, j = Infinity;
    for (let c = 0; c < 3; c++) { const a = index[t + c]!; i = Math.min(i, Math.floor(a / n)); j = Math.min(j, a % n); }
    const ci = Math.floor(i / sub), cj = Math.floor(j / sub);
    for (let c = 0; c < 3; c++) { const a = index[t + c]!; index[t + c] = (ci * cells + cj) * row * row + (Math.floor(a / n) - ci * sub) * row + (a % n) - cj * sub; }
  }
}

const seen = new THREE.Matrix4(), sides = new Float64Array(16), bounds = new Float64Array(8), part = { start: 0, count: 0 };

/** The triangles of a patch `n` points across, listed four times: `index` (each list `count` long), and what `stretch` needs to find its way in them. */
export interface ViewLists { index: Uint16Array | Uint32Array; count: number; n: number; from: Uint32Array; back: number[] }

/**
 * `src`'s first `count` indices (triangles over a grid of n x n points) four times over, each time in the order of the
 * triangles' furthest point along one of ALONG's directions. `from[list * (2n + 1) + at]`: where in that list the
 * triangles begin whose furthest point lies at `at` or beyond; `back[list]`: how far a triangle reaches back from it.
 */
export function listByDirections(src: ArrayLike<number>, count: number, n: number): ViewLists {
  const tris = count / 3, far = new Int32Array(tris), order = new Uint32Array(tris), span = 2 * n + 1;
  const index = n * n < 65536 ? new Uint16Array(4 * count) : new Uint32Array(4 * count), from = new Uint32Array(4 * span), back = [0, 0, 0, 0];
  for (let q = 0; q < 4; q++) {
    const along = ALONG[q]!;
    for (let t = 0; t < tris; t++) {
      let most = -Infinity, least = Infinity;
      for (let c = 0; c < 3; c++) { const a = src[t * 3 + c]!, at = along(Math.floor(a / n), a % n, n); most = Math.max(most, at); least = Math.min(least, at); }
      far[t] = most; order[t] = t;
      back[q] = Math.max(back[q]!, most - least);
    }
    order.sort((a, b) => far[a]! - far[b]! || a - b);
    let at = 0;
    for (let o = 0; o < tris; o++) {
      const t = order[o]!;
      for (; at <= far[t]!; at++) from[q * span + at] = o * 3;
      for (let c = 0; c < 3; c++) index[q * count + o * 3 + c] = src[t * 3 + c]!;
    }
    for (; at < span; at++) from[q * span + at] = count;
  }
  return { index, count, n, from, back };
}

/**
 * The shortest stretch of one of the lists that holds every triangle touching the band `within` gives for it: lowest
 * and highest point along each of the four directions, in fine cells (the fourth without its n - 1). Into `out`, as
 * the place in `index` and the number of indices.
 */
export function stretch(lists: ViewLists, within: ArrayLike<number>, out: { start: number; count: number }): void {
  const { count, n, from, back } = lists, span = 2 * n + 1;
  out.start = 0; out.count = count;
  for (let q = 0; q < 4; q++) {
    const shift = q === 3 ? n - 1 : 0, lo = within[q * 2]! + shift, hi = within[q * 2 + 1]! + shift;
    const first = from[q * span + Math.max(0, lo)]!, end = from[q * span + Math.min(span - 1, hi + back[q]! + 1)]!;
    if (end - first < out.count) { out.start = q * count + first; out.count = end - first; }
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
 * Before the patch they go into the depth buffer, nothing seen of them (`solid`): else the snow behind a kicker would mark
 * its pixels as the patch's, and the terrain leave the kicker out there.
 *
 * On the headset (`fine` given) only the part in the picture is drawn, still in one draw call and
 * with nothing sent: the triangles are listed four times, each time in the order of a direction
 * across the patch, and `look` draws the stretch of one list that holds every cell in the picture.
 * Looking ahead from over the board that is about half of them.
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
  /** What the patch leaves out, in terrain cells: first row and the one after the last, the same for the columns. */
  private readonly holes = Array.from({ length: HOLES }, () => new THREE.Vector4());
  /** The kickers of the tiles under the patch, for the depth alone: the tiles' own points and triangles. */
  private readonly solid: THREE.Mesh[] = [];
  private readonly builtOrigin = new THREE.Vector3(NaN, 0, 0);
  /** Headset: the triangles listed four ways, for `look`. */
  private readonly lists: ViewLists | null = null;
  /** The terrain cells under the patch as balls: middle and radius, four numbers each. */
  private readonly balls: Float32Array;
  /** Distance from the rider the patch is guaranteed to reach, metres. */
  readonly reach: number;

  /**
   * @param cells terrain cells across the patch (even)
   * @param sub fine cells per terrain cell
   * @param fine metres round its middle in which all of them are drawn; further out, where no track is deep, every other one
   */
  constructor(private readonly terrain: TerrainRenderer, private readonly trail: TrailMap, seed: number, private readonly cells: number, private readonly sub: number, fine = Infinity, private readonly features: FeaturePlacer | null = null) {
    const n = cells * sub + 1;
    const g = new THREE.BufferGeometry();
    // Not used (the shader makes its own), but there, and for every vertex: without a normal three would shade every triangle
    // flat, without a position it makes the terrain's shader a second time, seconds in the driver on a first visit; and the
    // shader is the terrain's, which reads both, so a browser may refuse to draw where one is too short.
    // Normalized: whole numbers read as they are go to Direct3D as integers, for which the driver makes the terrain's shader
    // once more, at the first draw and on every visit.
    const none = new THREE.BufferAttribute(new Int8Array((cells * (sub + 1)) ** 2 * 4), 4, true);
    g.setAttribute('position', none); g.setAttribute('normal', none);
    g.boundingSphere = new THREE.Sphere(); // (three would look for it in a hundred thousand points at the first draw)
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
    this.balls = new Float32Array(cells * cells * 4);
    if (fine < Infinity) {
      const out = new Uint32Array(idx.length), step = terrain.grid.cell / sub, mid = n / 2 - 1.5;
      k = coarsen(idx, k, n, n, out, 2, (i, j) => Math.hypot(i - mid, j - mid) * step < fine);
      this.lists = listByDirections(out, k, n);
      ownCells(this.lists.index, n, cells, sub);
      g.setIndex(new THREE.BufferAttribute(this.lists.index, 1));
      g.setDrawRange(0, k);
    } else { ownCells(idx, n, cells, sub); g.setIndex(new THREE.BufferAttribute(idx, 1)); }
    const mat = createSnowMaterial(seed, undefined, { table: this.table, cells, sub, step: terrain.grid.cell / sub, cuts: this.holes });
    mat.stencilWrite = true;
    mat.stencilRef = 1;
    mat.stencilFunc = THREE.AlwaysStencilFunc;
    mat.stencilZPass = THREE.ReplaceStencilOp;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10; // before the terrain, which then skips the marked pixels
    this.mesh.visible = false;
    // (a hair behind the drawn kicker, whose own pixels must still pass)
    const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4, fog: false });
    if (features) for (let q = 0; q < SOLIDS; q++) {
      const solid = new THREE.Mesh(new THREE.BufferGeometry(), unseen);
      solid.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
      solid.frustumCulled = false;
      solid.renderOrder = -11;
      solid.visible = false;
      this.mesh.add(solid);
      this.solid.push(solid);
    }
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

  /**
   * Headset only: the camera's world matrix and projection as the picture will be taken (in a session the one that
   * takes in both eyes). Draws the shortest stretch of a list that holds every terrain cell in the picture. Every
   * frame, after `update`.
   */
  look(world: THREE.Matrix4, projection: THREE.Matrix4): void {
    const { lists, cells, balls } = this;
    if (!lists || !this.mesh.visible) return;
    // The picture's four sides as planes, facing in (near and far are left out: the patch is 16 m across).
    const e = seen.copy(world).invert().premultiply(projection).elements;
    for (let q = 0; q < 4; q++) {
      const sign = q & 1 ? -1 : 1, row = q >> 1;
      const x = e[3]! + sign * e[row]!, y = e[7]! + sign * e[4 + row]!, z = e[11]! + sign * e[8 + row]!, w = e[15]! + sign * e[12 + row]!, len = Math.hypot(x, y, z) || 1;
      sides[q * 4] = x / len; sides[q * 4 + 1] = y / len; sides[q * 4 + 2] = z / len; sides[q * 4 + 3] = w / len;
    }
    // How far the cells in the picture reach along each of the four directions, in cells.
    for (let q = 0; q < 8; q += 2) { bounds[q] = Infinity; bounds[q + 1] = -Infinity; }
    for (let a = 0; a < cells; a++) for (let b = 0; b < cells; b++) {
      const o = (a * cells + b) * 4, x = balls[o]!, y = balls[o + 1]!, z = balls[o + 2]!, r = balls[o + 3]!;
      let inside = true;
      for (let q = 0; q < 16 && inside; q += 4) inside = sides[q]! * x + sides[q + 1]! * y + sides[q + 2]! * z + sides[q + 3]! >= -r;
      if (!inside) continue;
      bounds[0] = Math.min(bounds[0]!, a); bounds[1] = Math.max(bounds[1]!, a + 1);
      bounds[2] = Math.min(bounds[2]!, b); bounds[3] = Math.max(bounds[3]!, b + 1);
      bounds[4] = Math.min(bounds[4]!, a + b); bounds[5] = Math.max(bounds[5]!, a + b + 2);
      bounds[6] = Math.min(bounds[6]!, a - b - 1); bounds[7] = Math.max(bounds[7]!, a + 1 - b);
    }
    const g = this.mesh.geometry;
    if (bounds[1]! < 0) { g.setDrawRange(0, 0); return; } // (none of it in the picture)
    for (let q = 0; q < 8; q++) bounds[q] = bounds[q]! * this.sub;
    stretch(lists, bounds, part);
    g.setDrawRange(part.start, part.count);
  }

  /** Fill the table with the corners of the terrain cells around cell (ci, cj). False when a tile under it is not built yet. */
  private build(ci: number, cj: number): boolean {
    const { ns, nl } = this.terrain.grid;
    const { cells, data, src } = this;
    const i0 = ci - cells / 2, j0 = cj - cells / 2;
    if (i0 < 0) return false;
    let tile: THREE.Mesh | null = null, ti = NaN, tj = NaN;
    for (const m of this.solid) m.visible = false;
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
          this.lay(tile);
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
    // Each cell as a ball round its four corners.
    const { balls } = this, row = (cells + 1) * STRIDE;
    for (let a = 0; a < cells; a++) for (let b = 0; b < cells; b++) {
      const at = (a * (cells + 1) + b) * STRIDE, o = (a * cells + b) * 4;
      let x = 0, y = 0, z = 0, r = 0;
      for (let q = 0; q < 4; q++) { const c = at + (q & 1) * STRIDE + (q >> 1) * row; x += data[c]! / 4; y += data[c + 1]! / 4; z += data[c + 2]! / 4; }
      for (let q = 0; q < 4; q++) { const c = at + (q & 1) * STRIDE + (q >> 1) * row; r = Math.max(r, Math.sqrt((data[c]! - x) ** 2 + (data[c + 1]! - y) ** 2 + (data[c + 2]! - z) ** 2)); }
      balls[o] = x; balls[o + 1] = y; balls[o + 2] = z; balls[o + 3] = r + CELL_SLACK;
    }
    return true;
  }

  /** Lays a tile's kickers into the depth buffer, if it has any. */
  private lay(tile: THREE.Mesh): void {
    const part = tile.userData.kickers as KickerPart | null | undefined, from = tile.geometry.getAttribute('position');
    if (!part) return;
    let free: THREE.Mesh | null = null;
    for (const m of this.solid) {
      if (m.visible && m.geometry.getAttribute('position') === from) return;
      if (!m.visible) free ??= m;
    }
    if (!free) return;
    free.geometry.setAttribute('position', from);
    if (free.geometry.index !== part.index) free.geometry.setIndex(part.index);
    free.geometry.setDrawRange(part.start, part.count);
    free.position.copy(tile.position);
    free.updateMatrix();
    free.visible = true;
  }

  /** Leaves out the kickers that stand under the patch, by the very cells the terrain lays finer (KickerPatcher.collect). */
  private cut(i0: number, j0: number): void {
    const fp = this.features;
    if (!fp) return;
    const { cell } = this.terrain.grid, { cells } = this, s0 = i0 * cell, l0 = j0 * cell, size = cells * cell;
    let n = 0;
    for (let k = Math.floor(s0 / fp.sectionLength) - 1; k <= Math.floor((s0 + size) / fp.sectionLength); k++) {
      for (let b = fp.bandOf(l0) - 1; b <= fp.bandOf(l0 + size) + 1; b++) {
        for (const f of fp.kickers(k, b)) {
          if (f.runIn === undefined || n === HOLES) continue;
          const lip = f.s + f.inRun, hw = wedgeHalf(f);
          const a = Math.floor((f.s + f.runIn - cell) / cell) - i0, z = Math.floor((lip + 0.8 + cell) / cell) + 1 - i0;
          const l = Math.floor((f.lateral - hw - cell) / cell) - j0, r = Math.floor((f.lateral + hw + cell) / cell) + 1 - j0;
          if (z > 0 && a < cells && r > 0 && l < cells) this.holes[n++]!.set(a, z, l, r);
        }
      }
    }
    while (n < HOLES) this.holes[n++]!.set(0, 0, 0, 0);
  }
}
