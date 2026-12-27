import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import type { GetUpWorld } from '../src/flow/GetUp';
import { Pinned, Wedged, wayOut } from '../src/flow/Wedged';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import type { GroundSample } from '../src/terrain/Ground';
import { iceWallPush } from '../src/terrain/IceWallPush';
import { rideWorld } from './dream/lineRider';

describe('a rider held between the slope and a wall of ice', () => {
  it('is let out within five seconds, without pressing a key, onto open snow near by', () => {
    const w = rideWorld(), fp = w.features, H = (s: number, l: number): number => w.ground.heightLocal(s, l), p = new Float64Array(2), q = new Float64Array(2), out = new Float64Array(3);
    const ph = new SnowboardPhysics(w.ground, ARCADE_PHYSICS, new EventBus(), fp, fp), st = ph.state, input = createInput(), g: GroundSample = { height: 0, normal: new Vector3(), surface: 'groomer', depth: 0 };
    const world: GetUpWorld = { toWorldXZ: (s, l, o) => w.spline.toWorldXZ(s, l, o), obstacleAt: (x, z, r, at) => fp.solidAt(x, z, r, at), ground: w.ground };
    for (const [s, l, ds] of [[2749, 38906, -1], [2754, 38696, 1], [1755, 38696, 1], [3087, 39808, 1], [4374, 38580, 1]] as const) {
      for (let k = -1; k <= 1; k++) for (let b = -1; b <= 1; b++) fp.iceWalls(Math.floor(s / 260) + k, Math.round(l / 200) + b);
      w.spline.toWorldXZ(s, l, p); w.spline.toWorldXZ(s + ds, l, q);
      ph.reset(p[0]!, p[1]!, q[0]! - p[0]!, q[1]! - p[1]!, 3);
      const wedged = new Wedged(), pinned = new Pinned();
      let hint: number = s, after = Infinity;
      for (let t = 0; t < 120 * 9 && after === Infinity; t++) {
        ph.step(input, 1 / 120);
        w.spline.project(st.position.x, st.position.z, hint, q); hint = q[0]!;
        const held = pinned.step(1 / 120, iceWallPush(fp, w.spline, H, ph.solid, hint), ph.speed, st);
        if (wedged.step(1 / 120, hint, q[1]!, ph.shoving || held, held)) after = t / 120;
      }
      expect(after, `from ${s}, ${l}: at ${hint.toFixed(0)}, ${q[1]!.toFixed(0)}`).toBeLessThan(6);
      expect(wayOut(world, hint, q[1]!, g, out)).toBe(true);
      expect(Math.hypot(out[0]! - hint, out[1]! - q[1]!)).toBeLessThan(65);
    }
  }, 60000);

  it('is left alone who brakes there, who rides along it, and who has fallen', () => {
    const pinned = new Pinned(), on = { grounded: true, crashed: false, holding: false };
    expect(pinned.step(1 / 60, true, 0.3, on)).toBe(true);
    expect(pinned.step(1 / 60, false, 0.3, on)).toBe(true); // (trembling a little off it)
    expect(pinned.step(1 / 60, true, 6, on)).toBe(false);
    expect(pinned.step(1 / 60, true, 0.3, { ...on, holding: true })).toBe(false);
    expect(pinned.step(1 / 60, true, 0.3, { ...on, crashed: true })).toBe(false);
    for (let i = 0; i < 20; i++) pinned.step(1 / 60, false, 0.3, on);
    expect(pinned.step(1 / 60, false, 0.3, on)).toBe(false);
  });
});
