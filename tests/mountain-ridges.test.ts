import { expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FACES } from '../src/terrain/MountainShape';
import { makeWorld } from '../src/terrain/MountainWorld';

const SEED = 1337, world = makeWorld(SEED, true), m = { ...world, shape: world.shape! };
m.features.attach(new ChunkGenerator(m.spline, { seed: SEED, seam: m.shape, decorate: (c, g) => { m.features.decorate(c, g); m.finish(c, g); }, depthAt: (s, l) => m.features.snowDepth(s, l) }));

it.each(Array.from({ length: FACES }, (_, i) => i))('builds nothing on a ridge and plenty on face %i', (i) => {
  let n = 0;
  const mid = Math.round(m.shape.faces[i]!.centre / 200);
  for (let k = 2; k < 14; k += 3) for (let q = -8; q <= 8; q++) for (const f of m.features.section(k, mid + q)) {
    if (f.kind === 'glade') continue;
    n++;
    for (const s of [f.s, f.s + f.length]) for (const l of [f.lateral - f.width / 2, f.lateral + f.width / 2]) expect(m.shape.onRidge(s, l)).toBe(false);
  }
  expect(n).toBeGreaterThan(60);
  for (let k = 2; k < 14; k++) for (let q = -20; q <= 20; q++) for (const t of m.features.tunnels.tunnels(k, mid + q)) {
    expect(Math.floor(t.sa / 260) - k).toBeLessThanOrEqual(1);
    expect(m.features.bandOf(t.l) - mid - q === 0).toBe(true);
    expect(m.shape.onRidge(t.sa, t.l)).toBe(false);
  }
});
