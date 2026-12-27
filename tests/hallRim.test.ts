import { describe, expect, it } from 'vitest';
import { type Cave, caveField, caveRim } from '../src/terrain/halls/Cave';
import { cutSpan } from '../src/terrain/halls/HallCuts';
import { hallsOn } from '../src/terrain/halls/Halls';
import { TILE, TileBaker, type TileGrid, tileLayout } from '../src/terrain/TileBaker';
import { hallWorld } from './hallRider';

const { spline, features, terrain, height } = hallWorld({ halls: true, winds: true });
const RINGS = [{ name: 'desktop', cell: 1.6, rows: 1, width: 192 }, { name: 'quest', cell: 2, rows: 2, width: 220 }];
type P3 = [number, number, number];
const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/** The field and the rim's own measure at p = (s, l, y): both 0 on the rim. */
function both(c: Cave, p: P3): [number, number] { const h = height(p[0], p[1]), run = features.runY(p[0]); return [caveField(c, ...p, h, run), caveRim(c, ...p, h, run)]; }

/** The point of the solid rim nearest to p, about, or null. */
function onRim(c: Cave, p0: P3): P3 | null {
  const p: P3 = [...p0];
  for (let n = 0; n < 12; n++) {
    const [f, r] = both(c, p);
    if (!(Math.abs(r) < 6)) return null;
    if (Math.abs(f) < 1e-3 && Math.abs(r) < 1e-3) return p;
    const gf: number[] = [], gr: number[] = [];
    for (let k = 0; k < 3; k++) { const a: P3 = [...p], b: P3 = [...p]; a[k]! += 0.05; b[k]! -= 0.05; const A = both(c, a), B = both(c, b); gf.push((A[0] - B[0]) * 10); gr.push((A[1] - B[1]) * 10); }
    const ff = dot(gf, gf), fr = dot(gf, gr), rr = dot(gr, gr), det = ff * rr - fr * fr;
    if (!(det > 1e-4)) return null;
    for (let k = 0; k < 3; k++) p[k]! -= ((f * rr - r * fr) * gf[k]! + (r * ff - f * fr) * gr[k]!) / det;
  }
  return null;
}

/** How far p is from the line a-b. */
function off(p: P3, a: P3, b: P3): number {
  const e = [0, 1, 2].map((k) => b[k]! - a[k]!), g = [0, 1, 2].map((k) => p[k]! - a[k]!), t = Math.max(0, Math.min(1, dot(g, e) / (dot(e, e) || 1)));
  return Math.hypot(g[0]! - e[0]! * t, g[1]! - e[1]! * t, g[2]! - e[2]! * t);
}

describe.each(RINGS)('the rims of the halls\' mouths as the $name draws them', ({ cell, rows, width }) => {
  const len = terrain.chunkLength * rows, grid: TileGrid = {
    seed: 1337, cell, ns: Math.round(len / cell) + 1, nl: Math.round(width / cell) + 1, tileLength: len, tileWidth: width,
    yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap: 960, tunnelCap: 2400, kickerCap: 1400,
  };
  const baker = new TileBaker(terrain, features, grid), at = tileLayout(grid), d = new Float32Array(at.size), w = new Float64Array(2), span = new Float64Array(4);

  it.each(hallsOn(1337, true).flatMap((c, i) => ([0, 1] as const).map((end) => [i, end, c] as const)))('hall %i, end %i: runs along the solid one, and next to none of its triangles is lit from behind', (_i, end, c) => {
    const [u0, u1, x0, x1] = cutSpan(c, end, span) as unknown as [number, number, number, number], lines: [P3, P3][] = [];
    let wrong = 0, torn = 0;
    for (let i = Math.floor((c.sa + u0) / len); i <= Math.floor((c.sa + u1) / len); i++) for (let li = Math.floor((c.l + x0) / width); li <= Math.floor((c.l + x1) / width); li++) {
      for (const _ of baker.bake(d, i, li)) void _;
      const pos = (v: number): number[] => [0, 1, 2].map((k) => d[at.position + v * 3 + k]!), normal = (v: number): number[] => [0, 1, 2].map((k) => d[at.normal + v * 3 + k]!);
      const ways = new Set<string>();
      for (let q = 0; q < d[TILE.tunnelTris]!; q++) {
        const v = [0, 1, 2].map((k) => d[at.tunnelIdx + q * 3 + k]!), P = v.map(pos), N = v.map(normal);
        const p = P.map((a): P3 => { spline.project(a[0]! + d[TILE.x]!, a[2]! + d[TILE.z]!, i * len + len / 2, w); return [w[0]!, w[1]!, a[1]! + d[TILE.y]!]; });
        // (two corners on one point: no triangle to see, no edge to share; and a bored tunnel can lie in the same tile)
        const K = P.map((a) => a.join()), here = p.every((a) => a[0] > c.sa + u0 && a[0] < c.sa + u1 && a[1] > c.l + x0 && a[1] < c.l + x1);
        if (here && new Set(K).size === 3) for (let k = 0; k < 3; k++) { const way = `${K[k]!} ${K[(k + 1) % 3]!}`; if (ways.has(way)) torn++; ways.add(way); }
        for (let k = 0; k < 3; k++) if (Math.abs(both(c, p[k]!)[1]) < 3) lines.push([p[k]!, p[(k + 1) % 3]!]);
        if (!p.some((a) => Math.abs(both(c, a)[1]) < 0.05)) continue;
        const e = [0, 1, 2].map((k) => P[1]![k]! - P[0]![k]!), f = [0, 1, 2].map((k) => P[2]![k]! - P[0]![k]!);
        const g = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!], area = Math.hypot(...g);
        if (area > 0.02 && dot(g, [0, 1, 2].map((k) => N[0]![k]! + N[1]![k]! + N[2]![k]!)) < -0.3 * area) wrong++;
      }
    }
    const rim = lines.map(([a]) => onRim(c, a)).filter((p) => p !== null);
    expect(rim.length).toBeGreaterThan(200);
    const far = rim.map((p) => { let m = Infinity; for (const [a, b] of lines) m = Math.min(m, off(p, a, b)); return m; }).sort((a, b) => a - b);
    // (with its corners between the cells' crossings, as the plain ground has them, a tenth of it lay 0.4 m and more off on the desktop, 0.5 to 1.6 m on the headset)
    expect(far[Math.floor(far.length * 0.9)]).toBeLessThan(0.2);
    expect(far[Math.floor(far.length * 0.98)]).toBeLessThan(0.35);
    // Two triangles run along the edge they share in opposite ways, or one of them is turned round and shows as a hole.
    expect(torn).toBe(0);
    // (a few where the snow over a mouth has a step of its own)
    expect(wrong).toBeLessThan(12);
  });
});
