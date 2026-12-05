import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const GLOVE = 0x474b55, PALM = 0x8a6a4a, CUFF = 0x5a606c, STRAP = 0x191b20;

function tint(g: THREE.BufferGeometry, color: number, m?: THREE.Matrix4): THREE.BufferGeometry {
  if (m) g.applyMatrix4(m);
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

function trs(px: number, py: number, pz: number, rx: number, ry: number, rz: number, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

/**
 * The hand frame every glove here is built in (the same as the WebXR hand joints use): origin at
 * the middle of the palm, fingers along -z, palm facing -y, back of the hand +y, wrist at +z. The
 * thumb is on +x for a left hand (side -1) and on -x for a right hand (side +1).
 */

/** Back of a five-finger glove without its fingers: padded palm, leather patch, strap and gauntlet cuff. */
export function palmGeometry(_side: 1 | -1): THREE.BufferGeometry {
  const parts = [
    tint(new THREE.SphereGeometry(0.052, 20, 14), GLOVE, trs(0, 0, 0, 0, 0, 0, 0.9, 0.4, 1.05)),
    // Leather palm.
    tint(new THREE.SphereGeometry(0.046, 16, 10), PALM, trs(0, -0.008, -0.004, 0, 0, 0, 0.88, 0.36, 1.05)),
    // Padded panel over the back of the hand.
    tint(new THREE.SphereGeometry(0.04, 16, 10), CUFF, trs(0, 0.011, -0.012, 0, 0, 0, 0.95, 0.3, 1.05)),
    // Wrist strap and the long gauntlet cuff, widening back over the jacket sleeve.
    tint(new THREE.CylinderGeometry(0.046, 0.046, 0.016, 20), STRAP, trs(0, 0, 0.046, Math.PI / 2, 0, 0, 1, 1, 0.7)),
    tint(new THREE.CylinderGeometry(0.064, 0.05, 0.085, 20), CUFF, trs(0, 0, 0.09, Math.PI / 2, 0, 0)),
  ];
  return mergeGeometries(parts, false)!;
}

/** Joints per hand in WebXR order: wrist, then thumb (4), index, middle, ring, little finger (5 each). */
export const HAND_JOINTS = 25;
/** First joint of each drawn chain (three bones each): thumb metacarpal, then the four knuckles. */
const CHAIN = [1, 6, 11, 16, 21] as const;
/** Padded finger radius, metres: thumb, index, middle, ring, little finger. */
const RADIUS = [0.0155, 0.0135, 0.0135, 0.013, 0.012] as const;
const BONES = 15;
/** Length of the unit bone's straight part against its radius (the caps round the joints). */
const CAP = 2.4;

/** Knuckle position across the palm (toward the thumb = +) and the three bone lengths, metres. */
const FINGER = [
  { across: 0.03, fwd: -0.046, len: [0.042, 0.025, 0.022] },
  { across: 0.01, fwd: -0.05, len: [0.046, 0.029, 0.023] },
  { across: -0.01, fwd: -0.047, len: [0.042, 0.027, 0.022] },
  { across: -0.029, fwd: -0.04, len: [0.033, 0.02, 0.02] },
] as const;
const THUMB = [0.036, 0.032, 0.027] as const;

/**
 * The fingers of both first-person gloves: thirty rounded bones in a single instanced draw. With
 * hand tracking each bone runs between the real tracked joints, so the glove bends finger by
 * finger exactly like the hand in it. Without joints (a controller in the hand, or the hand out of
 * the cameras' sight) the fingers take a posed curl in the glove's own frame.
 */
export class GloveFingers {
  readonly mesh: THREE.InstancedMesh;
  /** Scratch: the 16 points of one hand's chains (5 chains x 4 points, xyz), in the parent's space. */
  private readonly pts = new Float32Array(5 * 4 * 3);
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private static readonly Y = new THREE.Vector3(0, 1, 0);

  constructor(material: THREE.Material) {
    // One bone along +y: joint centres at y = 0 and y = CAP, radius 1.
    const g = tint(new THREE.CapsuleGeometry(1, CAP, 4, 10), GLOVE, trs(0, CAP / 2, 0, 0, 0, 0));
    this.mesh = new THREE.InstancedMesh(g, material, BONES * 2);
    this.mesh.frustumCulled = false; // posed every frame right at the camera
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < BONES * 2; i++) this.mesh.setMatrixAt(i, this.m);
  }

  /** Hide one hand's fingers. */
  hide(hand: 0 | 1): void {
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < BONES; i++) this.mesh.setMatrixAt(hand * BONES + i, this.m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Fingers from tracked joints: `joints` holds HAND_JOINTS positions (xyz) in the parent's space;
   * `shift` moves them all (when the glove itself was nudged, e.g. out of the jacket).
   */
  track(hand: 0 | 1, joints: Float32Array, shift?: THREE.Vector3): void {
    const p = this.pts;
    const sx = shift?.x ?? 0, sy = shift?.y ?? 0, sz = shift?.z ?? 0;
    for (let c = 0; c < 5; c++) {
      for (let j = 0; j < 4; j++) {
        const src = (CHAIN[c]! + j) * 3, dst = (c * 4 + j) * 3;
        p[dst] = joints[src]! + sx; p[dst + 1] = joints[src + 1]! + sy; p[dst + 2] = joints[src + 2]! + sz;
      }
    }
    this.write(hand);
  }

  /**
   * Fingers posed in the glove's own frame: curl 0 = flat hand, 1 = closed round a grip.
   * side: -1 left hand, +1 right hand. The glove gives the position and orientation of the palm.
   */
  pose(hand: 0 | 1, glove: THREE.Object3D, side: 1 | -1, curl: number): void {
    const p = this.pts;
    const t = -side; // direction of the thumb across the palm
    const c = Math.max(0, Math.min(1, curl));
    // Thumb: from the heel of the hand out to the side and forward; closing, it folds in over the fingers.
    let x = t * 0.03, y = -0.012, z = 0.02;
    p[0] = x; p[1] = y; p[2] = z;
    for (let j = 0; j < 3; j++) {
      const w = Math.min(1, c * (0.45 + 0.3 * j) + 0.12 * j);
      const dx = t * (0.78 - 0.98 * w), dy = -0.12 - 0.42 * w, dz = -0.6 - 0.2 * w;
      const n = THUMB[j]! / Math.hypot(dx, dy, dz);
      x += dx * n; y += dy * n; z += dz * n;
      const o = (j + 1) * 3;
      p[o] = x; p[o + 1] = y; p[o + 2] = z;
    }
    // Fingers: each joint bends toward the palm; the little finger curls a little more.
    for (let f = 0; f < 4; f++) {
      const def = FINGER[f]!;
      x = t * def.across; y = -0.002; z = def.fwd;
      let o = (f + 1) * 4 * 3;
      p[o] = x; p[o + 1] = y; p[o + 2] = z;
      let ang = 0;
      const bend = (0.12 + 1.35 * c) * (1 + f * 0.05);
      for (let j = 0; j < 3; j++) {
        ang += bend * (j === 0 ? 0.9 : j === 1 ? 1.05 : 0.7);
        y -= Math.sin(ang) * def.len[j]!; z -= Math.cos(ang) * def.len[j]!;
        o += 3;
        p[o] = x; p[o + 1] = y; p[o + 2] = z;
      }
    }
    for (let i = 0; i < 20; i++) {
      this.a.set(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!).applyQuaternion(glove.quaternion).add(glove.position);
      p[i * 3] = this.a.x; p[i * 3 + 1] = this.a.y; p[i * 3 + 2] = this.a.z;
    }
    this.write(hand);
  }

  /** Tip of a finger as last written for a hand (0 thumb .. 4 little finger), for tests and attachments. */
  tip(hand: 0 | 1, finger: number, out: THREE.Vector3): THREE.Vector3 {
    this.mesh.getMatrixAt(hand * BONES + finger * 3 + 2, this.m);
    return out.set(0, CAP, 0).applyMatrix4(this.m);
  }

  private write(hand: 0 | 1): void {
    const p = this.pts;
    for (let c = 0; c < 5; c++) {
      for (let j = 0; j < 3; j++) {
        const o = (c * 4 + j) * 3;
        this.a.set(p[o]!, p[o + 1]!, p[o + 2]!);
        this.b.set(p[o + 3]!, p[o + 4]!, p[o + 5]!);
        this.d.subVectors(this.b, this.a);
        const len = this.d.length();
        // The far bones taper a little, the way a glove's fingers do.
        const r = RADIUS[c]! * (1 - 0.07 * j);
        if (!(len > 1e-5) || !Number.isFinite(len)) this.m.makeScale(0, 0, 0);
        else {
          this.q.setFromUnitVectors(GloveFingers.Y, this.d.multiplyScalar(1 / len));
          this.m.compose(this.a, this.q, this.s.set(r, len / CAP, r));
        }
        this.mesh.setMatrixAt(hand * BONES + c * 3 + j, this.m);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
