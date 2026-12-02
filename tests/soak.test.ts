import { describe, expect, it } from 'vitest';
import { GameLoop } from '../src/core/GameLoop';
import { Autopilot } from '../src/input/Autopilot';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

describe('5-minute headless soak', () => {
  it('autopilot rides 5 simulated minutes; caches stay bounded', () => {
    const seed = 7;
    const spline = new SlopeSpline({ seed });
    const features = new FeaturePlacer(seed);
    const terrain = new ChunkGenerator(spline, { seed, decorate: features.decorate });
    const physics = new SnowboardPhysics(terrain);
    const pilot = new Autopilot(physics, spline);
    const input = createInput();
    const w = new Float64Array(2);
    spline.toWorldXZ(5, 0, w);
    physics.reset(w[0]!, w[1]!, 0, -1, 4);
    const loc = new Float64Array(2);
    let maxLat = 0;
    let maxChunks = 0;
    let hint = 0;
    const loop = new GameLoop({
      step: (dt) => {
        pilot.sample(dt, input);
        physics.step(input, dt);
        if (physics.state.crashed) loop.endRun('crash');
        spline.project(physics.state.position.x, physics.state.position.z, hint, loc);
        hint = Math.max(0, loc[0]!);
        terrain.evictBefore(hint);
        maxLat = Math.max(maxLat, Math.abs(loc[1]!));
        maxChunks = Math.max(maxChunks, terrain.cachedChunks);
      },
    });
    loop.advance(120 * 300);
    expect(physics.state.crashed).toBe(false);
    expect(hint).toBeGreaterThan(2000);
    expect(maxLat).toBeLessThan(terrain.pisteHalfWidth + 10);
    expect(maxChunks).toBeLessThan(8);
    console.info(`soak: s=${hint.toFixed(0)}m maxLat=${maxLat.toFixed(1)} speed=${physics.speed.toFixed(1)}m/s chunks<=${maxChunks}`);
  });
});
