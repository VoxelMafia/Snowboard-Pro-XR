import { describe, expect, it } from 'vitest';
import { wedgeHalf } from '../src/terrain/BackcountryKickers';
import type { Feature } from '../src/terrain/FeaturePlacer';
import { MORE_BOXES, TILE, TileBaker, type TileGrid, tileLayout } from '../src/terrain/TileBaker';
import { makeGround } from '../tools/proof/headless/ride';

/** The near ring's tiles as the desktop and the headset have them. */
const DESKTOP = { cell: 1.6, rows: 1, tileWidth: 192, cragCap: 1512, kickerCap: 2400 }, HEADSET = { cell: 2, rows: 2, tileWidth: 220, cragCap: 960, kickerCap: 1400 };

/**
 * A kicker near a tunnel is drawn as finely as any other. (One box round all the tunnels of a tile took in the kickers
 * between them: half of the one at 3531 / 119799 was drawn 0.4 m too low, with a hole in its wall, 2026-12-28.)
 */
describe('a kicker beside tunnels', () => {
  const { features, terrain } = makeGround({});

  it.each([['desktop', DESKTOP, 854, -544], ['desktop', DESKTOP, 3531, 119799], ['desktop', DESKTOP, 4235, 664], ['desktop', DESKTOP, 6182, 588], ['headset', HEADSET, 3531, 119799], ['headset', HEADSET, 3504, 266], ['headset', HEADSET, 4027, 79884], ['headset', HEADSET, 3305, 39676]] as const)('on the %s is laid finer in every tile it stands in, with no hole (%#)', (_, ring, lip, l) => {
    const { cell, tileWidth } = ring, tileLength = terrain.chunkLength * ring.rows, ns = Math.round(tileLength / cell) + 1, nl = Math.round(tileWidth / cell) + 1;
    const grid: TileGrid = { seed: 1337, cell, ns, nl, tileLength, tileWidth, yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap: ring.cragCap, tunnelCap: 2400, kickerCap: ring.kickerCap };
    const baker = new TileBaker(terrain, features, grid), at = tileLayout(grid), k = Math.floor(lip / features.sectionLength);
    const f = [k - 1, k].flatMap((q) => [...features.kickers(q, features.bandOf(l))]).find((x: Feature) => Math.abs(x.s + x.inRun - lip) < 1.5 && Math.abs(x.lateral - l) < 1.5)!;
    expect(f, 'the kicker stands where it always stood').toBeDefined();
    const li = Math.floor(f.lateral / tileWidth), top = f.s + f.runIn!, i0 = Math.floor(top / tileLength), i1 = Math.floor((f.s + f.inRun) / tileLength), half = wedgeHalf(f) + 2 * cell;
    const ids = new Map<string, number>(), edges = new Map<string, { n: number; s: number; l: number }>();
    for (let i = i0 - 1; i <= i1 + 1; i++) {
      const d = new Float32Array(at.size), s0 = i * tileLength, l0 = li * tileWidth;
      for (const step of baker.bake(d, i, li)) void step;
      const boxes = [TILE.tunnelBox, ...Array.from({ length: MORE_BOXES / 4 }, (_x, q) => TILE.moreBoxes + 4 * q)].filter((q) => d[TILE.tunnelTris]! > 0 && d[q]! >= 0);
      const inBox = (r: number, c: number): boolean => boxes.some((q) => r >= d[q]! && r <= d[q + 1]! && c >= d[q + 2]! && c <= d[q + 3]!);
      if (i >= i0 && i <= i1) {
        const s = (Math.max(s0, top) + Math.min(s0 + tileLength, f.s + f.inRun)) / 2;
        // (its own box: the kickers' triangles come last)
        expect(d[TILE.kickerTris], `tile ${i}`).toBeGreaterThan(0);
        expect(inBox(Math.floor((s - s0) / cell), Math.floor((f.lateral - l0) / cell)), `tile ${i}`).toBe(true);
        const mine = boxes.find((q) => s - s0 >= d[q]! * cell && s - s0 <= (d[q + 1]! + 1) * cell && f.lateral - l0 >= d[q + 2]! * cell && f.lateral - l0 <= (d[q + 3]! + 1) * cell)!;
        expect((d[mine + 3]! - d[mine + 2]! + 1) * cell, `tile ${i}: no wider than the kicker and the snow beside it`).toBeLessThan(2 * wedgeHalf(f) + 5 * cell);
      }
      const id = (v: number): number => {
        const p = at.position + v * 3, key = [TILE.x, TILE.y, TILE.z].map((o, q) => Math.round((d[p + q]! + d[o]!) * 200)).join();
        let n = ids.get(key);
        if (n === undefined) ids.set(key, (n = ids.size));
        return n;
      };
      const face = (a: number, b: number, c: number): void => {
        for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
          const P = id(p), Q = id(q), key = P < Q ? `${P}-${Q}` : `${Q}-${P}`, e = edges.get(key);
          // (where it lies: the texture runs along l and s, 4 m a repeat)
          if (e) e.n++; else edges.set(key, { n: 1, s: d[at.uv + p * 2 + 1]! * 4, l: d[at.uv + p * 2]! * 4 });
        }
      };
      for (let r = 0; r < ns - 1; r++) for (let c = 0; c < nl - 1; c++) {
        if (inBox(r, c)) continue;
        const a = r * nl + c, b = a + 1, e = a + nl;
        face(a, b, e); face(b, e + 1, e);
      }
      for (let q = 0; q < d[TILE.tunnelTris]!; q++) { const o = at.tunnelIdx + q * 3; face(d[o]!, d[o + 1]!, d[o + 2]!); }
    }
    const holes = [...edges.values()].filter((e) => e.n === 1 && e.s > top - 2 * cell && e.s < f.s + f.inRun + 2 * cell && Math.abs(e.l - f.lateral) < half);
    expect(holes).toEqual([]);
  }, 60_000);

  // (straight from grid point to grid point beside the wedge, the border cut 0.2 m through the bank there: a streak of light across it, on the headset)
  it('keeps the shape of the snow bank beside it where two tiles meet', () => {
    const { cell, rows, tileWidth, cragCap, kickerCap } = HEADSET, tileLength = terrain.chunkLength * rows, s = 3520;
    const grid: TileGrid = { seed: 1337, cell, ns: Math.round(tileLength / cell) + 1, nl: Math.round(tileWidth / cell) + 1, tileLength, tileWidth, yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap, tunnelCap: 2400, kickerCap };
    const baker = new TileBaker(terrain, features, grid), at = tileLayout(grid);
    for (const i of [s / tileLength - 1, s / tileLength]) {
      const d = new Float32Array(at.size);
      for (const step of baker.bake(d, i, Math.floor(119799 / tileWidth))) void step;
      let n = 0;
      for (const v of new Set(d.subarray(at.tunnelIdx, at.tunnelIdx + d[TILE.tunnelTris]! * 3))) {
        const l = d[at.uv + v * 2]! * 4;
        if (Math.abs(d[at.uv + v * 2 + 1]! * 4 - s) > 0.01 || l < 119803.5 || l > 119805) continue;
        expect(Math.abs(d[at.position + v * 3 + 1]! + d[TILE.y]! - terrain.heightLocal(s, l)), `tile ${i}, l ${l.toFixed(1)}`).toBeLessThan(0.1);
        n++;
      }
      expect(n).toBeGreaterThanOrEqual(3);
    }
  }, 60_000);
});
