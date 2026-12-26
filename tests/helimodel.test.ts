import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { HeliModel } from '../src/heli/HeliModel';

const drawn = (m: HeliModel): number => {
  let n = 0;
  m.root.traverseVisible((o) => { const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined; if (g) n += (g.index ? g.index.count : g.getAttribute('position').count) / 3; });
  return n;
};

describe('the helicopter in the headset', () => {
  // The whole picture may have 200k triangles there; the start without it has about 180k.
  it('stays light near by, and lighter far off', () => {
    const m = new HeliModel(false);
    m.power = 1;
    for (const door of [0, 1]) {
      m.door = door;
      m.update(0.016, 5);
      expect(drawn(m)).toBeLessThan(7500);
      m.update(0.016, 100);
      expect(drawn(m)).toBeLessThan(3000);
    }
  });

  it('does not flicker between the two at the edge', () => {
    const m = new HeliModel(false);
    m.power = 1;
    m.update(0.016, 100);
    const far = drawn(m);
    m.update(0.016, 32);
    expect(drawn(m)).toBe(far);
    m.update(0.016, 20);
    expect(drawn(m)).toBeGreaterThan(far);
  });
});

describe('the helicopter on the desktop', () => {
  // Yours, the one flying drops, and your friends': all the full build, lighter only with distance.
  it('is fully detailed near by, and lighter step by step', () => {
    const m = new HeliModel(true), at = (off: number): number => { m.update(0.016, off); return drawn(m); };
    m.power = 1;
    const near = at(10), middle = at(80), far = at(300);
    expect(near).toBeGreaterThan(15000);
    expect(middle).toBeLessThan(near / 2);
    expect(far).toBeLessThan(near / 4);
    expect(at(10)).toBe(near);
  });
});
