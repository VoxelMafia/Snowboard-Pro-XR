import * as THREE from 'three';

/** Metres past the edge of the picture before a tile is left out again: a head that sways there does not send indices every frame. */
const HOLD = 150;

const frustum = new THREE.Frustum(), seen = new THREE.Matrix4(), ball = new THREE.Sphere();

/**
 * The tiles of a bare ring as one mesh: one draw call for all of them, and still only the tiles in
 * the picture are drawn. Their points lie one tile behind the other in one buffer; what is written
 * again when the view turns or a tile gets fewer points is the list of indices, from the first tile
 * that changed on. (An LOD, because three tells those the camera of the picture before it draws them:
 * in a headset the one that takes in both eyes.)
 */
export class JoinedTiles extends THREE.LOD {
  readonly mesh: THREE.Mesh;
  /** The tiles by slot: each keeps where it lies, its bounds and the index it is drawn with; only its points lie here. */
  private readonly tiles: THREE.Mesh[] = [];
  private readonly shown: boolean[] = [];
  /** What the index holds: slot and index list, in order. */
  private readonly slots: number[] = [];
  private readonly lists: THREE.BufferAttribute[] = [];

  /** @param points a tile has @param room indices there must be room for: every tile that can be in the picture at once */
  constructor(material: THREE.Material, private readonly points: number, capacity: number, room: number) {
    super();
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['aPiste', 1], ['aRock', 1], ['aRelief', 2], ['color', 3]] as const) {
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(points * capacity * size), size));
    }
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(room), 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false; // (tile by tile, below)
    this.add(this.mesh);
  }

  /** Slot `n`'s own part of an attribute: what is written there is drawn after `placed`. */
  part(name: string, n: number): THREE.BufferAttribute {
    const a = this.mesh.geometry.getAttribute(name) as THREE.BufferAttribute, size = this.points * a.itemSize;
    return new THREE.BufferAttribute((a.array as Float32Array).subarray(n * size, (n + 1) * size), a.itemSize);
  }

  /** Slot `n` has been given a tile: its points, still counted from the tile's own place, are moved to it and sent. */
  placed(n: number, tile: THREE.Mesh): void {
    this.tiles[n] = tile;
    const p = tile.geometry.getAttribute('position').array as Float32Array, at = tile.position, from = this.mesh.position;
    const dx = at.x - from.x, dy = at.y - from.y, dz = at.z - from.z;
    for (let k = 0; k < p.length; k += 3) { p[k]! += dx; p[k + 1]! += dy; p[k + 2]! += dz; }
    for (const name in this.mesh.geometry.attributes) {
      const a = this.mesh.geometry.getAttribute(name) as THREE.BufferAttribute, size = this.points * a.itemSize;
      a.addUpdateRange(n * size, size);
      a.needsUpdate = true;
    }
  }

  /** Before each picture: the tiles in it, and only those, into the index. */
  override update(camera: THREE.Camera): void {
    frustum.setFromProjectionMatrix(seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    const g = this.mesh.geometry, index = g.index!, out = index.array as Uint32Array;
    let k = 0, q = 0, from = -1;
    for (let n = 0; n < this.tiles.length; n++) {
      const tile = this.tiles[n];
      if (!tile || !tile.visible) continue;
      ball.copy(tile.geometry.boundingSphere!);
      ball.center.add(tile.position);
      if (this.shown[n]) ball.radius += HOLD;
      if (!(this.shown[n] = frustum.intersectsSphere(ball))) continue;
      const list = tile.geometry.index!, count = tile.geometry.drawRange.count;
      if (k + count > out.length) { this.shown[n] = false; continue; }
      if (from < 0 && (this.slots[q] !== n || this.lists[q] !== list)) from = k;
      if (from >= 0) {
        const src = list.array, base = n * this.points;
        for (let i = 0; i < count; i++) out[k + i] = src[i]! + base;
        this.slots[q] = n; this.lists[q] = list;
      }
      k += count; q++;
    }
    if (from >= 0) { index.addUpdateRange(from, k - from); index.needsUpdate = true; }
    this.slots.length = this.lists.length = q;
    g.setDrawRange(0, k);
    this.mesh.visible = k > 0;
  }
}
