/**
 * Step 1 of the rider's clothes: hands the cut of BodyShell to Blender. Writes the jacket and the pants
 * finely meshed (to be folded) and as the game wears them, the wearer inside, and how all bones move from
 * the cut's own pose into the two poses the folds are made in: `ride` and `deep` (knees, hips and elbows bent).
 *   npx rolldown ./tools/clothes/export.ts --platform node -d .tmp-clothes --entry-file-names export.mjs && node .tmp-clothes/export.mjs .tmp-clothes
 */
import fs from 'node:fs'; import path from 'node:path';
import * as THREE from 'three';
import { bendsOf, LONG_CUT, sew, tailorStep, wearer, type Built } from '../../src/render/BodyShell';
import { RiderModel, type RiderPose } from '../../src/render/RiderModel';
import { RiderShell } from '../../src/render/RiderShell';
import type { SkinJoints } from '../../src/render/RiderSkin';

const out = process.argv[2]!;
const REST: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 12, wobble: 0 };
type Joints = Required<SkinJoints>;
const solve = (pose: Partial<RiderPose>): Joints => {
  const r = new RiderModel();
  for (let i = 0; i < 120; i++) r.update(1 / 30, { ...REST, ...pose });
  const j = (r as unknown as { skinJoints: Joints }).skinJoints, v = (a: THREE.Vector3[]) => a.map((p) => p.clone());
  return { hip: j.hip.clone(), pelvisQ: j.pelvisQ.clone(), chestQ: j.chestQ.clone(), knees: v(j.knees), feet: v(j.feet), elbows: v(j.elbows), hands: v(j.hands), neck: j.neck.clone(), hipJs: v(j.hipJs) };
};
const ride = solve({}), deep = solve({ compression: 1, edge: -0.4 });
// The deep pose bends the elbows too: gloves drawn in toward the chest.
const front = new THREE.Vector3(1, 0, 0).applyQuaternion(deep.chestQ), up = new THREE.Vector3(0, 1, 0).applyQuaternion(deep.chestQ);
for (let i = 0; i < 2; i++) {
  const s = i === 0 ? -1 : 1, side = new THREE.Vector3(0, 0, s).applyQuaternion(deep.chestQ);
  const shoulder = deep.neck.clone().addScaledVector(up, -0.12).addScaledVector(side, 0.19);
  deep.elbows[i] = shoulder.clone().addScaledVector(up, -0.17).addScaledVector(side, 0.19).addScaledVector(front, -0.04);
  deep.hands[i] = deep.elbows[i]!.clone().addScaledVector(up, 0.02).addScaledVector(side, -0.03).addScaledVector(front, 0.24);
}
// The cut's own pose, as joints: arms and legs along the rest directions BodyShell is meshed in.
const dir = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).normalize(), at = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const cut: Joints = { hip: at(0, 0, 0), pelvisQ: new THREE.Quaternion(), chestQ: new THREE.Quaternion(), neck: at(0, 0.7, 0), knees: [], feet: [], elbows: [], hands: [], hipJs: [] };
for (const s of [-1, 1]) {
  const arm = dir(0.3, -0.53, 0.8 * s), leg = dir(0.3, -0.85, 0.4 * s), sh = at(0, 0.58, 0.19 * s), hip = at(0, 0, 0.1 * s);
  const elbow = sh.clone().addScaledVector(arm, 0.31), end = elbow.clone().addScaledVector(arm, 0.215);
  cut.elbows.push(elbow); cut.hands.push(end.clone().addScaledVector(end.clone().sub(elbow), 1 / 9)); // (RiderShell ends the sleeve a tenth short)
  const knee = hip.clone().addScaledVector(leg, 0.45), ankle = knee.clone().addScaledVector(leg, 0.44);
  cut.knees.push(knee); cut.feet.push(ankle.clone().addScaledVector(ankle.clone().sub(knee), 0.24 / 0.76)); cut.hipJs.push(hip);
}
const STEPS = 40;
const shell = new RiderShell();
const bones = (to: Joints): number[][] => Array.from({ length: STEPS + 1 }, (_, k) => {
  const x = k / STEPS, t = x * x * (3 - 2 * x), v = (a: THREE.Vector3[], b: THREE.Vector3[]) => a.map((p, i) => p.clone().lerp(b[i]!, t));
  shell.pose({ hip: cut.hip.clone().lerp(to.hip, t), neck: cut.neck.clone().lerp(to.neck, t), pelvisQ: cut.pelvisQ.clone().slerp(to.pelvisQ, t), chestQ: cut.chestQ.clone().slerp(to.chestQ, t),
    knees: v(cut.knees, to.knees), feet: v(cut.feet, to.feet), elbows: v(cut.elbows, to.elbows), hands: v(cut.hands, to.hands), hipJs: v(cut.hipJs, to.hipJs) });
  return Array.from(shell.shell.bone);
});
const garment = (jacket: number, pants: number): Record<string, unknown> => {
  tailorStep(jacket, pants); const c = sew(LONG_CUT); tailorStep(1);
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === 'number' ? v : Array.from(v as ArrayLike<number>)]));
};
const plain = (b: Built): Record<string, unknown> => ({ position: b.position, bone: b.bone, weight: b.weight, index: b.index });
const w = wearer();
fs.mkdirSync(out, { recursive: true });
const all = { steps: STEPS, fine: garment(0.7, 0.5), game: garment(1, 1), chest: plain(w.chest), legs: plain(w.legs), ride: bones(ride), deep: bones(deep), rideBends: [] as number[], deepBends: [] as number[] };
for (const p of ['ride', 'deep'] as const) all[`${p}Bends`] = Array.from(bendsOf(Float32Array.from(all[p][STEPS]!), new Float32Array(6)));
fs.writeFileSync(path.join(out, 'cut.json'), JSON.stringify(all));
for (const k of ['fine', 'game', 'chest', 'legs'] as const) console.log(k, (all[k].position as number[]).length / 3, 'points');
console.log('cut pose off by', Math.max(...bones(cut)[STEPS]!.map((v, i) => Math.abs(v - (i % 12 === 0 || i % 12 === 4 || i % 12 === 8 ? 1 : 0)))));
