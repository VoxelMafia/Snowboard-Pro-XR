import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FirstPersonRig } from '../src/render/FirstPersonRig';
import type { PovBody } from '../src/render/PovBody';
import { XRRig } from '../src/vr/XRRig';

const v = (x = 0, y = 0, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
const UP = v(0, 1, 0), DEG = Math.PI / 180;
type Inner = { neck: THREE.Vector3; chest: THREE.Vector3; axis: THREE.Vector3 };

/** A glove as the rider's own body sees it: metres out to the rider's left, and ahead of the chest. */
function seen(body: PovBody, i: 0 | 1): { left: number; front: number } {
  const b = body as unknown as Inner, d = body.gloves[i].position.clone().sub(b.neck);
  return { left: d.dot(v().crossVectors(UP, b.chest)), front: d.dot(b.chest) };
}
/** The left arm hangs from the left shoulder when the shoulder line runs to the chest's left. */
const shoulderLeft = (body: PovBody): number => { const b = body as unknown as Inner; return b.axis.dot(v().crossVectors(UP, b.chest)); };

describe('desktop first person: each arm stays on its own side', () => {
  const step = (rig: FirstPersonRig, yaw: number, air = false, flip = 0): void => {
    const travel = v(0, 0, -1), fwd = v(0, 0, -1).applyAxisAngle(UP, yaw);
    rig.update(1 / 60, v(), fwd, UP, travel, 0, 0, 0, air, 12);
    // As the game draws it: the board opened under the body, the other way round when the tail leads.
    rig.board.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(UP, 0.6 * Math.cos(yaw)));
    rig.applyFlip(flip);
    rig.updatePov(1 / 60, travel, air);
  };
  const check = (rig: FirstPersonRig, at: string): void => {
    const l = seen(rig.pov, 0), r = seen(rig.pov, 1);
    expect(shoulderLeft(rig.pov), at).toBeGreaterThan(0.99);
    expect(l.left - r.left, `${at}: hands not crossed`).toBeGreaterThan(0.15);
    expect(Math.min(l.front, r.front), `${at}: no hand behind the back`).toBeGreaterThan(0);
  };

  it('through two full spins, both ways round', () => {
    for (const dir of [1, -1]) {
      const rig = new FirstPersonRig(new THREE.PerspectiveCamera());
      for (let i = 0; i < 60; i++) step(rig, 0);
      for (let i = 0; i <= 120; i++) { step(rig, dir * i * 6 * DEG, true); check(rig, `spin ${dir * i * 6}`); }
    }
  });

  it('riding switch the right hand leads and the left one trails, a mirror of riding nose first', () => {
    const rig = new FirstPersonRig(new THREE.PerspectiveCamera());
    for (let i = 0; i < 200; i++) step(rig, 0);
    check(rig, 'regular');
    expect(rig.pov.gloves[0].position.z).toBeLessThan(rig.pov.gloves[1].position.z - 0.3); // travel is -z
    const l = seen(rig.pov, 0), r = seen(rig.pov, 1);
    for (let i = 0; i < 300; i++) step(rig, Math.PI);
    check(rig, 'switch');
    expect(rig.pov.gloves[1].position.z).toBeLessThan(rig.pov.gloves[0].position.z - 0.3);
    const sl = seen(rig.pov, 0), sr = seen(rig.pov, 1);
    expect(sr.left).toBeCloseTo(-l.left, 1);
    expect(sl.left).toBeCloseTo(-r.left, 1);
    expect(sr.front).toBeCloseTo(l.front, 1);
  });

  it('a flip does not swap the shoulders', () => {
    const rig = new FirstPersonRig(new THREE.PerspectiveCamera());
    for (let i = 0; i < 60; i++) step(rig, 0);
    for (let i = 0; i <= 72; i++) { step(rig, 0, true, i * 5 * DEG); check(rig, `flip ${i * 5}`); }
  });
});

describe('headset: each drawn arm follows the real hand of the same side', () => {
  const stance = { side: 'regular' as const, cx: 0, cz: 0, toeYaw: 0, headHeight: 1.72, hipHeight: 0.95, stanceWidth: 0.55 };
  const dir = (yaw: number) => v(Math.sin(yaw), 0, Math.cos(yaw));
  const hand = (p: THREE.Vector3, kind: 'hand' | 'controller') => ({ x: p.x, y: p.y, z: p.z, kind, orientation: null, joints: null });
  /** Hands at (left, front) metres in the frame of a chest facing `yaw`. */
  function tracked(yaw: number, l: [number, number] | null, r: [number, number] | null, kind: 'hand' | 'controller' = 'controller') {
    const f = dir(yaw), left = v().crossVectors(UP, f);
    const at = (p: [number, number] | null) => p && hand(v(0, 1.25, 0).addScaledVector(left, p[0]).addScaledVector(f, p[1]), kind);
    return { head: { x: 0, y: 1.72, z: 0, fx: f.x, fz: f.z }, hips: null, chest: null, left: at(l), right: at(r) };
  }
  const make = (): XRRig => { const rig = new XRRig(); rig.thirdPerson = false; return rig; };
  const ride = (rig: XRRig, board: number, body: ReturnType<typeof tracked>, n: number, side: 'regular' | 'goofy' = 'regular'): void => {
    rig.dolly.updateMatrixWorld(true);
    const nose = v().crossVectors(UP, dir(board)).multiplyScalar(side === 'regular' ? 1 : -1);
    const feet = [1, -1].map((s) => rig.dolly.localToWorld(nose.clone().multiplyScalar(0.28 * s).setY(0.16)));
    for (let i = 0; i < n; i++) rig.update(v(), 0, { ...stance, side }, body as never, 1 / 72, feet);
  };
  const facing = (rig: XRRig): THREE.Vector3 => (rig.body as unknown as Inner).chest;

  it('the board spinning and landing switch under the rider never turns the shoulders away from the hands', () => {
    for (const side of ['regular', 'goofy'] as const) for (const kind of ['controller', 'hand'] as const) {
      const rig = make(), body = tracked(0, [0.28, 0.35], [-0.28, 0.35], kind);
      ride(rig, 0, body, 60, side);
      const l0 = rig.leftGlove.position.clone(), r0 = rig.rightGlove.position.clone();
      for (let a = 0; a <= 540; a += 10) {
        ride(rig, a * DEG, body, 1, side);
        expect(facing(rig).dot(dir(0)), `${side} ${kind} chest, board at ${a}`).toBeGreaterThan(0.99);
        expect(shoulderLeft(rig.body) * (side === 'regular' ? 1 : -1)).toBeGreaterThan(0.99);
        expect(rig.leftGlove.position.distanceTo(l0)).toBeLessThan(0.01);
        expect(rig.rightGlove.position.distanceTo(r0)).toBeLessThan(0.01);
      }
    }
  }, 30000);

  it('the hips turn smoothly under the chest while the board goes round, never wrung past the limit', () => {
    const rig = make(), body = tracked(0, [0.28, 0.35], [-0.28, 0.35]);
    ride(rig, 0, body, 60);
    const hip = (rig as unknown as { hipV: THREE.Vector3 }).hipV;
    let prev = hip.clone();
    for (let a = 0; a <= 360; a += 2) {
      ride(rig, a * DEG, body, 1);
      expect(hip.angleTo(facing(rig))).toBeLessThan(rig.maxTwist + 0.01);
      expect(hip.angleTo(prev), `board at ${a}`).toBeLessThan(6 * DEG);
      prev = hip.clone();
    }
  }, 30000);

  it('hands crossed in front: the arms cross, the body stays facing ahead', () => {
    const rig = make();
    ride(rig, 0, tracked(0, [0.28, 0.35], [-0.28, 0.35]), 60);
    const body = tracked(0, [-0.2, 0.4], [0.2, 0.4]);
    ride(rig, 0, body, 120);
    expect(facing(rig).dot(dir(0))).toBeGreaterThan(0.95);
    expect(seen(rig.body, 0).left).toBeLessThan(0);
    expect(seen(rig.body, 1).left).toBeGreaterThan(0);
    for (const [g, h] of [[rig.leftGlove, body.left!], [rig.rightGlove, body.right!]] as const) expect(g.position.distanceTo(v(h.x, h.y, h.z))).toBeLessThan(0.12);
  }, 30000);

  it('a hand the headset loses rests on its own side, whichever way the rider has turned', () => {
    for (const yaw of [0, 1.5, Math.PI, -2]) {
      const rig = make();
      ride(rig, yaw, tracked(yaw, [0.28, 0.35], [-0.28, 0.35]), 90);
      ride(rig, yaw, tracked(yaw, null, null), 90);
      const l = seen(rig.body, 0), r = seen(rig.body, 1);
      expect(l.left, `left at ${yaw}`).toBeGreaterThan(0.15);
      expect(r.left, `right at ${yaw}`).toBeLessThan(-0.15);
      expect(Math.min(l.front, r.front)).toBeGreaterThan(0.1);
    }
  }, 30000);
});
