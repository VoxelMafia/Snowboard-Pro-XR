import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GrindFx } from '../src/render/GrindFx';

describe('grind sparks and dust', () => {
  it('steel throws many short sparks back off the contact; wood a few slow flakes; all gone soon after', () => {
    const fx = new GrindFx(new THREE.Scene(), 640);
    const at = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(0, -0.3, -1).normalize();
    const live = (): number => { const p = fx.points.geometry.getAttribute('iPos'); let n = 0; for (let i = 0; i < p.count; i++) if (p.getY(i) > -1e4) n++; return n; };
    for (let i = 0; i < 30; i++) { at.addScaledVector(dir, 12 / 60); fx.grind(at, dir, 12, 'metal', 1, 1 / 60); fx.update(1 / 60); }
    const sparks = live();
    expect(sparks).toBeGreaterThan(20);
    // To whoever rides along they stream back: behind the contact, against the way of travel (+z here), and to both sides.
    const p = fx.points.geometry.getAttribute('iPos');
    let back = 0, left = 0, right = 0;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > -1e4) { if (p.getZ(i) > at.z) back++; if (p.getX(i) < -0.05) left++; if (p.getX(i) > 0.05) right++; }
    expect(back / sparks).toBeGreaterThan(0.9);
    expect(Math.min(left, right)).toBeGreaterThan(sparks * 0.15);
    for (let i = 0; i < 60; i++) fx.update(1 / 60);
    expect(live()).toBe(0);
    for (let i = 0; i < 12; i++) { fx.grind(at, dir, 12, 'wood', 0.3, 1 / 60); fx.update(1 / 60); }
    expect(live()).toBeGreaterThan(0);
    expect(live()).toBeLessThan(sparks);
  });

  it('bare stone: strikes with pauses between them, more the barer it is; none on snow or standing still', () => {
    const ride = (bare: number, v: number): { most: number; least: number } => {
      const fx = new GrindFx(new THREE.Scene(), 640), p = fx.points.geometry.getAttribute('iPos'), at = new THREE.Vector3(), way = new THREE.Vector3(0, 0, -v), up = new THREE.Vector3(0, 1, 0);
      let most = 0, least = Infinity;
      for (let i = 0; i < 180; i++) {
        at.addScaledVector(way, 1 / 60);
        fx.stone(at, way, up, bare, 0.6, 1 / 60); fx.update(1 / 60, way);
        let n = 0;
        for (let k = 0; k < p.count; k++) if (p.getY(k) > -1e4) n++;
        if (i > 30) { most = Math.max(most, n); least = Math.min(least, n); }
      }
      return { most, least };
    };
    const full = ride(1, 14), some = ride(0.3, 14);
    expect(full.most).toBeGreaterThan(40);
    expect(full.least).toBeLessThan(full.most * 0.7); // (what an earlier strike threw still glows in the pause)
    expect(some.least).toBeLessThan(full.least);
    expect(ride(0, 14).most).toBe(0);
    expect(ride(1, 0.5).most).toBe(0);
  });
});
