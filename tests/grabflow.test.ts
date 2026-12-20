import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RiderModel, type RiderPose } from '../src/render/RiderModel';

// Every grab and super-move transition must flow: no joint, and not the drawn board, may jump between two frames.
const base: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 12 };
type J = { hands: THREE.Vector3[]; elbows: THREE.Vector3[]; knees: THREE.Vector3[]; feet: THREE.Vector3[]; hip: THREE.Vector3 };
const KINDS = ['Indy', 'Mute', 'Method', 'Melon', 'Stalefish', 'Japan', 'Crail', 'Roast beef', 'Nose grab', 'Tail grab'];

/** Runs steps of [seconds, pose]; returns the worst one-frame move of any joint (m) and of the board (rad, m). */
function worst(steps: [number, RiderPose][]) {
  const r = new RiderModel(0.3), j = r as unknown as J, board = new THREE.Object3D();
  const pts = () => [...j.hands, ...j.elbows, ...j.knees, ...j.feet, j.hip].map((v) => v.clone());
  let prev: THREE.Vector3[] | null = null, pq: THREE.Quaternion | null = null, pp: THREE.Vector3 | null = null;
  let jm = 0, bq = 0, bp = 0, at = '';
  let t = 0;
  for (const [sec, pose] of steps) for (let i = 0; i < sec * 60; i++, t++) {
    r.update(1 / 60, pose);
    board.position.set(0, 0, 0); board.quaternion.identity(); r.tweakBoard(board);
    const now = pts();
    if (prev && t > 30) {
      for (let k = 0; k < now.length; k++) { const d = now[k]!.distanceTo(prev[k]!); if (d > jm) { jm = d; at = `joint ${k} frame ${t}`; } }
      bq = Math.max(bq, board.quaternion.angleTo(pq!)); bp = Math.max(bp, board.position.distanceTo(pp!));
    }
    prev = now; pq = board.quaternion.clone(); pp = board.position.clone();
  }
  return { jm, bq, bp, at };
}
const air = (p: Partial<RiderPose> = {}): RiderPose => ({ ...base, air: true, ...p });
// A thrown arm peaks near 6 m/s, 10 cm a frame at 60 fps; anything above is a pop, not a motion.
const J_MAX = 0.1, BQ_MAX = 0.12, BP_MAX = 0.06;

describe('grab transitions flow', () => {
  const cases: [string, [number, RiderPose][]][] = [];
  for (const k of KINDS) {
    cases.push([`${k} in and out`, [[0.5, air()], [0.8, air({ grab: 1, grabKind: k })], [0.6, air({ grabKind: k })]]]);
    cases.push([`${k} held into the landing`, [[0.5, air()], [0.8, air({ grab: 1, grabKind: k })], [0.8, { ...base, grab: 1, grabKind: k }]]]);
    cases.push([`${k} spinning`, [[0.4, air({ spinRate: 7 })], [0.8, air({ spinRate: 7, grab: 1, grabKind: k })], [0.5, air({ spinRate: 7, grabKind: k })], [0.5, base]]]);
    cases.push([`${k} flipping`, [[0.3, air({ flipAngle: 0 })], ...Array.from({ length: 12 }, (_, i) => [0.1, air({ flipAngle: i * 0.5, grab: i > 2 && i < 10 ? 1 : 0, grabKind: k, compression: 0.6 })] as [number, RiderPose]), [0.5, base]]]);
  }
  for (let i = 0; i < KINDS.length; i++) {
    const a = KINDS[i]!, b = KINDS[(i + 3) % KINDS.length]!;
    cases.push([`${a} to ${b}`, [[0.3, air()], [0.7, air({ grab: 1, grabKind: a })], [0.9, air({ grab: 1, grabKind: b })], [0.5, air({ grabKind: b })]]]);
  }
  for (const look of ['Superman', 'One-foot', 'No-foot', 'Can-can', 'Board-off'] as const) {
    const on = (v: number): RiderPose => air({ superLook: look, feetOut: look === 'One-foot' ? [0, v] : [v, v], boardOff: look === 'Board-off' ? v : 0 });
    const ramp = (up: boolean) => Array.from({ length: 10 }, (_, i) => [0.03, on(up ? (i + 1) / 10 : 1 - (i + 1) / 10)] as [number, RiderPose]);
    cases.push([`${look} in, held, out, landed`, [[0.4, air()], ...ramp(true), [0.8, on(1)], ...ramp(false), [0.4, air()], [0.5, base]]]);
    // Straight from the feet coming out into a grab and back.
    cases.push([`${look} with a grab`, [[0.4, air()], ...ramp(true), [0.5, { ...on(1), grab: 1, grabKind: 'Indy' }], ...ramp(false), [0.5, base]]]);
  }
  for (const [name, steps] of cases) it(name, () => {
    const w = worst(steps);
    expect(w.jm, `${w.at}`).toBeLessThan(J_MAX);
    // Touching down with a grab still on, the board slaps flat onto the snow: fast, but over frames.
    expect(w.bq).toBeLessThan(name.includes('landing') ? 0.17 : BQ_MAX);
    expect(w.bp).toBeLessThan(name.includes('landing') ? 0.08 : BP_MAX);
  });
});

describe('inertial blend stays bounded', () => {
  it('keeps every arm inside its reach at slow, uneven frame times and through teleports', () => {
    const r = new RiderModel(0.3), j = r as unknown as J & { sh?: THREE.Vector3 };
    const poses: RiderPose[] = [air({ grab: 1, grabKind: 'Crail' }), base, air({ superLook: 'Superman', feetOut: [1, 1] }), { ...base, crash: { strength: 1, time: 0, settled: false, throwToe: 1, throwNose: 0, tumble: 1 } } as RiderPose, air({ grab: 1, grabKind: 'Method', spinRate: 9 })];
    for (let i = 0; i < 600; i++) {
      const dt = [1 / 60, 1 / 10, 1 / 15, 0.2, 1 / 90][i % 5]!;
      r.update(dt, poses[Math.floor(i / 7) % poses.length]!);
      for (const h of j.hands) { expect(Number.isFinite(h.x + h.y + h.z)).toBe(true); expect(h.length()).toBeLessThan(2.5); }
      for (let k = 0; k < 2; k++) expect(j.hands[k]!.distanceTo(j.elbows[k]!)).toBeLessThan(0.6);
    }
  });
});
