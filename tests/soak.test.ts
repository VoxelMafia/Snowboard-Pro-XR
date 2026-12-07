import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { GameLoop } from '../src/core/GameLoop';
import { Autopilot } from '../src/input/Autopilot';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

/**
 * Five simulated minutes through the full escalating feature set. A bail ends a run (one life),
 * so like the attract mode the autopilot drops back in where it fell; the test checks stability
 * (finite state, bounded caches, real distance and air) and that bails stay rare.
 */
describe('5-minute headless soak', () => {
  it('autopilot rides 5 simulated minutes through features; caches stay bounded', () => {
    const seed = 7;
    const spline = new SlopeSpline({ seed });
    const features = new FeaturePlacer(seed);
    const terrain = new ChunkGenerator(spline, { seed, decorate: features.decorate, surfaceAt: (s, l) => features.surfaceAt(s, l) });
    const bus = new EventBus();
    const bails: string[] = [];
    let lands = 0, rails = 0;
    bus.on('land', () => lands++);
    bus.on('railLock', () => rails++);
    const physics = new SnowboardPhysics(terrain, undefined, bus, features, features);
    const input = createInput();
    const w = new Float64Array(2);
    const loc = new Float64Array(2);
    let pilot = new Autopilot(physics, spline, features);
    let maxLat = 0, maxChunks = 0, hint = 0, maxSpeed = 0;
    // A restart goes back onto the nearest piste (the summit start is at lateral 0), never into
    // whatever rock field or glade happens to lie on the centreline.
    const dropIn = (s: number, l = 0) => {
      spline.toWorldXZ(s, s > SPAWN_S ? features.corridorCenter(s, features.bandOf(l)) : 0, w);
      const h = spline.heading(s);
      physics.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), 6);
      pilot = new Autopilot(physics, spline, features);
    };
    bus.on('bail', (e) => bails.push(`${e.reason}@${Math.round(hint)}`));
    dropIn(SPAWN_S); // the run starts on the summit lip
    const loop = new GameLoop({
      step: (dt) => {
        pilot.sample(dt, input);
        physics.step(input, dt);
        const st = physics.state;
        if (!Number.isFinite(st.position.x + st.position.y + st.velocity.length())) throw new Error('non-finite state');
        spline.project(st.position.x, st.position.z, hint, loc);
        hint = Math.max(0, loc[0]!);
        if (st.crashed) dropIn(hint + 12, loc[1]!) // (clear of the lip it fell at: a restart on a drop face just falls again);
        terrain.evictBefore(hint);
        maxLat = Math.max(maxLat, Math.abs(loc[1]!));
        maxSpeed = Math.max(maxSpeed, physics.speed);
        maxChunks = Math.max(maxChunks, terrain.cachedChunks);
      },
    });
    loop.advance(120 * 300);
    console.info(`soak: s=${hint.toFixed(0)}m lands=${lands} rails=${rails} bails=${bails.length} [${bails.join(', ')}] maxSpeed=${maxSpeed.toFixed(1)} maxLat=${maxLat.toFixed(1)} chunks<=${maxChunks}`);
    expect(hint).toBeGreaterThan(2500);
    expect(lands).toBeGreaterThan(10); // gets real air over rollers, whoops and banks
    // The autopilot is a test driver, not a pro: on the open, feature-dense steeps it still bails
    // roughly every 160-250 m (the run now starts at 20 degrees on full-size landforms). This bound
    // catches regressions without pretending it rides clean.
    expect(bails.length).toBeLessThanOrEqual(30);
    expect(maxLat).toBeLessThan(400); // the mountain is endless sideways; the autopilot may switch to a neighbouring band's groomer
    expect(maxChunks).toBeLessThan(16); // rock collision reads the terrain row ahead and the neighbouring band
  }, 30000);
});
