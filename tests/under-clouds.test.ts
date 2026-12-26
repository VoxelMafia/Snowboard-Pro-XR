import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MountainAir } from '../src/app/MountainAir';
import type { Environment } from '../src/render/Environment';
import { TerrainRenderer } from '../src/render/TerrainRenderer';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

/** A ring of tiles down the slope, all built, and the height of each one's highest point as drawn. */
function ring() {
  const gen = new ChunkGenerator(new SlopeSpline({ seed: 7 }), { seed: 7, cell: 8, width: 256 });
  const view = new TerrainRenderer(gen, null, { seed: 7, ahead: 8, behind: 0, cell: 8, visualWidth: 256, treesPerChunk: 0, farLodOnly: true, shadows: false });
  for (let k = 0; k < 400; k++) view.update(500, 0);
  const tops = (): { mesh: THREE.Mesh; top: number }[] => view.group.children.filter((o) => (o as THREE.Mesh).geometry?.getAttribute('aPiste') && (o as THREE.Mesh).geometry.boundingSphere).map((o) => {
    const mesh = o as THREE.Mesh, p = mesh.geometry.getAttribute('position'), index = mesh.geometry.index!, drawn = mesh.geometry.drawRange.count;
    let top = -Infinity;
    for (let i = 0; i < drawn; i++) top = Math.max(top, p.getY(index.getX(i)) + mesh.position.y);
    return { mesh, top };
  });
  return { view, tops };
}

describe('snow under the sea of clouds', () => {
  beforeAll(() => {
    // (the snow paints small pictures for itself)
    const ctx: unknown = new Proxy({}, { get: (_, k) => (k === 'createImageData' || k === 'getImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * Math.max(1, w) * Math.max(1, h)) }) : () => ({ addColorStop: () => {} })), set: () => true });
    (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  });

  it('a tile is left out only once its highest point is under the clouds, and comes back', () => {
    const { view, tops } = ring(), all = tops(), heights = all.map((t) => t.top).sort((a, b) => a - b);
    expect(all.length).toBeGreaterThan(5);
    const mid = heights[heights.length >> 1]!;
    for (const level of [-Infinity, heights[0]! - 1, mid - 0.01, mid + 0.01, heights[heights.length - 1]! + 1, mid, -Infinity]) {
      view.hideUnder(level);
      for (const t of all) if (t.top >= level) expect(t.mesh.visible).toBe(true);
    }
    view.hideUnder(mid + 0.5);
    expect(all.some((t) => !t.mesh.visible)).toBe(true);
    view.hideUnder(-Infinity);
    expect(all.every((t) => t.mesh.visible)).toBe(true);
  });

  it('keeps to that when the origin moves', () => {
    const { view, tops } = ring();
    view.setOrigin(new THREE.Vector3(100, -300, 40));
    const all = tops(), level = all.map((t) => t.top).sort((a, b) => a - b)[all.length >> 1]! + 0.5;
    view.hideUnder(level);
    for (const t of all) if (t.top >= level) expect(t.mesh.visible).toBe(true);
    expect(all.some((t) => !t.mesh.visible)).toBe(true);
  });

  it('nothing is left out while the eye is not over the clouds, and never anything over them', () => {
    const camera = new THREE.PerspectiveCamera(), scene = new THREE.Scene(), env = { lowerRange: () => {}, rangeY: 0, sun: new THREE.DirectionalLight() } as unknown as Environment, air = new MountainAir(scene, env, camera, null);
    const origin = new THREE.Vector3(0, -2000, 0), sea = scene.children[0]!;
    let t = 0, above = 0;
    // (a helicopter climbing, then diving far faster than the clouds follow)
    for (const y of [0, 50, 400, 1500, 1500, 900, 300, -200, -600, -900, -1500, 10]) for (let k = 0; k < 5; k++) {
      camera.position.set(0, y, 0); camera.updateMatrixWorld();
      air.update(origin, y - 20 + origin.y, (t += 0.016));
      if (air.covered === -Infinity) { expect(y).toBeLessThanOrEqual(sea.position.y + 1); continue; }
      above++;
      expect(air.covered).toBeLessThan(sea.position.y);
      expect(y).toBeGreaterThan(sea.position.y);
    }
    expect(above).toBeGreaterThan(30);
  });
});
