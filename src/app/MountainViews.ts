import * as THREE from 'three';
import type { CarSave } from '../progress/CarSave';
import { KickerRenderer } from '../render/KickerRenderer';
import { PowderPatch } from '../render/PowderPatch';
import { RailRenderer } from '../render/RailRenderer';
import { TerrainRenderer } from '../render/TerrainRenderer';
import type { TrailMap } from '../render/TrailMap';
import { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import { MountainClient, type MountainConfig } from '../terrain/MountainClient';
import { FACES } from '../terrain/MountainShape';
import { bareDecorate, type World } from '../terrain/MountainWorld';
import { adoptStart } from '../terrain/StartSections';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { QualityProfile } from '../vr/QualityProfile';

/** Everything main.ts hands the mountain views; names match main.ts so the body reads the same. */
export interface MountainViewDeps {
  scene: THREE.Scene;
  params: URLSearchParams; seed: number; quality: QualityProfile; safeLevel: number;
  world: World; spline: SlopeSpline; features: FeaturePlacer; terrain: ChunkGenerator; trailMap: TrailMap; carSave: CarSave;
  decorate: NonNullable<ConstructorParameters<typeof ChunkGenerator>[1]['decorate']>;
  decorateSteps: NonNullable<ConstructorParameters<typeof ChunkGenerator>[1]['decorateSteps']>;
  /** The sections round the start as the build laid them out, for this very mountain; or empty. */
  laid: string;
}

/** The ground the rider sees: near and far terrain rings, the mountain threads, rails and kickers. */
export function buildMountainViews(deps: MountainViewDeps) {
  const { scene, params, seed, quality, safeLevel, world, spline, features, terrain, trailMap, carSave, decorate, decorateSteps, laid } = deps;
  const mountain = world.shape !== null, faces = mountain ? FACES : 1, desktop = quality.name === 'desktop';
  const terrainView = new TerrainRenderer(terrain, features, {
    seed, ahead: quality.nearAhead, cell: quality.nearCell, visualWidth: quality.nearWidth, treesPerChunk: quality.nearTrees,
    tileSplit: quality.nearTileSplit, rowsPerTile: quality.nearRowsPerTile,
    // Quest: the ground receives shadows but does not cast them (saves a second pass over ~40k triangles).
    groundShadows: quality.name === 'desktop',
    // Quest: a kicker in a tile seen from far off is drawn from fewer triangles where it is flat.
    farKickers: quality.name === 'quest',
    spread: true, faces,
  });
  scene.add(terrainView.group);
  // Real trench geometry under the rider (?trench=0 falls back to the shaded flat track).
  const powderPatch = params.get('trench') === '0' ? null
    : quality.name === 'desktop' ? new PowderPatch(terrainView, trailMap, seed, 14, 24) : new PowderPatch(terrainView, trailMap, seed, 8, 16, 6);
  if (powderPatch) scene.add(powderPatch.mesh);
  // Trial (?wide=1, the computer only): fine snow far round that patch, 20 cm between points out to 38 m.
  const widePatch = powderPatch && quality.name === 'desktop' && params.get('wide') === '1' ? new PowderPatch(terrainView, trailMap, seed, 50, 8, Infinity, true) : null;
  if (widePatch) scene.add(widePatch.mesh);
  // Terrain LOD: a coarse far ring round the fine near ring and tucked just under its edge.
  // The far ring samples the mountain on its own coarse grid. Reading it through the 1 m physics
  // chunks generated (and then evicted) hundreds of them per row: a long stall at start and a hitch
  // every time a far row streamed in.
  const farTerrain = new ChunkGenerator(spline, { seed, cell: quality.farCell, width: 800, decorate, decorateSteps, seam: world.shape });
  const farView = quality.farAhead > 0 && safeLevel < 2
    ? new TerrainRenderer(farTerrain, features, {
        // The wide far ring runs alongside the near ring too, or the slope ends in the air beside the rider.
        // Desktop: cut out where the near ring draws, and it carries thinned distant forests in a single
        // far-LOD instanced draw call across the valley.
        seed, behind: 0, cell: quality.farCell, visualWidth: quality.farWidth,
        treesPerChunk: quality.name === 'desktop' ? 40 : 0,
        farLodOnly: true, treeStride: 3, spread: true,
        // Quest: bigger far tiles (coarse cells, cheap to rebuild) halve the far ring's draw calls.
        shadows: false, tileSplit: 1, rowsPerTile: quality.name === 'desktop' ? 3 : 5,
        ...(quality.name === 'desktop'
          ? { ahead: quality.nearAhead + quality.farAhead, startOffset: -2, yBias: 0.45, under: [terrainView] }
          // (sunk where the near ring draws, so a tunnel mouth never shows this ring's closed hump)
          : { ahead: quality.nearAhead + quality.farAhead + 2, startOffset: -2, yBias: 0.35, under: [terrainView], sinks: true, joined: true }),
        faces,
      })
    : null;
  if (farView) scene.add(farView.group);
  // The whole mountain, every face of it, as bare ground in big tiles: what is seen from the air, and
  // up, down and across the mountain past the rings. Cut out (Quest: sunk) where the finer rings draw.
  // (Quest: few, big tiles for few draw calls, and the further off, the fewer of their points)
  const wholeCell = desktop ? 32 : 64, wholeTile = desktop ? 2048 : 4096, wholeSpan = desktop ? 7 : 3, wholeReach = desktop ? 4 : 1;
  const wholeTerrain = mountain ? new ChunkGenerator(spline, { seed, cell: wholeCell, width: wholeTile, chunkLength: wholeTile, decorate: bareDecorate(world), seam: world.shape }) : null;
  const wholeView = wholeTerrain
    ? new TerrainRenderer(wholeTerrain, null, {
        seed, behind: wholeReach, ahead: wholeReach, cell: wholeCell, visualWidth: wholeSpan * wholeTile, tileSplit: wholeSpan,
        treesPerChunk: 0, farLodOnly: true, spread: true, shadows: false, yBias: desktop ? 3 : 5, faces,
        under: farView ? [terrainView, farView] : [terrainView],
        ...(desktop ? {} : { sinks: true, coarseFrom: 200, joined: true }),
      })
    : null;
  if (wholeView) scene.add(wholeView.group);
  // The mountain is built on threads of its own, one per ring, and the near one also makes the ground
  // physics rides on. (?threads=0: all of it on the riding thread, as in browsers without workers.)
  features.attach(terrain);
  if (laid) adoptStart(features, laid);
  const mountains = params.get('threads') === '0' || typeof Worker === 'undefined' ? [] : [new MountainClient({ seed, cell: 1, width: 200, loose: true, grid: terrainView.grid, mountain, laid })];
  if (mountains[0]) {
    mountains[0].serve(terrain);
    terrainView.source = mountains[0];
    // The mountain with every face, on a computer with threads to spare: helpers until the first of it stands.
    const cores = navigator.hardwareConcurrency || 4, helpers = !mountain || !desktop || cores < 8 ? 0 : cores < 12 ? 1 : 2;
    const ring = (view: TerrainRenderer, ground: ChunkGenerator, config: MountainConfig): void => {
      const lead = new MountainClient(config), more = Array.from({ length: helpers }, () => new MountainClient(config));
      lead.serve(ground); // (each thread also makes its own ring's ground, for whoever looks that far: the helicopter)
      view.source = lead;
      view.helpers = more;
      mountains.push(lead, ...more);
    };
    if (farView) ring(farView, farTerrain, { seed, cell: quality.farCell, width: 800, loose: false, grid: farView.grid, mountain, laid });
    if (wholeView) ring(wholeView, wholeTerrain!, { seed, cell: wholeCell, width: wholeTile, loose: false, grid: wholeView.grid, mountain, whole: wholeTile });
  }
  const railView = new RailRenderer(features, quality.name === 'desktop' ? 16 : 12, quality.name === 'desktop');
  carSave.attach(scene, terrain, quality.name === 'desktop');
  scene.add(railView.group);
  // Backcountry kickers: blue paint on every lip, and a snow wedge where the coarse far ring would lose one.
  const kickerView = new KickerRenderer(features, terrain, quality.nearCell, terrainView.covered,
    (quality.nearAhead + Math.max(0, quality.farAhead)) * terrain.chunkLength, quality.name === 'desktop' ? 800 : 400, quality.name === 'desktop' ? 24 : 12, terrainView);
  kickerView.useSnow(terrainView.material);
  scene.add(kickerView.group);
  // The caves' vaults and snow lids: they push, never kill.
  // Sections (kickers, monster, wild layer) are laid out on the mountain thread before they come into view.
  mountains[0]?.design(features, spline, (quality.nearAhead + Math.max(0, quality.farAhead)) * terrain.chunkLength + 300, quality.name === 'desktop' ? 800 : 400);
  const thread = mountains[0];
  if (thread) {
    // One step across a face's edge brings a whole column of sections into the kicker view (the summit start
    // stands right on one): laid out here they held the first pictures of a ride up for a third of a second.
    kickerView.waits = () => !thread.failed;
    if (mountain) railView.laidOut = (s0, s1, l0, l1) => thread.laidOut(s0, s1, l0, l1);
  }
  return { terrainView, powderPatch, widePatch, farTerrain, farView, wholeTerrain, wholeView, mountains, railView, kickerView };
}
