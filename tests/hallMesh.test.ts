import { describe, expect, it } from 'vitest';
import { caveCrease, caveField, read } from '../src/terrain/halls/Cave';
import { cutRows, cutSpan, deepRows, fromCuts } from '../src/terrain/halls/HallCuts';
import { HallMesher, hallPieces, type HallPiece } from '../src/terrain/halls/HallMesher';
import { hallsOn } from '../src/terrain/halls/Halls';
import { TILE, TileBaker, type TileGrid, tileLayout } from '../src/terrain/TileBaker';
import { hallWorld } from './hallRider';

const { spline, features, terrain, height } = hallWorld();
const toWorld = (s: number, l: number, out: Float64Array): void => { spline.toWorldXZ(s, l, out); };
/** The near ring's tiles as the desktop and the headset have them, and the most triangles a hall's deep part may take there. */
const RINGS = [{ name: 'desktop', cell: 1.6, rows: 1, width: 192, most: 60000 }, { name: 'quest', cell: 2, rows: 2, width: 220, most: 39000 }];

/** Edges with a triangle on one side only. */
function openEdges(index: ArrayLike<number>, from: number, tris: number): [number, number][] {
  const n = new Map<number, number>(), at = (a: number, b: number): number => Math.min(a, b) * 2 ** 24 + Math.max(a, b);
  for (let q = from; q < from + tris * 3; q += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) { const k = at(index[q + a]!, index[q + b]!); n.set(k, (n.get(k) ?? 0) + 1); }
  return [...n].filter(([, c]) => c === 1).map(([k]) => [Math.floor(k / 2 ** 24), k % 2 ** 24]);
}

describe.each(RINGS)('the halls as the $name draws them', ({ cell, rows, width, most }) => {
  it.each(hallsOn(1337).map((c, i) => [i, c] as const))('hall %i: its deep part is closed but for its two cut rows, faces its air and is affordable', (_i, c) => {
    const mesher = new HallMesher((s) => features.runY(s), toWorld), n = hallPieces(c, cell), [first, last] = deepRows(c, cell), at = new Float64Array(2);
    const pieces: HallPiece[] = Array.from({ length: n }, (_, k) => mesher.piece(c, k, cell));
    const sOf = (p: HallPiece, v: number): number => { spline.project(p.pos[v * 3]! + p.x, p.pos[v * 3 + 2]! + p.z, c.sa + 250, at); return at[0]!; };
    let tris = 0, wrong = 0;
    pieces.forEach((p, k) => {
      expect(p.verts).toBeGreaterThan(500);
      tris += p.tris;
      // (its rows of cells: a vertex of the first lies within half a cell of row i0, of the last of row i1)
      const i0 = first + Math.round(((last - first) * k) / n), i1 = first + Math.round(((last - first) * (k + 1)) / n);
      const lower: number[] = [];
      for (const [a, b] of openEdges(p.index, 0, p.tris)) {
        const s = (sOf(p, a) + sOf(p, b)) / 2, top = Math.abs(s - i0 * cell) < cell * 1.2, low = Math.abs(s - i1 * cell) < cell * 1.2;
        expect(top || low, `piece ${k}: a hole at u ${(s - c.sa).toFixed(1)}`).toBe(true);
        if (low) lower.push(a, b);
      }
      // Its lower rim is the next one's upper rim, point for point.
      const next = pieces[k + 1];
      if (next) for (const v of lower) {
        let near = Infinity;
        for (let q = 0; q < next.verts; q++) near = Math.min(near, Math.hypot(p.pos[v * 3]! + p.x - next.pos[q * 3]! - next.x, p.pos[v * 3 + 1]! + p.y - next.pos[q * 3 + 1]! - next.y, p.pos[v * 3 + 2]! + p.z - next.pos[q * 3 + 2]! - next.z));
        expect(near).toBeLessThan(0.002);
      }
      for (let v = 0; v < p.verts; v += 3) {
        const x = p.pos[v * 3]! + p.x + p.normal[v * 3]! * 0.4, y = p.pos[v * 3 + 1]! + p.y + p.normal[v * 3 + 1]! * 0.4, z = p.pos[v * 3 + 2]! + p.z + p.normal[v * 3 + 2]! * 0.4;
        spline.project(x, z, c.sa + 250, at);
        const run = features.runY(at[0]!);
        if (caveField(c, at[0]!, at[1]!, y, run + 1e4, run) > 0) wrong++;
      }
      for (let q = 0; q < p.tris; q++) {
        const [a, b, d] = [p.index[q * 3]!, p.index[q * 3 + 1]!, p.index[q * 3 + 2]!], P = p.pos, N = p.normal;
        const e = [0, 1, 2].map((i) => P[b * 3 + i]! - P[a * 3 + i]!), f = [0, 1, 2].map((i) => P[d * 3 + i]! - P[a * 3 + i]!);
        const g = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!], m = [0, 1, 2].map((i) => N[a * 3 + i]! + N[b * 3 + i]! + N[d * 3 + i]!);
        // (two rows of corners on the crease at a wall's foot: a triangle of no width between them)
        if (Math.hypot(...g) > 0.04 && g[0]! * m[0]! + g[1]! * m[1]! + g[2]! * m[2]! < -0.5 * Math.hypot(...g)) wrong++;
      }
    });
    expect(wrong).toBeLessThan(tris * 0.001);
    expect(tris).toBeLessThan(most);
  });

  it.each(hallsOn(1337).map((c, i) => [i, c] as const))('hall %i: the mesh has corners on the crease at the foot of its walls all the way', (_i, c) => {
    const mesher = new HallMesher((s) => features.runY(s), toWorld), n = hallPieces(c, cell), at = new Float64Array(2), on = new Map<number, number>();
    for (let k = 0; k < n; k++) {
      const p = mesher.piece(c, k, cell);
      for (let v = 0; v < p.verts; v++) {
        spline.project(p.pos[v * 3]! + p.x, p.pos[v * 3 + 2]! + p.z, c.sa + 250, at);
        const row = Math.floor((at[0]! - c.sa) / cell);
        if (fromCuts(c, at[0]! - c.sa) < 30) continue;
        on.set(row, (on.get(row) ?? 0) + (Math.abs(caveCrease(c, at[0]!, at[1]!, p.pos[v * 3 + 1]! + p.y, features.runY(at[0]!))) < 0.02 ? 1 : 0));
      }
    }
    // (else the line between snow and ice there runs in saw teeth; two walls, so two corners a row)
    const rows = [...on.values()];
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.filter((q) => q < 2).length).toBeLessThan(rows.length * 0.02);
  });

  it('a kicker inside has its lip as one line of corners across its lane', () => {
    for (const c of hallsOn(1337)) for (const lip of c.lips ?? []) {
      const mesher = new HallMesher((s) => features.runY(s), toWorld), n = hallPieces(c, cell), at = new Float64Array(2), on: number[] = [];
      for (let k = 0; k < n; k++) {
        const p = mesher.piece(c, k, cell);
        for (let v = 0; v < p.verts; v++) {
          spline.project(p.pos[v * 3]! + p.x, p.pos[v * 3 + 2]! + p.z, c.sa + 250, at);
          const x = at[1]! - c.l;
          if (Math.abs(at[0]! - c.sa - lip.u) < 0.02 && Math.abs(x - lip.x) < 6 && Math.abs(p.pos[v * 3 + 1]! + p.y - features.runY(at[0]!) - read(c.ways[lip.lane]!.lane.f, lip.u)) < 2) on.push(x);
        }
      }
      on.sort((a, b) => a - b);
      expect(on.length).toBeGreaterThan(10 / cell);
      for (let i = 1; i < on.length; i++) expect(on[i]! - on[i - 1]!).toBeLessThan(cell * 1.6);
    }
  });

  it('every tile that meets an open cut lays it, and nothing gapes but at the cut rows', () => {
    const len = terrain.chunkLength * rows, grid: TileGrid = {
      seed: 1337, cell, ns: Math.round(len / cell) + 1, nl: Math.round(width / cell) + 1, tileLength: len, tileWidth: width,
      yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap: 960, tunnelCap: 2400, kickerCap: 1400,
    };
    let most2 = 0;
    const baker = new TileBaker(terrain, features, grid), at = tileLayout(grid), d = new Float32Array(at.size), w = new Float64Array(2), span = new Float64Array(4);
    for (const c of hallsOn(1337)) for (const end of [0, 1] as const) {
      const [u0, u1, x0, x1] = cutSpan(c, end, span) as unknown as [number, number, number, number], cut = cutRows(c, end, cell) * cell;
      for (let i = Math.floor((c.sa + u0) / len); i <= Math.floor((c.sa + u1) / len); i++) for (let li = Math.floor((c.l + x0) / width); li <= Math.floor((c.l + x1) / width); li++) {
        for (const _ of baker.bake(d, i, li)) void _;
        const s0 = i * len, l0 = li * width;
        if (d[TILE.tunnelTris]! === d[TILE.kickerTris]!) {
          // (none laid: then the cut does not bite into the snow here either)
          for (let s = Math.max(s0, end === 0 ? 0 : cut); s <= Math.min(s0 + len, end === 0 ? cut : Infinity); s += cell) for (let l = l0; l <= l0 + width; l += cell) {
            const h = height(s, l);
            expect(caveField(c, s, l, h - 0.8, h, features.runY(s)), `tile ${i}, ${li}: its cut did not fit`).toBeGreaterThan(0.4);
          }
          continue;
        }
        most2 = Math.max(most2, d[TILE.tunnelVerts]!);
        const first = grid.ns * grid.nl + 960;
        const sl = (v: number): [number, number] => {
          if (v < first) return [s0 + Math.floor(v / grid.nl) * cell, l0 + (v % grid.nl) * cell];
          spline.project(d[at.position + v * 3]! + d[TILE.x]!, d[at.position + v * 3 + 2]! + d[TILE.z]!, s0 + len / 2, w); return [w[0]!, w[1]!];
        };
        // The patch with the grid it leaves standing round it.
        const box = [0, 4, 8, 12, 16, 20].map((q) => (q === 0 ? TILE.tunnelBox : TILE.moreBoxes + q - 4)).map((q) => [d[q]!, d[q + 1]!, d[q + 2]!, d[q + 3]!]);
        const all: number[] = [];
        for (let r = 0; r < grid.ns - 1; r++) for (let q = 0; q < grid.nl - 1; q++) {
          if (box.some((b) => b[0]! >= 0 && r >= b[0]! && r <= b[1]! && q >= b[2]! && q <= b[3]!)) continue;
          const a = r * grid.nl + q; all.push(a, a + 1, a + grid.nl, a + 1, a + grid.nl + 1, a + grid.nl);
        }
        for (let q = 0; q < d[TILE.tunnelTris]! * 3; q++) all.push(d[at.tunnelIdx + q]!);
        // (along a mouth's sharp rim either side has corners of its own, on the very same points)
        const spot = new Map<string, number>();
        for (let q = 0; q < all.length; q++) {
          const v = all[q]!, k = [0, 1, 2].map((i) => d[at.position + v * 3 + i]!).join();
          if (v < first) continue;
          if (!spot.has(k)) spot.set(k, v);
          all[q] = spot.get(k)!;
        }
        for (const [a, b] of openEdges(all, 0, all.length / 3)) {
          const [sa, la] = sl(a), [sb, lb] = sl(b), s = (sa + sb) / 2, l = (la + lb) / 2;
          if (Math.min(s - s0, s0 + len - s, l - l0, l0 + width - l) < cell * 1.2) continue; // (the tile's own rim)
          const deep = Math.abs(s - cut) < cell * 2.2 && height(s, l) - (d[at.position + a * 3 + 1]! + d[TILE.y]!) > 1.5;
          expect(deep, `tile ${i}, ${li}: a hole at u ${(s - c.sa).toFixed(1)}, x ${(l - c.l).toFixed(1)}`).toBe(true);
        }
      }
    }
    expect(most2).toBeLessThan(2300);
  });
});
