import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { pushOut, Vehicles } from '../src/living/Vehicles';
import type { Ground, GroundSample } from '../src/terrain/Ground';

// A straight fall line down +z, 30% grade, with a kicker: lip 8 m over the slope at s = 300, then the slope.
const LIP = 300, PASS = 310;
const snowAt = (s: number): number => -0.3 * s + (s > LIP - 20 && s <= LIP ? 8 * ((s - (LIP - 20)) / 20) ** 2 : 0);
const ground: Ground = { sample: (_x: number, z: number, out: GroundSample) => { out.height = snowAt(z); return out; } };
const slope = { toWorldXZ: (s: number, l: number, out: Float64Array) => { out[0] = l; out[1] = s; return out; } };

function ride(flies: boolean, lineL = 0) {
  const v = new Vehicles(ground, slope, () => 0, null, true, false,
    (from, to, _l, out) => { if (LIP < from || LIP > to) return false; out.lipS = LIP; out.passS = PASS; out.l = 0; return true; });
  const origin = new THREE.Vector3();
  const hv = v as unknown as { hp: THREE.Vector3 };
  let at: THREE.Vector3 | null = null;
  const dt = 1 / 60, speed = 15;
  for (let s = 100; s < 340; s += speed * dt) {
    const flying = flies && s > LIP && s < PASS + 12;
    v.frame(dt, s, lineL, origin, s, flying, speed);
    if (!at && s >= PASS) at = hv.hp.clone();
  }
  return at!;
}

describe('the heli and the jump gap', () => {
  it('is under the rider, in the middle of the gap, rotor below the lip line, as the rider flies over', () => {
    const at = ride(true);
    expect(Math.abs(at.x)).toBeLessThan(6); // across the line: under the rider
    expect(Math.abs(at.z - PASS)).toBeLessThan(6);
    expect(at.y + 4).toBeLessThan(snowAt(LIP)); // rotor top under the lip
    expect(at.y).toBeGreaterThan(snowAt(PASS) + 0.5); // and off the snow
  });
  it('climbs out of the way when the rider stays on the snow, or rides another line', () => {
    expect(ride(false).y).toBeGreaterThan(snowAt(PASS) + 15);
    expect(ride(true, 60).y).toBeGreaterThan(snowAt(PASS) + 15);
  });
  it('never jumps: from one frame to the next it moves no further than it can fly', () => {
    const v = new Vehicles(ground, slope, () => 0, null, true);
    const hv = v as unknown as { hp: THREE.Vector3 };
    const o = new THREE.Vector3(), prev = new THREE.Vector3();
    v.frame(1 / 60, 0, 0, o, 0);
    for (let i = 0, s = 0; i < 60 * 120; i++, s += 0.5) {
      prev.copy(hv.hp);
      v.frame(1 / 60, s, 0, o, i / 60);
      expect(hv.hp.distanceTo(prev)).toBeLessThan(75 / 60 + 0.5);
    }
  });
});

describe('the snowcat at dusk', () => {
  it('drives through the landing under the rider as the rider flies over, a little off perfect sync', () => {
    const v = new Vehicles(ground, slope, () => 0, null, true, false,
      (from, to, _l, out) => { if (LIP < from || LIP > to) return false; out.lipS = LIP; out.passS = PASS; out.l = 0; return true; });
    v.setNight(1);
    const cat = (v as unknown as { catState: { x: number; z: number } }).catState;
    const o = new THREE.Vector3(), dt = 1 / 60, speed = 15;
    let at: { x: number; z: number } | null = null;
    for (let s = -200; s < 340; s += speed * dt) {
      v.frame(dt, s, 0, o, s, s > LIP && s < PASS + 12, speed);
      if (!at && s >= PASS) at = { x: cat.x, z: cat.z };
    }
    expect(Math.abs(at!.x)).toBeLessThan(8); // under the rider's line, give or take the slip
    expect(Math.abs(at!.z - PASS)).toBeLessThan(5);
  });
});

describe('a rider who comes down in the gap', () => {
  // The lip of a drop that points down the hill: the snow falls away 6 m behind it.
  const drop = (s: number): number => -0.5 * s - (s > LIP ? 9 : 0);
  const low: Ground = { sample: (_x: number, z: number, out: GroundSample) => { out.height = drop(z); return out; } };
  const jump = (from: number, to: number, _l: number, out: { lipS: number; passS: number; l: number }): boolean => { if (LIP < from || LIP > to) return false; out.lipS = LIP; out.passS = LIP + 14; out.l = 0; return true; };
  const world = () => {
    const v = new Vehicles(low, slope, () => 0, null, true, false, jump);
    v.setNight(1);
    return v;
  };
  it('finds neither the snowcat nor the heli there', () => {
    const v = world(), o = new THREE.Vector3(), pos = new THREE.Vector3(), vel = new THREE.Vector3(), dt = 1 / 60, speed = 15;
    let hits = 0;
    for (let s = -200; s < 340; s += speed * dt) {
      const t = (s - LIP) / speed, y = s > LIP ? Math.max(drop(s), drop(LIP) - 0.5 * (s - LIP) - 4.905 * t * t) : drop(s);
      v.frame(dt, s, 0, o, s, s > LIP && y > drop(s), speed);
      if (v.pushRider(pos.set(0, y, s), vel.set(0, 0, speed))) hits++;
    }
    expect(hits).toBe(0);
  });
  it('is not held there by a cat that stands still on them: it drives on', () => {
    const v = new Vehicles(ground, slope, () => 0, null, true, false, jump), o = new THREE.Vector3(), dt = 1 / 60;
    v.setNight(1);
    const cat = (v as unknown as { catState: { x: number } }).catState;
    let s = -200;
    for (; s < LIP + 12; s += 15 * dt) v.frame(dt, s, 0, o, s, s > LIP, 15);
    for (let i = 0; i < 60 * 8; i++) v.frame(dt, s, 0, o, i, false, 0);
    expect(Math.abs(cat.x)).toBeGreaterThan(20);
  });
});

describe('a rider met head-on', () => {
  it('by a snowmobile slips round it within half a second, not up the hill on its nose', () => {
    const pos = new THREE.Vector3(0.2, 0, 2), vel = new THREE.Vector3(0, 0, -8), dt = 1 / 120;
    let z = 0, last = 0;
    for (let i = 1; i <= 240; i++) {
      z += 15 * dt; // (uphill, toward the rider)
      pos.addScaledVector(vel, dt);
      vel.z = Math.max(-8, vel.z - 5 * dt);
      if (pushOut(pos, vel, 0, z, 0, 0.7, 1.5, 0, 15)) last = i;
    }
    expect(last * dt).toBeLessThan(0.5);
  });
  it('by the long side of a standing snowcat slides along it and past', () => {
    // (the cat across the slope, the rider let go against its side by the pull of the hill)
    const pos = new THREE.Vector3(0.5, 0, -3), vel = new THREE.Vector3(0, 0, 8), dt = 1 / 120;
    let t = 0;
    for (; t < 5 && pos.z < 4; t += dt) {
      vel.z = Math.min(12, vel.z + 5 * dt);
      pos.addScaledVector(vel, dt);
      pushOut(pos, vel, 0, 0, Math.PI / 2, 2.2, 3.4, 0, 0);
    }
    expect(t).toBeLessThan(3);
    expect(Math.abs(pos.x)).toBeLessThan(5); // (no further aside than its end)
  });
  it('has the heli well overhead: it does not skim the snow on its way, nor hang low while its next snow is made', () => {
    // (a slope that bulges: the straight way down it runs through the snow)
    const at = (s: number): number => -0.3 * s + 40 * Math.sin(s / 90);
    for (const ahead of [2000, 450]) {
      let s = 0, low = Infinity, high = 0, far = 0, spot = NaN, since = 0;
      const snow: Ground = { sample: (x: number, z: number, out: GroundSample) => { expect(x + z).not.toBeNaN(); out.height = z < s + ahead ? at(z) : NaN; return out; } };
      const v = new Vehicles(snow, slope, () => 0, null, true), o = new THREE.Vector3(), heli = v as unknown as { hp: THREE.Vector3; heliS: number; heliL: number };
      for (let i = 0; i < 60 * 120; i++, s += 15 / 60) {
        v.frame(1 / 60, s, 0, o, i, false, 15);
        since = heli.heliS === spot ? since + 1 : 0; spot = heli.heliS; // (three seconds to climb from where it was)
        if (Number.isNaN(heli.hp.x) || since < 180 || Math.hypot(heli.heliS - heli.hp.z, heli.heliL - heli.hp.x) < 100) continue;
        far++;
        low = Math.min(low, heli.hp.y - at(heli.hp.z));
        high = Math.max(high, heli.hp.y - at(heli.hp.z));
      }
      expect(far).toBeGreaterThan(300);
      expect(low).toBeGreaterThan(15);
      expect(high).toBeLessThan(130); // (nor does it climb away while it waits)
    }
  });
});

describe('the snowcat on a slope', () => {
  it('stands flush on the snow, whichever way the slope falls across its tracks', () => {
    for (const side of [0.5, -0.5]) {
      const across: Ground = { sample: (x: number, z: number, out: GroundSample) => { out.height = side * x - 0.3 * z; return out; } };
      const v = new Vehicles(across, slope, () => 0, null, true), o = new THREE.Vector3(), p = new THREE.Vector3();
      for (let i = 0; i < 60; i++) v.frame(1 / 60, 0, 0, o, i / 60);
      const m = (v as unknown as { cat: { root: THREE.Object3D } }).cat.root.matrix;
      for (const x of [-1.6, 1.6]) for (const z of [-2.5, 2.5]) {
        p.set(x, 0, z).applyMatrix4(m);
        expect(Math.abs(p.y - (side * p.x - 0.3 * p.z))).toBeLessThan(0.2);
      }
    }
  });
});

describe('the snowcat on a slope', () => {
  it('is solid from the blade to the tiller, whichever end lies lower', () => {
    const v = new Vehicles(ground, slope, () => 0, null, true), o = new THREE.Vector3(), pos = new THREE.Vector3(), vel = new THREE.Vector3();
    for (let i = 0; i < 30; i++) v.frame(1 / 60, 0, 0, o, i / 60, false, 0);
    const c = (v as unknown as { catState: { x: number; z: number; yaw: number } }).catState, si = Math.sin(c.yaw), co = Math.cos(c.yaw);
    // (snow under a board that comes along the ground, wherever round the cat it is; along: ahead of its middle, aside: to its left)
    const met = (along: number, aside: number, over = 0): boolean => { const x = c.x + si * along + co * aside, z = c.z + co * along - si * aside; return v.pushRider(pos.set(x, snowAt(z) + over, z), vel.set(0, 0, 0)); };
    for (const along of [-4, -3.4, -2, 0, 2, 3.4, 4.2]) expect(met(along, 0.3), `${along} m ahead`).toBe(true);
    for (const along of [-6, 6]) expect(met(along, 0)).toBe(false);
    expect(met(4, 2.3)).toBe(true); // the blade is wider than the tracks
    expect(met(0, 2.7)).toBe(false);
    // Low over the tiller or the blade is past it, over the cab only above its lamps.
    expect(met(-4, 0, 1)).toBe(false); expect(met(4.2, 0, 1.5)).toBe(false); expect(met(0, 0, 2.5)).toBe(true); expect(met(0, 0, 3.4)).toBe(false);
  });
});
