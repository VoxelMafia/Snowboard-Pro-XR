import { expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { makeWorld } from '../src/terrain/MountainWorld';
import { TileBaker, tileLayout, TileViews, type TileGrid } from '../src/terrain/TileBaker';

it('two tiles of snow agree on the light along the edge they share', () => {
  const { spline, shape } = makeWorld(1337, true), cell = 1.6, tileLength = 32, tileWidth = 32;
  const grid: TileGrid = { seed: 1337, cell, tileLength, tileWidth, ns: 21, nl: 21, yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0 };
  const baker = new TileBaker(new ChunkGenerator(spline, { seed: 1337, seam: shape }), null, grid);
  const bake = (i: number, li: number): TileViews => { const d = new Float32Array(tileLayout(grid).size); for (const _ of baker.bake(d, i, li)); return new TileViews(d, tileLayout(grid)); };
  for (const [i, li] of [[20, -6], [47, -5], [70, -7]] as const) {
    const here = bake(i, li), below = bake(i + 1, li), beside = bake(i, li + 1);
    for (let q = 0; q < 21; q++) for (const [a, b, j, k] of [[here, below, 20 * 21 + q, q], [here, beside, q * 21 + 20, q * 21]] as const) {
      let dot = 0;
      for (let c = 0; c < 3; c++) dot += a.normal[j * 3 + c]! * b.normal[k * 3 + c]!;
      expect(dot).toBeGreaterThan(0.99999);
      expect(a.relief[j * 2]).toBeCloseTo(b.relief[k * 2]!, 3);
    }
  }
});
