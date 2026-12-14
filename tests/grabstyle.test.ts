import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RiderModel, type RiderPose } from '../src/render/RiderModel';

const base: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 12 };
const KINDS = ['Indy', 'Mute', 'Method', 'Melon', 'Stalefish', 'Japan', 'Crail', 'Roast beef', 'Nose grab', 'Tail grab'];

function hold(r: RiderModel, pose: RiderPose, seconds: number): THREE.Object3D {
  for (let i = 0; i < seconds * 60; i++) r.update(1 / 60, pose);
  const board = new THREE.Object3D();
  r.tweakBoard(board);
  return board;
}
const angle = (o: THREE.Object3D) => 2 * Math.acos(Math.min(1, Math.abs(o.quaternion.w)));

describe('grab style', () => {
  it('leaves the board alone while riding, and when the grab key is held on the snow', () => {
    const r = new RiderModel(0.3);
    expect(angle(hold(r, { ...base, edge: 1, edgeAngle: 0.9 }, 1))).toBe(0);
    expect(angle(hold(r, { ...base, grab: 1, grabKind: 'Indy' }, 1))).toBeLessThan(1e-3);
  });

  it('tweaks the board against the body in every grab and lets go cleanly', () => {
    const seen: THREE.Quaternion[] = [];
    for (const kind of KINDS) {
      const r = new RiderModel(0.3);
      const board = hold(r, { ...base, air: true, grab: 1, grabKind: kind }, 1);
      expect(angle(board), kind).toBeGreaterThan(0.25);
      expect(angle(board), kind).toBeLessThan(1.1);
      // The body pivots about the hips: the board never swings far from under the rider.
      expect(board.position.length(), kind).toBeLessThan(0.75);
      if (!seen.some((q) => q.angleTo(board.quaternion) < 0.1)) seen.push(board.quaternion.clone());
      const after = hold(r, { ...base, air: true }, 1);
      expect(angle(after), kind).toBeLessThan(0.02);
      expect(after.position.length(), kind).toBeLessThan(0.01);
    }
    expect(seen.length).toBeGreaterThanOrEqual(8); // some grabs differ in the hand, not the board
  });

  it('comes on only once the hand is on the board, without a snap', () => {
    const r = new RiderModel(0.3);
    r.update(1 / 60, { ...base, air: true });
    let prev = 0, worst = 0;
    for (let i = 0; i < 60; i++) {
      r.update(1 / 60, { ...base, air: true, grab: 1, grabKind: 'Method' });
      const b = new THREE.Object3D();
      r.tweakBoard(b);
      const a = angle(b);
      if (i === 2) expect(a).toBeLessThan(0.02); // still reaching
      worst = Math.max(worst, Math.abs(a - prev));
      prev = a;
    }
    expect(prev).toBeGreaterThan(0.6);
    expect(worst).toBeLessThan(0.08); // under 5 degrees a frame
  });

  it('stands the body back up over a board the lean has rolled', () => {
    const r = new RiderModel(0.3);
    const board = hold(r, { ...base, air: true, grab: 1, grabKind: 'Indy', edge: -1, edgeAngle: -1 }, 1);
    const flat = hold(new RiderModel(0.3), { ...base, air: true, grab: 1, grabKind: 'Indy' }, 1);
    expect(board.quaternion.angleTo(flat.quaternion)).toBeGreaterThan(0.5);
  });
});
