import * as THREE from 'three';
import { BodyShell, LONG_CUT } from './BodyShell';
import { OUTFIT } from './OutfitColors';
import type { SkinJoints } from './RiderSkin';

/**
 * The third-person rider dressed the way the first-person body is: one smooth skinned surface for
 * jacket, sleeves and pants (BodyShell), round sleeves growing out of real shoulders, in the long cut.
 * Posed on the CPU from the joints RiderModel solves, in the rider frame. No allocation per frame.
 */
export class RiderShell {
  readonly object = new THREE.Group();
  readonly shell = new BodyShell(LONG_CUT, OUTFIT.pants); // colours from OutfitColors
  /** Outfit panel (0 jacket, 4 storm flap, 5 pants) and baked shade of every vertex, for the crew bake. */
  panel = new Uint8Array(0);
  shade = new Float32Array(0);
  /** The clothes are here and `panel` and `shade` are known. */
  readonly ready: Promise<void>;
  private readonly axis = new THREE.Vector3();
  private readonly chest = new THREE.Vector3();
  private readonly hipFront = new THREE.Vector3();
  private readonly hipUp = new THREE.Vector3();
  private readonly end = new THREE.Vector3();
  private readonly t = new THREE.Vector3();

  constructor() {
    const mesh = this.shell.mesh;
    mesh.castShadow = true;
    mesh.userData.shellSkin = true;
    this.object.add(mesh);
    this.ready = this.shell.ready.then(() => {
      const c = this.shell.worn!, n = c.position.length / 3;
      this.panel = new Uint8Array(n);
      this.shade = new Float32Array(n).fill(1);
      for (let i = 0; i < c.index.length; i++) this.panel[c.index[i]!] = i < c.jacket ? 0 : i < c.jacket + c.pants ? 5 : 4;
      // Hem band and collar a shade darker, folds as deep as they lie. (The crew sees no pictures of folds.)
      for (let v = 0; v < n; v++) this.shade[v] = (this.panel[v] === 0 ? 1 - 0.3 * c.tint[v]! : 1) * (c.folds ? 0.35 + 0.65 * c.folds.open[v]! : 1);
    });
  }

  pose(j: SkinJoints): void {
    const s = this.shell;
    // Shoulder line toward the nose-side shoulder, chest square to it. (A walker's feet pass each other: there the hip joints tell the sides.)
    const sides = j.afoot ? j.hipJs! : j.feet;
    this.axis.set(0, 0, 1).applyQuaternion(j.chestQ);
    if (this.axis.dot(this.t.subVectors(sides[0]!, sides[1]!)) < 0) this.axis.negate();
    this.chest.set(1, 0, 0).applyQuaternion(j.chestQ);
    this.hipFront.set(1, 0, 0).applyQuaternion(j.pelvisQ);
    s.torso(j.hip, j.neck!, this.axis, this.chest, 1, j.hip, sides[0]!, sides[1]!, this.hipFront, j.afoot ? this.hipUp.set(0, 1, 0).applyQuaternion(j.pelvisQ).multiplyScalar(0.65).addScaledVector(this.t.subVectors(j.neck!, j.hip).normalize(), 0.35).normalize() : undefined);
    for (let i = 0; i < 2; i++) {
      // The sleeve ends inside the mitt's cuff, a little short of the hand.
      this.end.lerpVectors(j.hands[i]!, j.elbows[i]!, 0.1);
      s.arm(i === 0 ? 1 : -1, j.elbows[i]!, this.end, 1);
      // The hem stacks on the boot's collar: the boot shows below it.
      s.leg(i, j.hipJs![i]!, j.knees[i]!, this.t.lerpVectors(j.feet[i]!, j.knees[i]!, 0.24), 1);
    }
    s.commit(true);
  }
}
