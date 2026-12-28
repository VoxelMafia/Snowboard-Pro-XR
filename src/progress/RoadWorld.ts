import { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { HeliPads } from './HeliPads';
import type { HeliPeak } from './Progress';
import { RoadGaps } from './RoadGaps';
import { PassRoads } from './Roads';

/**
 * Pass roads levelled against the mountain as it is without them (relief, features and heli peaks):
 * a second, road-free terrain sampled along each road. Pure in (s, l), so every chunk, at any cell
 * size, sees the same roads.
 */
export function makeRoads(seed: number, spline: SlopeSpline, features: FeaturePlacer & { trackShare?(s: number, l: number): number }, peaks: readonly HeliPeak[], spawnS: number): { roads: PassRoads; pads: HeliPads; reference: ChunkGenerator } {
  const pads = new HeliPads(peaks);
  // (Its cell is a hair over 1 m so FeaturePlacer keeps the game's own terrain as the one it reads.)
  const reference = new ChunkGenerator(spline, { seed, cell: 1.0001, decorate: (c, g) => { features.decorate(c, g); pads.decorate(c, g); },
    decorateSteps: function* (c, g) { yield* features.decorateSteps(c, g); pads.decorate(c, g); } });
  const roads = new PassRoads(seed, { natural: (s, l) => reference.heightLocal(s, l), prepare: (s, l) => reference.prepareAt(s, l), centerY: (s) => spline.y(s) }, spawnS);
  // (and the roads off the campaign's tracks)
  if (features.trackShare) roads.clear = (s, l) => features.trackShare!(s, l);
  const gaps = new RoadGaps(roads, spline, features);
  roads.gap = (n, l, below) => gaps.at(n, l, below);
  // Keep trees, rocks and features off the pass roads (FeaturePlacer keep-out hook, terrain commit 190b3f0).
  features.setKeepOut((s, l, m) => roads.onRoad(s, l, m));
  return { roads, pads, reference };
}
