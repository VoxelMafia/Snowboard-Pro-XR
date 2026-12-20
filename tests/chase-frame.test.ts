import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ChaseCamera } from '../src/render/ChaseCamera';

/**
 * A rider riding off a 40 degree face and then a 25 m cliff drop: the aim down the line runs ahead
 * of where the rider is, and the rider used to sink below the bottom of the picture.
 */
function drop(): { lowest: number; highest: number } {
  const chase = new ChaseCamera();
  const cam = new THREE.PerspectiveCamera(66, 16 / 9, 0.05, 6000);
  const ground = (_x: number, z: number): number => (z < 60 ? -z * Math.tan((40 * Math.PI) / 180) : -60 * Math.tan((40 * Math.PI) / 180) - 25 - (z - 60) * 0.5);
  const rider = new THREE.Vector3(), travel = new THREE.Vector3(0, 0, 1), p = new THREE.Vector3();
  let z = 0, y = 0, vy = 0, lowest = 1, highest = -1;
  for (let f = 0; f < 600; f++) {
    const dt = 1 / 60, v = 16;
    z += v * dt;
    const g = ground(0, z);
    if (y > g + 0.01) { vy -= 9.81 * dt; y = Math.max(g, y + vy * dt); } else { y = g; vy = 0; }
    rider.set(0, y, z);
    chase.update(dt, cam, rider, travel, v, ground, y > g + 0.3);
    cam.updateMatrixWorld();
    if (f < 30) continue;
    for (const up of [0, 1.8]) {
      p.set(rider.x, rider.y + up, rider.z).project(cam);
      lowest = Math.min(lowest, p.y);
      highest = Math.max(highest, p.y);
    }
  }
  return { lowest, highest };
}

describe('chase camera framing', () => {
  it('keeps the rider, board to head, inside the picture off a steep face and a cliff drop', () => {
    const r = drop();
    expect(r.lowest).toBeGreaterThan(-0.82);
    expect(r.highest).toBeLessThan(0.82);
  });
});
