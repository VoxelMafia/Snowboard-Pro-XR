import { beforeAll, describe, expect, it } from 'vitest';
import { TerrainRenderer } from '../src/render/TerrainRenderer';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TILE, tileLayout } from '../src/terrain/TileBaker';

describe('put down beside a friend far away', () => {
  beforeAll(() => {
    // (the snow paints small pictures for itself)
    const ctx: unknown = new Proxy({}, { get: (_, k) => (k === 'createImageData' || k === 'getImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * Math.max(1, w) * Math.max(1, h)) }) : () => ({ addColorStop: () => {} })), set: () => true });
    (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  });
  it('the snow there comes before all other snow, and is there only once it is drawn', () => {
    const view = new TerrainRenderer(new ChunkGenerator(new SlopeSpline({ seed: 7 }), { seed: 7 }), null, { seed: 7, ahead: 8, cell: 4, visualWidth: 384, tileSplit: 2, treesPerChunk: 0 });
    const asked: [number, number][] = [], done: Float32Array[] = [], size = tileLayout(view.grid).size;
    view.source = {
      failed: false,
      want: (i, c) => { if (asked.length >= 2) return false; asked.push([i, c]); return true; },
      take: () => done.shift() ?? null,
      release: () => undefined,
    };
    // One tile finished a frame.
    const frame = (): void => {
      const at = asked.shift();
      if (at) { const d = new Float32Array(size); d[TILE.index] = at[0]; d[TILE.li] = at[1]; done.push(d); }
      view.update(300, 0);
    };
    for (let i = 0; i < 4; i++) frame();
    const s = 5000, l = 700;
    let n = 0;
    while (!view.there(s, l) && n < 40) { frame(); n++; }
    // (four rows, and the two that were being made already)
    expect(n).toBeGreaterThan(3);
    expect(n).toBeLessThan(9);
    for (let d = 0; d <= 90; d += 10) expect(view.drawnAt(s + d, l)).toBe(true);
    // It stays up while it is asked for, and the ring round the rider goes on being built.
    for (let i = 0; i < 80; i++) { view.there(s, l); frame(); }
    expect(view.there(s, l)).toBe(true);
    expect(view.drawnAt(300 + 200, 0)).toBe(true);
  });
});
