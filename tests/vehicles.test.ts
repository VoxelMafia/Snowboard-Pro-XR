import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Vehicles } from '../src/living/Vehicles';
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
