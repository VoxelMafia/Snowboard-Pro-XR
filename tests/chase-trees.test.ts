import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ChaseCamera } from '../src/render/ChaseCamera';

/** One spruce-like crown: a cone 3 m wide at the foot, standing at (tx, tz) on flat snow. */
const crown = (tx: number, tz: number) => (x: number, y: number, z: number): boolean => {
  if (y < 0 || y > 8) return false;
  const r = 3 * (1 - y / 8) + 0.3;
  return (x - tx) ** 2 + (z - tz) ** 2 < r * r;
};

function ride(withCrowns: boolean): { inside: number; minDist: number } {
  const chase = new ChaseCamera();
  const cam = new THREE.PerspectiveCamera();
  const tree = crown(0, 0); // the rider carves round it, 4 m out: the lagging camera cuts the corner
  if (withCrowns) chase.crowns = tree;
  const rider = new THREE.Vector3(), travel = new THREE.Vector3();
  let inside = 0, minDist = Infinity;
  for (let f = 0; f < 240; f++) {
    const a = Math.min(f, 160) / 160 * Math.PI * 1.2; // 12 m/s round the tree, then on straight
    const R = 4.2;
    if (f <= 160) { rider.set(Math.cos(a) * R, 0, Math.sin(a) * R); travel.set(-Math.sin(a), 0, Math.cos(a)); }
    else rider.addScaledVector(travel, 12 / 60);
    chase.update(1 / 60, cam, rider, travel, 12, () => 0);
    if (f > 20 && tree(cam.position.x, cam.position.y, cam.position.z)) inside++;
    if (f > 20) minDist = Math.min(minDist, cam.position.distanceTo(rider));
  }
  return { inside, minDist };
}

describe('chase camera and trees', () => {
  it('a camera without the crown test trails right through the tree (the bug)', () => {
    expect(ride(false).inside).toBeGreaterThan(5);
  });

  it('comes in along the sight line and stays out of the crown', () => {
    const r = ride(true);
    expect(r.inside).toBe(0);
    expect(r.minDist).toBeGreaterThan(1.2); // never into the rider's back
  });

  it('riding close past trees, even brushing them, the camera is never inside one', () => {
    for (const side of [0.6, 1.5, 2.5, 3.5]) {
      const chase = new ChaseCamera();
      const cam = new THREE.PerspectiveCamera();
      const trees = [crown(side, 0), crown(-side, -9), crown(side * 0.5, -18)];
      const any = (x: number, y: number, z: number) => trees.some((t) => t(x, y, z));
      chase.crowns = any;
      const rider = new THREE.Vector3(0, 0, 25), travel = new THREE.Vector3(0, 0, -1);
      for (let f = 0; f < 300; f++) {
        rider.z -= 10 / 60;
        chase.update(1 / 60, cam, rider, travel, 10, () => 0);
        if (f > 20) expect(any(cam.position.x, cam.position.y, cam.position.z), `side ${side}, frame ${f}`).toBe(false);
      }
    }
  });
});
