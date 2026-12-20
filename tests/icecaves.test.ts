import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { IceCaves, LEG } from '../src/terrain/IceCaves';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

function world(seed: number) {
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate, depthAt: (s, l) => fp.snowDepth(s, l) });
  terrain.getChunk(0);
  fp.attach(terrain);
  return { spline, fp, terrain, caves: new IceCaves(fp, terrain, spline, seed) };
}

describe('ice caves and windows', () => {
  const { spline, fp, terrain, caves } = world(1337);
  const found: { k: number; b: number }[] = [];
  let arches = 0;
  for (let k = 1; k <= 24; k++) for (const b of [-1, 0]) {
    if (caves.caves(k, b).length) found.push({ k, b });
    arches += caves.arches(k, b).length;
  }

  it('glacier and bowl lines carry caves, and jumps carry windows', () => {
    expect(found.length).toBeGreaterThan(0);
    expect(arches).toBeGreaterThan(0);
  });

  it('a rider rides straight through a cave; a wall pushes back without a crash, the roof turns a rise down', () => {
    const { k, b } = found[0]!;
    const c = caves.caves(k, b)[0]!;
    const w = new Float64Array(2), h = spline.heading((c.s0 + c.s1) / 2);
    const at = (s: number, l: number, up: number) => {
      spline.toWorldXZ(s, l, w);
      return { x: w[0]!, y: terrain.heightLocal(s, l) + up, z: w[1]! };
    };
    const mid = (c.s0 + c.s1) / 2;
    // Down the middle: untouched.
    const p = at(mid, c.l, 0.3), body = { position: { ...p }, velocity: { x: 0, y: 0, z: 0 } };
    caves.collide(body);
    expect(caves.bumped).toBe(false);
    expect(body.position).toEqual(p);
    // Into the wall at speed across: put back inside, the speed into it mostly gone.
    const q = at(mid, c.l + c.half + 0.2, 0.3);
    const wall = { position: { ...q }, velocity: { x: Math.cos(h) * 8, y: 0, z: Math.sin(h) * 8 } };
    caves.collide(wall);
    expect(caves.bumped).toBe(true);
    const back = (wall.position.x - q.x) * Math.cos(h) + (wall.position.z - q.z) * Math.sin(h);
    expect(back).toBeLessThan(0);
    expect(wall.velocity.x * Math.cos(h) + wall.velocity.z * Math.sin(h)).toBeLessThan(0);
    // Popping into the roof: under it again, falling.
    const r = at(mid, c.l, c.height - 1);
    const roof = { position: { ...r }, velocity: { x: 0, y: 5, z: 0 } };
    caves.collide(roof);
    expect(roof.velocity.y).toBeLessThan(0);
    expect(roof.position.y).toBeLessThan(r.y);
    expect(c.height).toBeGreaterThan(LEG + 4);
  });
});
