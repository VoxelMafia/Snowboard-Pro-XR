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
  it('deals whole faces out to the helpers while the ring is missing, and lets them go once it lies', () => {
    const ring = new TerrainRenderer(new ChunkGenerator(spline, { seed: 1337, seam: shape }), null, { treesPerChunk: 0, faces: 4, ...near(DESKTOP) });
    const state = ring as unknown as { wanted: Set<number>; tileWidth: number };
    const thread = () => {
      const t = { failed: false, stopped: false, faces: new Set<number>(), n: 0, free: 3, take: () => null, release: () => {}, stop: () => { t.stopped = true; },
        want: (_i: number, li: number) => { if (t.free === 0) return false; t.free--; t.n++; t.faces.add(shape!.faceOf((li + 0.5) * state.tileWidth)); return true; } };
      return t;
    };
    const lead = thread(), a = thread(), b = thread();
    Object.assign(ring, { source: lead, helpers: [a, b] });
    const go = (): void => { ring.update(212, -200); for (const t of [lead, a, b]) t.free = 3; };
    for (let i = 0; i < 40; i++) go();
    expect([...lead.faces]).toEqual([0]);
    expect([...a.faces, ...b.faces].sort()).toEqual([1, 2, 3]);
    expect(lead.n + a.n + b.n).toBe(state.wanted.size);
    state.wanted.clear();
    ring.update(212, -200);
    expect([lead.stopped, a.stopped, b.stopped]).toEqual([false, true, true]);
    expect(ring.helpers).toEqual([]);
  });

  it('goes on with one thread when a helper stops working', () => {
    const ring = new TerrainRenderer(new ChunkGenerator(spline, { seed: 1337, seam: shape }), null, { treesPerChunk: 0, faces: 4, ...near(DESKTOP) });
    const asked = new Set<string>(), lead = { failed: false, take: () => null, release: () => {}, want: (i: number, li: number) => { asked.add(`${i}/${li}`); return true; } };
    const helper = { failed: false, take: () => null, release: () => {}, want: () => true };
    Object.assign(ring, { source: lead, helpers: [helper] });
    ring.update(212, -200);
    const before = asked.size;
    helper.failed = true;
    ring.update(212, -200);
    expect(asked.size).toBeGreaterThan(before);
    expect(asked.size).toBe((ring as unknown as { wanted: Set<number> }).wanted.size);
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
