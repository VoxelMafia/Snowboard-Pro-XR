import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { GameLoop } from '../src/core/GameLoop';
import { Rng } from '../src/core/Rng';
import { Biomechanics, createInput, type BodyPose } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

describe('GameLoop', () => {
  it('runs a fixed 120 Hz step independent of frame rate', () => {
    let steps = 0;
    const loop = new GameLoop({ step: () => steps++ });
    for (let f = 0; f <= 45; f++) loop.frame(f / 45); // 45 fps for 1 s
    expect(steps).toBe(120);
    steps = 0;
    const loop2 = new GameLoop({ step: () => steps++ });
    for (let f = 0; f <= 90; f++) loop2.frame(f / 90);
    expect(steps).toBe(120);
  });

  it('clamps huge frame gaps and reports interpolation alpha', () => {
    let alpha = -1;
    const loop = new GameLoop({ step: () => {}, render: (a) => (alpha = a) });
    loop.frame(0);
    expect(loop.frame(10)).toBe(30); // 0.25 s clamp
    loop.frame(10 + 0.5 / 120);
    expect(alpha).toBeCloseTo(0.5, 6);
  });

  it('endRun stops stepping and fires the hook once', () => {
    const ends: string[] = [];
    let steps = 0;
    const loop = new GameLoop({
      step: () => { if (++steps === 10) loop.endRun('crash'); },
      onRunEnd: (r) => ends.push(r),
    });
    loop.advance(100);
    expect(steps).toBe(10);
    loop.endRun('crash');
    expect(ends).toEqual(['crash']);
  });
});

/** Full sim: seeded terrain + seeded scripted body pose -> biomechanics -> physics. */
function simulate(seed: number, steps: number): { hash: number[]; endedAt: number; reason: string } {
  const spline = new SlopeSpline({ seed });
  const features = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: features.decorate, surfaceAt: (s, l) => features.surfaceAt(s, l) });
  const bus = new EventBus();
  const physics = new SnowboardPhysics(terrain, undefined, bus, features, features);
  const bio = new Biomechanics();
  const rng = new Rng(seed).fork(99);
  const input = createInput();
  const pose: BodyPose = { hipX: 0, hipY: 0.95, hipZ: 0, hipTilt: 0, twist: 0, standingHipHeight: 0.95, handToBoard: Infinity };
  const w = new Float64Array(2);
  spline.toWorldXZ(5, 0, w);
  const h = spline.heading(5);
  physics.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), 6);
  let reason = 'none';
  let endedAt = -1;
  let phase = 0;
  const loop = new GameLoop({
    step: (dt, tick) => {
      phase += dt * (0.8 + rng.next() * 0.1);
      pose.hipX = Math.sin(phase * 2) * 0.12; // rhythmic heel/toe carving
      pose.hipTilt = Math.sin(phase * 2) * 0.2;
      pose.hipY = 0.95 - 0.15 * Math.abs(Math.sin(phase * 2));
      bio.map(pose, dt, input);
      physics.step(input, dt);
      if (physics.state.crashed) loop.endRun('crash');
      if (tick % 120 === 0) terrain.evictBefore(0);
    },
    onRunEnd: (r, tick) => { reason = r; endedAt = tick; },
  });
  loop.advance(steps);
  const s = physics.state;
  return { hash: [s.position.x, s.position.y, s.position.z, s.velocity.x, s.velocity.y, s.velocity.z, s.edgeAngle], endedAt, reason };
}

describe('determinism replay', () => {
  it('same seed + same inputs produce bit-identical state (features, air and rails included)', () => {
    const a = simulate(1234, 120 * 60);
    const b = simulate(1234, 120 * 60);
    expect(a).toEqual(b);
    expect(a.hash.every(Number.isFinite)).toBe(true);
  });
  it('different seed diverges', () => {
    expect(simulate(1234, 600).hash).not.toEqual(simulate(4321, 600).hash);
  });
});
