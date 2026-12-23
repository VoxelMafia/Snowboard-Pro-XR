import { beforeAll, describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { makeWorld } from '../src/terrain/MountainWorld';
import { TerrainRenderer, type TerrainRendererOptions } from '../src/render/TerrainRenderer';
import { DESKTOP, QUEST } from '../src/vr/QualityProfile';

/** The rings as MountainViews lays them out, as far as it matters for how many tiles they have. */
const near = (q: typeof QUEST): TerrainRendererOptions => ({ seed: 1337, ahead: q.nearAhead, cell: q.nearCell, visualWidth: q.nearWidth, tileSplit: q.nearTileSplit, rowsPerTile: q.nearRowsPerTile });
const far = (q: typeof QUEST): TerrainRendererOptions => ({
  seed: 1337, behind: 0, cell: q.farCell, visualWidth: q.farWidth, farLodOnly: true, tileSplit: 1, rowsPerTile: q === DESKTOP ? 3 : 5,
  ahead: q === DESKTOP ? q.nearAhead + q.farAhead : q.farAhead, startOffset: q === DESKTOP ? -2 : q.nearAhead,
});

describe('every tile of a ring has a place, also where several faces meet', () => {
  const { spline, shape } = makeWorld(1337, true);
  beforeAll(() => {
    // (the snow and the trees paint small pictures for themselves)
    const ctx: unknown = new Proxy({}, { get: (_, k) => (k === 'createImageData' || k === 'getImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * Math.max(1, w) * Math.max(1, h)) }) : () => ({ addColorStop: () => {} })), set: () => true });
    (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  });
  for (const [name, opts] of [['desktop, near', near(DESKTOP)], ['desktop, far', far(DESKTOP)], ['headset, near', near(QUEST)], ['headset, far', far(QUEST)]] as const) it(name, () => {
    const ring = new TerrainRenderer(new ChunkGenerator(spline, { seed: 1337, seam: shape }), null, { treesPerChunk: 0, faces: 4, ...opts });
    ring.source = { failed: false, take: () => null, release: () => {}, want: () => false, follow: () => {} } as unknown as NonNullable<TerrainRenderer['source']>;
    const { inRange, slotCap } = ring as unknown as { inRange: Set<number>; slotCap: number };
    let most = 0;
    for (const s of [0, 40, 80, 120, 212, 300, 500, 800, 1300, 2200]) for (let i = 0; i <= 12; i++) {
      const mid = -200, l = shape!.hold(s, mid + (i / 6 - 1) * (shape!.halfWidth(0, s, i < 6 ? -1 : 1) + 200));
      ring.update(s, l);
      most = Math.max(most, inRange.size);
    }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(slotCap);
  });
});
