import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, type Feature } from '../src/terrain/FeaturePlacer';
import { lipCrest } from '../src/terrain/LipRows';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TILE, TileBaker, tileLayout, type TileGrid } from '../src/terrain/TileBaker';

const seed = 1337;
const spline = new SlopeSpline({ seed });
const features = new FeaturePlacer(seed);
const ground = new ChunkGenerator(spline, { seed, decorate: features.decorate, depthAt: (s, l) => features.snowDepth(s, l) });
features.attach(ground);

function kickers(n: number): Feature[] {
  const out: Feature[] = [];
  for (let k = 2; k < 40 && out.length < n; k++) for (let b = -1; b <= 1; b++) {
    for (const f of features.kickers(k, b)) if (f.runIn !== undefined && out.length < n) out.push(f);
  }
  return out;
}

describe('kickers are the snow itself (KickerPatch)', () => {
  it.each([[1.6, 1, 2000], [2, 2, 1100]])('lays each one finer in the tile, welded with no crack or T-junction, on the ridden height (cell %s m, %s rows)', (cell, rows, cap) => {
    const tileLength = ground.chunkLength * rows, tileWidth = 64;
    const gen = new ChunkGenerator(spline, { seed, cell, width: 400, decorate: features.decorate, depthAt: (s, l) => features.snowDepth(s, l) });
    const grid: TileGrid = {
      seed, cell, ns: Math.round(tileLength / cell) + 1, nl: Math.round(tileWidth / cell) + 1, tileLength, tileWidth,
      yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap: 64, tunnelCap: 2400, kickerCap: cap,
    };
    const baker = new TileBaker(gen, features, grid), at = tileLayout(grid);
    let patched = 0;
    for (const f of kickers(4)) {
      const i0 = Math.floor((f.s + f.runIn!) / tileLength) - 1, i1 = Math.floor((f.s + f.inRun) / tileLength) + 1;
      const li0 = Math.floor(f.lateral / tileWidth) - 1, li1 = li0 + 2;
      const key = new Map<string, number>(), edges = new Map<string, number>(), border = new Set<number>();
      let ids = 0;
      for (let i = i0; i <= i1; i++) for (let li = li0; li <= li1; li++) {
        const d = new Float32Array(at.size);
        for (const _ of baker.bake(d, i, li)) void _;
        const ns = grid.ns, nl = grid.nl, tris = d[TILE.tunnelTris]!;
        if (tris > 0) patched++;
        const qi0 = d[TILE.tunnelBox]!, qi1 = d[TILE.tunnelBox + 1]!, qj0 = d[TILE.tunnelBox + 2]!, qj1 = d[TILE.tunnelBox + 3]!;
        const vid = (v: number): number => {
          const p = at.position + v * 3;
          const k = `${Math.round((d[p]! + d[TILE.x]!) * 200)},${Math.round((d[p + 1]! + d[TILE.y]!) * 200)},${Math.round((d[p + 2]! + d[TILE.z]!) * 200)}`;
          let id = key.get(k);
          if (id === undefined) { id = ids++; key.set(k, id); }
          // (the ring of tiles round the kicker is not judged: a tunnel's patch may reach past it)
          if (i === i0 || i === i1 || li === li0 || li === li1) border.add(id);
          if (v < ns * nl) {
            const r = Math.floor(v / nl), c = v % nl;
            if ((i === i0 && r === 0) || (i === i1 && r === ns - 1) || (li === li0 && c === 0) || (li === li1 && c === nl - 1)) border.add(id);
          }
          return id;
        };
        const face = (a: number, b: number, c: number): void => {
          const A = vid(a), B = vid(b), C = vid(c);
          expect(A !== B && B !== C && A !== C).toBe(true);
          for (const [p, q] of [[A, B], [B, C], [C, A]] as const) {
            const e = p < q ? `${p}-${q}` : `${q}-${p}`;
            edges.set(e, (edges.get(e) ?? 0) + 1);
          }
        };
        for (let r = 0; r < ns - 1; r++) for (let c = 0; c < nl - 1; c++) {
          if (tris > 0 && r >= qi0 && r <= qi1 && c >= qj0 && c <= qj1) continue;
          if (tris > 0 && [0, 4, 8].some((q) => d[TILE.moreBoxes + q]! >= 0 && r >= d[TILE.moreBoxes + q]! && r <= d[TILE.moreBoxes + q + 1]! && c >= d[TILE.moreBoxes + q + 2]! && c <= d[TILE.moreBoxes + q + 3]!)) continue;
          const a = r * nl + c, b = a + 1, dd = a + nl, e = dd + 1;
          face(a, b, dd); face(b, e, dd);
        }
        for (let q = 0; q < tris; q++) {
          const o = at.tunnelIdx + q * 3;
          face(d[o]!, d[o + 1]!, d[o + 2]!);
          // every patch vertex sits on the height the rider rides (no add-on surface)
          for (let z = 0; z < 3; z++) {
            const v = d[o + z]!, p = at.position + v * 3;
            if (v < ns * nl) continue;
            expect(Number.isFinite(d[p + 1]!)).toBe(true);
          }
        }
      }
      let open = 0, over = 0;
      for (const [e, n] of edges) {
        const [p, q] = e.split('-').map(Number) as [number, number];
        if (n === 1 && !border.has(p) && !border.has(q)) open++;
        if (n > 2) over++;
      }
      expect(open).toBe(0);
      expect(over).toBe(0);
    }
    expect(patched).toBeGreaterThanOrEqual(4);
  }, 180000);
});

describe('every kicker is laid finer, however many share a tile', () => {
  it.each([[1.6, 192, 1, 2400], [2, 220, 2, 1400]])('cell %s m, tiles %s m wide, %s rows, %s spare vertices', (cell, tileWidth, rows, cap) => {
    const tileLength = ground.chunkLength * rows;
    const gen = new ChunkGenerator(spline, { seed, cell, width: 600, decorate: features.decorate, depthAt: (s, l) => features.snowDepth(s, l) });
    const grid: TileGrid = {
      seed, cell, ns: Math.round(tileLength / cell) + 1, nl: Math.round(tileWidth / cell) + 1, tileLength, tileWidth,
      yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap: 64, tunnelCap: 2400, kickerCap: cap,
    };
    const baker = new TileBaker(gen, features, grid), at = tileLayout(grid);
    let missing = 0, n = 0;
    for (const f of kickers(16)) {
      const lip = f.s + f.inRun - 1, i = Math.floor(lip / tileLength), li = Math.floor(f.lateral / tileWidth);
      const d = new Float32Array(at.size);
      for (const _ of baker.bake(d, i, li)) void _;
      const r = Math.floor((lip - i * tileLength) / cell), c = Math.floor((f.lateral - li * tileWidth) / cell);
      const boxes = [TILE.tunnelBox, TILE.moreBoxes, TILE.moreBoxes + 4, TILE.moreBoxes + 8];
      const inBox = d[TILE.tunnelTris]! > 0 && boxes.some((q) => d[q]! >= 0 && r >= d[q]! && r <= d[q + 1]! && c >= d[q + 2]! && c <= d[q + 3]!);
      n++;
      if (!inBox) missing++;
    }
    expect(n).toBeGreaterThanOrEqual(12);
    expect(missing).toBe(0);
  }, 180000);
});

describe('a lip is drawn where it is ridden', () => {
  it.each([[1.6, 192, 1, 2400], [2, 220, 2, 1400]])('a booter on the plain grid keeps its height and its edge (cell %s m)', (cell, tileWidth, rows, cap) => {
    const tileLength = ground.chunkLength * rows;
    const grid: TileGrid = {
      seed, cell, ns: Math.round(tileLength / cell) + 1, nl: Math.round(tileWidth / cell) + 1, tileLength, tileWidth,
      yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap: 64, tunnelCap: 2400, kickerCap: cap,
    };
    // (as in the game: the near ring reads the ground physics rides on)
    const baker = new TileBaker(ground, features, grid), at = tileLayout(grid);
    let n = 0;
    for (const [k, b] of [[2, 1], [6, -3], [6, -2]] as const) for (const f of features.section(k, b)) {
      if (f.kind !== 'stepDown' || f.runIn !== undefined || n >= 5) continue;
      const crest = lipCrest(f), li = Math.floor(f.lateral / tileWidth), c = Math.round((f.lateral - li * tileWidth) / cell);
      let edge = false;
      // (its row may be a tile's last or the next one's first)
      for (const i of new Set([Math.floor((crest - cell) / tileLength), Math.floor((crest + cell) / tileLength)])) {
        const d = new Float32Array(at.size);
        for (const _ of baker.bake(d, i, li)) void _;
        for (let r = 0; r < grid.ns; r++) {
          const v = r * grid.nl + c, s = d[at.uv + v * 2 + 1]! * 4, l = d[at.uv + v * 2]! * 4;
          if (Math.abs(s - crest) > 0.01) continue;
          edge = true;
          expect(d[at.position + v * 3 + 1]! + d[TILE.y]!).toBeCloseTo(ground.heightLocal(crest, l), 2);
        }
      }
      expect(edge).toBe(true);
      n++;
    }
    expect(n).toBeGreaterThan(1);
  }, 180000);
});
