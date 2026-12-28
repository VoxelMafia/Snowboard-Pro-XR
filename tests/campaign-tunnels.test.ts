import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { TILE, TileBaker, tileLayout, type TileGrid } from '../src/terrain/TileBaker';

const seed = 1337, { spline, features, shape, finish } = campaignWorld(seed, true);
const decorate: NonNullable<ConstructorParameters<typeof ChunkGenerator>[1]>['decorate'] = (c, g) => { features.decorate(c, g); finish(c, g); };
const ground = new ChunkGenerator(spline, { seed, seam: shape, decorate, depthAt: (s, l) => features.snowDepth(s, l) });
features.attach(ground);
const tubes = TRACKS.flatMap((d, n) => trackNo(n)!.tunnels.map((t, i) => [`${d.id} ${i + 1}`, t] as const));

/** The tunnels the campaign's tracks lay (Tunnel.bore): open all the way, and drawn whole in the game's own tiles. */
describe.runIf(tubes.length > 0).each(tubes)('tunnel %s', (_, t) => {
  const height = (s: number, l: number): number => ground.heightLocal(s, l), tn = features.tunnels;

  it('is found by the mountain, open from end to end, under a whole roof', () => {
    expect(tn.within(t.sa, t.sb, t.l - 5, t.l + 5, [])).toContain(t);
    for (const r of t.routes) for (let s = t.sa + 2; s < t.sb - 1; s += 3) {
      const c = tn.at(t, r, s).c, h = height(s, c), f = tn.floorAt(t, s, height, c, r);
      for (const up of [0.6, 1.8, 3.4]) expect(tn.solid(s, c, f + up - h, h, [t]), `${s - t.sa} m in, ${up} m up`).toBeLessThan(0);
      if (s > t.sa + t.bore!.rise && s < t.sb - t.bore!.fall) expect(h - f - t.bore!.ht, `roof ${s - t.sa} m in`).toBeGreaterThan(2);
    }
  });

  // (desktop and Quest tiles, TerrainRenderer's caps)
  it.each([[1.6, 192, 1512, 2400], [2, 220, 960, 1400]])('is one whole surface at %s m', (cell, tileWidth, cragCap, kickerCap) => {
    const tileLength = ground.chunkLength * (cell === 2 ? 2 : 1), gen = new ChunkGenerator(spline, { seed, seam: shape, cell, width: 400, decorate });
    const g: TileGrid = { seed, cell, ns: Math.round(tileLength / cell) + 1, nl: Math.round(tileWidth / cell) + 1, tileLength, tileWidth, yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap, tunnelCap: 2400, kickerCap };
    const baker = new TileBaker(gen, features, g), at = tileLayout(g), reach = tn.reachOf(t);
    const i0 = Math.floor((t.sa - reach) / tileLength) - 1, i1 = Math.floor((t.sb + reach) / tileLength) + 1, j0 = Math.floor((t.l - reach) / tileWidth), j1 = Math.floor((t.l + reach) / tileWidth);
    const ids = new Map<string, number>(), same = new Map<string, number>(), edges = new Map<string, number>(), border = new Set<number>();
    let most = 0, patched = 0;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const d = new Float32Array(at.size), { ns, nl } = g;
      for (const _ of baker.bake(d, i, j)) void _;
      const tris = d[TILE.tunnelTris]!, box = [d[TILE.tunnelBox]!, d[TILE.tunnelBox + 1]!, d[TILE.tunnelBox + 2]!, d[TILE.tunnelBox + 3]!];
      if (tris > 0) patched++;
      most = Math.max(most, d[TILE.tunnelVerts]!);
      const id = (v: number): number => {
        const p = at.position + v * 3, w = [TILE.x, TILE.y, TILE.z].map((o, q) => d[p + q]! + d[o]!), key = w.map((q) => Math.round(q * 100)).join();
        let n = ids.get(key) ?? same.get(key);
        // (the same corner made by two tiles can be a millimetre apart, and round to another centimetre)
        if (n === undefined) for (let q = 0; q < 8 && n === undefined; q++) n = ids.get(w.map((x, a) => Math.round(x * 100 + (q >> a & 1 ? 0.2 : -0.2))).join());
        if (n === undefined) ids.set(key, (n = ids.size)); else if (!ids.has(key)) same.set(key, n);
        const c = v % nl;
        if (i === i0 || i === i1 || (v < ns * nl && ((j === j0 && c === 0) || (j === j1 && c === nl - 1)))) border.add(n);
        return n;
      };
      const face = (...v: number[]): void => {
        const q = v.map(id);
        if (q[0] === q[1] || q[1] === q[2] || q[0] === q[2]) return;
        for (let e = 0; e < 3; e++) { const a = q[e]!, b = q[(e + 1) % 3]!, k = a < b ? `${a}-${b}` : `${b}-${a}`; edges.set(k, (edges.get(k) ?? 0) + 1); }
      };
      for (let r = 0; r < ns - 1; r++) for (let c = 0; c < nl - 1; c++) {
        if (tris > 0 && r >= box[0]! && r <= box[1]! && c >= box[2]! && c <= box[3]!) continue;
        if (tris > 0 && [0, 4, 8, 12, 16].some((q) => d[TILE.moreBoxes + q]! >= 0 && r >= d[TILE.moreBoxes + q]! && r <= d[TILE.moreBoxes + q + 1]! && c >= d[TILE.moreBoxes + q + 2]! && c <= d[TILE.moreBoxes + q + 3]!)) continue;
        const a = r * nl + c;
        face(a, a + 1, a + nl); face(a + 1, a + nl + 1, a + nl);
      }
      for (let q = 0; q < tris; q++) face(d[at.tunnelIdx + q * 3]!, d[at.tunnelIdx + q * 3 + 1]!, d[at.tunnelIdx + q * 3 + 2]!);
    }
    let open = 0, where = '';
    const names = [...ids.keys()];
    for (const [e, n] of edges) if (n === 1 && !e.split('-').some((v) => border.has(Number(v)))) {
      const [x, y, z] = names[Number(e.split('-')[0])]!.split(',').map((v) => Number(v) / 100), sl = spline.project(x!, z!, t.sa, new Float64Array(2));
      if (Math.abs(sl[1]! - t.l) > reach + 4) continue; // (far beside it the grid is the plain slope's)
      open++;
      where += ` ${(sl[0]! - t.sa).toFixed(1)} m in, ${(sl[1]! - tn.at(t, t.routes[0]!, Math.min(t.sb, Math.max(t.sa, sl[0]!))).c).toFixed(1)} across, ${(y! - height(sl[0]!, sl[1]!)).toFixed(1)} up;`;
    }
    // (a patch that finds no room is left out, and the tunnel then has a hole as long as the tile)
    expect(patched).toBeGreaterThanOrEqual(Math.floor((t.sb - t.sa) / tileLength));
    expect(open, `open edges; fullest tile ${most} of 2400 spare vertices;${where}`).toBe(0);
  }, 120_000);
});
