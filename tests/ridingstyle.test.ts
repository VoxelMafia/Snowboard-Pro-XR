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

  it('glides on bent knees, loads to about a right angle and shoots straight off the lip', () => {
    const flat = settle(riding(0)), load = settle({ ...riding(0), compression: 1 });
    for (const i of [0, 1]) {
      expect(knee(flat, i)).toBeGreaterThan(106); // ready, never locked
      expect(knee(flat, i)).toBeLessThan(135);
      expect(knee(load, i)).toBeLessThan(105);
      expect(flat.hands[i]!.y).toBeLessThan(flat.hip.y + 0.2); // hands low and loose
    }
    const r = new RiderModel(0.3), j = joints(r), prev = new THREE.Vector3();
    let tall = 0, worst = 0;
    for (let i = 0; i < 120; i++) r.update(1 / 60, { ...riding(0), compression: 1 });
    for (let i = 0; i < 60; i++) {
      prev.copy(j.hip);
      r.update(1 / 60, { ...base, air: true });
      worst = Math.max(worst, prev.distanceTo(j.hip));
      if (i < 25) tall = Math.max(tall, knee(j, 0));
    }
    expect(tall).toBeGreaterThan(knee(load, 0) + 35);
    expect(knee(j, 0)).toBeLessThan(tall - 10); // the knees come back up for the flight
    expect(worst).toBeLessThan(0.05);
  });

  it('takes up a sudden turn of the board through hips, chest and head instead of swinging round as one piece', () => {
    const r = new RiderModel(0.3), j = joints(r) as Joints & { pelvisQ: THREE.Quaternion; chestQ: THREE.Quaternion };
    const head = (r as unknown as { head: THREE.Object3D }).head, q = new THREE.Quaternion(), f = new THREE.Vector3();
    const yaw = (local: THREE.Quaternion) => { f.set(1, 0, 0).applyQuaternion(q.copy(r.root.quaternion).multiply(local)); return Math.atan2(-f.z, f.x); };
    for (let i = 0; i < 120; i++) r.update(1 / 60, riding(0));
    r.root.updateMatrixWorld(true);
    const was = [yaw(j.pelvisQ), yaw(j.chestQ), yaw(head.quaternion)];
    // The board whips 0.5 rad round in a tenth of a second.
    for (let i = 0; i < 6; i++) { r.root.rotation.y += 0.5 / 6; r.root.updateMatrixWorld(true); r.update(1 / 60, riding(0)); }
    const turned = [yaw(j.pelvisQ), yaw(j.chestQ), yaw(head.quaternion)].map((a, i) => { const d = a - was[i]!; return d - Math.round(d / (Math.PI * 2)) * Math.PI * 2; });
    expect(turned[0]!).toBeGreaterThan(0.2);
    expect(turned[0]!).toBeLessThan(0.45); // the hips go first
    expect(turned[1]!).toBeLessThan(turned[0]! - 0.03); // then the chest
    expect(turned[2]!).toBeLessThan(turned[1]!); // the head last
    for (let i = 0; i < 120; i++) r.update(1 / 60, riding(0));
    const end = [yaw(j.pelvisQ), yaw(j.chestQ), yaw(head.quaternion)].map((a, i) => { const d = a - was[i]!; return d - Math.round(d / (Math.PI * 2)) * Math.PI * 2; });
    for (const a of end) expect(a).toBeCloseTo(0.5, 1); // and all of them arrive
  });

  it('styles an air from laid out (long body, arms wide) to pulled in tight, blending without a snap', () => {
    const air = (airStyle: number): RiderPose => ({ ...base, air: true, spinRate: 7, airStyle });
    const span = (j: Joints) => j.hands[0]!.distanceTo(j.hands[1]!);
    const long = settle(air(-1)), mid = settle(air(0)), tight = settle(air(1));
    expect(knee(long, 0)).toBeGreaterThan(knee(mid, 0) + 10);
    expect(knee(tight, 0)).toBeLessThan(knee(mid, 0) + 1);
    expect(span(long)).toBeGreaterThan(span(tight) + 0.5);
    expect(span(long)).toBeGreaterThan(1.1);
    // No spin needed: the stick alone pulls a straight air in.
    expect(span(settle({ ...base, air: true, airStyle: 1 }))).toBeLessThan(span(settle({ ...base, air: true })) - 0.2);
    // Flicked from one end to the other, the body takes its time.
    const r = new RiderModel(0.3), j = joints(r), prev = new THREE.Vector3();
    for (let i = 0; i < 90; i++) r.update(1 / 60, air(1));
    let worst = 0;
    for (let i = 0; i < 60; i++) { prev.copy(j.hands[0]!); r.update(1 / 60, air(-1)); worst = Math.max(worst, prev.distanceTo(j.hands[0]!)); }
    expect(worst).toBeLessThan(0.09);
    // On the snow it does nothing.
    const a = settle({ ...riding(0), airStyle: -1 }), b = settle(riding(0));
    expect(a.hands[0]!.distanceTo(b.hands[0]!)).toBeLessThan(1e-6);
  });

  it('times a spin like a rider: thrown off the lip, tight in the middle, eyes on the landing and open before the snow, unwinding after', () => {
    const r = new RiderModel(0.3), j = joints(r), head = (r as unknown as { head: THREE.Object3D }).head;
    const span = () => j.hands[0]!.distanceTo(j.hands[1]!), gaze = new THREE.Vector3();
    const step = (pose: RiderPose, n: number) => { for (let i = 0; i < n; i++) r.update(1 / 60, pose); };
    const spin = (landIn: number, landYaw: number, spinRate = 6.5): RiderPose => ({ ...base, air: true, spinRate, landIn, landYaw });
    step({ ...riding(0), compression: 0.8, windup: 1 }, 60);
    // Off the lip: the arms never fly up and out as they do on a straight jump.
    let high = -9;
    for (let i = 0; i < 15; i++) { r.update(1 / 60, spin(1.1, 0)); high = Math.max(high, j.hands[0]!.y - j.hip.y, j.hands[1]!.y - j.hip.y); }
    const straight = new RiderModel(0.3), sj = joints(straight);
    for (let i = 0; i < 60; i++) straight.update(1 / 60, { ...riding(0), compression: 0.8 });
    let highStraight = -9;
    for (let i = 0; i < 15; i++) { straight.update(1 / 60, { ...base, air: true }); highStraight = Math.max(highStraight, sj.hands[0]!.y - sj.hip.y, sj.hands[1]!.y - sj.hip.y); }
    expect(high).toBeLessThan(highStraight - 0.08);
    step(spin(0.9, 2), 30);
    const tight = span();
    // The landing lies off to one side of the nose: the eyes go there while the body is still turning.
    step(spin(0.12, 1.2, 4), 18);
    expect(span()).toBeGreaterThan(tight + 0.35);
    gaze.set(0, 0, 1).applyQuaternion(head.quaternion).setY(0).normalize();
    const landing = new THREE.Vector3(-Math.sin(1.2), 0, -Math.cos(1.2));
    const nose = new THREE.Vector3(0, 0, -1);
    expect(gaze.dot(landing)).toBeGreaterThan(gaze.dot(nose) + 0.1);
    // Down: the shoulders carry on a little with the spin, then settle square; nothing jumps.
    const chestYaw = () => gaze.set(1, 0, 0).applyQuaternion((j as unknown as { chestQ: THREE.Quaternion }).chestQ) && Math.atan2(-gaze.z, gaze.x);
    const calm = new RiderModel(0.3);
    for (let i = 0; i < 180; i++) calm.update(1 / 60, riding(0));
    const rest = (() => { gaze.set(1, 0, 0).applyQuaternion((joints(calm) as unknown as { chestQ: THREE.Quaternion }).chestQ); return Math.atan2(-gaze.z, gaze.x); })();
    let worst = 0, prev = chestYaw() as number, through = -9;
    for (let i = 0; i < 150; i++) { r.update(1 / 60, riding(0)); const a = chestYaw() as number; worst = Math.max(worst, Math.abs(a - prev)); prev = a; if (i < 40) through = Math.max(through, a - rest); }
    expect(worst).toBeLessThan(0.06);
    expect(through).toBeGreaterThan(0.05);
    expect(prev).toBeCloseTo(rest, 1);
  });
});
