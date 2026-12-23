import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BodyShell } from '../src/render/BodyShell';
import { castSimply, simplified } from '../src/render/ShadowShape';

describe('a mesh casts its shadow with fewer triangles', () => {
  it('keeps the outline of a round shape to within one cell', () => {
    const g = new THREE.SphereGeometry(0.3, 64, 48), at = g.getAttribute('position').array, idx = simplified(g.index!.array, at, 0.05);
    expect(idx.length).toBeGreaterThan(0);
    expect(idx.length).toBeLessThan(g.index!.count / 3);
    // From every side it reaches as far out as the sphere, give or take a cell.
    for (let a = 0; a < 6.28; a += 0.2) for (const y of [-0.7, 0, 0.7]) {
      const d = new THREE.Vector3(Math.cos(a), y, Math.sin(a)).normalize();
      let far = 0;
      for (const v of idx) far = Math.max(far, at[v * 3]! * d.x + at[v * 3 + 1]! * d.y + at[v * 3 + 2]! * d.z);
      expect(far).toBeGreaterThan(0.25);
    }
  });

  it('never joins points of different parts', () => {
    const at = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0.001, 0, 0, 1, 0, 0.001, 0, 1, 0.001], idx = [0, 1, 2, 3, 4, 5];
    expect(simplified(idx, at, 0.1).length).toBe(3);
    expect([...simplified(idx, at, 0.1, [0, 0, 0, 1, 1, 1])]).toEqual(idx);
  });

  it('is only there while the shadow is drawn', () => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 32, 24)), own = mesh.geometry.index!, call = (f: unknown): void => (f as (...a: unknown[]) => void)(null, mesh, null, null, mesh.geometry, null, null);
    castSimply(mesh, 0.1);
    call(mesh.onBeforeShadow);
    expect(mesh.geometry.index!.count).toBeLessThan(own.count);
    call(mesh.onAfterShadow);
    expect(mesh.geometry.index).toBe(own);
  });

  it('takes the rider\'s clothes down to a third or less', () => {
    const mesh = new BodyShell().mesh, own = mesh.geometry.index!.count;
    (mesh.onBeforeShadow as (...a: unknown[]) => void)(null, mesh, null, null, mesh.geometry, null, null);
    expect(mesh.geometry.index!.count).toBeLessThan(own / 3);
    expect(mesh.geometry.index!.count).toBeGreaterThan(1500);
  });
});
