import * as THREE from 'three';

/** The near ring's tiles as TerrainRenderer lays them: the quads of a grid of ns x nl points first in the index (without those a tunnel or a kicker lays itself), then all else. */
export interface Tiles { group: THREE.Object3D; grid: { ns: number; nl: number } }

/** Metres from a tile's edge (about) at which it changes, in the air near the snow and from high up, riding, and how much nearer it changes back. */
const FROM = 50, HIGH = 5, RIDING = 45, BACK = 12;
/** In the air: metres from a tile's edge at which every fourth point is enough: as fine as the far ring's. (Nearer than that the bumps and wind lips one looks for from the air would blur.) */
const FAR = 160;

/** A tile drawn coarse: its own index and how much of that was drawn, to be put back; and the coarse ones, every other and every fourth point, each made when first needed. */
interface Coarse { own: THREE.BufferAttribute; version: number; drawn: number; index: (THREE.BufferAttribute | null)[]; count: number[] }

/**
 * The fine snow is half of all the headset draws, and from the air there are half as many tiles again
 * of it in the picture: too many for it. The ones further off are drawn with every other point of their
 * grid, or every fourth: a quarter of the triangles, or a tenth, the same light on them (the points
 * keep their normals), and the outline point for point as it was, round a tunnel or a kicker too, so
 * that no gap opens. (Kickers themselves stay as they are: with fewer points they look torn.)
 */
export class HighView {
  private readonly coarse = new Map<THREE.BufferGeometry, Coarse>();
  /** Tiles without anything in them share an index, and so its coarse ones. */
  private readonly plain = new Map<THREE.BufferAttribute, Coarse>();
  private readonly at = new THREE.Vector3();
  private readonly end = new THREE.Vector3();

  constructor(private readonly tiles: Tiles) {}

  /** Once a frame. `clear`: height over the snow. `eye`: render space. Tiles return to fine as the rider nears them, not all at once in view. */
  update(aloft: boolean, clear: number, eye: THREE.Vector3): void {
    const from = aloft ? Math.max(HIGH, FROM - clear * 1.5) : RIDING, far = aloft ? FAR : Infinity;
    const list = this.tiles.group.children;
    // (one a frame: it takes a moment)
    let made = false;
    for (let i = 0; i < list.length; i++) {
      const mesh = list[i] as THREE.Mesh, g = mesh.geometry;
      if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh || !mesh.visible || !g.index || !g.boundingSphere) continue;
      const c = this.coarse.get(g), is = c === undefined ? 0 : g.index === c.index[0] ? 1 : g.index === c.index[1] ? 2 : 0;
      const off = aloft ? this.at.copy(g.boundingSphere.center).add(mesh.position).distanceTo(eye) - g.boundingSphere.radius : this.across(mesh, eye);
      const to = off > far - (is === 2 ? BACK : 0) ? 2 : off > from - (is > 0 ? BACK : 0) ? 1 : 0;
      if (to < is && to === 0) {
        g.setIndex(c!.own);
        g.setDrawRange(0, c!.drawn);
      } else if (to !== is && !made) {
        this.make(g, to, is > 0 ? c! : null);
        made = true;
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

  /** Draw tile `g` with every other point (1) or every fourth (2). `now`: what it is drawn from already, if it is coarse. */
  private make(g: THREE.BufferGeometry, level: number, now: Coarse | null): void {
    const own = now ? now.own : g.index!, drawn = now ? now.drawn : g.drawRange.count, k = level - 1;
    let c = this.coarse.get(g);
    if (!c || c.own !== own) this.coarse.set(g, (c = { own, version: -1, drawn, index: [null, null], count: [0, 0] }));
    if (own.version === 0) {
      // Never written since it was made: the one all plain tiles share. They differ only in how much rock at its end is drawn.
      let p = this.plain.get(own);
      if (!p) this.plain.set(own, (p = { own, version: 0, drawn: own.count, index: [null, null], count: [0, 0] }));
      if (!p.index[k]) this.thin(p, k);
      c.index[k] = p.index[k]!; c.count[k] = p.count[k]! - own.count + drawn;
      c.version = 0; c.drawn = drawn;
    } else {
      if (c.version !== own.version || c.drawn !== drawn) { c.version = own.version; c.drawn = drawn; c.count[0] = c.count[1] = 0; }
      if (c.count[k] === 0) this.thin(c, k);
    }
    g.setIndex(c.index[k]!);
    g.setDrawRange(0, c.count[k]!);
  }

  private thin(c: Coarse, k: number): void {
    const { ns, nl } = this.tiles.grid, to = (c.index[k] ??= new THREE.BufferAttribute(new Uint32Array(c.own.count), 1));
    c.count[k] = coarsen(c.own.array, c.drawn, ns, nl, to.array as Uint32Array, 2 << k);
    to.clearUpdateRanges(); to.addUpdateRange(0, c.count[k]!); to.needsUpdate = true;
  }
}

let size = new Uint8Array(0), rest = new Uint32Array(0), ring = new Int32Array(0);

/**
 * `src` (its first `count`) with the quads of an ns x nl grid drawn over every `step`-th point (2, 4),
 * into `out`; along the outline over every point, and wherever quads are missing over as many as it
 * takes. Whatever else is in it comes after them as it was. `fine`: quads to leave as they are. Returns
 * the new count.
 */
export function coarsen(src: ArrayLike<number>, count: number, ns: number, nl: number, out: Uint32Array, step = 2, fine?: (i: number, j: number) => boolean): number {
  const w = nl - 1, h = ns - 1;
  if (size.length < w * h) size = new Uint8Array(w * h);
  if (rest.length < count) rest = new Uint32Array(count);
  if (ring.length < step * 4) ring = new Int32Array(step * 4);
  size.fill(0, 0, w * h);
  let k = 0, n = 0, more = 0;
  // (a tunnel's patch lays the plain snow round it again, square by square as the grid does: those count as the grid's)
  while (k < count) {
    const a = src[k]!, i = Math.floor(a / nl), j = a - i * nl;
    if (k + 5 < count && i < h && j < w && src[k + 1] === a + 1 && src[k + 2] === a + nl && src[k + 3] === a + 1 && src[k + 4] === a + nl + 1 && src[k + 5] === a + nl && !size[i * w + j]) {
      size[i * w + j] = 1;
      k += 6;
    } else for (const end = k + 3; k < end; k++) rest[more++] = src[k]!;
  }
  // Four quads that are all there become one of twice the size, and four of those again.
  for (let b = 2; b <= step; b *= 2) for (let i = 0; i + b <= h; i += b) for (let j = 0; j + b <= w; j += b) {
    const c = b / 2, a = i * w + j;
    if (b === 2 && fine && (fine(i, j) || fine(i + 1, j) || fine(i, j + 1) || fine(i + 1, j + 1))) continue;
    if (size[a] === c && size[a + c] === c && size[a + c * w] === c && size[a + c * w + c] === c) for (let y = 0; y < b; y++) size.fill(b, a + y * w, a + y * w + b);
  }
  /** Has the quad at (i, j) a corner every so many points along its sides? Outside the grid and in its gaps: at every point. */
  const sizeAt = (i: number, j: number): number => (i < 0 || j < 0 || i >= h || j >= w ? 1 : size[i * w + j] || 1);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const b = size[i * w + j]!;
    if (b === 0 || i % b || j % b) continue;
    // Once round it, with the points between its corners where its neighbour there has them too.
    let m = 0;
    for (let t = 0; t < b; t++) if (t === 0 || t % sizeAt(i - 1, j + t) === 0) ring[m++] = i * nl + j + t;
    for (let t = 0; t < b; t++) if (t === 0 || t % sizeAt(i + t, j + b) === 0) ring[m++] = (i + t) * nl + j + b;
    for (let t = b; t > 0; t--) if (t === b || t % sizeAt(i + b, j + t) === 0) ring[m++] = (i + b) * nl + j + t;
    for (let t = b; t > 0; t--) if (t === b || t % sizeAt(i + t, j - 1) === 0) ring[m++] = (i + t) * nl + j;
    if (m === 4) {
      const a = ring[0]!, c = ring[1]!, d = ring[3]!;
      out[n++] = a; out[n++] = c; out[n++] = d; out[n++] = c; out[n++] = ring[2]!; out[n++] = d;
    } else {
      // Fanned out from the point in its middle.
      const hub = (i + b / 2) * nl + j + b / 2;
      for (let q = 0; q < m; q++) { out[n++] = hub; out[n++] = ring[q]!; out[n++] = ring[(q + 1) % m]!; }
    }
  }
  for (k = 0; k < more; k++) out[n++] = rest[k]!;
  return n;
}
