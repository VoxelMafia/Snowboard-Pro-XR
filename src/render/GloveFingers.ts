import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Soft-shell back, leather palm, a bone-coloured knuckle stripe, a red pull tab and the jacket's own red cuff. */
const SHELL = 0x23262c, SHELL_HI = 0x2f333b, LEATHER = 0x8f7354, LEATHER_DARK = 0x5f4a34, BONE = 0xd8d2c4, SLEEVE_IN = 0x2a0a08;
const STITCH = 0x8f949c, STRAP = 0x14161a, BUCKLE = 0x9aa0a8, RED = 0xd9281b, RED_DARK = 0x9a1b12;

function paint(g: THREE.BufferGeometry, color: (x: number, y: number, z: number) => number, m?: THREE.Matrix4): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const a = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    c.set(color(pos.getX(i), pos.getY(i), pos.getZ(i)));
    a.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (m) g.applyMatrix4(m);
  return g;
}

function tint(g: THREE.BufferGeometry, color: number, m?: THREE.Matrix4): THREE.BufferGeometry {
  return paint(g, () => color, m);
}

function trs(px: number, py: number, pz: number, rx: number, ry: number, rz: number, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

/**
 * A smooth padded shape: a sphere pulled toward a box (e = 1 is an ellipsoid, smaller is squarer)
 * with half-sizes rx, ry, rz. `shape` may bend it further (taper, arch) before it is coloured.
 */
function pad(rx: number, ry: number, rz: number, e: number, color: (x: number, y: number, z: number) => number, shape?: (v: THREE.Vector3) => void): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 28, 18);
  const pos = g.getAttribute('position');
  const v = new THREE.Vector3();
  const f = (a: number) => Math.sign(a) * Math.pow(Math.abs(a), e);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    v.set(f(v.x) * rx, f(v.y) * ry, f(v.z) * rz);
    shape?.(v);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return paint(g, color);
}

/** Half-sizes of the palm shell, metres, and how square it is. */
const PW = 0.044, PT = 0.0195, PL = 0.058, PE = 0.72;
/** Height of the back of the hand above the palm's middle plane at (x, z). */
function backAt(x: number, z: number): number {
  const k = 2 / PE;
  const taper = 1 - 0.16 * Math.max(0, z / PL);
  const r = 1 - Math.pow(Math.abs(x / (PW * taper)), k) - Math.pow(Math.abs(z / PL), k);
  return r <= 0 ? 0 : PT * Math.pow(r, PE / 2);
}

/**
 * The hand frame every glove here is built in (the same as the WebXR hand joints use): origin at
 * the middle of the palm, fingers along -z, palm facing -y, back of the hand +y, wrist at +z. The
 * thumb is on +x for a left hand (side -1) and on -x for a right hand (side +1).
 */

/**
 * A slim under-cuff snowboard glove without its fingers (those are GloveFingers): smooth soft-shell
 * back, leather palm, a flush contrast stripe over the knuckles, fine seams, a low wrist strap with
 * a pull tab, and a short stretch cuff that disappears under the jacket sleeve. The red sleeve cuff
 * it slides under is part of this mesh, so the join at the wrist is always clean. No logos.
 */
export function palmGeometry(side: 1 | -1): THREE.BufferGeometry {
  const t = -side; // direction of the thumb across the palm
  const parts: THREE.BufferGeometry[] = [];
  // Shell and palm in one smooth piece: leather below the side seam, soft-shell above.
  parts.push(pad(PW, PT, PL, PE, (_x, y) => (y < -0.004 ? LEATHER : y < -0.0015 ? LEATHER_DARK : SHELL), (v) => { v.x *= 1 - 0.16 * Math.max(0, v.z / PL); }));
  // Ball of the thumb.
  parts.push(pad(0.02, 0.017, 0.031, 0.9, (_x, y) => (y < -0.002 ? LEATHER : SHELL)).applyMatrix4(trs(t * 0.029, -0.006, 0.014, 0, t * 0.35, 0)));
  // Reinforced heel of the palm.
  parts.push(pad(0.027, 0.004, 0.017, 0.8, () => LEATHER_DARK).applyMatrix4(trs(-t * 0.004, -PT + 0.0015, 0.03, 0, 0, 0)));
  // Contrast stripe across the knuckles, flush with the shell, and a slim highlight panel behind it.
  const stripe = new THREE.BufferGeometry();
  {
    const nx = 18, z0 = -0.046, z1 = -0.03, w = 0.03;
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i <= nx; i++) {
      const x = -w + (2 * w * i) / nx;
      for (const [j, z] of [z0, (z0 + z1) / 2, z1].entries()) {
        pos.push(x, backAt(x, z) + 0.0009, z); uv.push(i / nx, j / 2);
      }
    }
    for (let i = 0; i < nx; i++) for (let j = 0; j < 2; j++) {
      const a = i * 3 + j, b = a + 3;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
    stripe.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    stripe.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    stripe.setIndex(idx);
    stripe.computeVertexNormals();
  }
  parts.push(tint(stripe, BONE));
  // Seams: fine stitches along both edges of the stripe and two lines down the back of the hand.
  const stitch = (x: number, z: number, along: 'x' | 'z'): void => {
    parts.push(tint(new THREE.BoxGeometry(along === 'x' ? 0.0034 : 0.0008, 0.0006, along === 'x' ? 0.0008 : 0.0034), STITCH, trs(x, backAt(x, z) + 0.001, z, 0, 0, 0)));
  };
  for (let i = -5; i <= 5; i++) { stitch(i * 0.0052, -0.0472, 'x'); stitch(i * 0.0052, -0.0288, 'x'); }
  for (let i = 0; i <= 9; i++) { stitch(0.014, -0.022 + i * 0.0056, 'z'); stitch(-0.014, -0.022 + i * 0.0056, 'z'); }
  // Low wrist strap round the back of the wrist, a small buckle and a red pull tab.
  parts.push(pad(0.0385, 0.0188, 0.0075, 0.8, () => STRAP).applyMatrix4(trs(0, 0.0006, 0.04, 0, 0, 0)));
  parts.push(tint(new THREE.BoxGeometry(0.011, 0.0026, 0.0105), BUCKLE, trs(t * 0.006, 0.0192, 0.04, 0, 0, 0)));
  parts.push(tint(new THREE.BoxGeometry(0.014, 0.0016, 0.008), RED, trs(-t * 0.012, 0.019, 0.04, 0, 0, t * 0.12)));
  // Short stretch cuff, slim on the wrist: it runs up under the jacket.
  parts.push(paint(new THREE.CylinderGeometry(0.031, 0.034, 0.07, 24, 1, true), () => SHELL_HI, trs(0, 0, 0.078, Math.PI / 2, 0, 0, 1, 1, 0.82)));
  // The jacket's own cuff, over the glove: a rolled hem and a storm tab.
  const hem = new THREE.LatheGeometry([[0.038, 0.002], [0.042, 0], [0.047, 0.0015], [0.0495, 0.006], [0.0505, 0.014], [0.051, 0.05]].map(([r, y]) => new THREE.Vector2(r, y)), 28);
  parts.push(paint(hem, (x, y, z) => (Math.hypot(x, z) < 0.045 ? SLEEVE_IN : y < 0.008 ? RED_DARK : RED), trs(0, 0, 0.062, Math.PI / 2, 0, 0)));
  parts.push(tint(new THREE.BoxGeometry(0.02, 0.002, 0.016), RED_DARK, trs(0, 0.051, 0.082, 0, 0, 0)));
  // The dark inside of the sleeve round the wrist.
  parts.push(tint(new THREE.RingGeometry(0.027, 0.044, 28), SLEEVE_IN, trs(0, 0, 0.066, 0, Math.PI, 0)));
  return mergeGeometries(parts, false)!;
}

/** Joints per hand in WebXR order: wrist, then thumb (4), index, middle, ring, little finger (5 each). */
export const HAND_JOINTS = 25;
/** First joint of each drawn chain (three bones each): thumb metacarpal, then the four knuckles. */
const CHAIN = [1, 6, 11, 16, 21] as const;
/** Padded finger radius, metres: thumb, index, middle, ring, little finger. */
const RADIUS = [0.0145, 0.0128, 0.0128, 0.0123, 0.0112] as const;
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
  private readonly hx = new THREE.Vector3();
  private readonly hy = new THREE.Vector3();
  private readonly bx = new THREE.Vector3();
  private readonly bz = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  constructor(material: THREE.Material) {
    // One bone along +y: joint centres at y = 0 and y = CAP, radius 1. Its -z side is the pad of
    // the finger (leather, like the palm), the rest soft-shell with a fine seam between the two.
    const g = paint(new THREE.CapsuleGeometry(1, CAP, 6, 16), (_x, _y, z) => (z < -0.42 ? LEATHER : z < -0.2 ? LEATHER_DARK : SHELL), trs(0, CAP / 2, 0, 0, 0, 0));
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
  track(hand: 0 | 1, joints: Float32Array, palm: THREE.Quaternion, shift?: THREE.Vector3): void {
    const p = this.pts;
    const sx = shift?.x ?? 0, sy = shift?.y ?? 0, sz = shift?.z ?? 0;
    for (let c = 0; c < 5; c++) {
      for (let j = 0; j < 4; j++) {
        const src = (CHAIN[c]! + j) * 3, dst = (c * 4 + j) * 3;
        p[dst] = joints[src]! + sx; p[dst + 1] = joints[src + 1]! + sy; p[dst + 2] = joints[src + 2]! + sz;
      }
    }
    this.write(hand, palm);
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
    this.write(hand, glove.quaternion);
  }

  /** Tip of a finger as last written for a hand (0 thumb .. 4 little finger), for tests and attachments. */
  tip(hand: 0 | 1, finger: number, out: THREE.Vector3): THREE.Vector3 {
    this.mesh.getMatrixAt(hand * BONES + finger * 3 + 2, this.m);
    return out.set(0, CAP, 0).applyMatrix4(this.m);
  }

  /** palm: orientation of the hand frame, so every bone keeps its leather pad toward the palm. */
  private write(hand: 0 | 1, palm: THREE.Quaternion): void {
    const p = this.pts;
    this.hx.set(1, 0, 0).applyQuaternion(palm);
    this.hy.set(0, 1, 0).applyQuaternion(palm);
    for (let c = 0; c < 5; c++) {
      for (let j = 0; j < 3; j++) {
        const o = (c * 4 + j) * 3;
        this.a.set(p[o]!, p[o + 1]!, p[o + 2]!);
        this.b.set(p[o + 3]!, p[o + 4]!, p[o + 5]!);
        const y = this.d.subVectors(this.b, this.a);
        const len = y.length();
        // The far bones taper a little, the way a glove's fingers do.
        const r = RADIUS[c]! * (1 - 0.07 * j);
        if (!(len > 1e-5) || !Number.isFinite(len)) { this.m.makeScale(0, 0, 0); this.mesh.setMatrixAt(hand * BONES + c * 3 + j, this.m); continue; }
        y.multiplyScalar(1 / len);
        if (c === 0) {
          // Thumb: its back follows the back of the hand.
          this.bz.copy(this.hy).addScaledVector(y, -this.hy.dot(y));
          if (this.bz.lengthSq() < 1e-6) this.bz.copy(this.hx);
          this.bz.normalize();
          this.bx.crossVectors(y, this.bz);
        } else {
          // Fingers bend about the line of the knuckles: that line stays their own x axis.
          this.bx.copy(this.hx).addScaledVector(y, -this.hx.dot(y));
          if (this.bx.lengthSq() < 1e-6) this.bx.copy(this.hy);
          this.bx.normalize();
          this.bz.crossVectors(this.bx, y);
        }
        this.m.makeBasis(this.bx.multiplyScalar(r), y.multiplyScalar(len / CAP), this.bz.multiplyScalar(r)).setPosition(this.a);
        this.mesh.setMatrixAt(hand * BONES + c * 3 + j, this.m);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
