import * as THREE from 'three';
import type { CarSave } from '../progress/CarSave';
import { IceCaveRenderer } from '../render/IceCaveRenderer';
import { KickerRenderer } from '../render/KickerRenderer';
import { PowderPatch } from '../render/PowderPatch';
import { RailRenderer } from '../render/RailRenderer';
import { TerrainRenderer } from '../render/TerrainRenderer';
import type { TrailMap } from '../render/TrailMap';
import { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import { IceCaves } from '../terrain/IceCaves';
import { MountainClient } from '../terrain/MountainClient';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { QualityProfile } from '../vr/QualityProfile';

/** Everything main.ts hands the mountain views; names match main.ts so the body reads the same. */
export interface MountainViewDeps {
  scene: THREE.Scene; renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera;
  params: URLSearchParams; seed: number; quality: QualityProfile; safeLevel: number;
  spline: SlopeSpline; features: FeaturePlacer; terrain: ChunkGenerator; trailMap: TrailMap; carSave: CarSave;
  decorate: NonNullable<ConstructorParameters<typeof ChunkGenerator>[1]['decorate']>;
  decorateSteps: NonNullable<ConstructorParameters<typeof ChunkGenerator>[1]['decorateSteps']>;
}

/** The ground the rider sees: near and far terrain rings, the mountain threads, rails, kickers and ice caves. */
export function buildMountainViews(deps: MountainViewDeps) {
  const { scene, renderer, camera, params, seed, quality, safeLevel, spline, features, terrain, trailMap, carSave, decorate, decorateSteps } = deps;
  const terrainView = new TerrainRenderer(terrain, features, {
    seed, ahead: quality.nearAhead, cell: quality.nearCell, visualWidth: quality.nearWidth, treesPerChunk: quality.nearTrees,
    tileSplit: quality.nearTileSplit, rowsPerTile: quality.nearRowsPerTile,
    // Quest: the ground receives shadows but does not cast them (saves a second pass over ~40k triangles).
    groundShadows: quality.name === 'desktop',
    spread: true,
  });
  scene.add(terrainView.group);
  // Real trench geometry under the rider (?trench=0 falls back to the shaded flat track).
  const powderPatch = params.get('trench') === '0' ? null
    : quality.name === 'desktop' ? new PowderPatch(terrainView, trailMap, seed, 14, 16) : new PowderPatch(terrainView, trailMap, seed, 8, 12);
  if (powderPatch) scene.add(powderPatch.mesh);
  // Terrain LOD: a coarse far ring tucked just under the fine near ring (Quest profile).
  // The far ring samples the mountain on its own coarse grid. Reading it through the 1 m physics
  // chunks generated (and then evicted) hundreds of them per row: a long stall at start and a hitch
  // every time a far row streamed in.
  const farTerrain = new ChunkGenerator(spline, { seed, cell: quality.farCell, width: 800, decorate, decorateSteps });
  const farView = quality.farAhead > 0 && safeLevel < 2
    ? new TerrainRenderer(farTerrain, features, {
        // Desktop: the wide far ring runs alongside the near ring (cut out where the near ring draws)
        // and carries thinned distant forests in a single far-LOD instanced draw call across the valley.
        seed, behind: 0, cell: quality.farCell, visualWidth: quality.farWidth,
        treesPerChunk: quality.name === 'desktop' ? 40 : 0,
        farLodOnly: true, treeStride: 3, spread: true,
        // Quest: bigger far tiles (coarse cells, cheap to rebuild) halve the far ring's draw calls.
        shadows: false, tileSplit: 1, rowsPerTile: quality.name === 'desktop' ? 3 : 5,
        ...(quality.name === 'desktop'
          ? { ahead: quality.nearAhead + quality.farAhead, startOffset: -2, yBias: 0.45, hole: terrainView.covered }
          : { ahead: quality.farAhead, startOffset: quality.nearAhead, yBias: 0.35 }),
      })
    : null;
  if (farView) scene.add(farView.group);
  // The mountain is built on threads of its own, one per ring, and the near one also makes the ground
  // physics rides on. (?threads=0: all of it on the riding thread, as in browsers without workers.)
  features.attach(terrain);
  const mountains = params.get('threads') === '0' || typeof Worker === 'undefined' ? [] : [new MountainClient({ seed, cell: 1, width: 200, loose: true, grid: terrainView.grid })];
  if (mountains[0]) {
    mountains[0].serve(terrain);
    terrainView.source = mountains[0];
    if (farView) mountains.push(farView.source = new MountainClient({ seed, cell: quality.farCell, width: 800, loose: false, grid: farView.grid }));
  }
  const railView = new RailRenderer(features, quality.name === 'desktop' ? 16 : 12, quality.name === 'desktop');
  carSave.attach(scene, terrain, quality.name === 'desktop');
  carSave.bindHeadset(renderer, camera);
  scene.add(railView.group);
  // Backcountry kickers: blue paint on every lip, and a snow wedge where the coarse far ring would lose one.
  const kickerView = new KickerRenderer(features, terrain, quality.nearCell, terrainView.covered,
    (quality.nearAhead + Math.max(0, quality.farAhead)) * terrain.chunkLength, quality.name === 'desktop' ? 800 : 400, quality.name === 'desktop' ? 24 : 12);
  scene.add(kickerView.group);
  // Ice caves on the glacier lines and windows over some jumps: shells over the snow that push, never kill.
  const iceCaves = new IceCaves(features, terrain, spline, seed);
  const caveView = new IceCaveRenderer(iceCaves, features, terrain, spline, quality.name === 'desktop');
  scene.add(caveView.group);
  // Sections (kickers, monster, wild layer) are laid out on the mountain thread before they come into view.
  mountains[0]?.design(features, (quality.nearAhead + Math.max(0, quality.farAhead)) * terrain.chunkLength + 300, quality.name === 'desktop' ? 800 : 400);
  return { terrainView, powderPatch, farTerrain, farView, mountains, railView, kickerView, iceCaves, caveView };
}
