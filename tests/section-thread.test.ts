import { describe, expect, it } from 'vitest';
import { heliPeaks } from '../src/progress/Progress';
import { makeRoads } from '../src/progress/RoadWorld';
import { CarSave } from '../src/progress/CarSave';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

/** The riding thread's placer, set up as main.ts sets it up. */
function riding(seed: number): FeaturePlacer {
  const spline = new SlopeSpline({ seed });
  const features = new FeaturePlacer(seed);
  const flags = new Map<string, string>();
  const car = new CarSave(seed, spline, features, { get: (k) => flags.get(k) ?? null, set: (k, v) => void flags.set(k, v) }, SPAWN_S, SPAWN_L);
  const terrain = new ChunkGenerator(spline, {
    seed, decorate: (c, g) => { features.decorate(c, g); car.decorate(c, g); },
    surfaceAt: (s, l) => features.surfaceAt(s, l), lipAt: (s, l) => features.lipAt(s, l), depthAt: (s, l) => features.snowDepth(s, l),
  });
  features.attach(terrain);
  return features;
}

/** The mountain thread's placer, set up as MountainWorker.ts sets it up. */
function mountain(seed: number): FeaturePlacer {
  const spline = new SlopeSpline({ seed });
  const features = new FeaturePlacer(seed);
  const { roads, pads } = makeRoads(seed, spline, features, heliPeaks(SPAWN_S, SPAWN_L), SPAWN_S);
  const ground = new ChunkGenerator(spline, { seed, decorate: (c, g) => { features.decorate(c, g); pads.decorate(c, g); roads.decorate(c, g); }, depthAt: (s, l) => features.snowDepth(s, l) });
  features.attach(ground);
  return features;
}

describe('sections laid out on the mountain thread', () => {
  it('are the very sections the riding thread would lay out itself, kickers and all, once sent across', () => {
    for (const seed of [1, 7, 42]) {
      const here = riding(seed), there = mountain(seed), adopted = riding(seed);
      for (const k of [2, 5, 9]) for (const b of [-2, 0, 1, 3]) {
        // (sent across the way postMessage sends it)
        const sent = structuredClone({ list: there.section(k, b), tunnels: there.tunnels.tunnels(k, b) });
        adopted.adoptSection(k, b, sent.list as never, sent.tunnels as never);
        expect(adopted.tunnels.tunnels(k, b)).toEqual(here.tunnels.tunnels(k, b));
        expect(adopted.section(k, b)).toEqual(here.section(k, b));
        expect(adopted.kickers(k, b)).toEqual(here.kickers(k, b));
      }
    }
  }, 120_000);
});

describe('props on the faces', () => {
  it('no snow-capped stumps and no loose granite: only glacier ice lies about as a boulder', () => {
    for (const seed of [1, 7, 42]) {
      const fp = riding(seed);
      for (let k = 2; k < 12; k++) for (let b = -3; b <= 3; b++) expect(fp.section(k, b).filter((f) => f.stump)).toEqual([]);
      for (let c = 2; c < 30; c++) for (let b = -2; b <= 2; b++) for (const r of fp.rocks(c, b)) expect(r.ice === true && !r.stump).toBe(true);
    }
  }, 120_000);
});
