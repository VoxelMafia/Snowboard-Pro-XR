import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AirAttitude } from '../src/render/AirAttitude';
import { FirstPersonRig } from '../src/render/FirstPersonRig';

const UP = new THREE.Vector3(0, 1, 0), DT = 1 / 60;

describe('the body in the air', () => {
  it('a spin off a steep lip turns about one line: the body does not lean a new way as it goes round', () => {
    const at = new AirAttitude();
    const n = new THREE.Vector3(0, Math.cos(0.45), Math.sin(0.45)), take = new THREE.Vector3(0, Math.sin(0.45), -Math.cos(0.45));
    for (let a = 0; a < 7; a += 0.1) {
      at.update(DT, true, take.clone().applyAxisAngle(UP, a), n, take, 0, 6);
      expect(Math.abs(at.forward.dot(n))).toBeLessThan(1e-9);
    }
  });
  it('a flip turns about the same line however far the board has spun', () => {
    const at = new AirAttitude(), take = new THREE.Vector3(0, 0, -1), first = new THREE.Vector3();
    at.update(DT, true, take, UP, take, 0.1, 0);
    first.copy(at.axis);
    for (let a = 0; a < 7; a += 0.1) { at.update(DT, true, take.clone().applyAxisAngle(UP, a), UP, take, a, 6); expect(at.axis.distanceTo(first)).toBeLessThan(1e-9); }
    expect(first.x).toBeCloseTo(1);
  });
  it('what is left of a flip at touchdown eases out instead of jumping upright', () => {
    const at = new AirAttitude(), f = new THREE.Vector3(0, 0, -1);
    at.update(DT, true, f, UP, f, 2 * Math.PI - 0.4, 0);
    at.update(DT, false, f, UP, f, 0, 0);
    expect(at.flip).toBeLessThan(-0.3);
    for (let i = 0; i < 60; i++) at.update(DT, false, f, UP, f, 0, 0);
    expect(at.flip).toBe(0);
  });
  it('flipping the board about a line in space keeps the hips where they are', () => {
    const rig = new FirstPersonRig(new THREE.PerspectiveCamera());
    const f = new THREE.Vector3(1, 0, 0), axis = new THREE.Vector3(1, 0, 0);
    rig.update(DT, new THREE.Vector3(), f, UP, f, 0);
    rig.applyFlip(Math.PI, 0.9, axis);
    const hips = new THREE.Vector3(0, 0.9, 0).applyQuaternion(rig.board.quaternion).add(rig.board.position);
    expect(hips.distanceTo(new THREE.Vector3(0, 0.9, 0))).toBeLessThan(1e-6);
    // Spun a quarter round, the flip rolls the board edge over edge: the nose still points where it did.
    expect(new THREE.Vector3(0, 0, -1).applyQuaternion(rig.board.quaternion).distanceTo(f)).toBeLessThan(1e-6);
  });
});
