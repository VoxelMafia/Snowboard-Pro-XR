import * as THREE from 'three';

/** The near ring's tiles as TerrainRenderer lays them: a grid of ns x nl points, then up to cragCap points of rock. */
export interface Tiles { group: THREE.Object3D; grid: { ns: number; nl: number; cragCap?: number } }

/** Metres from a tile's edge (about) at which it changes, and how much nearer it changes back. */
const FROM = 50, BACK = 12;

/**
 * Seen from the air there are half as many tiles again of the fine snow in the picture as from the ground,
 * too many for the headset. The ones further off are drawn with every other point of their grid: a
 * quarter of the triangles, the same light on them (the points keep their normals), and the outline
 * point for point as it was, so that no gap opens to a neighbour.
 */
export class HighView {
  private readonly fine: number;
  private readonly coarse: number;
  private readonly index: THREE.BufferAttribute;
  private readonly at = new THREE.Vector3();
  private some = false;

  constructor(private readonly tiles: Tiles) {
    const { ns, nl, cragCap = 0 } = tiles.grid, idx = coarseGrid(ns, nl);
    this.fine = (ns - 1) * (nl - 1) * 6;
    this.coarse = idx.length;
    const all = new Uint32Array(idx.length + cragCap);
    all.set(idx);
    for (let c = 0; c < cragCap; c++) all[idx.length + c] = ns * nl + c;
    this.index = new THREE.BufferAttribute(all, 1);
    this.length = this.fine + cragCap;
  }
  /** Of the index the plain tiles share; one with a tunnel or a kicker in it has its own, and stays as it is. */
  private readonly length: number;
  private shared: THREE.BufferAttribute | null = null;

  /** Once a frame. `eye`: render space. Back on the snow the tiles return to fine as the rider nears them, not all at once in view. */
  update(aloft: boolean, eye: THREE.Vector3): void {
    if (!aloft && !this.some) return;
    this.some = false;
    const list = this.tiles.group.children;
    for (let i = 0; i < list.length; i++) {
      const mesh = list[i] as THREE.Mesh, g = mesh.geometry;
      if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh || !g.index || !g.boundingSphere) continue;
      const is = g.index === this.index;
      if (!is && g.index.count !== this.length) continue;
      if (!is) this.shared = g.index;
      const off = this.at.copy(g.boundingSphere.center).add(mesh.position).distanceTo(eye) - g.boundingSphere.radius;
      if (is && off < FROM - BACK) {
        g.setIndex(this.shared);
        g.setDrawRange(0, g.drawRange.count - this.coarse + this.fine);
      } else if (!is && aloft && off > FROM) {
        g.setIndex(this.index);
        g.setDrawRange(0, g.drawRange.count - this.fine + this.coarse);
        this.some = true;
      } else if (is) this.some = true;
    }
  }
}

/** Triangles over every other point of an ns x nl grid, and over every point along its outline. */
export function coarseGrid(ns: number, nl: number): number[] {
  const out: number[] = [], ring: number[] = [];
  for (let i = 0; i < ns - 1; i += 2) for (let j = 0; j < nl - 1; j += 2) {
    const i1 = Math.min(ns - 1, i + 2), j1 = Math.min(nl - 1, j + 2), wide = j1 - j === 2, long = i1 - i === 2;
    // Once round the cell, with the points between its corners only where it lies on the outline.
    ring.length = 0;
    let mid = -1;
    const between = (a: number, b: number): void => { mid = a * nl + b; ring.push(mid); };
    ring.push(i * nl + j);
    if (wide && i === 0) between(i, j + 1);
    ring.push(i * nl + j1);
    if (long && j1 === nl - 1) between(i + 1, j1);
    ring.push(i1 * nl + j1);
    if (wide && i1 === ns - 1) between(i1, j + 1);
    ring.push(i1 * nl + j);
    if (long && j === 0) between(i + 1, j);
    // Fanned out from the middle of the cell, or if it has none from the point on its outline.
    const hub = mid < 0 ? ring[0]! : wide && long ? (i + 1) * nl + j + 1 : mid;
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k]!, b = ring[(k + 1) % ring.length]!;
      if (a !== hub && b !== hub) out.push(hub, a, b);
    }
  }
  return out;
}
