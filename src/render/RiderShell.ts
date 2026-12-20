import * as THREE from 'three';
import { BodyShell } from './BodyShell';
import { OUTFIT } from './OutfitColors';
import type { SkinJoints } from './RiderSkin';

/** How far the third-person jacket runs on below the hips: just past the seat. */
const SKIRT = 0.1;

/**
 * The third-person rider dressed the way the first-person body is: one smooth skinned surface for
 * jacket, sleeves and pants (BodyShell), round sleeves growing out of real shoulders, in the long cut.
 * Posed on the CPU from the joints RiderModel solves, in the rider frame. No allocation per frame.
 */
export class RiderShell {
  readonly object = new THREE.Group();
  readonly shell = new BodyShell(SKIRT, OUTFIT.pants); // colours from OutfitColors
  /** Outfit panel (0 jacket, 4 storm flap, 5 pants) and baked shade of every vertex, for the crew bake. */
  readonly panel: Uint8Array;
  readonly shade: Float32Array;
  private readonly axis = new THREE.Vector3();
  private readonly chest = new THREE.Vector3();
  private readonly hipFront = new THREE.Vector3();
  private readonly end = new THREE.Vector3();
  private readonly t = new THREE.Vector3();

  constructor() {
    const mesh = this.shell.mesh;
    mesh.castShadow = true;
    mesh.userData.shellSkin = true;
    this.object.add(mesh);
    const g = this.shell.geometry, n = g.getAttribute('position').count, idx = g.getIndex()!;
    this.panel = new Uint8Array(n);
    this.shade = new Float32Array(n).fill(1);
    const col = g.getAttribute('color') as THREE.BufferAttribute;
    const j = this.shell.jacketIndices, p = this.shell.pantsIndices;
    for (let i = 0; i < idx.count; i++) {
      const v = idx.getX(i);
      this.panel[v] = i < j ? 0 : i < j + p ? 5 : 4;
    }
    for (let v = 0; v < n; v++) if (this.panel[v] === 0) this.shade[v] = Math.min(1, col.getY(v) / 0.157 * 0.75 + 0.25); // hem band and collar a shade darker
  }

  pose(j: SkinJoints): void {
    const s = this.shell;
    // Shoulder line toward the nose-side shoulder, chest square to it.
    this.axis.set(0, 0, 1).applyQuaternion(j.chestQ);
    if (this.axis.dot(this.t.subVectors(j.feet[0]!, j.feet[1]!)) < 0) this.axis.negate();
    this.chest.set(1, 0, 0).applyQuaternion(j.chestQ);
    this.hipFront.set(1, 0, 0).applyQuaternion(j.pelvisQ);
    s.torso(j.hip, j.neck!, this.axis, this.chest, 1, j.hip, j.feet[0]!, j.feet[1]!, this.hipFront);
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
