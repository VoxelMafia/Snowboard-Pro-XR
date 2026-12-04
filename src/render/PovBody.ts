import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A hand in the body's parent space; the orientation is optional (tracked wrists have one). */
export interface PovHand {
  x: number; y: number; z: number;
  orientation?: { x: number; y: number; z: number; w: number } | null;
}

const RED = 0xd9281b, RED_DARK = 0x9a1b12, PANTS = 0x303b49;
const GLOVE = 0x4b4f5a, PALM = 0x8a6a4a, CUFF = 0x5a5f6b;

function tint(g: THREE.BufferGeometry, color: number, m?: THREE.Matrix4): THREE.BufferGeometry {
  if (m) g.applyMatrix4(m);
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
function trs(px: number, py: number, pz: number, rx: number, ry: number, rz: number, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  return M.clone().compose(new THREE.Vector3(px, py, pz), Q.clone().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

/** Padded snowboard mitten, one draw: fingers along -z, palm facing -y, wrist at +z. */
function gloveGeometry(side: 1 | -1): THREE.BufferGeometry {
  const k = 1.3;
  const parts = [
    tint(new THREE.SphereGeometry(0.06, 12, 8), GLOVE, trs(0, 0, 0, 0, 0, 0, 0.95 * k, 0.5 * k, 1.05 * k)),
    // Mitten pocket, curled a little.
    tint(new THREE.SphereGeometry(0.056, 12, 8), GLOVE, trs(0, -0.008 * k, -0.078 * k, 0.3, 0, 0, 0.93 * k, 0.5 * k, 1.2 * k)),
    // Leather palm patch peeking under the edge.
    tint(new THREE.SphereGeometry(0.05, 10, 6), PALM, trs(0, -0.012 * k, -0.03 * k, 0, 0, 0, 0.9 * k, 0.42 * k, 1.5 * k)),
    tint(new THREE.CapsuleGeometry(0.019, 0.045, 3, 8), GLOVE, trs(side * -0.066 * k, -0.006 * k, -0.04 * k, Math.PI / 2, 0, side * 0.75, k, k, k)),
    // Gauntlet cuff over the jacket sleeve.
    tint(new THREE.CylinderGeometry(0.05, 0.062, 0.1, 12), CUFF, trs(0, 0, 0.088 * k, Math.PI / 2, 0, 0, k, k, k)),
  ];
  return mergeGeometries(parts, false)!;
}

/** Unit tube along +y (0..1), radius r0 at the bottom and r1 at the top; optional dome cap on top. */
function tube(r0: number, r1: number, color: number, flatX = 1, cap = 0, capColor = color, band = 0): THREE.BufferGeometry {
  const parts = [tint(new THREE.CylinderGeometry(r1, r0, 1, 20, 1, true), color, trs(0, 0.5, 0, 0, 0, 0, flatX, 1, 1))];
  if (band > 0) parts.push(tint(new THREE.CylinderGeometry(r0 * 1.03, r0 * 1.05, band, 20, 1, true), RED_DARK, trs(0, band / 2, 0, 0, 0, 0, flatX, 1, 1)));
  if (cap > 0) parts.push(tint(new THREE.SphereGeometry(r1, 20, 6, 0, Math.PI * 2, 0, Math.PI / 2), capColor, trs(0, 1, 0, 0, 0, 0, flatX, cap, 1)));
  return mergeGeometries(parts, false)!;
}

/**
 * What the rider sees of themselves in first person: mittens, red jacket sleeves, the long red
 * jacket below the chin and baggy pant legs running down to the bindings. Nine small draws that
 * share one material. Everything is posed from a head point, two feet and (optionally) two hands,
 * all in the parent's space, so the same body serves the desktop action-cam view (procedural
 * hands) and the headset (tracked head and hands).
 */
export class PovBody {
  readonly group = new THREE.Group();
  readonly gloves: [THREE.Mesh, THREE.Mesh];
  private readonly sleeves: [THREE.Mesh, THREE.Mesh];
  private readonly uppers: [THREE.Mesh, THREE.Mesh];
  private readonly elbow = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly legs: [THREE.Mesh, THREE.Mesh];
  private readonly jacket: THREE.Mesh;
  private readonly neck = new THREE.Vector3();
  private readonly hip = new THREE.Vector3();
  private readonly mid = new THREE.Vector3();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly z = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, side: THREE.DoubleSide,
      // Snow bounce: the body is mostly seen against the low sun, and must not go to silhouette.
      emissive: 0x2b2622 });
    const mesh = (g: THREE.BufferGeometry): THREE.Mesh => {
      const o = new THREE.Mesh(g, mat);
      o.frustumCulled = false; // posed every frame right at the camera
      this.group.add(o);
      return o;
    };
    this.gloves = [mesh(gloveGeometry(-1)), mesh(gloveGeometry(1))];
    // Forearm (cuff to elbow) and upper arm (elbow to shoulder), each rounded off at its upper joint.
    const fore = tube(0.058, 0.082, RED, 1, 3.4, RED, 0.16);
    this.sleeves = [mesh(fore), mesh(fore)];
    const upper = tube(0.082, 0.088, RED, 1, 1.8);
    this.uppers = [mesh(upper), mesh(upper)];
    const leg = tube(0.105, 0.13, PANTS);
    this.legs = [mesh(leg), mesh(leg)];
    // Long shell: narrow chest depth (x), shoulders along z, dark yoke over the shoulders.
    this.jacket = mesh(tube(0.27, 0.17, RED, 0.8, 0.3, RED));
  }

  /** Pose a unit +y tube from a to b; its local z leans toward `hint`. */
  private span(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, hint: THREE.Vector3): void {
    this.y.subVectors(b, a);
    const len = this.y.length();
    if (len < 1e-3) { o.visible = false; return; }
    this.y.multiplyScalar(1 / len);
    this.z.copy(hint).addScaledVector(this.y, -hint.dot(this.y));
    if (this.z.lengthSq() < 1e-4) this.z.set(this.y.y, -this.y.x, 0); // hint parallel to the tube
    this.z.normalize();
    this.x.crossVectors(this.y, this.z);
    this.m.makeBasis(this.x, this.y, this.z);
    o.quaternion.setFromRotationMatrix(this.m);
    o.position.copy(a);
    o.scale.set(1, len, 1);
  }

  /**
   * head: eye point. up: world up in parent space. nose: board nose direction. facing: chest
   * facing (toe side). feet: binding points on the deck. Hands may be null (not tracked).
   */
  update(
    head: THREE.Vector3, up: THREE.Vector3, nose: THREE.Vector3, facing: THREE.Vector3,
    footA: THREE.Vector3, footB: THREE.Vector3, left: PovHand | null, right: PovHand | null,
  ): void {
    // Base of the neck: below and a little behind the eyes.
    this.neck.copy(head).addScaledVector(up, -0.42).addScaledVector(facing, -0.18);
    this.mid.addVectors(footA, footB).multiplyScalar(0.5);
    this.hip.lerpVectors(this.mid, this.neck, 0.6);
    // Jacket: shoulders down past the hips, almost to the knees.
    this.a.subVectors(this.hip, this.neck);
    const torso = this.a.length();
    this.jacket.visible = torso > 0.25;
    if (this.jacket.visible) {
      this.a.multiplyScalar(0.3 / torso).add(this.hip);
      this.span(this.jacket, this.a, this.neck, nose);
    }
    for (let i = 0; i < 2; i++) {
      const foot = i === 0 ? footA : footB;
      const leg = this.legs[i]!;
      leg.visible = this.jacket.visible;
      if (!leg.visible) continue;
      this.b.subVectors(foot, this.mid).normalize().multiplyScalar(0.1).add(this.hip);
      this.a.copy(foot).addScaledVector(up, 0.08);
      this.span(leg, this.a, this.b, facing);
    }
    this.arm(0, left, up);
    this.arm(1, right, up);
  }

  private arm(i: number, hand: PovHand | null, up: THREE.Vector3): void {
    const glove = this.gloves[i]!, sleeve = this.sleeves[i]!, upper = this.uppers[i]!;
    glove.visible = sleeve.visible = upper.visible = !!hand;
    if (!hand) return;
    glove.position.set(hand.x, hand.y, hand.z);
    // Shoulder: out from the neck toward the hand.
    this.c.copy(glove.position).sub(this.neck);
    this.c.addScaledVector(up, -this.c.dot(up));
    if (this.c.lengthSq() < 1e-4) this.c.set(1, 0, 0);
    this.c.normalize();
    this.b.copy(this.neck).addScaledVector(this.c, 0.19).addScaledVector(up, -0.05);
    // Elbow: two-bone reach from shoulder to wrist, bending down and out from the body.
    const L1 = 0.3, L2 = 0.29;
    this.a.subVectors(glove.position, this.b);
    const reach = this.a.length() || 1e-3;
    this.a.multiplyScalar(1 / reach);
    const d = Math.min(reach, L1 + L2 - 0.005);
    const along = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, L1 * L1 - along * along));
    this.elbow.copy(up).multiplyScalar(-1).addScaledVector(this.c, 0.45);
    this.elbow.addScaledVector(this.a, -this.elbow.dot(this.a));
    if (this.elbow.lengthSq() < 1e-4) this.elbow.copy(this.c);
    this.elbow.normalize().multiplyScalar(out).addScaledVector(this.a, along * (reach / d)).add(this.b);
    if (hand.orientation) glove.quaternion.set(hand.orientation.x, hand.orientation.y, hand.orientation.z, hand.orientation.w);
    else {
      this.m.lookAt(this.elbow, glove.position, up); // -z (fingers) along the forearm
      glove.quaternion.setFromRotationMatrix(this.m);
    }
    // Forearm from inside the cuff back to the elbow, upper arm on to the shoulder.
    this.a.set(0, 0, 0.09).applyQuaternion(glove.quaternion).add(glove.position);
    this.span(sleeve, this.a, this.elbow, up);
    this.span(upper, this.elbow, this.b, up);
  }

  /** Hide the hands only (third person: the avatar's mitts stand in). */
  setVisible(on: boolean): void { this.group.visible = on; }
}
