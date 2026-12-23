import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { JoinedTiles } from '../src/render/JoinedTiles';

/** Tiles of three points in a row along x, 1 km apart; the camera looks down -z. */
function ring(at: [number, number, number][]) {
  const joined = new JoinedTiles(new THREE.MeshBasicMaterial(), 3, at.length + 1, 64), full = new THREE.BufferAttribute(new Uint32Array([0, 1, 2, 2, 1, 0]), 1), thin = new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1);
  const tiles = at.map((p, n) => {
    const g = new THREE.BufferGeometry(), a = joined.part('position', n);
    (a.array as Float32Array).set([-1, 0, 0, 1, 0, 0, 0, 1, 0]);
    g.setAttribute('position', a).setIndex(full).setDrawRange(0, 6);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
    const tile = new THREE.Mesh(g);
    tile.position.set(...p);
    joined.placed(n, tile);
    return tile;
  });
  const cam = new THREE.PerspectiveCamera(60, 1, 1, 50000), look = (x: number, z: number): number[] => {
    cam.lookAt(x, 0, z); cam.updateMatrixWorld();
    joined.mesh.geometry.index!.clearUpdateRanges();
    joined.update(cam);
    const r = joined.mesh.geometry.drawRange;
    return Array.from(joined.mesh.geometry.index!.array.slice(0, r.count));
  };
  return { joined, tiles, thin, look, sent: () => joined.mesh.geometry.index!.updateRanges.map((r) => [r.start, r.count]) };
}
const AHEAD: [number, number, number] = [0, 0, -1000], BEHIND: [number, number, number] = [0, 0, 1000], FAR: [number, number, number] = [10, 0, -3000];

describe('the tiles of a bare ring in one draw call', () => {
  it('draws what is in the picture and nothing behind the camera', () => {
    const { look } = ring([AHEAD, BEHIND, FAR]);
    expect(look(0, -1)).toEqual([0, 1, 2, 2, 1, 0, 6, 7, 8, 8, 7, 6]);
    expect(look(0, 1)).toEqual([3, 4, 5, 5, 4, 3]);
  });

  it('hides itself when no tile is in the picture', () => {
    const { joined, look } = ring([AHEAD]);
    look(0, 1);
    expect(joined.mesh.visible).toBe(false);
    look(0, -1);
    expect(joined.mesh.visible).toBe(true);
  });

  it('sends nothing while the same tiles are seen, and from the first that changed on when not', () => {
    const { tiles, thin, look, sent } = ring([AHEAD, BEHIND, FAR]);
    look(0, -1);
    look(0.01, -1);
    expect(sent()).toEqual([]);
    tiles[2]!.geometry.setIndex(thin).setDrawRange(0, 3);
    expect(look(0, -1)).toEqual([0, 1, 2, 2, 1, 0, 6, 7, 8]);
    expect(sent()).toEqual([[6, 3]]);
  });

  it('puts the points of a tile where the tile lies, also after the origin has moved', () => {
    const { joined, tiles } = ring([AHEAD, FAR]), p = joined.mesh.geometry.getAttribute('position');
    expect([p.getX(4), p.getY(4), p.getZ(4)]).toEqual([11, 0, -3000]);
    joined.mesh.position.set(100, 0, 0);
    (tiles[1]!.geometry.getAttribute('position').array as Float32Array).set([-1, 0, 0, 1, 0, 0, 0, 1, 0]);
    tiles[1]!.position.set(110, 0, -3000);
    joined.placed(1, tiles[1]!);
    expect(p.getX(4) + joined.mesh.position.x).toBe(111);
  });
});
