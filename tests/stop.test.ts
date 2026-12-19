import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { BodyInput } from '../src/vr/BodyInput';
import { yawOf } from '../src/vr/Stance';
import { InclinedPlane } from './helpers';

const DEG = Math.PI / 180;
const toe = new Vector3();

/** Ride straight down in the headset, then look right across the slope and keep looking. */
function lookAcross(seated: boolean, side: number, surface: 'groomer' | 'powder', speed = 18) {
  const physics = new SnowboardPhysics(new InclinedPlane(25, surface), ARCADE_PHYSICS);
  physics.reset(0, 0, 0, -1, speed);
  const body = new BodyInput();
  body.seated = seated;
  body.stance = { ...body.stance, toeYaw: -Math.PI / 2 };
  body.tune.reset();
  const input = createInput();
  const dt = 1 / 120;
  let t = 0, across = -1, from: Vector3 | null = null;
  for (let i = 0; i < 9 * 120 && !physics.state.crashed && !physics.state.holding; i++) {
    const s = physics.state;
    const looking = i >= 120;
    if (looking && !from) from = s.position.clone();
    const gaze = looking ? side * 95 * DEG : 0;
    const fs = s.velocity.dot(s.forward) < 0 ? -1 : 1;
    physics.toeDirection(toe);
    body.body.head.fx = -Math.sin(gaze);
    body.body.head.fz = -Math.cos(gaze);
    body.body.head.x = 0.09 * (body.body.head.fx - 1);
    body.body.head.z = 0.09 * body.body.head.fz;
    if (i % 4 !== 3) body.onFrame(1 / 90, yawOf(s.velocity.x, s.velocity.z), fs, s.grounded ? physics.lastSlip : 0, s.velocity.dot(toe), yawOf(s.forward.x * fs, s.forward.z * fs), physics.speed);
    body.sample(dt, input);
    physics.step(input, dt);
    if (looking) {
      t += dt;
      const sp = s.velocity.length();
      if (across < 0 && sp > 1 && Math.abs(s.velocity.dot(s.forward)) / sp < Math.cos(70 * DEG)) across = t;
    }
  }
  return { t, across, dist: from ? physics.state.position.distanceTo(from) : 0, holding: physics.state.holding, crashed: physics.state.crashReason };
}

describe('the stop in the headset', () => {
  it('looking across the slope throws the board across the line and stops short, seated and standing, either way', () => {
    for (const seated of [true, false]) for (const side of [1, -1]) for (const surface of ['groomer', 'powder'] as const) {
      const r = lookAcross(seated, side, surface);
      console.info(`vr stop ${seated ? 'seated' : 'standing'} ${side > 0 ? 'left' : 'right'} ${surface}: across after ${r.across.toFixed(2)} s, stopped in ${r.t.toFixed(2)} s over ${r.dist.toFixed(0)} m${r.crashed ? ' CRASH ' + r.crashed : ''}`);
      expect(r.crashed).toBeNull();
      expect(r.holding).toBe(true);
      expect(r.across).toBeGreaterThan(0);
      expect(r.across).toBeLessThan(0.75);
      expect(r.dist).toBeLessThan(45);
    }
  });
});
