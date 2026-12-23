import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CLOSE_CHASE, ChaseCamera, DEFAULT_CHASE } from '../src/render/ChaseCamera';

/** Straight down a 14 degree slope at 12 m/s, the mouse pointing `gaze` away (+ = left) from the first second on; in the air from the third. */
function look(cfg: typeof DEFAULT_CHASE, gaze: number, fly = false) {
  const chase = new ChaseCamera(), cam = new THREE.PerspectiveCamera(60, 16 / 9), dt = 1 / 60, tan = Math.tan((14 * Math.PI) / 180);
  Object.assign(chase.cfg, cfg);
  const ground = (_x: number, z: number) => z * tan, rider = new THREE.Vector3(), way = new THREE.Vector3(0, -Math.sin(0.244), -Math.cos(0.244)), dir = new THREE.Vector3(), yaw: number[] = [];
  for (let i = 0; i < 300; i++) {
    const t = i * dt, air = fly && t > 3;
    rider.set(0, 0, -11.6 * t); rider.y = ground(0, rider.z) + (air ? 1.5 : 0);
    chase.gaze = t > 1 ? gaze : 0;
    chase.update(dt, cam, rider, way, 12, ground, air);
    cam.updateMatrixWorld(); cam.getWorldDirection(dir);
    yaw.push(Math.atan2(-dir.x, -dir.z));
  }
  return yaw;
}

describe('the mouse look behind the rider', () => {
  for (const [name, cfg] of [['default', DEFAULT_CHASE], ['close', CLOSE_CHASE]] as const) {
    it(`${name}: the picture turns to where the mouse points, smoothly, and straight ahead again in the air`, () => {
      const left = look(cfg, 0.6), none = look(cfg, 0), fly = look(cfg, 0.6, true);
      expect(left[170]!).toBeGreaterThan(0.5);
      expect(left[170]!).toBeLessThan(0.7);
      expect(look(cfg, -0.6)[170]!).toBeLessThan(-0.5);
      for (let i = 1; i < left.length; i++) expect(Math.abs(left[i]! - left[i - 1]!)).toBeLessThan(0.12);
      expect(Math.max(...none.map(Math.abs))).toBeLessThan(1e-6);
      expect(Math.abs(fly[260]!)).toBeLessThan(0.05);
    });
  }
});
