import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ChaseCamera } from '../src/render/ChaseCamera';
import { RiderModel, solveTwoBone } from '../src/render/RiderModel';

describe('two-bone IK', () => {
  it('keeps bone lengths and bends toward the hint', () => {
    const a = new THREE.Vector3(0, 1, 0), t = new THREE.Vector3(0, 0.2, 0.1), k = new THREE.Vector3();
    solveTwoBone(a, t, 0.46, 0.45, new THREE.Vector3(1, 0, 0), k);
    expect(k.distanceTo(a)).toBeCloseTo(0.46, 3);
    expect(k.distanceTo(t)).toBeCloseTo(0.45, 3);
    expect(k.x).toBeGreaterThan(0);
  });
});

describe('rider model', () => {
  it('poses without NaNs across extreme inputs', () => {
    const r = new RiderModel();
    for (const p of [{ edge: 1, foreAft: -1, compression: 1, windup: 1, grab: 1, air: true }, { edge: -1, foreAft: 1, compression: 0, windup: -1, grab: 0, air: false, wobble: 1, speed: 20 }]) {
      for (let i = 0; i < 30; i++) r.update(1 / 60, p);
      r.root.updateMatrixWorld(true);
      r.root.traverse((o) => { expect(Number.isFinite(o.matrixWorld.elements[13]!)).toBe(true); });
    }
  });

  it('flows through freestyle shapes (flips, spins, presses, rails, drags, landings) without NaNs', () => {
    const r = new RiderModel();
    const base = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 12 };
    const shapes = [
      { ...base, air: true, compression: 0.9, spinRate: 7 }, { ...base, air: true, spinRate: -6 },
      { ...base, foreAft: 1 }, { ...base, foreAft: -1 }, { ...base, edge: 1, edgeAngle: 1.2, speed: 20 },
      { ...base, edge: -1, edgeAngle: -1.2, speed: 20 }, { ...base, rail: 'fiftyFifty' as const, railLean: 0.3 },
      { ...base, rail: 'boardslide' as const, railDir: -1, railLean: -0.3 }, { ...base, holding: true, speed: 0 },
      { ...base, air: true, grab: 1, foreAft: 1, edge: 1, grabKind: 'Method' },
    ];
    let fa = 0;
    for (const p of shapes) {
      for (let i = 0; i < 40; i++) {
        fa += 0.08;
        r.update(1 / 60, { ...p, flipAngle: p.air ? fa : 0 });
      }
      r.land(9);
      r.update(1 / 60, p);
      r.root.updateMatrixWorld(true);
      r.root.traverse((o) => { expect(Number.isFinite(o.matrixWorld.elements[13]!)).toBe(true); });
      expect(Number.isFinite(r.press)).toBe(true);
    }
  });
});

describe('chase camera', () => {
  const cam = new THREE.PerspectiveCamera();
  it('sits behind the line of travel and ignores board spin', () => {
    const c = new ChaseCamera();
    const rider = new THREE.Vector3(0, 0, 0), travel = new THREE.Vector3(0, 0, -1);
    for (let i = 0; i < 120; i++) c.update(1 / 60, cam, rider, travel, 10, () => -50);
    expect(cam.position.z).toBeGreaterThan(3);
    expect(Math.abs(cam.position.x)).toBeLessThan(1e-6);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    expect(new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion).y).toBeCloseTo(0, 5); // level horizon
    expect(up.y).toBeGreaterThan(0.9);
  });
  it('stays above the snow and lifts over a ridge blocking the view', () => {
    const c = new ChaseCamera();
    const rider = new THREE.Vector3(0, 0, 0), travel = new THREE.Vector3(0, 0, -1);
    // Rider just past a 3 m ridge between them and the camera.
    const ground = (_x: number, z: number) => (z > 1 && z < 3 ? 3 : -0.2);
    for (let i = 0; i < 240; i++) c.update(1 / 60, cam, rider, travel, 10, ground);
    // Sight line from camera to the chest must pass above the ridge at z = 2.
    const t = (cam.position.z - 2) / cam.position.z;
    const lineY = cam.position.y + (1.1 - cam.position.y) * t;
    expect(lineY).toBeGreaterThan(3);
  });
  it('banks into a carve on the snow, stays level in the air and in a headset', () => {
    const run = (air: boolean, flat: boolean) => {
      const c = new ChaseCamera();
      c.flat = flat;
      const rider = new THREE.Vector3(), travel = new THREE.Vector3();
      let a = 0;
      for (let i = 0; i < 180; i++) {
        if (i > 60) a += 0.9 / 60; // a steady right-hand turn at 15 m/s (about 1.4 g)
        travel.set(Math.sin(a), 0, -Math.cos(a));
        rider.addScaledVector(travel, 15 / 60);
        c.update(1 / 60, cam, rider, travel, 15, () => -50, air);
      }
      // Height of the camera's right-hand side: below zero when it leans right.
      return new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion).y;
    };
    const lean = run(false, false);
    expect(lean).toBeLessThan(-0.05);
    expect(lean).toBeGreaterThan(-0.2); // never more than a few degrees
    expect(Math.abs(run(true, false))).toBeLessThan(0.01);
    expect(Math.abs(run(false, true))).toBeLessThan(1e-6);
  });

  it('pulls back with speed and drops with a hard landing', () => {
    const behind = (speed: number) => {
      const c = new ChaseCamera();
      const rider = new THREE.Vector3(), travel = new THREE.Vector3(0, 0, -1);
      for (let i = 0; i < 240; i++) c.update(1 / 60, cam, rider, travel, speed, () => -50);
      return cam.position.z;
    };
    expect(behind(22) - behind(6)).toBeGreaterThan(0.8);

    const c = new ChaseCamera();
    const rider = new THREE.Vector3(0, 6, 0), travel = new THREE.Vector3(0, 0, -1);
    for (let i = 0; i < 60; i++) c.update(1 / 60, cam, rider, travel, 12, () => -50, true);
    for (let i = 0; i < 60; i++) { rider.y -= 0.1; c.update(1 / 60, cam, rider, travel, 12, () => -50, true); } // falling at 6 m/s
    let lowest = Infinity, settled = 0;
    for (let i = 0; i < 240; i++) {
      c.update(1 / 60, cam, rider, travel, 12, () => -50, false);
      lowest = Math.min(lowest, cam.position.y - rider.y);
      settled = cam.position.y - rider.y;
    }
    expect(settled - lowest).toBeGreaterThan(0.08); // it dipped...
    expect(settled).toBeGreaterThan(1.2); // ...and came back up
  });

  it('filters chatter on rough snow', () => {
    const c = new ChaseCamera();
    const travel = new THREE.Vector3(0, 0, -1);
    let prevY = NaN, worst = 0;
    for (let i = 0; i < 300; i++) {
      const rider = new THREE.Vector3(0, (i % 2 ? 0.08 : -0.08), -i * 0.2);
      c.update(1 / 60, cam, rider, travel, 12, () => -5);
      if (i > 60) worst = Math.max(worst, Math.abs(cam.position.y - prevY));
      prevY = cam.position.y;
    }
    expect(worst).toBeLessThan(0.02); // rider bounces 16 cm per frame; camera moves < 2 cm
  });
});

import { XRRig } from '../src/vr/XRRig';
import { emptyBody } from '../src/vr/PoseMapper';
import { defaultStance, yawOf } from '../src/vr/Stance';

describe('VR drone view', () => {
  it('floats behind and above the rider along the line of travel, yaw only', () => {
    const rig = new XRRig();
    const st = defaultStance();
    const body = emptyBody();
    const board = new THREE.Vector3(10, 5, -20);
    const travelYaw = yawOf(0, -1); // travelling toward -Z
    for (let i = 0; i < 200; i++) rig.update(board, travelYaw, st, body, 1 / 72);
    expect(rig.dolly.position.z).toBeGreaterThan(board.z + 2); // behind = +Z
    expect(rig.dolly.position.y).toBeCloseTo(board.y + rig.droneUp, 2);
    expect(rig.dolly.rotation.x).toBe(0);
    expect(rig.dolly.rotation.z).toBe(0);
  });
  it('toggles on both hands held above the head', () => {
    const rig = new XRRig();
    const body = emptyBody();
    body.left = { x: -0.3, y: 2.1, z: 0 };
    body.right = { x: 0.3, y: 2.1, z: 0 };
    for (let i = 0; i < 72; i++) rig.update(new THREE.Vector3(), 0, defaultStance(), body, 1 / 72);
    expect(rig.toggleRequested).toBe(true);
  });
});
