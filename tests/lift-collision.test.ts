import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvents } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { StaticRails, type Rail } from '../src/physics/Rails';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { wallRails } from '../src/living/LiftRails';
import { pushOut } from '../src/living/Vehicles';
import { InclinedPlane } from './helpers';

// A 15° slope falling toward -z; a station wall standing across the line 10..14 m down.
const plane = new InclinedPlane(15);
const groundAt = (_x: number, z: number): number => plane.sample(0, z, { height: 0, normal: { x: 0, y: 1, z: 0, set() { return this; } } as never, surface: 'groomer' }).height;

describe('lift stations and vehicles are solid', () => {
  it('a rider riding straight at a station is stopped outside its walls, not killed', () => {
    const rails: Rail[] = [];
    wallRails(rails, [-6, -10, 6, -10, 6, -14, -6, -14], 1e9, groundAt);
    const physics = new SnowboardPhysics(plane, ARCADE_PHYSICS, new EventBus<GameEvents>(), new StaticRails(rails));
    physics.reset(0.3, 0, 0, -1, 12);
    const input = createInput();
    let deepest = 0;
    for (let i = 0; i < 600; i++) {
      physics.step(input, 1 / 120);
      const p = physics.state.position;
      if (Math.abs(p.x) < 6) deepest = Math.min(deepest, p.z);
    }
    expect(deepest).toBeGreaterThan(-10.1); // never inside the walls
    expect(physics.state.crashed).toBe(false);
  });
  it('a snowcat driving across the rider pushes them aside instead of through them', () => {
    const physics = new SnowboardPhysics(plane, ARCADE_PHYSICS, new EventBus<GameEvents>());
    physics.reset(0, 0, 0, -1, 0.5);
    const input = createInput();
    let worst = 0;
    for (let i = 0; i < 480; i++) {
      const t = i / 120, cx = -12 + t * 6, p = physics.state.position;
      physics.step(input, 1 / 120);
      pushOut(p, physics.state.velocity, cx, -1, Math.PI / 2, 2.2, 3.4, 6, 0);
      const d = 3.4 + 0.35 - Math.abs(p.x - cx), across = 2.2 + 0.35 - Math.abs(p.z + 1);
      if (d > 0 && across > 0) worst = Math.max(worst, Math.min(d, across));
    }
    expect(worst).toBeLessThan(0.05); // never left inside the cat
    expect(physics.state.crashed).toBe(false);
  });
});
