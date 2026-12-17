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

function kneeAngle(r: RiderModel, i: number): number {
  const j = r as unknown as { hipJs: THREE.Vector3[]; knees: THREE.Vector3[]; feet: THREE.Vector3[] };
  return THREE.MathUtils.radToDeg(j.hipJs[i]!.clone().sub(j.knees[i]!).angleTo(j.feet[i]!.clone().sub(j.knees[i]!)));
}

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
      expect(angle(board), kind).toBeGreaterThan(0.1);
      expect(angle(board), kind).toBeLessThan(1.7);
      // The body pivots about the hips: the board never swings far from under the rider.
      expect(board.position.length(), kind).toBeLessThan(1.1);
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

  it('really holds the board: the glove is on its rim, and one leg is boned out', () => {
    const rim: Record<string, [number, number]> = { Indy: [0.19, 0.17], Mute: [0.19, -0.17], Method: [-0.19, -0.15], Melon: [-0.19, -0.14], Stalefish: [-0.19, 0.15], Japan: [0.19, -0.17], Crail: [0.18, -0.66], 'Roast beef': [-0.19, 0.03], 'Nose grab': [0, -0.85], 'Tail grab': [0, 0.85] };
    for (const kind of KINDS) {
      const r = new RiderModel(0.3);
      const j = (r as unknown as { skinJoints: { hands: THREE.Vector3[] } }).skinJoints;
      const arm = ['Indy', 'Stalefish', 'Crail', 'Roast beef', 'Tail grab'].includes(kind) ? 1 : 0;
      const [x, z] = rim[kind]!, off = () => Math.hypot(j.hands[arm]!.x - x, j.hands[arm]!.z - z);
      const worst = { jump: 0 }, prev = new THREE.Vector3();
      hold(r, { ...base, air: true }, 0.5);
      for (let i = 0; i < 90; i++) {
        prev.copy(j.hands[arm]!);
        r.update(1 / 60, { ...base, air: true, grab: 1, grabKind: kind });
        worst.jump = Math.max(worst.jump, prev.distanceTo(j.hands[arm]!));
        if (i > 20) expect(off(), `${kind} slips at ${i}`).toBeLessThan(0.02);
      }
      expect(j.hands[arm]!.y, kind).toBeLessThan(0.15);
      expect(worst.jump, kind).toBeLessThan(0.16); // the hand travels to the board, it does not jump there
      const leg = [0, 1].map((i) => kneeAngle(r, i));
      if (['Crail', 'Nose grab', 'Tail grab'].includes(kind)) { // one leg long, the other folded
        expect(Math.max(...leg), kind).toBeGreaterThan(125);
        expect(Math.min(...leg), kind).toBeLessThan(95);
      } else expect(Math.max(...leg), kind).toBeLessThan(95); // tucked up to the hand
    }
  });

  it('puts the board back under the feet at once when landing with the grab still held', () => {
    const r = new RiderModel(0.3);
    hold(r, { ...base, air: true, grab: 1, grabKind: 'Method' }, 1);
    const board = hold(r, { ...base, grab: 1, grabKind: 'Method' }, 0.25);
    expect(angle(board)).toBeLessThan(0.1);
    expect(board.position.length()).toBeLessThan(0.1);
  });

  it('in VR puts the glove on the board during a grab and leaves the other hand to the player', () => {
    const r = new RiderModel(0.3);
    const hands: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(0.3, 0.9, -0.3), new THREE.Vector3(0.35, 0.8, 0.3)];
    const track = { hip: null, hands, headDir: new THREE.Vector3(0, 0, -1), hasHead: true } as unknown as NonNullable<RiderPose['track']>;
    hold(r, { ...base, air: true, grab: 1, grabKind: 'Melon', track }, 1);
    const j = (r as unknown as { skinJoints: { hands: THREE.Vector3[]; hip: THREE.Vector3 } }).skinJoints;
    expect(j.hands[0]!.distanceTo(new THREE.Vector3(-0.186, 0.085, -0.14))).toBeLessThan(0.02);
    expect(j.hands[1]!.y).toBeGreaterThan(0.4);
  });

  it('stands the body back up over a board the lean has rolled', () => {
    const r = new RiderModel(0.3);
    const board = hold(r, { ...base, air: true, grab: 1, grabKind: 'Indy', edge: -1, edgeAngle: -1 }, 1);
    const flat = hold(new RiderModel(0.3), { ...base, air: true, grab: 1, grabKind: 'Indy' }, 1);
    expect(board.quaternion.angleTo(flat.quaternion)).toBeGreaterThan(0.5);
  });
});
