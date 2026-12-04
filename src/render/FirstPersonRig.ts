import * as THREE from 'three';
import { makeBoardModel } from './BoardModel';
import { HoloHud } from './HoloHud';

export function makeGlove(side: 1 | -1): THREE.Group {
  const g = new THREE.Group();
  const glove = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.85 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x24504f, roughness: 0.8 });
  // Padded palm: a squashed sphere reads as a glove far better than a box.
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 10), glove);
  palm.scale.set(0.95, 0.42, 1.05);
  g.add(palm);
  for (let f = 0; f < 4; f++) {
    const len = 0.06 + (f === 1 || f === 2 ? 0.012 : 0);
    const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, len, 4, 8), glove);
    finger.rotation.x = Math.PI / 2 - 0.35;
    finger.rotation.z = (f - 1.5) * 0.12; // slight splay
    finger.position.set(-0.039 + f * 0.026, 0.008, -0.085);
    g.add(finger);
  }
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.05, 4, 8), glove);
  thumb.rotation.set(Math.PI / 2, 0, side * 0.9);
  thumb.position.set(side * -0.065, -0.004, -0.03);
  g.add(thumb);
  g.scale.setScalar(1.35);
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.08, 10), glove);
  cuff.rotation.x = Math.PI / 2;
  cuff.position.z = 0.08;
  g.add(cuff);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.4, 10), sleeve);
  arm.rotation.x = Math.PI / 2;
  arm.position.z = 0.3;
  g.add(arm);
  return g;
}

/**
 * Desktop first-person stand-in for the XR rig: eye at stance height, looking along the line of
 * travel over the lead shoulder, with board, bindings, gloved hands and the holo HUD.
 * In XR the headset drives the camera and tracked hands replace the gloves.
 */
export class FirstPersonRig {
  readonly root = new THREE.Group();
  readonly board = makeBoardModel();
  readonly hud = new HoloHud();
  private readonly head = new THREE.Group();
  readonly leftHand = makeGlove(-1);
  readonly rightHand = makeGlove(1);
  /** Invisible stand-in that casts the rider's shadow in first person. */
  readonly bodyShadow: THREE.Mesh;
  private readonly lookQ = new THREE.Quaternion();
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly boardQ = new THREE.Quaternion();
  private readonly toe = new THREE.Vector3();
  private sway = 0;
  stanceHeight = 1.15;
  /** Head yaw from the line of travel toward the toe side, rad. */
  lookYaw = 0.35;
  /** Head pitch below the horizon, rad. */
  lookPitch = 0.5;

  constructor(readonly camera: THREE.PerspectiveCamera) {
    this.root.add(this.board, this.head);
    this.head.add(camera);
    camera.add(this.leftHand, this.rightHand, this.hud.mesh);
    this.leftHand.position.set(-0.36, -0.3, -0.44);
    this.leftHand.rotation.set(0.6, 0.55, 0.55);
    this.rightHand.position.set(0.44, -0.27, -0.46);
    this.rightHand.rotation.set(0.6, -0.55, -0.55);
    this.hud.mesh.position.set(-0.19, -0.16, -0.42);
    this.hud.mesh.rotation.set(-0.15, 0.35, 0.05);
    // Invisible rider body that only casts the long golden-hour shadow.
    const bodyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    this.bodyShadow = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.1, 4, 8), bodyMat);
    this.bodyShadow.castShadow = true;
    this.board.add(this.bodyShadow);
    this.bodyShadow.position.y = 0.85;
  }

  /**
   * pos: board contact point (render space); forward: board nose; normal: ground normal;
   * travel: velocity direction; edge: radians (+ toe).
   */
  update(dt: number, pos: THREE.Vector3, forward: THREE.Vector3, normal: THREE.Vector3, travel: THREE.Vector3, edge: number): void {
    // Board: nose along forward, base on the ground normal, rolled by the edge angle.
    this.toe.crossVectors(forward, normal).normalize();
    this.tmpUp.copy(normal).applyAxisAngle(forward, edge); // + edge tips the base normal toward the toe (into the turn)
    // Matrix4.lookAt points local +z from target to eye, so aim at a point ahead: +z then runs
    // back toward the tail, the nose is -z and +x (up x z) is the toe edge, as RiderModel expects.
    this.tmpM.lookAt(pos, this.tmpV.copy(pos).add(forward), this.tmpUp);
    this.boardQ.setFromRotationMatrix(this.tmpM);
    this.board.position.copy(pos);
    this.board.quaternion.copy(this.boardQ);

    // Head: above the board, leaning into the turn, looking along travel and slightly down.
    this.sway += (edge - this.sway) * Math.min(1, dt * 4);
    // Rider stands sideways facing the toe edge with the head turned toward the nose, so the
    // view sits behind the board and looks down across it (the concept-art framing).
    this.head.position.copy(pos)
      .addScaledVector(this.toe, Math.sin(this.sway) * 0.35 - 0.32)
      .addScaledVector(travel, -0.25);
    this.head.position.y += this.stanceHeight * Math.cos(this.sway * 0.7);
    this.target.copy(this.head.position).addScaledVector(travel, 10 * Math.cos(this.lookYaw));
    this.target.addScaledVector(this.toe, 10 * Math.sin(this.lookYaw));
    this.target.y -= 10 * Math.tan(this.lookPitch);
    this.tmpUp.set(0, 1, 0).applyAxisAngle(travel, -this.sway * 0.35);
    this.tmpM.lookAt(this.head.position, this.target, this.tmpUp);
    this.lookQ.setFromRotationMatrix(this.tmpM);
    this.head.quaternion.slerp(this.lookQ, Math.min(1, dt * 6));
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();
    // Hands counter-balance the lean.
    this.leftHand.position.y = -0.3 + this.sway * 0.12;
    this.rightHand.position.y = -0.27 - this.sway * 0.12;
  }

  /**
   * Pitch the board (and the rider on it) about the board's toe axis for flips, pivoting at the
   * rider's centre of mass so a backflip rotates around the hips, not the base. + = backflip.
   */
  applyFlip(angle: number, pivotHeight = 0.9): void {
    if (angle === 0) return;
    this.flipQ.setFromAxisAngle(this.flipAxis, angle);
    this.flipP.set(0, pivotHeight, 0).applyQuaternion(this.board.quaternion); // pivot before
    this.board.position.add(this.flipP);
    this.board.quaternion.multiply(this.flipQ);
    this.flipP.set(0, pivotHeight, 0).applyQuaternion(this.board.quaternion); // pivot after
    this.board.position.sub(this.flipP);
  }

  /**
   * Press (butter) tilt: + = nose press. The pressed end stays on the snow as the pivot and the
   * other end lifts, carrying the rider with it.
   */
  applyPress(angle: number): void {
    if (Math.abs(angle) < 1e-4) return;
    const pz = -Math.sign(angle) * 0.62;
    this.flipQ.setFromAxisAngle(this.flipAxis, -angle);
    this.flipP.set(0, 0, pz).applyQuaternion(this.board.quaternion);
    this.board.position.add(this.flipP);
    this.board.quaternion.multiply(this.flipQ);
    this.flipP.set(0, 0, pz).applyQuaternion(this.board.quaternion);
    this.board.position.sub(this.flipP);
  }

  private readonly flipQ = new THREE.Quaternion();
  private readonly flipP = new THREE.Vector3();
  private readonly flipAxis = new THREE.Vector3(1, 0, 0);
}
