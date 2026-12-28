import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { makeBackdrop, planBackdrop } from '../src/render/Backdrop';
import { gully } from '../src/render/Gullies';

describe('gullies down the far faces', () => {
  it('run down the fall line: the same rib along it, ribs and gullies in turn across it', () => {
    const w = new Float64Array(2);
    let along = 0, across = 0, low = 1, high = -1;
    for (let n = 0; n < 400; n++) {
      const a = n * 0.7, dx = Math.cos(a), dz = Math.sin(a), x = n * 3.17, z = n * -1.93;
      gully(x, z, dx, dz, w); const here = w[0]!;
      gully(x + dx * 0.12, z + dz * 0.12, dx, dz, w); along += Math.abs(w[0]! - here);
      gully(x - dz * 0.12, z + dx * 0.12, dx, dz, w); across += Math.abs(w[0]! - here);
      low = Math.min(low, here); high = Math.max(high, here);
      expect(Math.abs(here)).toBeLessThanOrEqual(1.0001);
    }
    expect(across / along).toBeGreaterThan(3);
    expect(low).toBeLessThan(-0.9);
    expect(high).toBeGreaterThan(0.9);
  });

  it('no seam where the ring of mountains closes, and nothing broken in the shape', () => {
    const c = (): THREE.Color => new THREE.Color(1, 1, 1), segments = 192;
    const g = makeBackdrop(8, segments, { sunDir: new THREE.Vector3(0.6, 0.25, -0.76).normalize(), sun: c(), sky: c(), haze: c(), hazeWarm: c() }).geometry;
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let j = 0; j * (segments + 1) < 25 * (segments + 1); j++) expect(p.getY(j * (segments + 1))).toBe(p.getY(j * (segments + 1) + segments));
    expect((p.array as Float32Array).every(Number.isFinite)).toBe(true);
  });

  it('its shape may come later; once there it is drawn into the far depths, behind the ground and the rider', () => {
    const c = (): THREE.Color => new THREE.Color(1, 1, 1);
    const { mesh, raise } = planBackdrop(8, 192, { sunDir: new THREE.Vector3(0.6, 0.25, -0.76).normalize(), sun: c(), sky: c(), haze: c(), hazeWarm: c() });
    expect(mesh.geometry.getAttribute('position')).toBeUndefined();
    raise();
    let open = [0, 1];
    const r = { getContext: () => ({ depthRange: (a: number, b: number) => { open = [a, b]; } }) }, camera = new THREE.PerspectiveCamera();
    (mesh.onBeforeRender as unknown as (...a: unknown[]) => void)(r, null, camera);
    expect(open[0]).toBeGreaterThan(0.9);
    expect(mesh.geometry.drawRange.count).toBeLessThan(mesh.geometry.index!.count / 2);
  });
});
