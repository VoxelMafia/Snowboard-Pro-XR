import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FirstPersonRig } from '../src/render/FirstPersonRig';
import { TrickView } from '../src/render/TrickView';

const X = new THREE.Vector3(1, 0, 0);
const look = (v: TrickView): THREE.Vector3 => new THREE.Vector3(0, 0, -1).applyQuaternion(v.q);

describe('TrickView', () => {
  it('turns with a spin in the air, then unwinds a 180 back to the line', () => {
    const v = new TrickView();
    v.update(1 / 60, true, Math.PI / 2, 0, X, false);
    expect(look(v).x).toBeCloseTo(-1, 5); // +90° about up turns -Z toward -X
    v.update(1 / 60, true, Math.PI, 0, X, false);
    for (let i = 0; i < 120; i++) v.update(1 / 60, false, Math.PI, 0, X, false);
    expect(v.turning).toBe(false);
  });
  it('a fast 180 settles back without swinging past the line', () => {
    const v = new TrickView();
    for (let i = 0; i <= 30; i++) v.update(1 / 60, true, (Math.PI * i) / 30, 0, X, false);
    const sign = Math.sign(v.spin - Math.round(v.spin / (2 * Math.PI)) * 2 * Math.PI);
    for (let i = 0; i < 90; i++) {
      v.update(1 / 60, false, Math.PI, 0, X, false);
      expect(v.spin * sign).toBeGreaterThanOrEqual(-1e-6);
    }
    expect(Math.abs(v.spin)).toBeLessThan(0.05);
  });
  it('a landed 360 has nothing to unwind', () => {
    const v = new TrickView();
    v.update(1 / 60, true, 2 * Math.PI + 0.1, 0, X, false);
    v.update(1 / 60, false, 2 * Math.PI + 0.1, 0, X, false);
    expect(Math.abs(v.spin)).toBeLessThan(0.11);
  });
  it('spins-only keeps the horizon level through a flip; VR adds no spin', () => {
    const v = new TrickView();
    v.mode = 'spins';
    v.update(1 / 60, true, 0, 1, X, false);
    expect(v.turning).toBe(false);
    v.mode = 'full';
    v.update(1 / 60, true, 1, 0, X, true);
    expect(v.turning).toBe(false);
    v.update(1 / 60, true, 1, 1, X, true);
    expect(v.turning).toBe(true);
  });
  it('off leaves the view alone', () => {
    const v = new TrickView();
    v.mode = 'off';
    v.update(1 / 60, true, 3, 2, X, false);
    expect(v.turning).toBe(false);
  });
});

describe('own eyes in a flip', () => {
  /** The eyes, the look and the boots of a rider `flip` rad into a front or back flip about a level axis across the line. */
  const at = (flip: number, mode: 'full' | 'off') => {
    const rig = new FirstPersonRig(new THREE.PerspectiveCamera()), view = new TrickView(), axis = new THREE.Vector3(1, 0, 0);
    const pos = new THREE.Vector3(3, 40, -7), ahead = new THREE.Vector3(0, 0, -1), up = new THREE.Vector3(0, 1, 0);
    view.mode = mode;
    for (let i = 0; i < 60; i++) {
      rig.update(1 / 60, pos, ahead, up, ahead, 0, 0, 0, true, 14);
      rig.applyFlip(flip, 0.9, axis);
      view.update(1 / 60, true, 0, flip, axis, false);
      rig.turnView(view);
      rig.updatePov(1 / 60, ahead, true);
    }
    rig.root.updateMatrixWorld(true);
    const eye = rig.camera.getWorldPosition(new THREE.Vector3()), feet = rig.bindings().map((f) => rig.camera.worldToLocal(f.clone()));
    return { eye, feet, hips: rig.camera.worldToLocal(rig.pov.centre(new THREE.Vector3())) };
  };
  it('goes round with the body: boots, board and hips stay where they are before the eyes, all the way over', () => {
    const upright = at(0, 'full');
    expect(upright.feet[0]!.length()).toBeGreaterThan(1.3);
    for (let a = -6; a <= 6; a += 0.75) {
      const now = at(a, 'full');
      for (const i of [0, 1]) expect(now.feet[i]!.distanceTo(upright.feet[i]!)).toBeLessThan(0.01);
      expect(now.hips.distanceTo(upright.hips)).toBeLessThan(0.01);
      expect(now.eye.distanceTo(new THREE.Vector3(3, 40.9, -7))).toBeLessThan(0.95); // about the hips, not away from them
    }
  });
  it('in a long fall looks at the landing over the board, not into its own collar', () => {
    const rig = new FirstPersonRig(new THREE.PerspectiveCamera()), pos = new THREE.Vector3(), ahead = new THREE.Vector3(0, 0, -1), up = new THREE.Vector3(0, 1, 0), way = new THREE.Vector3(), eye = new THREE.Vector3();
    let steepest = 0;
    for (const fall of [0, 1, 3, 8, 1e4]) { // (metres down for each metre ahead)
      way.set(0, -fall, -1).normalize();
      for (let i = 0; i < 90; i++) { rig.update(1 / 60, pos, ahead, up, way, 0, 0, 0, true, 30); rig.updatePov(1 / 60, way, true); }
      rig.root.updateMatrixWorld(true);
      rig.camera.getWorldDirection(eye);
      expect(eye.z).toBeLessThan(-0.4); // still down the line
      steepest = Math.max(steepest, Math.asin(-eye.y) * 180 / Math.PI);
    }
    expect(steepest).toBeGreaterThan(40);
    expect(steepest).toBeLessThan(48);
  });
  it('keeps the collar behind the eyes wherever they look: aside, back, in a spin, in a long fall drifting off sideways', () => {
    const rig = new FirstPersonRig(new THREE.PerspectiveCamera()), view = new TrickView(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const way = new THREE.Vector3(), board = new THREE.Vector3(), axis = new THREE.Vector3(), eye = new THREE.Vector3(), was = new THREE.Vector3();
    const collar = (rig.pov as unknown as { neck: THREE.Vector3 }).neck; // (before the flip turns the body over)
    const look = (drift: number, spin: number, flip: number, fall: number): void => {
      way.set(Math.sin(drift), -fall, -Math.cos(drift)).normalize(); board.set(-Math.sin(spin), 0, -Math.cos(spin)); axis.crossVectors(board, up).normalize();
      rig.lookYaw = drift; // the eyes stay on the same place, however the fall drifts
      for (let i = 0; i < 60; i++) {
        rig.update(1 / 60, pos, board, up, way, 0, 0, 0, true, 30); rig.applyFlip(flip, 0.9, axis);
        view.update(1 / 60, true, spin, flip, axis, false); rig.turnView(view); rig.updatePov(1 / 60, way, true);
      }
      rig.root.updateMatrixWorld(true);
    };
    for (const fall of [0, 6]) for (const flip of [0, 2]) for (const [drifting, spinning] of [[1, 0], [0, 1], [1, 1]] as const) for (let a = 0; a <= 6.3; a += 0.3) {
      look(a * drifting, a * spinning, flip, fall);
      // (measured level, with the flip turned back)
      const back = rig.pov.group.quaternion.clone().invert();
      rig.camera.getWorldPosition(eye); eye.sub(rig.pov.group.position).applyQuaternion(back).sub(collar);
      const ahead = rig.camera.getWorldDirection(new THREE.Vector3()).applyQuaternion(back).setY(0).normalize().dot(eye);
      expect(ahead, `drift ${a * drifting} spin ${a * spinning} flip ${flip} fall ${fall}`).toBeGreaterThan(0.15);
    }
    // ... and comes round without a jump, also through straight back.
    for (let a = 2.9; a <= 3.4; a += 0.02) {
      look(a, 0, 0, 0);
      if (a > 2.9) expect(collar.distanceTo(was)).toBeLessThan(0.03);
      was.copy(collar);
    }
  });
  it('stays upright where the view does not turn with the trick', () => {
    expect(at(Math.PI, 'off').eye.distanceTo(at(0, 'off').eye)).toBeLessThan(1e-6);
  });
});
