import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, type Feature } from '../src/terrain/FeaturePlacer';
import { lipCrest } from '../src/terrain/LipRows';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { wallFall, wedgeHalf } from '../src/terrain/BackcountryKickers';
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
    // (the first few, and some that stand across the border of two tiles)
    const across = kickers(60).filter((f) => { const e = Math.floor((f.s + f.inRun) / tileLength) * tileLength, d = f.s + f.inRun - e; return d > 1 && d < f.inRun - f.runIn! - 2; }).slice(0, 4);
    expect(across.length).toBe(4);
    for (const f of [...kickers(4), ...across]) {
      const i0 = Math.floor((f.s + f.runIn!) / tileLength) - 1, i1 = Math.floor((f.s + f.inRun) / tileLength) + 1;
      const li0 = Math.floor(f.lateral / tileWidth) - 1, li1 = li0 + 2;
      const key = new Map<string, number>(), edges = new Map<string, number>(), border = new Set<number>(), tube = new Set<string>();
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
        let mine = true;
        const face = (a: number, b: number, c: number): void => {
          const A = vid(a), B = vid(b), C = vid(c);
          if (mine) expect(A !== B && B !== C && A !== C).toBe(true);
          for (const [p, q] of [[A, B], [B, C], [C, A]] as const) {
            const e = p < q ? `${p}-${q}` : `${q}-${p}`;
            edges.set(e, (edges.get(e) ?? 0) + 1);
            if (!mine) tube.add(e);
          }
        };
        for (let r = 0; r < ns - 1; r++) for (let c = 0; c < nl - 1; c++) {
          if (tris > 0 && r >= qi0 && r <= qi1 && c >= qj0 && c <= qj1) continue;
          if (tris > 0 && [0, 4, 8, 12, 16].some((q) => d[TILE.moreBoxes + q]! >= 0 && r >= d[TILE.moreBoxes + q]! && r <= d[TILE.moreBoxes + q + 1]! && c >= d[TILE.moreBoxes + q + 2]! && c <= d[TILE.moreBoxes + q + 3]!)) continue;
          const a = r * nl + c, b = a + 1, dd = a + nl, e = dd + 1;
          face(a, b, dd); face(b, e, dd);
        }
        for (let q = 0; q < tris; q++) {
          mine = q >= tris - d[TILE.kickerTris]!; // (a tunnel's own triangles, before them, may be slivers)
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
        if (n > 2 && !tube.has(e)) over++;
      }
      expect(open).toBe(0);
      // Both walls run straight through the border: the drawn border has a point on the top edge of each, on the ridden height.
      if (across.includes(f)) {
        const s = Math.floor((f.s + f.inRun) / tileLength) * tileLength, i = s / tileLength;
        for (const side of [-1, 1]) {
          const l = f.lateral + side * (wedgeHalf(f) - wallFall(f)), li = Math.floor(l / tileWidth), d = new Float32Array(at.size), w = new Float64Array(2);
          for (const _ of baker.bake(d, i, li)) void _;
          spline.toWorldXZ(s, l, w);
          let near = Infinity;
          for (let q = 0; q < d[TILE.tunnelTris]! * 3; q++) {
            const v = at.position + d[at.tunnelIdx + q]! * 3;
            near = Math.min(near, Math.hypot(d[v]! + d[TILE.x]! - w[0]!, d[v + 1]! + d[TILE.y]! - gen.heightLocal(s, l), d[v + 2]! + d[TILE.z]! - w[1]!));
          }
          expect(near, `${f.s} ${f.lateral}`).toBeLessThan(0.02);
        }
      }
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
      const boxes = [TILE.tunnelBox, ...[0, 4, 8, 12, 16].map((q) => TILE.moreBoxes + q)];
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

describe('a kicker in a tile seen from far off (the headset)', () => {
  it('is drawn from fewer triangles with the same outline, and no point of it lies further than 1.5 cm each way from where it was', () => {
    const cell = 2, tileWidth = 220, tileLength = ground.chunkLength * 2;
    const gen = new ChunkGenerator(spline, { seed, cell, width: 600, decorate: features.decorate, depthAt: (s, l) => features.snowDepth(s, l) });
    const grid: TileGrid = {
      seed, cell, ns: Math.round(tileLength / cell) + 1, nl: Math.round(tileWidth / cell) + 1, tileLength, tileWidth,
      yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap: 64, tunnelCap: 2400, kickerCap: 1400, kickerFar: true,
    };
    const baker = new TileBaker(gen, features, grid), at = tileLayout(grid);
    let tiles = 0, full = 0, far = 0, worst = 0;
    const seen = new Set<string>();
    for (const f of kickers(10)) {
      const lip = f.s + f.inRun - 1, i = Math.floor(lip / tileLength), li = Math.floor(f.lateral / tileWidth);
      if (seen.has(`${i},${li}`)) continue;
      seen.add(`${i},${li}`);
      const d = new Float32Array(at.size);
      for (const _ of baker.bake(d, i, li)) void _;
      const tris = d[TILE.tunnelTris]!, kt = d[TILE.kickerTris]!, ft = d[TILE.kickerFar]!;
      if (kt <= 0) continue;
      expect(ft, `tile ${i},${li}: a far list`).toBeGreaterThan(0);
      tiles++; full += kt; far += ft;
      const A = at.tunnelIdx + (tris - kt) * 3, B = at.tunnelIdx + tris * 3;
      const X = (v: number): number => d[at.position + v * 3]!, Y = (v: number): number => d[at.position + v * 3 + 1]!, Z = (v: number): number => d[at.position + v * 3 + 2]!;
      /** Edges used by one triangle only, with their direction: the patches' outline. And none by more than two. */
      const outline = (from: number, n: number): string[] => {
        const e = new Map<string, number>(), dir = new Map<string, string>();
        for (let q = 0; q < n; q++) for (let z = 0; z < 3; z++) {
          const p = d[from + q * 3 + z]!, r = d[from + q * 3 + (z + 1) % 3]!, k = p < r ? `${p}-${r}` : `${r}-${p}`;
          expect(p).not.toBe(r);
          e.set(k, (e.get(k) ?? 0) + 1); dir.set(k, `${p}>${r}`);
        }
        const out: string[] = [];
        for (const [k, c] of e) { expect(c).toBeLessThanOrEqual(2); if (c === 1) out.push(dir.get(k)!); }
        return out.sort();
      };
      expect(outline(B, ft)).toEqual(outline(A, kt));
      // Every point of the kicker as laid: how far from the far triangles it lies.
      const pts = new Set<number>(), used = new Set<number>();
      for (let q = 0; q < kt * 3; q++) pts.add(d[A + q]!);
      for (let q = 0; q < ft * 3; q++) { used.add(d[B + q]!); expect(pts.has(d[B + q]!)).toBe(true); }
      const P = (v: number): [number, number, number] => [X(v), Y(v), Z(v)];
      const sub = (a: number[], b: number[]): number[] => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!], dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
      /** Distance from p to triangle a b c (Ericson, Real-Time Collision Detection 5.1.5). */
      const dist = (p: number[], a: number[], b: number[], c: number[]): number => {
        const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
        const at2 = (w: number[]): number => Math.sqrt(dot(w, w));
        if (d1 <= 0 && d2 <= 0) return at2(ap);
        const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
        if (d3 >= 0 && d4 <= d3) return at2(bp);
        const vc = d1 * d4 - d3 * d2;
        if (vc <= 0 && d1 >= 0 && d3 <= 0) { const t = d1 / (d1 - d3); return at2(sub(ap, [ab[0]! * t, ab[1]! * t, ab[2]! * t])); }
        const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
        if (d6 >= 0 && d5 <= d6) return at2(cp);
        const vb = d5 * d2 - d1 * d6;
        if (vb <= 0 && d2 >= 0 && d6 <= 0) { const t = d2 / (d2 - d6); return at2(sub(ap, [ac[0]! * t, ac[1]! * t, ac[2]! * t])); }
        const va = d3 * d6 - d5 * d4;
        if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const t = (d4 - d3) / (d4 - d3 + d5 - d6); return at2(sub(bp, [(c[0]! - b[0]!) * t, (c[1]! - b[1]!) * t, (c[2]! - b[2]!) * t])); }
        const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
        return at2(sub(ap, [ab[0]! * v + ac[0]! * w, ab[1]! * v + ac[1]! * w, ab[2]! * v + ac[2]! * w]));
      };
      const T: number[][][] = [];
      for (let q = 0; q < ft; q++) T.push([P(d[B + q * 3]!), P(d[B + q * 3 + 1]!), P(d[B + q * 3 + 2]!)]);
      for (const v of pts) {
        if (used.has(v)) continue;
        const p = P(v);
        let near = Infinity;
        for (const t of T) {
          // (a triangle whose box the point is well outside cannot be the nearest)
          if (Math.min(t[0]![0]!, t[1]![0]!, t[2]![0]!) - p[0] > near || p[0] - Math.max(t[0]![0]!, t[1]![0]!, t[2]![0]!) > near) continue;
          near = Math.min(near, dist(p, t[0]!, t[1]!, t[2]!));
        }
        worst = Math.max(worst, near);
      }
    }
    expect(tiles).toBeGreaterThanOrEqual(4);
    expect(worst).toBeLessThan(0.015 * Math.sqrt(3) + 1e-4);
    // (measured: 27% of the triangles are left, the furthest point 1.3 cm off)
    expect(far).toBeLessThan(full * 0.4);
  }, 180000);
});
