import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TILE, TileBaker, tileLayout, type TileGrid } from '../src/terrain/TileBaker';
import { TUBE_H, TUBE_W, TUNNEL_OPTS, type Tunnel } from '../src/terrain/Tunnels';
import { RAIL_OFF, RAIL_TOP, TunnelRails } from '../src/terrain/TunnelRails';

TUNNEL_OPTS.dug = true; // the dug systems are tested ahead of being switched on in the game
const seed = 1337;
const spline = new SlopeSpline({ seed });
const features = new FeaturePlacer(seed);
const decorate = features.decorate;
const ground = new ChunkGenerator(spline, { seed, decorate, depthAt: (s, l) => features.snowDepth(s, l) });
features.attach(ground);
const height = (s: number, l: number): number => ground.heightLocal(s, l);

/** The first spur tunnel (dug = false) or dug system (dug = true) down the faces. */
function firstTunnel(dug = false): Tunnel {
  for (let k = 1; k < 80; k++) for (let b = -2; b <= 2; b++) {
    for (const t of features.tunnels.tunnels(k, b)) if ((t.dig > 0) === dug) return t;
  }
  throw new Error('no tunnel');
}

describe('tunnels', () => {
  it('runs through spurs on the open faces, and long dug systems under them', () => {
    let spurs = 0, dug = 0, longest = 0;
    for (let k = 1; k <= 60; k++) for (let b = -2; b <= 2; b++) {
      for (const t of features.tunnels.tunnels(k, b)) {
        if (t.dig > 0) { dug++; longest = Math.max(longest, t.sb - t.sa); } else spurs++;
      }
    }
    expect(spurs).toBeGreaterThanOrEqual(15);
    expect(dug).toBeGreaterThanOrEqual(4);
    expect(longest).toBeGreaterThanOrEqual(240);
  }, 120000);

  it('a dug system: one mouth, two routes that part, cross over and under with ice between, and meet again', () => {
    const t = firstTunnel(true), tn = features.tunnels;
    expect(t.routes.length).toBe(2);
    const [r0, r1] = t.routes as [typeof t.routes[0], typeof t.routes[0]];
    // One mouth at each end: both routes there, on one floor.
    for (const s of [t.sa, t.sb]) {
      const c0 = tn.at(t, r0, s).c, f0 = tn.at(t, r0, s).rise, c1 = tn.at(t, r1, s).c, f1 = tn.at(t, r1, s).rise;
      expect(Math.abs(c0 - c1)).toBeLessThan(0.01);
      expect(Math.abs(f0 - f1)).toBeLessThan(0.01);
    }
    // At each crossing the lifted route's floor clears the other's vault by over 2 m of ice.
    const len = t.sb - t.sa;
    for (let m = 1; m < t.waves; m++) {
      const s = t.sa + (m * len) / t.waves;
      const lo = tn.floorAt(t, s, height, t.l, r0), hi = tn.floorAt(t, s, height, t.l, r1);
      expect(hi - (lo + TUBE_H)).toBeGreaterThan(2);
      const top = height(s, t.l);
      expect(top - (hi + TUBE_H)).toBeGreaterThan(1.5); // and a roof over the upper one
      // The board rides the floor of the route it is in.
      expect(Math.abs(tn.floorUnder(s, t.l, hi + 1, top) - hi)).toBeLessThan(0.15);
      expect(Math.abs(tn.floorUnder(s, t.l, lo + 1, top) - lo)).toBeLessThan(0.15);
    }
    // Deep under the slope between the mouths, and the slope over it untouched.
    const mid = t.sa + len / 2 + 3, c = tn.at(t, r0, mid).c, top = height(mid, c);
    expect(top - tn.floorAt(t, mid, height, c, r0)).toBeGreaterThan(TUBE_H + 3);
    expect(Number.isNaN(tn.floorUnder(mid, c, top + 1, top))).toBe(true);
  }, 60000);

  it('a long system opens into an ice hall with a kicker that sends the rider flying', () => {
    let t: Tunnel | null = null;
    for (let k = 1; k < 80 && !t; k++) for (let b = -2; b <= 2 && !t; b++) {
      for (const x of features.tunnels.tunnels(k, b)) if (x.routes.some((r) => !Number.isNaN(r.kick))) t = x;
    }
    expect(t).not.toBeNull();
    const r = t!.routes.find((q) => !Number.isNaN(q.kick))!, tn = features.tunnels;
    const lip = t!.sa + r.kick, c = tn.at(t!, r, lip).c;
    expect(tn.lipAt(lip, c)).toBe(true);
    expect(tn.at(t!, r, lip).w).toBeGreaterThan(TUBE_W + 2);
    // The lip stands over the floor before it, and the landing falls away below it.
    const f = (s: number): number => tn.floorAt(t!, s, height, tn.at(t!, r, s).c, r) - features.runY(s);
    expect(f(lip) - f(lip - 9)).toBeGreaterThan(-1);
    expect(f(lip) - f(lip + 14)).toBeGreaterThan(3);
  }, 60000);

  it('knows the whole length of a spur as tunnel, also where its roof is thick', () => {
    const t = firstTunnel(), tn = features.tunnels;
    for (let s = t.sa + 1; s < t.sb; s += 4) expect(tn.onSystem(s, tn.at(t, t.routes[0]!, s).c, 2)).toBe(true);
    // (overTube, about thin roofs only, does not: a track on the spur's top was let through by it)
    expect(tn.overTube((t.sa + t.sb) / 2, tn.at(t, t.routes[0]!, (t.sa + t.sb) / 2).c, 2)).toBe(false);
  });

  it('rides the tube floor inside and the spur top over it; walls push, never trap', () => {
    const t = firstTunnel(false), s = (t.sa + t.sb) / 2, c = features.tunnels.at(t, t.routes[0]!, s).c;
    const top = ground.heightLocal(s, c), floor = features.tunnels.floorAt(t, s, height, c);
    expect(top - floor).toBeGreaterThan(TUBE_H + 3);
    const f = features.tunnels.floorUnder(s, c, floor + 1, top, height);
    expect(Math.abs(f - floor)).toBeLessThan(0.15);
    expect(Number.isNaN(features.tunnels.floorUnder(s, c, top + 1, top, height))).toBe(true);
    const out = new Float64Array(3);
    expect(features.tunnels.wallPush(s, c, floor + 1, top, height, out)).toBe(0);
    const d = features.tunnels.wallPush(s, c + TUBE_W + 0.5, floor + 1, top, height, out);
    expect(d).toBeGreaterThan(0);
    expect(out[1]).toBeLessThan(-0.5); // back toward the line
    expect(features.tunnels.wallPush(s, c, floor + TUBE_H + 0.5, top, height, out)).toBeGreaterThan(0);
    expect(out[2]).toBeLessThan(-0.5); // the vault pushes down
  });

  it('some spurs carry a steel rail down their middle, on the floor, with the tube clear around it', () => {
    const rails = new TunnelRails(null, features.tunnels, spline), tn = features.tunnels, loc = new Float64Array(2);
    let n = 0, free = 0;
    for (let k = 1; k <= 60; k++) for (let b = -2; b <= 2; b++) for (const t of tn.tunnels(k, b)) {
      if (t.dig > 0) continue;
      const got = rails.railsOf(t);
      if (got.length === 0) { free++; continue; } // (most are left free for riding)
      expect(got.length).toBe(1);
      const r = got[0]!;
      expect(r.u0).toBeGreaterThanOrEqual(18); // clear of the mouths' ease-in
      expect(r.u1).toBeLessThanOrEqual(t.sb - t.sa - 18);
      for (const piece of r.rails) for (const p of [piece.a, piece.b]) {
        spline.project(p.x, p.z, t.sa, loc);
        const s = loc[0]!, l = loc[1]!, top = height(s, l), c = tn.at(t, t.routes[0]!, s).c;
        expect(p.y - tn.floorAt(t, s, height, l)).toBeCloseTo(RAIL_TOP, 1);
        expect(Math.abs(Math.abs(l - c) - RAIL_OFF)).toBeLessThan(0.3);
        // air over the bar up to head height, and on the line beside it
        expect(tn.solid(s, l, p.y + 2 - top, top, [t])).toBeLessThan(-0.5);
        const o = 2 * c - l, fo = tn.floorAt(t, s, height, o);
        expect(tn.solid(s, o, fo + 1 - height(s, o), height(s, o), [t])).toBeLessThan(-0.5);
      }
      n++;
    }
    expect(n).toBeGreaterThanOrEqual(6);
    expect(free).toBeGreaterThan(n);
  }, 120000);

  it.each([[false, 1.6, 1, 2000], [false, 2, 2, 2400], [true, 1.6, 1, 2000], [true, 2, 2, 2400]])('meshes one watertight cave-and-mountain surface across tiles (dug %s, cell %s m, %s rows, %s spare vertices)', (dug, cellArg, rows, cap) => {
    const t = firstTunnel(dug);
    const cell = cellArg, tileLength = ground.chunkLength * rows, tileWidth = 64;
    const gen = new ChunkGenerator(spline, { seed, cell, width: 400, decorate });
    void TUBE_W;
    const grid: TileGrid = {
      seed, cell, ns: Math.round(tileLength / cell) + 1, nl: Math.round(tileWidth / cell) + 1, tileLength, tileWidth,
      yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap: 64, tunnelCap: cap,
    };
    const baker = new TileBaker(gen, features, grid), at = tileLayout(grid);
    const lc = Math.floor(t.l / tileWidth), li0 = lc - 1, li1 = lc + 1;
    // (one more row each end, whose own edges are not judged: another tunnel may start just past this one)
    const i0 = Math.floor(t.sa / tileLength) - 2, i1 = Math.floor(t.sb / tileLength) + 2;
    const key = new Map<string, number>();
    const edges = new Map<string, number>();
    let ids = 0, patched = 0, degenerate = 0;
    const border = new Set<number>();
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
        if (i === i0 || i === i1) border.add(id);
        if (v < ns * nl) {
          const r = Math.floor(v / nl), c = v % nl;
          if ((i === i0 && r === 0) || (i === i1 && r === ns - 1) || (li === li0 && c === 0) || (li === li1 && c === nl - 1)) border.add(id);
        }
        return id;
      };
      const face = (a: number, b: number, c: number): void => {
        const A = vid(a), B = vid(b), C = vid(c);
        if (A === B || B === C || A === C) { degenerate++; return; }
        for (const [p, q] of [[A, B], [B, C], [C, A]] as const) {
          const e = p < q ? `${p}-${q}` : `${q}-${p}`;
          edges.set(e, (edges.get(e) ?? 0) + 1);
        }
      };
      for (let r = 0; r < ns - 1; r++) for (let c = 0; c < nl - 1; c++) {
        if (tris > 0 && r >= qi0 && r <= qi1 && c >= qj0 && c <= qj1) continue;
        if (tris > 0 && [0, 4, 8, 12, 16].some((q) => d[TILE.moreBoxes + q]! >= 0 && r >= d[TILE.moreBoxes + q]! && r <= d[TILE.moreBoxes + q + 1]! && c >= d[TILE.moreBoxes + q + 2]! && c <= d[TILE.moreBoxes + q + 3]!)) continue;
        const a = r * nl + c, b = a + 1, dd = a + nl, e = dd + 1;
        face(a, b, dd); face(b, e, dd);
      }
      for (let q = 0; q < tris; q++) {
        const o = at.tunnelIdx + q * 3;
        for (let z = 0; z < 3; z++) expect(d[o + z]!).toBeLessThan(ns * nl + 64 + grid.tunnelCap!);
        face(d[o]!, d[o + 1]!, d[o + 2]!);
      }
    }
    expect(patched).toBeGreaterThanOrEqual(2);
    expect(degenerate).toBeLessThanOrEqual(4); // (a sliver where two crossings meet: drawn as nothing)
    let open = 0, over = 0;
    for (const [e, n] of edges) {
      const [p, q] = e.split('-').map(Number) as [number, number];
      if (n === 1 && !border.has(p) && !border.has(q)) open++;
      if (n > 2) over++;
    }
    expect(open).toBe(0);
    // (Surface Nets can pinch where the spur's roof thins at a mouth to under a cell, and where the
    // blade of ice between two parting routes is still thinner than one: a few shared edges, no holes.)
    expect(over).toBeLessThanOrEqual(dug ? 24 : 8);
  }, 120000);

  // A patch too big for its tile is dropped, and the tile is drawn without its piece of tunnel: the
  // tunnel then stands open at that tile's edge. The game's own tiles must fit every spur, two in one
  // tile included (desktop 192 x 32 m at 1.6 m, Quest 220 x 64 m at 2 m; TerrainRenderer's caps).
  it.each([[1.6, 1, 192, 2400, 1512, 2400], [2, 2, 220, 2400, 960, 1400]])('fits every tunnel into the game\'s tiles (cell %s m)', (cell, rows, tileWidth, cap, cragCap, kickerCap) => {
    const gen = new ChunkGenerator(spline, { seed, cell, width: 400, decorate });
    const tileLength = ground.chunkLength * rows;
    const grid = (tunnelCap: number): TileGrid => ({
      seed, cell, ns: Math.round(tileLength / cell) + 1, nl: Math.round(tileWidth / cell) + 1, tileLength, tileWidth,
      yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap, tunnelCap, kickerCap, // (the kickers' patches beside the tunnels', as in the game)
    });
    const g = grid(cap), baker = new TileBaker(gen, features, g), at = tileLayout(g);
    const big = grid(20000), bigBaker = new TileBaker(gen, features, big), bigAt = tileLayout(big);
    const tiles = new Set<string>();
    for (let k = 1; k < 24; k++) for (let b = -2; b <= 2; b++) for (const t of features.tunnels.tunnels(k, b)) {
      const r = features.tunnels.reachOf(t);
      for (let i = Math.floor((t.sa - r) / tileLength); i <= Math.floor((t.sb + r) / tileLength); i++) {
        for (let li = Math.floor((t.l - r) / tileWidth); li <= Math.floor((t.l + r) / tileWidth); li++) tiles.add(`${i},${li}`);
      }
    }
    expect(tiles.size).toBeGreaterThan(20);
    let patched = 0;
    for (const key of tiles) {
      const [i, li] = key.split(',').map(Number) as [number, number];
      const d = new Float32Array(at.size);
      for (const _ of baker.bake(d, i, li)) void _;
      if (d[TILE.tunnelTris]! > 0) {
        patched++;
        // Every triangle faces from the snow into the air: one folded over is culled from the
        // tunnel side and reads as a hole in its wall.
        const P = d.subarray(at.position), ox = d[TILE.x]!, oy = d[TILE.y]!, oz = d[TILE.z]!, list = features.tunnels.within(i * tileLength - 40, (i + 1) * tileLength + 40, li * tileWidth - 40, (li + 1) * tileWidth + 40, []);
        const fieldAt = (x: number, y: number, z: number): number => {
          const sl = spline.project(x + ox, z + oz, i * tileLength, new Float64Array(2)), s = sl[0]!, l = sl[1]!, h = ground.heightLocal(s, l);
          return features.tunnels.solid(s, l, y + oy - h, h, list);
        };
        let folded = 0, where = '';
        // (the tunnel's own faces: a kicker's patch after them is judged in kicker-terrain.test)
        for (let q = 0; q < d[TILE.tunnelTris]! - d[TILE.kickerTris]!; q++) {
          const k0 = d[at.tunnelIdx + q * 3]! * 3, k1 = d[at.tunnelIdx + q * 3 + 1]! * 3, k2 = d[at.tunnelIdx + q * 3 + 2]! * 3;
          const ux = P[k1]! - P[k0]!, uy = P[k1 + 1]! - P[k0 + 1]!, uz = P[k1 + 2]! - P[k0 + 2]!;
          const wx = P[k2]! - P[k0]!, wy = P[k2 + 1]! - P[k0 + 1]!, wz = P[k2 + 2]! - P[k0 + 2]!;
          let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
          const n = Math.hypot(nx, ny, nz);
          if (n < 1e-6) continue;
          nx *= 0.5 / n; ny *= 0.5 / n; nz *= 0.5 / n;
          const cx = (P[k0]! + P[k1]! + P[k2]!) / 3, cy = (P[k0 + 1]! + P[k1 + 1]! + P[k2 + 1]!) / 3, cz = (P[k0 + 2]! + P[k1 + 2]! + P[k2 + 2]!) / 3;
          // (on the surface, not a chord across a sharp rim, and solid in front of it, air behind)
          if (Math.abs(fieldAt(cx, cy, cz)) < 0.15 && fieldAt(cx + nx, cy + ny, cz + nz) > 0.1 && fieldAt(cx - nx, cy - ny, cz - nz) < -0.1) {
            folded++;
            const sl = spline.project(cx + ox, cz + oz, i * tileLength, new Float64Array(2)), h = ground.heightLocal(sl[0]!, sl[1]!);
            where = ` at s ${sl[0]!.toFixed(1)} l ${sl[1]!.toFixed(1)} ${(cy + oy - h).toFixed(1)} m under the snow, normal y ${(2 * ny).toFixed(2)}`;
          }
        }
        expect(folded, `tile ${key} folded${where}`).toBe(0);
        continue;
      }
      // (no patch: only right where the tunnel's field leaves this tile's surface as it is)
      const e = new Float32Array(bigAt.size);
      for (const _ of bigBaker.bake(e, i, li)) void _;
      expect(e[TILE.tunnelTris], `tile ${key}`).toBe(0);
    }
    expect(patched).toBeGreaterThan(20);
  }, 300000);
});
