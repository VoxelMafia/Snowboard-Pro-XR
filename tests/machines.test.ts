import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SnowcatModel } from '../src/living/SnowcatModel';
import { CarModel, HAZARDS } from '../src/progress/CarModel';
import { layTrack, Loop, Works } from '../src/render/Works';

const parts = (root: THREE.Object3D): THREE.Mesh[] => { const out: THREE.Mesh[] = []; root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) out.push(o as THREE.Mesh); }); return out; };
const triangles = (root: THREE.Object3D): number => parts(root).reduce((n, m) => n + m.geometry.getAttribute('position').count / 3, 0);
const sound = (root: THREE.Object3D): void => {
  for (const m of parts(root)) for (const name of ['position', 'normal', 'aNext', 'aNextNormal']) {
    const a = m.geometry.getAttribute(name);
    if (a) expect((a.array as Float32Array).every(Number.isFinite), name).toBe(true);
  }
};

describe('the snowcat', () => {
  it('is whole at every distance, and light on the headset', () => {
    for (const fine of [true, false]) {
      const cat = new SnowcatModel(fine), most = fine ? [40000, 10000, 700] : [10000, 700, 700];
      [0, 60, 500].forEach((off, i) => {
        cat.update(1 / 60, 0.05, off);
        sound(cat.root);
        expect(triangles(cat.root)).toBeLessThan(most[i]!);
      });
      // Far off by day it is one draw call.
      cat.setNight(0);
      cat.update(1 / 60, 0.05, 500);
      expect(parts(cat.root)).toHaveLength(1);
    }
  });
  it('stays under the 4 m a rider is let over it, and on the snow', () => {
    const cat = new SnowcatModel(true), box = new THREE.Box3();
    for (const m of parts(cat.root)) if (!m.geometry.getAttribute('aCorner')) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!); }
    expect(box.max.y).toBeLessThan(4);
    expect(box.min.y).toBeGreaterThan(-0.05);
    expect(box.max.x).toBeLessThan(2.75);
  });
  it('has a track whose links each move to the place of the next, all the way round', () => {
    const loop = new Loop([[2, 0.1, 0.5], [2, 1, 0.45], [-2, 1, 0.45], [-2, 0.1, 0.5]]), b = new Works('light', true);
    layTrack(b, loop, { x: 0, width: 1, links: 30, high: 0.08, long: 0.12, belts: [], belt: 0.1, metal: 0xffffff, rubber: 0 });
    const g = b.build(), p = g.getAttribute('position'), n = g.getAttribute('aNext'), per = p.count / 30;
    for (let i = 0; i < 30; i++) for (let k = 0; k < per; k++) {
      const a = i * per + k, c = ((i + 1) % 30) * per + k;
      expect(Math.hypot(n.getX(a) - p.getX(c), n.getY(a) - p.getY(c), n.getZ(a) - p.getZ(c))).toBeLessThan(1e-4);
    }
    // Below, a link goes backward as fast as the machine goes forward: it stands on the snow.
    const f = loop.at(0, []), low = Array.from({ length: 60 }, (_, i) => loop.at((i / 60) * loop.length, [])).filter((q) => q[1]! < 0.12);
    expect(f).toHaveLength(4);
    for (const q of low) expect(q[2]).toBeLessThan(-0.7);
  });
});

describe('the car', () => {
  it('is whole at every distance, and light on the headset', () => {
    for (const fine of [true, false]) {
      const car = new CarModel(fine), most = fine ? [32000, 8000, 1200] : [8000, 1200, 1200];
      [0, 60, 500].forEach((off, i) => {
        car.update(1, true, off);
        sound(car.root);
        expect(triangles(car.root)).toBeLessThan(most[i]!);
      });
    }
  });
  it('has its flashing lamps where the far beacons stand', () => {
    const car = new CarModel(true), g = parts(car.root)[0]!.geometry, p = g.getAttribute('position'), f = g.getAttribute('aFinish');
    for (const h of HAZARDS) {
      let near = Infinity;
      for (let i = 0; i < p.count; i++) if (f.getY(i) === 2) near = Math.min(near, Math.hypot(p.getX(i) - h.x, p.getY(i) - h.y, p.getZ(i) - h.z));
      expect(near).toBeLessThan(0.25);
    }
  });
});
