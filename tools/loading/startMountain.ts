import { campaignWorld } from '../../src/campaign/CampaignPlacer';
import { makeRoads } from '../../src/progress/RoadWorld';
import { ChunkGenerator } from '../../src/terrain/ChunkGenerator';
import { SPAWN_S } from '../../src/terrain/FeaturePlacer';
import { packStart, START_SEED } from '../../src/terrain/StartSections';

/** The game's own mountain, laid out from nothing: as in MountainWorker, on the 1 m ground its features and rocks read. */
export function startMountain(): ReturnType<typeof campaignWorld> & { ground: ChunkGenerator } {
  const world = campaignWorld(START_SEED, true), { spline, features, shape } = world;
  const { roads, pads } = makeRoads(START_SEED, spline, features, features.peaks, SPAWN_S);
  const ground = new ChunkGenerator(spline, {
    seed: START_SEED, seam: shape, depthAt: (s, l) => features.snowDepth(s, l),
    decorate: (c, g) => { features.decorate(c, g); pads.decorate(c, g); roads.decorate(c, g); world.finish(c, g); },
  });
  features.attach(ground);
  return { ...world, ground };
}

export const makeStart = (): string => packStart(startMountain().features);
