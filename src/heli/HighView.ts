import * as THREE from 'three';

/** The near ring's tiles as TerrainRenderer lays them: the quads of a grid of ns x nl points first in the index (without those a tunnel or a kicker lays itself), then all else. */
export interface Tiles { group: THREE.Object3D; grid: { ns: number; nl: number } }

/** Metres from a tile's edge (about) at which it changes, in the air near the snow and from high up, riding, and how much nearer it changes back. */
const FROM = 50, HIGH = 5, RIDING = 45, BACK = 12;

/** A tile drawn coarse: its own index and how much of it was drawn, to be put back. */
interface Coarse { index: THREE.BufferAttribute; own: THREE.BufferAttribute; version: number; drawn: number; count: number }

/**
 * The fine snow is half of all the headset draws, and from the air there are half as many tiles again
 * of it in the picture: too many for it. The ones further off are drawn with every other point of their
 * grid: a quarter of the triangles, the same light on them (the points keep their normals), and the
 * outline point for point as it was, round a tunnel or a kicker too, so that no gap opens.
 */
export class HighView {
  /** By tile, made when first needed. Tiles without anything in them share an index, and so its coarse one. */
  private readonly coarse = new Map<THREE.BufferGeometry, Coarse>();
  private readonly plain = new Map<THREE.BufferAttribute, THREE.BufferAttribute>();
  private plainCount = 0;
  private readonly at = new THREE.Vector3();
  private readonly end = new THREE.Vector3();

  constructor(private readonly tiles: Tiles) {}

  /** Once a frame. `clear`: height over the snow. `eye`: render space. Tiles return to fine as the rider nears them, not all at once in view. */
  update(aloft: boolean, clear: number, eye: THREE.Vector3): void {
    const from = aloft ? Math.max(HIGH, FROM - clear * 1.5) : RIDING;
    const list = this.tiles.group.children;
    // (one a frame: it takes a moment)
    let made = false;
    for (let i = 0; i < list.length; i++) {
      const mesh = list[i] as THREE.Mesh, g = mesh.geometry;
      if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh || !mesh.visible || !g.index || !g.boundingSphere) continue;
      const c = this.coarse.get(g), is = c !== undefined && g.index === c.index;
      const off = aloft ? this.at.copy(g.boundingSphere.center).add(mesh.position).distanceTo(eye) - g.boundingSphere.radius : this.across(mesh, eye);
      if (is && off < from - BACK) {
        g.setIndex(c.own);
        g.setDrawRange(0, c.drawn);
      } else if (!is && !made && off > from) {
        const now = this.make(g, c);
        made = true;
        g.setIndex(now.index);
        g.setDrawRange(0, now.count);
      }
    }
  }

  /** How far the eye is from the tile, a strip across the hill far wider than it is deep: from the line along its middle, less half its depth. */
  private across(tile: THREE.Mesh, eye: THREE.Vector3): number {
    const p = tile.geometry.getAttribute('position'), { ns, nl } = this.tiles.grid, row = (ns >> 1) * nl, col = nl >> 1;
    const half = this.at.fromBufferAttribute(p, col).distanceTo(this.end.fromBufferAttribute(p, (ns - 1) * nl + col)) / 2;
    const a = this.at.fromBufferAttribute(p, row).add(tile.position), b = this.end.fromBufferAttribute(p, row + nl - 1).add(tile.position).sub(a);
    const t = Math.min(1, Math.max(0, ((eye.x - a.x) * b.x + (eye.y - a.y) * b.y + (eye.z - a.z) * b.z) / b.lengthSq()));
    return a.addScaledVector(b, t).distanceTo(eye) - half;
  }

  private make(g: THREE.BufferGeometry, was: Coarse | undefined): Coarse {
    const own = g.index!, drawn = g.drawRange.count, src = own.array as Uint32Array, { ns, nl } = this.tiles.grid;
    if (was && was.own === own && was.version === own.version && was.drawn === drawn) return was;
    let index: THREE.BufferAttribute, count: number;
    if (own.version === 0) {
      // Never written since it was made: the one all plain tiles share. They differ only in how much rock at its end is drawn.
      index = this.plain.get(own) ?? new THREE.BufferAttribute(new Uint32Array(own.count), 1);
      if (!this.plain.has(own)) { this.plain.set(own, index); this.plainCount = coarsen(src, own.count, ns, nl, index.array as Uint32Array); }
      count = this.plainCount - own.count + drawn;
    } else {
      index = was && was.own === own ? was.index : new THREE.BufferAttribute(new Uint32Array(own.count), 1);
      count = coarsen(src, drawn, ns, nl, index.array as Uint32Array);
      index.clearUpdateRanges(); index.addUpdateRange(0, count); index.needsUpdate = true;
    }
    const c = { index, own, version: own.version, drawn, count };
    this.coarse.set(g, c);
    return c;
  }
}

let has = new Uint8Array(0), big = new Uint8Array(0);

/**
 * `src` (its first `count`) with the grid quads at its beginning, of an ns x nl grid, drawn over every
 * other point, into `out`; along the outline, and wherever quads are missing, over every point.
 * What comes after the grid is copied. `fine`: grid cells to leave as they are. Returns the new count.
 */
export function coarsen(src: ArrayLike<number>, count: number, ns: number, nl: number, out: Uint32Array, fine?: (i: number, j: number) => boolean): number {
  const w = nl - 1, h = ns - 1, cw = Math.ceil(w / 2), ch = Math.ceil(h / 2);
  if (has.length < w * h) { has = new Uint8Array(w * h); big = new Uint8Array(cw * ch); }
  has.fill(0);
  let k = 0, n = 0;
  for (; k + 5 < count; k += 6) {
    const a = src[k]!, i = Math.floor(a / nl), j = a - i * nl;
    if (i >= h || j >= w || src[k + 1] !== a + 1 || src[k + 2] !== a + nl || src[k + 3] !== a + 1 || src[k + 4] !== a + nl + 1 || src[k + 5] !== a + nl) break;
    has[i * w + j] = 1;
  }
  // (a block of four with one cell to be left fine, or missing, stays as it is)
  const there = (i: number, j: number): boolean => i >= h || j >= w || (has[i * w + j] === 1 && !fine?.(i, j));
  for (let i = 0; i < ch; i++) for (let j = 0; j < cw; j++) big[i * cw + j] = there(2 * i, 2 * j) && there(2 * i + 1, 2 * j) && there(2 * i, 2 * j + 1) && there(2 * i + 1, 2 * j + 1) ? 1 : 0;
  const isBig = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < ch && j < cw && big[i * cw + j] === 1;
  for (let ci = 0; ci < ch; ci++) for (let cj = 0; cj < cw; cj++) {
    const i = 2 * ci, j = 2 * cj, i1 = Math.min(h, i + 2), j1 = Math.min(w, j + 2);
    if (!isBig(ci, cj)) {
      for (let y = i; y < i1; y++) for (let x = j; x < j1; x++) if (has[y * w + x]) {
        const a = y * nl + x;
        out[n++] = a; out[n++] = a + 1; out[n++] = a + nl;
        out[n++] = a + 1; out[n++] = a + nl + 1; out[n++] = a + nl;
      }
      continue;
    }
    const wide = j1 - j === 2, long = i1 - i === 2;
    // Once round the cell, with the points between its corners only where its neighbour has them too.
    let m = 0, mid = -1;
    ring[m++] = i * nl + j;
    if (wide && !isBig(ci - 1, cj)) ring[m++] = mid = i * nl + j + 1;
    ring[m++] = i * nl + j1;
    if (long && !isBig(ci, cj + 1)) ring[m++] = mid = (i + 1) * nl + j1;
    ring[m++] = i1 * nl + j1;
    if (wide && !isBig(ci + 1, cj)) ring[m++] = mid = i1 * nl + j + 1;
    ring[m++] = i1 * nl + j;
    if (long && !isBig(ci, cj - 1)) ring[m++] = mid = (i + 1) * nl + j;
    // Fanned out from the middle of the cell, or if it has none from the point on its outline.
    const hub = mid < 0 ? ring[0]! : wide && long ? (i + 1) * nl + j + 1 : mid;
    for (let r = 0; r < m; r++) {
      const a = ring[r]!, b = ring[(r + 1) % m]!;
      if (a !== hub && b !== hub) { out[n++] = hub; out[n++] = a; out[n++] = b; }
    }
  }
  for (; k < count; k++) out[n++] = src[k]!;
  return n;
}
const ring = new Int32Array(8);
