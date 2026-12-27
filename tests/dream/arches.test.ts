import { describe, expect, it } from 'vitest';
import type { TerrainChunk } from '../../src/terrain/ChunkGenerator';
import { ChunkGenerator } from '../../src/terrain/ChunkGenerator';
import { TILE, TileBaker, tileLayout, type TileGrid } from '../../src/terrain/TileBaker';
import type { Tunnel } from '../../src/terrain/Tunnels';
import { lineOf, LINES } from '../../src/dream/Lines';
import { rideWorld } from './lineRider';

const def = LINES.find((d) => d.arches)!, arch = def.arches![0]!, C = lineOf(def.face)!.centre;
const now = rideWorld(), K = Math.floor(arch.s / 260), B = Math.round((C + arch.off) / 200);
const own = (): Tunnel => now.features.tunnels.tunnels(K, B).find((t) => t.dream)!;

describe('a snow arch', () => {
  it('stands only where the lines are, and is handed out as the same list every time', () => {
    const list = now.features.tunnels.tunnels(K, B);
    expect(list.filter((t) => t.dream).length).toBe(def.arches!.filter((a) => Math.floor(a.s / 260) === K).length);
    expect(now.features.tunnels.tunnels(K, B)).toBe(list);
    expect(rideWorld({}).features.tunnels.tunnels(K, B).some((t) => t.dream)).toBe(false);
  });

  it('is there once where a mountain thread sent the section over', () => {
    const sent = structuredClone({ list: now.features.section(K, B), tunnels: now.features.tunnels.tunnels(K, B), walls: now.features.iceWalls(K, B) }), other = rideWorld();
    other.features.adoptSection(K, B, sent.list as never, sent.tunnels as never, sent.walls as never);
    expect(other.features.tunnels.tunnels(K, B).map((t) => t.id)).toEqual(now.features.tunnels.tunnels(K, B).map((t) => t.id));
    expect(other.features.section(K, B).length).toBe(now.features.section(K, B).length);
  });

  it('is ridden over and through: a floor on the gully\'s own snow, and a roof a rider crosses on', () => {
    const T = now.features.tunnels, height = (s: number, l: number): number => now.ground.heightLocal(s, l), bare = rideWorld({}).ground, t = own(), mid = (t.sa + t.sb) / 2;
    const top = height(mid, t.l), floor = T.floorUnder(mid, t.l, top - arch.hump, top, height);
    expect(top - bare.heightLocal(mid, t.l)).toBeGreaterThan(arch.hump * 0.9);
    expect(Math.abs(floor - bare.heightLocal(mid, t.l))).toBeLessThan(2);
    expect(top - floor).toBeGreaterThan(7.5);
    // (nothing under a rider on top but the snow they ride)
    expect(T.floorUnder(mid, t.l, top + 0.5, top, height)).toBeNaN();
  });

  // (as in tests/tunnels.test.ts: a patch too big for its tile would leave the arch standing open)
  it.each([[1.6, 1, 192, 2400, 1512, 2400], [2, 2, 220, 2400, 960, 1400]])('fits into the game\'s tiles (cell %s m)', (cell, rows, tileWidth, cap, cragCap, kickerCap) => {
    const { spline, features, ground } = now, decorate = (c: TerrainChunk, g: ChunkGenerator): void => features.decorate(c, g);
    const gen = new ChunkGenerator(spline, { seed: 1337, cell, width: 400, decorate, seam: now.shape }), tileLength = ground.chunkLength * rows;
    const grid = (tunnelCap: number): TileGrid => ({ seed: 1337, cell, ns: Math.round(tileLength / cell) + 1, nl: Math.round(tileWidth / cell) + 1, tileLength, tileWidth, yBias: 0, treeCap: 0, treeStride: 1, rockCap: 0, cragCap, tunnelCap, kickerCap });
    const small = grid(cap), big = grid(20000), baker = new TileBaker(gen, features, small), wide = new TileBaker(gen, features, big), t = own(), r = features.tunnels.reachOf(t);
    let tris = 0;
    for (let i = Math.floor((t.sa - r) / tileLength); i <= Math.floor((t.sb + r) / tileLength); i++) for (let li = Math.floor((t.l - r) / tileWidth); li <= Math.floor((t.l + r) / tileWidth); li++) {
      const a = new Float32Array(tileLayout(small).size), b = new Float32Array(tileLayout(big).size);
      for (const _ of baker.bake(a, i, li)) void _;
      for (const _ of wide.bake(b, i, li)) void _;
      expect(a[TILE.tunnelTris], `tile ${i}, ${li}`).toBe(b[TILE.tunnelTris]);
      tris += a[TILE.tunnelTris]!;
    }
    expect(tris).toBeGreaterThan(500);
    expect(tris).toBeLessThan(12000);
  }, 120000);
});
