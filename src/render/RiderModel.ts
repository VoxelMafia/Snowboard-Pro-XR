import * as THREE from 'three';
import type { RiderInputState } from '../physics/Biomechanics';

/** Pose drivers, all source-agnostic: the same numbers come from keyboard, autopilot or tracked body. */
export interface RiderPose {
  /** -1 heelside .. +1 toeside lean intent. */
  edge: number;
  /** -1 weight back .. +1 weight forward. */
  foreAft: number;
  /** 0 tall .. 1 fully compressed. */
  compression: number;
  /** -1..1 shoulders vs hips. */
  windup: number;
  /** 0..1 reach for the board. */
  grab: number;
  /** True while airborne: knees come up, arms spread. */
  air: boolean;
}

export function poseFromInput(i: RiderInputState, air: boolean, out: RiderPose): RiderPose {
  out.edge = i.edge;
  out.foreAft = i.foreAft;
  out.compression = i.compression;
  out.windup = i.windup;
  out.grab = i.grab;
  out.air = air;
  return out;
}

const THIGH = 0.46;
const SHIN = 0.45;
const UPPER_ARM = 0.3;
const FOREARM = 0.28;
const ANKLE_Y = 0.12;
const FOOT_Z = 0.27;

const Y = new THREE.Vector3(0, 1, 0);

/** A capsule stretched between two points each frame (cheap procedural "bone"). */
class Segment {
  readonly mesh: THREE.Mesh;
  private readonly d = new THREE.Vector3();
  constructor(radius: number, mat: THREE.Material) {
    this.mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, 1, 4, 10), mat);
    this.mesh.castShadow = true;
  }
  set(a: THREE.Vector3, b: THREE.Vector3, r: number): void {
    this.d.subVectors(b, a);
    const len = Math.max(1e-3, this.d.length());
    this.mesh.position.addVectors(a, b).multiplyScalar(0.5);
    this.mesh.quaternion.setFromUnitVectors(Y, this.d.multiplyScalar(1 / len));
    // Unit capsule is 1 + 2r long; stretch it so its ends overlap the joints slightly.
    this.mesh.scale.set(1, (len + r) / (1 + 2 * r), 1);
  }
}

/**
 * Two-bone IK: from root `a` to target `t`, bones l1/l2, knee/elbow bending toward `hint`.
 * Writes the middle joint into `out`.
 */
export function solveTwoBone(a: THREE.Vector3, t: THREE.Vector3, l1: number, l2: number, hint: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const dx = t.x - a.x, dy = t.y - a.y, dz = t.z - a.z;
  const dist = Math.min(l1 + l2 - 1e-4, Math.max(Math.abs(l1 - l2) + 1e-4, Math.hypot(dx, dy, dz)));
  const inv = 1 / Math.max(1e-6, Math.hypot(dx, dy, dz));
  const ux = dx * inv, uy = dy * inv, uz = dz * inv;
  // Distance along a->t to the joint's foot point, and the joint's offset from that axis.
  const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  // Bend direction: hint with the axis component removed.
  const hd = hint.x * ux + hint.y * uy + hint.z * uz;
  let bx = hint.x - hd * ux, by = hint.y - hd * uy, bz = hint.z - hd * uz;
  const bl = Math.hypot(bx, by, bz) || 1;
  bx /= bl; by /= bl; bz /= bl;
  return out.set(a.x + ux * along + bx * h, a.y + uy * along + by * h, a.z + uz * along + bz * h);
}

/**
 * Visible third-person rider, built from primitives and posed procedurally every frame.
 * Lives in the board's local frame: nose = -z, toe edge = +x, up = +y. The rider stands sideways
 * facing the toe edge (+x), head turned toward the nose. Feet stay locked in the bindings; hips are
 * placed from the pose and legs/arms are solved with two-bone IK, so a future full-body retarget
 * only has to supply hip, chest, head and hand targets.
 */
export class RiderModel {
  readonly root = new THREE.Group();
  private readonly torso: THREE.Mesh;
  private readonly pelvis: THREE.Mesh;
  private readonly head: THREE.Group;
  private readonly segs: Record<string, Segment> = {};
  private readonly hands: THREE.Mesh[] = [];
  private readonly sm: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false };
  private airBlend = 0;
  // Scratch joints.
  private readonly hip = new THREE.Vector3();
  private readonly hipL = new THREE.Vector3();
  private readonly hipR = new THREE.Vector3();
  private readonly foot = new THREE.Vector3();
  private readonly knee = new THREE.Vector3();
  private readonly neck = new THREE.Vector3();
  private readonly sh = new THREE.Vector3();
  private readonly hand = new THREE.Vector3();
  private readonly elbow = new THREE.Vector3();
  private readonly hint = new THREE.Vector3();
  private readonly chestQ = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  constructor() {
    const jacket = new THREE.MeshStandardMaterial({ color: 0xd9542c, roughness: 0.75 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x24504f, roughness: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.85 });
    const goggle = new THREE.MeshStandardMaterial({ color: 0x3ff4ff, roughness: 0.15, metalness: 0.6, emissive: 0x0b3540 });
    const helmet = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.4 });

    this.pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), pants);
    this.pelvis.scale.set(1, 0.8, 1.25);
    this.torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.34, 6, 12), jacket);
    this.torso.scale.set(0.85, 1, 1.15); // deeper across the shoulders (z) than chest-to-back (x)
    this.head = new THREE.Group();
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), helmet);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 8, -Math.PI / 2.4, Math.PI / 1.2, Math.PI / 2.6, Math.PI / 4.5), goggle);
    visor.scale.setScalar(1.12);
    visor.rotation.y = Math.PI / 2; // goggles face the nose (-z) by default; head yaws below
    this.head.add(skull, visor);
    for (const m of [this.pelvis, this.torso, skull]) m.castShadow = true;
    this.root.add(this.pelvis, this.torso, this.head);

    for (const side of ['L', 'R']) {
      this.segs['thigh' + side] = new Segment(0.075, pants);
      this.segs['shin' + side] = new Segment(0.062, pants);
      this.segs['upper' + side] = new Segment(0.058, jacket);
      this.segs['fore' + side] = new Segment(0.05, jacket);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), dark);
      hand.castShadow = true;
      this.hands.push(hand);
      this.root.add(hand);
    }
    for (const s of Object.values(this.segs)) this.root.add(s.mesh);
  }

  /** Pose the rider. dt in seconds; pose is the raw intent, smoothed here so the body has weight. */
  update(dt: number, pose: RiderPose): void {
    const k = Math.min(1, dt * 10);
    const sm = this.sm;
    sm.edge += (pose.edge - sm.edge) * k;
    sm.foreAft += (pose.foreAft - sm.foreAft) * k;
    sm.compression += (pose.compression - sm.compression) * k;
    sm.windup += (pose.windup - sm.windup) * k;
    sm.grab += (pose.grab - sm.grab) * Math.min(1, dt * 14);
    this.airBlend += ((pose.air ? 1 : 0) - this.airBlend) * Math.min(1, dt * 6);

    // Hips: lower with compression (and tuck in the air), over the toe/heel edge, toward nose/tail.
    const crouch = Math.min(1, 0.18 + sm.compression * 0.6 + this.airBlend * 0.25 + sm.grab * 0.3);
    const hipY = ANKLE_Y + (THIGH + SHIN) * (0.97 - crouch * 0.5);
    this.hip.set(sm.edge * 0.14 - crouch * 0.05, hipY, -sm.foreAft * 0.12);
    // Pelvis faces +x; slight yaw toward the nose plus half the wind-up.
    const pelvisYaw = 0.25 - sm.windup * 0.25;
    this.pelvis.position.copy(this.hip);
    this.pelvis.rotation.set(sm.edge * 0.25, pelvisYaw, 0, 'YXZ');

    // Legs: hip joints either side of the pelvis along the board axis; feet locked in bindings.
    this.hipL.set(0, 0, -0.1).applyEuler(this.pelvis.rotation).add(this.hip);
    this.hipR.set(0, 0, 0.1).applyEuler(this.pelvis.rotation).add(this.hip);
    this.hint.set(1, 0.2, 0); // knees bend toward the toe edge
    for (const [hipJ, z, side] of [[this.hipL, -FOOT_Z, 'L'], [this.hipR, FOOT_Z, 'R']] as const) {
      this.foot.set(0.02, ANKLE_Y, z);
      solveTwoBone(hipJ, this.foot, THIGH, SHIN, this.hint, this.knee);
      this.segs['thigh' + side]!.set(hipJ, this.knee, 0.075);
      this.segs['shin' + side]!.set(this.knee, this.foot, 0.062);
    }

    // Chest: leans forward with crouch, into the turn with edge, twisted by wind-up.
    const lean = 0.12 + crouch * 0.35;
    const chestYaw = pelvisYaw - sm.windup * 0.75;
    this.e.set(sm.edge * 0.35, chestYaw, -lean, 'YXZ');
    this.chestQ.setFromEuler(this.e);
    this.neck.set(0, 0.52, 0).applyQuaternion(this.chestQ).add(this.hip);
    this.torso.position.set(0, 0.28, 0).applyQuaternion(this.chestQ).add(this.hip);
    this.torso.quaternion.copy(this.chestQ);

    // Head: upright-ish, looking over the lead shoulder toward the nose.
    this.head.position.set(0, 0.16, 0).add(this.neck);

    // Arms: relaxed, out for balance (wider in the air); the front (nose-side) hand reaches for the
    // toe edge between the feet when grabbing.
    for (let i = 0; i < 2; i++) {
      const sgn = i === 0 ? -1 : 1; // 0 = nose side (L), 1 = tail side (R)
      const side = i === 0 ? 'L' : 'R';
      this.sh.set(0, 0.42, sgn * 0.2).applyQuaternion(this.chestQ).add(this.hip);
      const spread = 0.35 + this.airBlend * 0.25;
      this.hand.set(0.15 + sm.edge * 0.1, -0.35 + this.airBlend * 0.15, sgn * spread)
        .applyQuaternion(this.chestQ).add(this.sh);
      this.hand.x += sgn * sm.windup * 0.15;
      if (i === 0 && sm.grab > 0.01) {
        this.foot.set(0.2, ANKLE_Y + 0.05, 0); // toe edge, mid-board
        this.hand.lerp(this.foot, sm.grab);
      }
      this.hint.set(-0.3, -0.6, sgn).normalize(); // elbows back and down
      solveTwoBone(this.sh, this.hand, UPPER_ARM, FOREARM, this.hint, this.elbow);
      // Hand sits at the IK end (clamped by reach), not at the raw target.
      this.hand.subVectors(this.hand, this.sh);
      const reach = Math.min(this.hand.length(), UPPER_ARM + FOREARM - 1e-3);
      this.hand.setLength(reach).add(this.sh);
      this.segs['upper' + side]!.set(this.sh, this.elbow, 0.058);
      this.segs['fore' + side]!.set(this.elbow, this.hand, 0.05);
      this.hands[i]!.position.copy(this.hand);
    }
  }
}
