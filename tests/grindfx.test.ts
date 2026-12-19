import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GrindFx } from '../src/render/GrindFx';

describe('grind sparks and dust', () => {
  it('steel throws many short sparks back off the contact; wood a few slow flakes; all gone soon after', () => {
    const fx = new GrindFx(new THREE.Scene(), 160);
    const at = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(0, -0.3, -1).normalize();
    const live = (): number => { const p = fx.points.geometry.getAttribute('position'); let n = 0; for (let i = 0; i < p.count; i++) if (p.getY(i) > -1e4) n++; return n; };
    for (let i = 0; i < 12; i++) { fx.grind(at, dir, 12, 'metal', 1, 1 / 60); fx.update(1 / 60); }
    const sparks = live();
    expect(sparks).toBeGreaterThan(20);
    // Thrown back: behind the contact, against the way of travel (+z here).
    const p = fx.points.geometry.getAttribute('position');
    let back = 0;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > -1e4 && p.getZ(i) > 0) back++;
    expect(back / sparks).toBeGreaterThan(0.7);
    for (let i = 0; i < 60; i++) fx.update(1 / 60);
    expect(live()).toBe(0);
    for (let i = 0; i < 12; i++) { fx.grind(at, dir, 12, 'wood', 0.3, 1 / 60); fx.update(1 / 60); }
    expect(live()).toBeGreaterThan(0);
    expect(live()).toBeLessThan(sparks);
  });
});
