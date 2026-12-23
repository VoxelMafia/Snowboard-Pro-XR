import { createInput } from '../physics/Biomechanics';
import { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import { BAND, type Feature, type FeaturePlacer } from '../terrain/FeaturePlacer';

export interface DreamSpot {
  /** Distance down the mountain, metres. */
  s: number;
  /** Sideways position, metres. */
  l: number;
  /** Speed the dream opens at, m/s. */
  speed: number;
}

/** Run-up between the opening frame and the first drop, metres. */
const RUN_UP = 85;
const WEIGHT: Partial<Record<Feature['kind'], number>> = { cliff: 3, spine: 2.5, pillows: 1.5, windLip: 1.5, couloir: 1, rockBand: 0.5 };

/**
 * Candidate openings for the dream, best first: the wildest stretches of the untracked freeride
 * faces at full difficulty, each lined up above a cliff so the first seconds are a powder run-up
 * into a drop, with spines and pillows below. A pure function of the world seed, read from the
 * feature layout only.
 */
export function dreamCandidates(features: FeaturePlacer): DreamSpot[] {
  const L = features.sectionLength;
  const found: { spot: DreamSpot; score: number }[] = [];
  for (const b of [-1, 2, -4, 5]) {
    if (!features.isFreeride(b)) continue;
    for (let k = 30; k < 48; k++) {
      if (features.isBreather(k) || features.isBreather(k + 1)) continue;
      const here = features.section(k, b), below = features.section(k + 1, b);
      for (const drop of here) {
        if (drop.kind !== 'cliff' || drop.wild) continue; // (a real cliff: the wild layer's poppers are hits along the way)
        const s = drop.s - RUN_UP, l = drop.lateral;
        if (Math.abs(l - b * BAND) > BAND / 2 - 20) continue; // keep the line well inside the face
        // The run-up has to be open snow: no trees or another build in the way.
        // (The wild layer's small hits are part of the ride, not a block: the coast test below rides them.)
        const blocked = here.concat(features.section(k - 1, b)).some((f) => f !== drop && !f.wild &&
          f.s < drop.s && f.s + f.length > s - 20 && Math.abs(f.lateral - l) < f.width / 2 + 10);
        if (blocked) continue;
        let score = 0;
        for (const f of here.concat(below)) {
          const ahead = f.s - drop.s;
          if (ahead < 0 || ahead > 700 || f.wild) continue; // (ranked by the face's own landforms)
          // What lies near the line counts most.
          score += (WEIGHT[f.kind] ?? 0) / (1 + Math.abs(f.lateral - l) / 60);
        }
        score += Math.min(2, features.snowDepth(s, l));
        found.push({ spot: { s, l, speed: 15 }, score });
      }
    }
  }
  found.sort((a, b) => b.score - a.score);
  // No clean cliff line on this seed: open on the first freeride face at full difficulty anyway.
  return found.length ? found.map((f) => f.spot) : [{ s: 30 * L + 40, l: -BAND, speed: 15 }];
}

/** Seconds a rider who does nothing at all stays upright from `spot` (capped at `limit`). */
export function coastTime(spot: DreamSpot, terrain: ChunkGenerator, features: FeaturePlacer, limit: number): number {
  const physics = new SnowboardPhysics(terrain, undefined, undefined, features, features);
  const w = terrain.spline.toWorldXZ(spot.s, spot.l, new Float64Array(2));
  const h = terrain.spline.heading(spot.s, spot.l);
  physics.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), spot.speed);
  const input = createInput();
  const dt = 1 / 120;
  let t = 0;
  while (t < limit && !physics.state.crashed) { physics.step(input, dt); t += dt; }
  return t;
}

/** A dream should last: this long hands-off is plenty, and the search stops there. */
const GOOD_COAST = 9;

/**
 * Where the dream opens. The layout proposes the spectacular lines; a quick hands-off test ride
 * down the best few rejects any that end at once (a boulder in the run-up, an unlandable drop),
 * so even a player who freezes gets a few seconds of flying powder before waking.
 */
export function findDreamSpot(features: FeaturePlacer, terrain?: ChunkGenerator): DreamSpot {
  const list = dreamCandidates(features);
  if (!terrain) return list[0]!;
  let best = list[0]!, bestT = -1;
  for (const spot of list.slice(0, 6)) {
    const t = coastTime(spot, terrain, features, GOOD_COAST);
    if (t > bestT) { bestT = t; best = spot; }
    if (t >= GOOD_COAST) break;
  }
  return best;
}
