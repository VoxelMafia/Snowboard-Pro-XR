import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { drawInView } from '../src/render/RoundView';

describe('a ring of mountains, drawn where one looks', () => {
  it('leaves out nothing that is in the picture, and draws half of it or less on the level', () => {
    // A wall all round, in 96 x 4 quads.
    const g = new THREE.CylinderGeometry(1500, 1500, 900, 96, 4, true), ring = new THREE.Mesh(g), all = g.index!.count;
    ring.rotation.y = 0.32; ring.scale.set(2.6, 1.3, 2.6); ring.updateMatrixWorld(true);
    drawInView(ring);
    const cam = new THREE.PerspectiveCamera(75, 1.2, 1, 1e4), see = new THREE.Frustum(), v = new THREE.Vector3(), at = g.getAttribute('position');
    const id = (i: number): string => [0, 1, 2].map((k) => g.index!.getX(i + k)).join();
    for (let yaw = 0; yaw < 6.3; yaw += 0.13) for (const pitch of [-1.3, -0.5, 0, 0.4, 1.2]) {
      cam.rotation.set(pitch, yaw, 0.2, 'YXZ'); cam.updateMatrixWorld(true);
      (ring.onBeforeRender as (...a: unknown[]) => void)(null, null, cam);
      const { start, count } = g.drawRange, drawn = new Set<string>();
      for (let i = start; i < start + count; i += 3) { expect(drawn.has(id(i))).toBe(false); drawn.add(id(i)); }
      see.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      for (let i = 0; i < all; i += 3) for (let k = 0; k < 3; k++) if (see.containsPoint(v.fromBufferAttribute(at, g.index!.getX(i + k)).applyMatrix4(ring.matrixWorld))) expect(drawn.has(id(i))).toBe(true);
      if (pitch === 0) expect(count).toBeLessThan(all * 0.5);
    }
  });
});
