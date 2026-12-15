import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RiderModel, type RiderPose } from '../src/render/RiderModel';

const base: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 14 };
interface Joints { hip: THREE.Vector3; hands: THREE.Vector3[]; knees: THREE.Vector3[]; feet: THREE.Vector3[]; chestQ: THREE.Quaternion }
const joints = (r: RiderModel) => (r as unknown as { skinJoints: Joints }).skinJoints;
const riding = (edgeA: number): RiderPose => ({ ...base, edge: Math.max(-1, Math.min(1, edgeA)), edgeAngle: edgeA, body: { fore: 0, height: 1, tip: 0, lean: edgeA } });
function settle(pose: RiderPose, seconds = 2): Joints {
  const r = new RiderModel(0.3);
  for (let i = 0; i < seconds * 60; i++) r.update(1 / 60, pose);
  return joints(r);
}
/** Knee angle in degrees, 180 = straight. */
function knee(j: Joints, i: number): number {
  const a = new THREE.Vector3(0, 0, i ? 0.1 : -0.1).add(j.hip).sub(j.knees[i]!), b = j.feet[i]!.clone().sub(j.knees[i]!);
  return (a.angleTo(b) * 180) / Math.PI;
}

describe('riding style', () => {
  it('rides in a bent, stable stance and sinks into carves on both edges', () => {
    const cruise = settle(riding(0)), heel = settle(riding(-0.9)), toe = settle(riding(0.9));
    const idle = settle({ ...base, speed: 0 });
    for (const i of [0, 1]) {
      expect(knee(cruise, i)).toBeLessThan(knee(idle, i));
      expect(knee(heel, i)).toBeLessThan(knee(cruise, i) - 12);
      expect(knee(toe, i)).toBeLessThan(knee(cruise, i) - 8);
    }
  });

  it('turns the shoulders into the carve: closed on the toes, open to the nose on the heels', () => {
    const open = (j: Joints) => { const line = new THREE.Vector3(0, 0, 1).applyQuaternion(j.chestQ); return Math.atan2(line.x, line.z); };
    expect(open(settle(riding(-0.9)))).toBeGreaterThan(open(settle(riding(0))) + 0.08);
    expect(open(settle(riding(0.9)))).toBeLessThan(open(settle(riding(0))) - 0.08);
  });

  it('rises through the edge change and flows, with no joint snapping', () => {
    const r = new RiderModel(0.3);
    let low = 9, mid = 0, worst = 0;
    const prev = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < 480; i++) {
      const a = 0.95 * Math.sin((i / 60) * 2.4); // a linked turn every 1.3 s
      r.update(1 / 60, riding(a));
      const j = joints(r), now = [j.hip, j.hands[0]!, j.hands[1]!];
      if (i > 120) {
        now.forEach((p, k) => { worst = Math.max(worst, p.distanceTo(prev[k]!)); });
        if (Math.abs(a) > 0.9) low = Math.min(low, j.hip.y);
        if (Math.abs(a) < 0.1) mid = Math.max(mid, j.hip.y);
      }
      now.forEach((p, k) => prev[k]!.copy(p));
    }
    expect(mid).toBeGreaterThan(low + 0.08);
    expect(worst).toBeLessThan(0.06); // metres a frame against the board
  });
});
