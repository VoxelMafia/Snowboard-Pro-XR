import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { wallFall, wedgeHalf } from '../src/terrain/BackcountryKickers';
import type { Feature } from '../src/terrain/FeaturePlacer';
import { hallWorld } from './hallRider';

/** What Darius found on 2026-12-27: "the kicker take offs sometimes holds the player on take off down". */
const w = hallWorld(), { spline, features, terrain, height } = w, DT = 1 / 120;
const built: Feature[] = [];
for (let face = 0; face < 4; face++) for (let k = 2; k <= 8; k++) for (let b = -2; b <= 1; b++) for (const f of features.kickers(k, face * 200 + b)) {
  if (f.runIn !== undefined && !f.sculpt && f.flow !== 'entry' && f.flow !== 'needle' && f.height >= 2) built.push(f);
}
const some = built.filter((_, i) => i % Math.ceil(built.length / 40) === 0);

/** Rolls off a kicker's lip without a jump: how long the rider flies, and how long a stone thrown along the lip at that speed would (s). */
function rollOff(f: Feature, v: number): { air: number; stone: number } | null {
  const lip = f.s + f.inRun, l = f.lateral, at = new Float64Array(2), h = spline.heading(lip, l), input = createInput();
  const p = new SnowboardPhysics(terrain, ARCADE_PHYSICS, new EventBus(), features, features);
  spline.toWorldXZ(lip - 14, l, at);
  p.reset(at[0]!, at[1]!, Math.sin(h), -Math.cos(h), v);
  let s = lip - 14, off = 0, speed = 0, air = 0;
  for (let i = 0; i < 1500 && !p.state.crashed; i++) {
    s = spline.project(p.state.position.x, p.state.position.z, s, at)[0]!;
    if (!p.state.grounded && speed === 0) { if (s < lip - 1.5) return null; speed = p.speed; off = at[1]!; }
    if (speed > 0) { if (p.state.grounded) break; air += DT; }
    if (speed === 0 && s > lip + 3) break;
    p.step(input, DT);
  }
  const cp = Math.cos(spline.pitch(lip)), a = Math.atan((height(lip, off) - height(lip - 1.2, off)) / (1.2 * cp)), vs = speed || v;
  let stone = 0;
  for (let y = height(lip, off); stone < 8; stone += 0.01) {
    const x = vs * Math.cos(a) * stone;
    if (stone > 0.1 && y + vs * Math.sin(a) * stone - 4.905 * stone * stone <= height(lip + x / cp, off)) break;
  }
  return { air, stone };
}

describe('a built take-off', () => {
  it('lets the rider go: who rolls off it flies as far as the lip throws, and is not held down', () => {
    const held: string[] = [];
    let n = 0;
    for (const f of some) for (const v of [14, 20]) {
      const r = rollOff(f, v);
      if (!r) continue;
      n++;
      if (r.air < 0.6 * r.stone) held.push(`${f.s + f.inRun}/${f.lateral.toFixed(0)} at ${v}: ${r.air.toFixed(1)} of ${r.stone.toFixed(1)} s`);
    }
    expect(n).toBeGreaterThan(40);
    expect(held.length, held.join('\n')).toBeLessThanOrEqual(Math.ceil(n * 0.08));
  }, 60000);

  it('is lit and ridden as a ramp to its very edge: nobody touching it there is turned down its cut face or its wall', () => {
    const n = new Vector3(), m = new Vector3(), off: string[] = [];
    for (const f of some) {
      const lip = f.s + f.inRun, edge = wedgeHalf(f) - wallFall(f);
      for (const [s, l] of [[lip - 0.05, f.lateral], [lip - 0.2, f.lateral], [lip - 1, f.lateral + edge - 0.05], [lip - 1, f.lateral - edge + 0.05]] as const) {
        // (against the ramp half a metre further in)
        terrain.normalLocal(s, l, n); terrain.normalLocal(Math.min(s, lip - 0.6), f.lateral + Math.sign(l - f.lateral) * Math.max(0, Math.abs(l - f.lateral) - 0.5), m);
        const turned = (n.angleTo(m) * 180) / Math.PI;
        if (turned > 12) off.push(`${lip}/${f.lateral.toFixed(0)}, ${(lip - s).toFixed(2)} m before the lip, ${(l - f.lateral).toFixed(1)} m aside: ${turned.toFixed(0)} degrees`);
      }
    }
    expect(off).toEqual([]);
  });
});

describe('the glowing line on a lip', () => {
  it('is for lips under a roof: the ice hall has one, a jump on top of a tunnel none', () => {
    const t = features.tunnels, hall = t.halls[0]!, open: number[] = [];
    let roofs = 0;
    for (let k = 1; k < 30; k++) for (let b = -2; b <= 1; b++) for (const x of t.tunnels(k, b)) {
      if (x.end !== undefined) roofs++;
      if (x.end !== undefined && t.lips(x).length > 0) open.push(x.sa);
    }
    expect(roofs).toBeGreaterThan(0);
    expect(open).toEqual([]);
    expect(hall.lips!.length).toBeGreaterThan(0);
    for (const p of hall.lips!) {
      const run = features.runY(hall.sa + p.u), lane = hall.lanes[p.lane]!;
      // (the floor breaks off right behind it, and the snow lies far overhead)
      expect(lane.f[p.u]! - lane.f[p.u + 3]!).toBeGreaterThan(1.5);
      expect(height(hall.sa + p.u, hall.l + p.x) - (run + lane.f[p.u]!)).toBeGreaterThan(10);
    }
  });
});
