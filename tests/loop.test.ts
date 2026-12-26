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

describe('GameLoop on slow devices', () => {
  /** Rides `seconds` of real time as the game sets the loop up; `frame(i)` is how long frame i takes. Returns the seconds ridden. */
  const ride = (seconds: number, frame: (i: number) => number, room = true, cap = 0.05): number => {
    let steps = 0, t = 0;
    const loop = new GameLoop({ maxFrameTime: cap, step: () => steps++ });
    loop.keepUp = room;
    loop.frame(0);
    for (let i = 0; t < seconds; i++) loop.frame(t += frame(i));
    return (steps / 120) * (seconds / t);
  };

  it('rides as far in a minute at 5 frames a second as at 90, alone and in a room', () => {
    for (const room of [true, false]) for (const fps of [90, 60, 30, 20, 15, 10, 7, 5]) {
      expect(ride(60, () => 1 / fps, room), `${fps} fps, ${room ? 'in a room' : 'alone'}`).toBeGreaterThan(59.3);
      expect(ride(60, () => 1 / fps, room)).toBeLessThan(60.1);
    }
  });

  it('in a room uneven frames and hitches cost no ground either', () => {
    const uneven = [0.06, 0.11, 0.08, 0.19, 0.07, 0.09, 0.14];
    expect(ride(60, (i) => uneven[i % uneven.length]!)).toBeGreaterThan(59);
    // 30 frames a second with every tenth one nearly four times as long: cut short, that is an eighth of the way lost.
    const spiky = (i: number): number => (i % 10 === 9 ? 0.12 : 1 / 30);
    expect(ride(60, spiky, false)).toBeLessThan(53);
    expect(ride(60, spiky)).toBeGreaterThan(58);
  });

  it('a fast device alone rides on after a hitch exactly as before', () => {
    const loop = new GameLoop({ maxFrameTime: 0.05, step: () => {} }), before = { last: 0, acc: 0 };
    loop.frame(0);
    let t = 0;
    for (let i = 0; i < 2000; i++) {
      t += i % 97 === 50 ? 0.4 : i % 41 === 7 ? 0.09 : 1 / 60;
      let steps = 0;
      before.acc += Math.min(t - before.last, 0.05);
      before.last = t;
      while (before.acc >= loop.dt) { before.acc -= loop.dt; steps++; }
      expect(loop.frame(t)).toBe(steps);
    }
  });

  it('pays a hitch back gently, and nothing for a page that was away', () => {
    const loop = new GameLoop({ maxFrameTime: 0.05, step: () => {} });
    loop.keepUp = true;
    let t = 0;
    const second = (): number => { let n = 0; for (let i = 0; i < 60; i++) n += loop.frame(t += 1 / 60); return n; };
    loop.frame(0);
    second();
    expect(loop.frame(t += 0.15)).toBeLessThanOrEqual(7);
    const after = second();
    expect(after).toBeGreaterThan(124);
    expect(after).toBeLessThanOrEqual(130);
    for (let i = 0; i < 3; i++) second();
    expect(second()).toBeLessThanOrEqual(121);
    loop.frame(t += 20);
    expect(second()).toBeLessThanOrEqual(121);
  });

  it('catching up settles: the frames of a slow device do not grow longer and longer', () => {
    // Drawing takes 90 ms, a step 0.1 to 3 ms: each frame lasts as long as it draws and steps.
    for (const step of [0.0001, 0.001, 0.003]) {
      let t = 0, frame = 0.09, longest = 0;
      const loop = new GameLoop({ maxFrameTime: 0.05, step: () => {} });
      loop.keepUp = true;
      loop.frame(0);
      for (let i = 0; i < 600; i++) { frame = 0.09 + loop.frame(t += frame) * step; longest = Math.max(longest, frame); }
      expect(longest).toBeLessThan(0.09 / (1 - step * 120 * 1.25) + 0.01);
    }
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
