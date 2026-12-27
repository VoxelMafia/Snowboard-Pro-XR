import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PowderPatch } from '../src/render/PowderPatch';

/** A canvas nobody looks at (the snow's textures). */
const canvas = (): unknown => {
  const g: unknown = new Proxy({}, { get: (_t, k) => k === 'createImageData' || k === 'getImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * w * h) }) : () => undefined, set: () => true });
  return { width: 0, height: 0, style: {}, getContext: () => g };
};

describe('the dense snow round the rider', () => {
  afterEach(() => vi.unstubAllGlobals());

  // The shader is the terrain's: it reads what the terrain has, and three makes a second one of the same text for a mesh without a position.
  it('has a position and a normal for every vertex it draws', () => {
    vi.stubGlobal('document', { createElement: canvas });
    const terrain = { material: new THREE.MeshStandardMaterial(), grid: { cell: 1 } } as never;
    for (const fine of [Infinity, 2]) {
      const g = new PowderPatch(terrain, {} as never, 1337, 8, 4, fine).mesh.geometry, index = g.getIndex()!.array;
      let last = 0;
      for (let i = 0; i < index.length; i++) last = Math.max(last, index[i]!);
      expect(last).toBeGreaterThan(1000);
      for (const name of ['position', 'normal']) expect(g.getAttribute(name).count, name).toBeGreaterThan(last);
    }
  });
});
