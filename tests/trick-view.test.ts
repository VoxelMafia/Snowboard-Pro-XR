import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TrickView } from '../src/render/TrickView';

const X = new THREE.Vector3(1, 0, 0);
const look = (v: TrickView): THREE.Vector3 => new THREE.Vector3(0, 0, -1).applyQuaternion(v.q);

describe('TrickView', () => {
  it('turns with a spin in the air, then unwinds a 180 back to the line', () => {
    const v = new TrickView();
    v.update(1 / 60, true, Math.PI / 2, 0, X, false);
    expect(look(v).x).toBeCloseTo(-1, 5); // +90° about up turns -Z toward -X
    v.update(1 / 60, true, Math.PI, 0, X, false);
    for (let i = 0; i < 120; i++) v.update(1 / 60, false, Math.PI, 0, X, false);
    expect(v.turning).toBe(false);
  });
  it('a fast 180 settles back without swinging past the line', () => {
    const v = new TrickView();
    for (let i = 0; i <= 30; i++) v.update(1 / 60, true, (Math.PI * i) / 30, 0, X, false);
    const sign = Math.sign(v.spin - Math.round(v.spin / (2 * Math.PI)) * 2 * Math.PI);
    for (let i = 0; i < 90; i++) {
      v.update(1 / 60, false, Math.PI, 0, X, false);
      expect(v.spin * sign).toBeGreaterThanOrEqual(-1e-6);
    }
    expect(Math.abs(v.spin)).toBeLessThan(0.05);
  });
  it('a landed 360 has nothing to unwind', () => {
    const v = new TrickView();
    v.update(1 / 60, true, 2 * Math.PI + 0.1, 0, X, false);
    v.update(1 / 60, false, 2 * Math.PI + 0.1, 0, X, false);
    expect(Math.abs(v.spin)).toBeLessThan(0.11);
  });
  it('spins-only keeps the horizon level through a flip; VR adds no spin', () => {
    const v = new TrickView();
    v.mode = 'spins';
    v.update(1 / 60, true, 0, 1, X, false);
    expect(v.turning).toBe(false);
    v.mode = 'full';
    v.update(1 / 60, true, 1, 0, X, true);
    expect(v.turning).toBe(false);
    v.update(1 / 60, true, 1, 1, X, true);
    expect(v.turning).toBe(true);
  });
  it('off leaves the view alone', () => {
    const v = new TrickView();
    v.mode = 'off';
    v.update(1 / 60, true, 3, 2, X, false);
    expect(v.turning).toBe(false);
  });
});
