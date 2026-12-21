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

describe('chase camera gliding round trees', () => {
  it('weaving through a wood the view never jumps, and the rider is not hidden for long', () => {
    const trees: ((x: number, y: number, z: number) => boolean)[] = [];
    const line = (z: number): number => 5 * Math.sin(z / 14);
    for (let i = 0; i < 24; i++) trees.push(crown(line(-i * 9) + (i & 1 ? 3 : -3), -i * 9));
    const any = (x: number, y: number, z: number): boolean => trees.some((t) => t(x, y, z));
    const chase = new ChaseCamera(), cam = new THREE.PerspectiveCamera();
    chase.crowns = any;
    const rider = new THREE.Vector3(line(20), 0, 20), travel = new THREE.Vector3(), before = new THREE.Quaternion();
    let worst = 0, hidden = 0, longest = 0;
    for (let f = 0; f < 840; f++) {
      const z = rider.z - 15 / 60;
      travel.set(line(z) - rider.x, 0, z - rider.z).normalize();
      rider.set(line(z), 0, z);
      chase.update(1 / 60, cam, rider, travel, 15, () => 0);
      if (f > 20) {
        worst = Math.max(worst, THREE.MathUtils.radToDeg(before.angleTo(cam.quaternion)));
        expect(any(cam.position.x, cam.position.y, cam.position.z), `frame ${f}`).toBe(false);
        const p = cam.position;
        let hid = false;
        for (let k = 0; k <= 12 && !hid; k++) hid = any(rider.x + (p.x - rider.x) * (0.4 + k * 0.05), 1.1 + (p.y - 1.1) * (0.4 + k * 0.05), rider.z + (p.z - rider.z) * (0.4 + k * 0.05));
        hidden = hid ? hidden + 1 : 0;
        longest = Math.max(longest, hidden);
      }
      before.copy(cam.quaternion);
    }
    expect(worst).toBeLessThan(8); // (jumping from spot to spot: over 10)
    expect(longest / 60).toBeLessThan(1.3);
  });
});

describe('chase camera view', () => {
  it('never swings faster than its cap, even when the rider is thrown right round, and snaps after a reset', () => {
    const chase = new ChaseCamera(), cam = new THREE.PerspectiveCamera(), before = new THREE.Quaternion();
    const rider = new THREE.Vector3(), travel = new THREE.Vector3(0, 0, -1);
    for (let f = 0; f < 60; f++) chase.update(1 / 60, cam, rider, travel, 12, () => 0);
    before.copy(cam.quaternion);
    rider.set(0, 0, 9); // now behind the lens
    for (let f = 0; f < 30; f++) {
      chase.update(1 / 60, cam, rider, travel, 12, () => 0);
      expect(THREE.MathUtils.radToDeg(before.angleTo(cam.quaternion))).toBeLessThan(5.01);
      before.copy(cam.quaternion);
    }
    chase.reset();
    chase.update(1 / 60, cam, rider, travel.set(0, 0, 1), 12, () => 0);
    expect(THREE.MathUtils.radToDeg(before.angleTo(cam.quaternion))).toBeGreaterThan(90);
  });
});

describe('chase camera in a tree crash', () => {
  it('the rider ends up at the trunk, deep in the crown: the camera still stays out of the branches', () => {
    // Tall spruces, up to an old-growth fir 24 m high and 7 m wide at the foot. The rider rides
    // straight into one and stops at the stem: every sight line to them runs through branches.
    for (const [H, R] of [[14, 4], [24, 7]] as const) {
    const tall = (x: number, y: number, z: number): boolean => {
      if (y < 0 || y > H) return false;
      const r = R * (1 - y / H) + 0.3;
      return x * x + z * z < r * r;
    };
    for (const off of [0, 0.5, 1.2]) {
      const chase = new ChaseCamera();
      const cam = new THREE.PerspectiveCamera();
      chase.crowns = tall;
      const rider = new THREE.Vector3(off, 0, 40), travel = new THREE.Vector3(0, 0, -1);
      let inside = 0;
      for (let f = 0; f < 360; f++) {
        const speed = rider.z > 0.4 ? 12 : 0; // crash: stopped at the stem
        rider.z = Math.max(0.4, rider.z - speed / 60);
        chase.update(1 / 60, cam, rider, travel, speed, () => 0);
        if (f > 20 && tall(cam.position.x, cam.position.y, cam.position.z)) inside++;
      }
      expect(inside, `tree ${H} m, offset ${off}`).toBe(0);
    }
    }
  });

  it('crashed into a tree in a close-set wood: the lens finds a gap between the crowns', () => {
    // Old-growth firs 22 m high, 7 m wide at the foot, every 10 m in rows (the skirts overlap).
    const fir = (tx: number, tz: number) => (x: number, y: number, z: number): boolean => {
      if (y < 0 || y > 22) return false;
      const r = 7 * (1 - y / 22) + 0.3;
      return (x - tx) ** 2 + (z - tz) ** 2 < r * r;
    };
    const wood: ((x: number, y: number, z: number) => boolean)[] = [];
    for (let i = -4; i <= 4; i++) for (let j = -2; j <= 8; j++) wood.push(fir(i * 10, -j * 10));
    const any = (x: number, y: number, z: number) => wood.some((t) => t(x, y, z));
    const chase = new ChaseCamera();
    const cam = new THREE.PerspectiveCamera();
    chase.crowns = any;
    // Down the lane between two rows, then into the trunk at (0, -30).
    const rider = new THREE.Vector3(5, 0, 20), travel = new THREE.Vector3(0, 0, -1);
    let inside = 0;
    for (let f = 0; f < 420; f++) {
      if (rider.z > -27) rider.z -= 10 / 60;
      else rider.set(0.4, 0, -29.6); // crashed at the stem
      chase.update(1 / 60, cam, rider, travel, rider.z > -27 ? 10 : 0, () => 0);
      if (f > 20 && any(cam.position.x, cam.position.y, cam.position.z)) inside++;
    }
    expect(inside).toBe(0);
  });
});

