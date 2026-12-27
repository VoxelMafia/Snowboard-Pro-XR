import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ownCells, PowderPatch } from '../src/render/PowderPatch';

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
      for (const name of ['position', 'normal']) {
        const a = g.getAttribute(name);
        expect(a.count, name).toBeGreaterThan(last);
        // (else Direct3D takes it for integers, and the driver makes the shader once more as it is first drawn)
        expect(a.array instanceof Float32Array || a.normalized, name).toBe(true);
      }
    }
  });

  // One corner shared by a cell that is left out and one that is not drew black shapes over the whole picture.
  it('gives every terrain cell its own corners, each on the grid point it stood for', () => {
    const cells = 4, sub = 3, n = cells * sub + 1, row = sub + 1, grid: number[] = [];
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) { const a = i * n + j; grid.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); }
    const own = Uint32Array.from(grid);
    ownCells(own, n, cells, sub);
    const cell = (v: number): number => Math.floor(v / (row * row));
    for (let q = 0; q < own.length; q++) {
      const v = own[q]!, c = cell(v), at = v % (row * row);
      expect((Math.floor(c / cells) * sub + Math.floor(at / row)) * n + (c % cells) * sub + (at % row)).toBe(grid[q]);
      expect(c).toBe(cell(own[q - (q % 3)]!));
    }
  });
});
