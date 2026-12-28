import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { getUpSpot } from '../src/flow/GetUp';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import type { GroundSample } from '../src/terrain/Ground';
import { BodyInput } from '../src/vr/BodyInput';
import { rideWorld } from './dream/lineRider';

const DT = 1 / 120;

/** Darius, 2026-12-28: after a fall in the woods, back on the board already facing the nearest gap between the trees. */
describe('up again among trees', () => {
  const w = rideWorld(), { spline, features, ground } = w;
  const world = { toWorldXZ: (s: number, l: number, o: Float64Array) => spline.toWorldXZ(s, l, o), obstacleAt: (x: number, z: number, r: number, at?: number) => features.solidAt(x, z, r, at), ground };
  const g: GroundSample = { height: 0, normal: new Vector3(), surface: 'groomer' }, at = new Float64Array(3), xz = new Float64Array(2);

  it('rolls on past the next trees with nobody steering, close to where the rider fell', () => {
    const physics = new SnowboardPhysics(ground, ARCADE_PHYSICS, undefined, features, features), input = createInput();
    const mid = features.bandOf(-200 + 3 * 40000);
    let n = 0, hit = 0, off = 0;
    for (let k = 3; k < 15; k++) for (const b of [mid - 2, mid + 1]) {
      const trees = features.trees(k, b);
      for (let i = 0; i < 5 && trees.length; i++) {
        // Just above a tree, going a little to the left, straight down or a little to the right.
        const t = trees[Math.floor(((i + 0.5) * trees.length) / 5)]!, s = t.s - 2, l = t.l + (i % 2 ? 0.8 : -0.8), going = ((i % 3) - 1) * 0.35;
        getUpSpot(world, s, l, going, g, at, ground.heightLocal(s, l));
        expect(Math.abs(at[1]! - l)).toBeLessThanOrEqual(10);
        expect(Math.abs(at[2]!)).toBeLessThanOrEqual(1.05);
        const h = spline.heading(at[0]!, at[1]!) + at[2]!, x = Math.sin(h), z = -Math.cos(h);
        spline.toWorldXZ(at[0]!, at[1]!, xz);
        physics.getUp(xz[0]!, xz[1]!, x, z, 10);
        const v = physics.state.velocity;
        off = Math.max(off, Math.abs(Math.atan2(v.x * z - v.z * x, v.x * x + v.z * z)));
        for (let T = 0; T < 2 && !physics.state.crashed; T += DT) physics.step(input, DT);
        n++;
        if (physics.state.crashReason === 'tree') hit++;
      }
    }
    console.info(`tree falls: ${hit} of ${n} into the next tree within 2 s`);
    expect(n).toBeGreaterThan(80);
    expect(off).toBeLessThan(0.01); // the way they face is the way they go, on a side slope too
    expect(hit / n).toBeLessThan(0.08); // (before: 0.17)
  });

  it('leaves a rider on open snow going the way they were going', () => {
    const open = { ...world, obstacleAt: () => null };
    getUpSpot(open, 900, 119800, 0.4, g, at);
    expect([at[0], at[1], at[2]]).toEqual([900, 119800, 0.4]);
  });

  it('turns to the nearer of two gaps', () => {
    // A row of trees across the way, 8 m down, with a gap 5 m to the right and one 9 m to the left.
    const row = { ground: { sample: (_x: number, _z: number, o: GroundSample) => { o.height = 0; o.surface = 'powder'; return o; } } as unknown as typeof ground,
      toWorldXZ: (s: number, l: number, o: Float64Array) => { o[0] = l; o[1] = s; return o; },
      obstacleAt: (x: number, z: number, r: number) => (Math.abs(z - 8) < r && Math.abs(x - 5) > 3 - r && Math.abs(x + 9) > 3 - r ? 'tree' : null) };
    getUpSpot(row, 0, 0, 0, g, at);
    expect(at[2]! * 8 + at[1]!).toBeGreaterThan(2);
  });
});

describe('up again in the headset', () => {
  const ride = (up: boolean, lookDeg: number, seconds: number): number => {
    const body = new BodyInput(), input = createInput();
    body.seated = true;
    body.stance = { ...body.stance, toeYaw: -Math.PI / 2 };
    body.tune.reset();
    body.tune.v.look = 90; body.tune.v.lookAdapt = 0;
    const a = (lookDeg * Math.PI) / 180, h = body.body.head;
    h.fx = -Math.sin(a); h.fz = -Math.cos(a);
    h.x = 0.09 * (h.fx - 1); h.z = 0.09 * h.fz;
    if (up) body.gotUp();
    for (let t = 0; t < seconds; t += 1 / 90) { body.onFrame(1 / 90, 0, 1, 0, 0, 0, 10); body.sample(1 / 90, input); }
    return Math.abs(input.edge);
  };
  it('a head still turned to the fall does not pull the board out of the gap, and steers again a moment later', () => {
    expect(ride(false, 40, 0.6)).toBeGreaterThan(0.3);
    expect(ride(true, 40, 0.6)).toBeLessThan(0.02);
    expect(ride(true, 40, 1.6)).toBeGreaterThan(0.3);
  });
});
