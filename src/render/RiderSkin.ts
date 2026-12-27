import { OUTFIT } from './OutfitColors';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fabric } from './Fabric';
import { boneNumbers } from './BoneNumbers';
import { castSimply } from './ShadowShape';
import { solveTwoBone } from './RiderModel';

/** Joints solved by RiderModel each frame, in the rider frame (x = chest front / toe side, y = up, z = along the board; index 0 = nose-side limb). */
export interface SkinJoints {
  hip: THREE.Vector3;
  pelvisQ: THREE.Quaternion;
  chestQ: THREE.Quaternion;
  knees: THREE.Vector3[];
  feet: THREE.Vector3[];
  elbows: THREE.Vector3[];
  hands: THREE.Vector3[];
  /** Base of the neck and the two hip joints (read by RiderShell). */
  neck?: THREE.Vector3;
  hipJs?: THREE.Vector3[];
  /** On foot: the seat stands upright by itself under a leaning back. */
  afoot?: boolean;
}

// Panel ids painted by tools/build_rider_outfit.py (vertex colour g = id / 5, r = baked shade). Panel 5: the pants. Colours from OutfitColors.
const PANELS = [OUTFIT.jacket, OUTFIT.yoke, OUTFIT.piping, OUTFIT.jacketDark, OUTFIT.zip, OUTFIT.pants].map((c) => new THREE.Color(c));
const SIDES = ['l', 'r'] as const; // the rider's left foot leads (index 0)

interface Joint { bone: THREE.Bone; rest: THREE.Matrix4; at: THREE.Vector3 }

/**
 * The rider's clothes as one skinned mesh on a real human skeleton (public/models/rider.glb, built
 * from a CC0 base body: see public/models/CREDITS.md). RiderModel still solves the pose; this places
 * the bones on its joints with the body's own limb lengths (two-bone IK per limb, stretching only
 * when a target is out of reach), so proportions stay anatomical in every pose.
 * Bones are flat children of `object` and get absolute matrices: bone = D * rest, where D moves the
 * rest pose onto the solved joints.
 */
export class RiderSkin {
  readonly object = new THREE.Group();
  readonly mesh: THREE.SkinnedMesh;
  /** Which panel of the outfit each vertex belongs to (index into PANELS), and its baked shade. */
  readonly panel: Uint8Array;
  readonly shade: Float32Array;
  private readonly joints = new Map<string, Joint>();
  private readonly hip0 = new THREE.Vector3();
  private readonly dPelvis = new THREE.Matrix4();
  private readonly dChest = new THREE.Matrix4();
  private readonly d = new THREE.Matrix4();
  private readonly b0 = new THREE.Matrix4();
  private readonly b1 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly a = new THREE.Vector3();
  private readonly mid = new THREE.Vector3();
  private readonly hint = new THREE.Vector3();
  private readonly hinge = new THREE.Vector3();
  private readonly h0 = new THREE.Vector3();
  private readonly u = new THREE.Vector3();
  private readonly f = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();

  constructor(src: THREE.SkinnedMesh) {
    // Model space (glTF: -z front, y up) to the rider frame (+x front).
    const align = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
    const geo = src.geometry.clone();
    geo.applyMatrix4(align);
    geo.setAttribute('skinIndex', boneNumbers(geo.getAttribute('skinIndex').array));
    const mask = geo.getAttribute('color');
    const col = new Float32Array(mask.count * 3);
    this.panel = new Uint8Array(mask.count);
    this.shade = new Float32Array(mask.count);
    for (let i = 0; i < mask.count; i++) {
      const k = this.panel[i] = Math.max(0, Math.min(PANELS.length - 1, Math.round(mask.getY(i) * 5)));
      const c = PANELS[k]!, s = this.shade[i] = mask.getX(i);
      col.set([c.r * s, c.g * s, c.b * s], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

    const bones: THREE.Bone[] = [], inverses: THREE.Matrix4[] = [];
    src.skeleton.bones.forEach((b, i) => {
      const rest = new THREE.Matrix4().copy(src.skeleton.boneInverses[i]!).invert().premultiply(align);
      const bone = new THREE.Bone();
      bone.name = b.name;
      bone.matrixAutoUpdate = false;
      bone.matrix.copy(rest);
      this.object.add(bone);
      bones.push(bone);
      inverses.push(rest.clone().invert());
      this.joints.set(b.name, { bone, rest, at: new THREE.Vector3().setFromMatrixPosition(rest) });
    });
    this.hip0.addVectors(this.at('thigh_l'), this.at('thigh_r')).multiplyScalar(0.5);

    const cloth = fabric({ color: 0xffffff, vertexColors: true, sheen: 0.15, sheenColor: OUTFIT.sheen, repeat: [6, 8], normalScale: 0.4, snow: 0.12, side: THREE.DoubleSide });
    this.mesh = new THREE.SkinnedMesh(geo, cloth);
    this.mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());
    this.mesh.castShadow = true;
    castSimply(this.mesh);
    this.mesh.receiveShadow = false; // as the batched rider: low-sun self-shadow streaks read as dirt on cloth
    this.mesh.frustumCulled = false;
    this.object.add(this.mesh);
  }

  private at(name: string): THREE.Vector3 {
    return this.joints.get(name)!.at;
  }

  private put(name: string, d: THREE.Matrix4): void {
    const j = this.joints.get(name);
    if (j) j.bone.matrix.multiplyMatrices(d, j.rest);
  }

  /** d = turn by q about the hip joint, then carry the hip to its solved place. */
  private about(q: THREE.Quaternion, hip: THREE.Vector3, d: THREE.Matrix4): THREE.Matrix4 {
    d.makeRotationFromQuaternion(q);
    this.v.copy(this.hip0).applyMatrix4(d);
    return d.setPosition(hip.x - this.v.x, hip.y - this.v.y, hip.z - this.v.z);
  }

  /**
   * d = the transform that takes the rest segment p0 -> q0 (hinge axis h0) onto p -> q (hinge axis
   * h), stretching along the segment if the lengths differ.
   */
  private aim(name: string, p0: THREE.Vector3, q0: THREE.Vector3, h0: THREE.Vector3, p: THREE.Vector3, q: THREE.Vector3, h: THREE.Vector3): void {
    const { u, f, v, w, b0, b1, d } = this;
    u.subVectors(q0, p0);
    const l0 = u.length();
    u.divideScalar(l0);
    v.copy(h0).addScaledVector(u, -h0.dot(u)).normalize();
    w.crossVectors(u, v);
    b0.makeBasis(u, v, w).transpose(); // rest frame, inverted
    f.subVectors(q, p);
    const l = f.length();
    f.divideScalar(l || 1);
    v.copy(h).addScaledVector(f, -h.dot(f)).normalize();
    w.crossVectors(f, v);
    b1.makeBasis(f.multiplyScalar(l / l0), v, w);
    d.multiplyMatrices(b1, b0);
    v.copy(p0).applyMatrix4(d);
    d.setPosition(p.x - v.x, p.y - v.y, p.z - v.z);
    this.put(name, d);
  }

  /** Two-bone limb from its root joint (carried by `root`) to the target, bending toward `via`. */
  private limb(names: readonly [string, string, string], root: THREE.Matrix4, target: THREE.Vector3, via: THREE.Vector3, leg: boolean): void {
    const p0 = this.at(names[0]), m0 = this.at(names[1]), e0 = this.at(names[2]);
    const { a, mid, hint, hinge, h0, u, f } = this;
    a.copy(p0).applyMatrix4(root);
    const l1 = p0.distanceTo(m0), l2 = m0.distanceTo(e0);
    const stretch = Math.max(1, a.distanceTo(target) / (l1 + l2 - 0.002));
    hint.copy(via).addScaledVector(a, -0.5).addScaledVector(target, -0.5).normalize();
    solveTwoBone(a, target, l1 * stretch, l2 * stretch, hint, mid);
    u.subVectors(mid, a);
    f.subVectors(target, mid);
    // The joint's hinge axis: knees fold so the knee leads, elbows so the hand comes forward.
    if (leg) {
      hinge.crossVectors(f, u);
      if (hinge.lengthSq() < 1e-7) hinge.crossVectors(u, hint);
      h0.set(0, 0, 1);
    } else {
      hinge.crossVectors(u, f);
      if (hinge.lengthSq() < 1e-7) hinge.crossVectors(hint, u);
      h0.set(0, Math.sign(m0.z - p0.z) || 1, 0);
    }
    hinge.normalize();
    this.aim(names[0], p0, m0, h0, a, mid, hinge);
    this.aim(names[1], m0, e0, h0, mid, target, hinge);
    const lower = this.joints.get(names[1])!, endJ = this.joints.get(names[2]);
    if (!endJ) return;
    if (leg) {
      // Boots are strapped to the board: the foot keeps its rest orientation at the ankle.
      this.d.identity().setPosition(target.x - e0.x, target.y - e0.y, target.z - e0.z);
      endJ.bone.matrix.multiplyMatrices(this.d, endJ.rest);
    } else {
      // The cuff rides on the forearm: hand = forearm's motion.
      this.d.multiplyMatrices(lower.bone.matrix, this.b0.copy(lower.rest).invert());
      endJ.bone.matrix.multiplyMatrices(this.d, endJ.rest);
    }
  }

  /** Place every bone from the solved joints. */
  pose(j: SkinJoints): void {
    this.about(j.pelvisQ, j.hip, this.dPelvis);
    this.put('root', this.dPelvis);
    this.put('pelvis', this.dPelvis);
    this.put('spine_01', this.about(this.q.slerpQuaternions(j.pelvisQ, j.chestQ, 0.35), j.hip, this.dChest));
    this.put('spine_02', this.about(this.q.slerpQuaternions(j.pelvisQ, j.chestQ, 0.7), j.hip, this.dChest));
    this.about(j.chestQ, j.hip, this.dChest);
    for (const n of ['spine_03', 'neck_01', 'Head', 'clavicle_l', 'clavicle_r']) this.put(n, this.dChest);
    for (let i = 0; i < 2; i++) {
      const s = SIDES[i]!;
      this.limb([`thigh_${s}`, `calf_${s}`, `foot_${s}`], this.dPelvis, j.feet[i]!, j.knees[i]!, true);
      this.limb([`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`], this.dChest, j.hands[i]!, j.elbows[i]!, false);
    }
  }
}

/** Load the dressed rider. Rejects if the model is missing; the caller keeps the built-in body then. */
export async function loadRiderSkin(url = 'models/rider.glb'): Promise<RiderSkin> {
  const gltf = await new GLTFLoader().loadAsync(url);
  let skinned: THREE.SkinnedMesh | null = null;
  gltf.scene.traverse((o) => { if (o instanceof THREE.SkinnedMesh) skinned = o; });
  if (!skinned) throw new Error(`${url}: no skinned mesh`);
  return new RiderSkin(skinned);
}
