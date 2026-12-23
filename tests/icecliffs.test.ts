import { describe, expect, it } from 'vitest';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import type { SurfaceType } from '../src/physics/SurfaceModel';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, type Feature } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { InclinedPlane, run } from './helpers';

/** Rides `secs` on a slope of this surface with the edge held; what came of it. */
function ride(surface: SurfaceType, pitch: number, speed: number, edge: number, secs = 2) {
  const p = new SnowboardPhysics(new InclinedPlane(pitch, surface), ARCADE_PHYSICS);
  p.reset(0, 0, 0, -1, speed);
  const input = createInput();
  input.edge = edge;
  run(p, input, secs * 120);
  return { crashed: p.state.crashed, speed: p.state.velocity.length(), turned: Math.abs(Math.atan2(p.state.velocity.x, -p.state.velocity.z)) };
}
/** Comes down onto the slope from `up` metres with this much sideways and forward speed. */
function land(surface: SurfaceType, up: number, speed: number, twist: number) {
  const p = new SnowboardPhysics(new InclinedPlane(30, surface), ARCADE_PHYSICS);
  p.reset(0, 0, 0, -1, speed);
  p.state.position.y += up; p.state.grounded = false;
  p.state.forward.set(Math.sin(twist), 0, -Math.cos(twist));
  run(p, createInput(), 720);
  return p.state.crashed ? p.state.crashReason : 'rode on';
}

describe('ice cliffs', () => {
  it('ice runs faster than powder and holds an edge less', () => {
    expect(ride('glacier', 25, 10, 0).speed).toBeGreaterThan(ride('powder', 25, 10, 0).speed);
    expect(ride('glacier', 20, 14, 0.6, 1).turned).toBeLessThan(ride('powder', 20, 14, 0.6, 1).turned);
  });
  it('no edge held on it, however hard, is a crash that snow would not be', () => {
    for (const pitch of [20, 40, 55]) for (const speed of [3, 9, 16, 24]) for (const edge of [-1, -0.5, 0, 0.5, 1]) {
      if (!ride('powder', pitch, speed, edge).crashed) expect(ride('glacier', pitch, speed, edge).crashed, `${pitch} deg, ${speed} m/s, edge ${edge}`).toBe(false);
    }
  });
  it('a landing on it is no harder than one in the powder', () => {
    let hard = 0;
    for (const up of [1, 3, 6, 10, 16, 80]) for (const speed of [6, 14, 22]) for (const twist of [0, 0.4, 0.8, 1.5]) {
      const snow = land('powder', up, speed, twist), ice = land('glacier', up, speed, twist);
      if (snow === 'rode on') expect(ice, `${up} m, ${speed} m/s, twist ${twist}`).toBe('rode on'); else hard++;
    }
    expect(hard).toBeGreaterThan(0); // (the hardest ones are a crash on both)
  });
  it('is under the board on the face alone: run, lip and landing are the snow they were', () => {
    const spline = new SlopeSpline({ seed: 1337 }), fp = new FeaturePlacer(1337);
    new ChunkGenerator(spline, { seed: 1337, decorate: fp.decorate }).getChunk(0);
    let cliffs = 0, walls = 0;
    for (const b of [-1, 0]) for (let k = 3; k < 9; k++) for (const f of fp.section(k, b) as readonly Feature[]) {
      if (f.kind === 'cliff' && f.height >= 3 && !f.wild) {
        const face = f.s + f.inRun;
        cliffs++;
        expect(fp.surfaceAt(face + 0.8, f.lateral), `face at ${face}`).toBe('glacier');
        for (const u of [-6, -2, -0.6, -0.05, 9, 14]) expect(fp.surfaceAt(face + u, f.lateral), `${u} m from the lip at ${face}`).not.toBe('glacier');
      }
      if (f.kind === 'couloir') {
        walls++;
        expect(fp.surfaceAt(f.s + f.length / 2, f.lateral)).not.toBe('glacier');
        expect([-1, 1].some((side) => fp.surfaceAt(f.s + f.length / 2, f.lateral + side * (f.width / 2 + 4.5)) === 'glacier')).toBe(true);
      }
    }
    expect(cliffs).toBeGreaterThan(5);
    expect(walls).toBeGreaterThan(0);
  }, 60000);
});
