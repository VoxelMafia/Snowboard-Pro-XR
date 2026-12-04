import * as THREE from 'three';
import { makeBoardModel, STANCE_HALF } from './BoardModel';
import { HoloHud } from './HoloHud';

export function makeGlove(side: 1 | -1): THREE.Group {
  const g = new THREE.Group();
  const glove = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.82 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x242830, roughness: 0.65 });
  // Padded palm: a squashed sphere reads as a winter snowboard glove far better than a box.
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
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.052, 0.085, 10), trim);
  cuff.rotation.x = Math.PI / 2;
  cuff.position.z = 0.082;
  g.add(cuff);
  return g;
}

/** Add a shell-jacket forearm sleeve behind a desktop first-person glove (matching GoPro POV Reels). */
function attachForearmSleeve(hand: THREE.Group, side: 1 | -1): void {
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x6f767d, roughness: 0.76 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x166972, roughness: 0.72 });
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.068, 0.28, 12), sleeveMat);
  sleeve.rotation.x = Math.PI / 2 + 0.08;
  sleeve.rotation.z = -side * 0.08;
  sleeve.position.set(side * 0.012, -0.01, 0.22);
  const panel = new THREE.Mesh(new THREE.CylinderGeometry(0.067, 0.074, 0.11, 12), accentMat);
  panel.rotation.copy(sleeve.rotation);
  panel.position.set(side * 0.018, -0.02, 0.36);
  hand.add(sleeve, panel);
}

/**
 * Desktop first-person stand-in for the XR rig: eye at stance height, looking along the line of
 * travel over the lead shoulder, with board, bindings, snow-pant knees, sleeved gloves, and an
 * articulated rider shadow (inspired by Reel 07 "Watch the shadow" & GoPro POV Winter 26/27 Reels).
 */
export class FirstPersonRig {
  readonly root = new THREE.Group();
  readonly board = makeBoardModel();
  readonly hud = new HoloHud();
  private readonly head = new THREE.Group();
  readonly leftHand = makeGlove(-1);
  readonly rightHand = makeGlove(1);
  /** Snow-pant lower legs planted in the bindings for authentic GoPro look-down presence. */
  readonly povLegs = new THREE.Group();
  /** Articulated invisible stand-in that casts the rider's full silhouette shadow in first person. */
  readonly bodyShadow = new THREE.Group();
  private readonly shadowTorso: THREE.Group;
  private readonly shadowArmL: THREE.Mesh;
  private readonly shadowArmR: THREE.Mesh;
  private readonly frontKnee: THREE.Mesh;
  private readonly backKnee: THREE.Mesh;
  private readonly lookQ = new THREE.Quaternion();
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly boardQ = new THREE.Quaternion();
  private readonly toe = new THREE.Vector3();
  private sway = 0;
  private squat = 0;
  private rumblePhase = 0;
  /** Helmet/eye height above the board. Keep the desktop camera above the jacket collar. */
  stanceHeight = 1.68;
  /** Head yaw from the line of travel toward the toe side, rad. */
  lookYaw = 0.35;
  /** Head pitch below the horizon, rad. */
  lookPitch = 0.5;

  constructor(readonly camera: THREE.PerspectiveCamera) {
    this.root.add(this.board, this.head);
    this.head.add(camera);
    attachForearmSleeve(this.leftHand, -1);
    attachForearmSleeve(this.rightHand, 1);
    camera.add(this.leftHand, this.rightHand, this.hud.mesh);
    this.leftHand.position.set(-0.36, -0.3, -0.44);
    this.leftHand.rotation.set(0.6, 0.55, 0.55);
    this.rightHand.position.set(0.44, -0.27, -0.46);
    this.rightHand.rotation.set(0.6, -0.55, -0.55);
    this.hud.mesh.position.set(-0.19, -0.16, -0.42);
    this.hud.mesh.rotation.set(-0.15, 0.35, 0.05);

    // Subtle charcoal snow-pant calves/knees anchored into front & back bindings when looking down.
    const pantMat = new THREE.MeshStandardMaterial({ color: 0x16181d, roughness: 0.86 });
    this.frontKnee = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.34, 5, 10), pantMat);
    this.frontKnee.position.set(0.01, 0.32, -STANCE_HALF + 0.02);
    this.frontKnee.rotation.set(0.16, 0, 0.14);
    this.backKnee = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.34, 5, 10), pantMat);
    this.backKnee.position.set(0.01, 0.32, STANCE_HALF - 0.02);
    this.backKnee.rotation.set(-0.14, 0, 0.14);
    this.povLegs.add(this.frontKnee, this.backKnee);
    this.board.add(this.povLegs);

    // Articulated shadow-only rider silhouette (casts legs, torso, helmet, and counterbalance arms).
    const shadowMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const shadowPiece = (geo: THREE.BufferGeometry, x: number, y: number, z: number): THREE.Mesh => {
      const m = new THREE.Mesh(geo, shadowMat);
      m.castShadow = true;
      m.position.set(x, y, z);
      return m;
    };
    const legF = shadowPiece(new THREE.CapsuleGeometry(0.095, 0.52, 4, 8), 0.02, 0.42, -STANCE_HALF * 0.85);
    legF.rotation.x = 0.18;
    const legB = shadowPiece(new THREE.CapsuleGeometry(0.095, 0.52, 4, 8), 0.02, 0.42, STANCE_HALF * 0.85);
    legB.rotation.x = -0.18;

    this.shadowTorso = new THREE.Group();
    this.shadowTorso.position.set(0, 0.72, 0);
    const chest = shadowPiece(new THREE.CapsuleGeometry(0.17, 0.46, 4, 8), 0, 0.28, 0);
    const helmet = shadowPiece(new THREE.SphereGeometry(0.135, 10, 8), 0.02, 0.68, -0.03);
    this.shadowArmL = shadowPiece(new THREE.CapsuleGeometry(0.058, 0.52, 4, 8), -0.04, 0.42, -0.34);
    this.shadowArmL.rotation.set(1.05, 0, 0.25);
    this.shadowArmR = shadowPiece(new THREE.CapsuleGeometry(0.058, 0.52, 4, 8), -0.04, 0.42, 0.34);
    this.shadowArmR.rotation.set(-1.05, 0, 0.25);

    this.shadowTorso.add(chest, helmet, this.shadowArmL, this.shadowArmR);
    this.bodyShadow.add(legF, legB, this.shadowTorso);
    this.board.add(this.bodyShadow);
  }

  /**
   * pos: board contact point (render space); forward: board nose; normal: ground normal;
   * travel: velocity direction; edge: radians (+ toe); compression: squat 0..1; chatter: snow vibration 0..1.
   */
  update(
    dt: number,
    pos: THREE.Vector3,
    forward: THREE.Vector3,
    normal: THREE.Vector3,
    travel: THREE.Vector3,
    edge: number,
    compression = 0,
    chatter = 0,
    airborne = false,
  ): void {
    // Board: nose along forward, base on the ground normal, rolled by the edge angle.
    this.toe.crossVectors(forward, normal).normalize();
    this.tmpUp.copy(normal).applyAxisAngle(forward, edge); // + edge tips the base normal toward the toe (into the turn)
    this.tmpM.lookAt(pos, this.tmpV.copy(pos).add(forward), this.tmpUp);
    this.boardQ.setFromRotationMatrix(this.tmpM);
    this.board.position.copy(pos);
    this.board.quaternion.copy(this.boardQ);

    // Smooth lean & knee compression.
    this.sway += (edge - this.sway) * Math.min(1, dt * 4.5);
    this.squat += (compression - this.squat) * Math.min(1, dt * 8);
    this.rumblePhase += dt * 42;
    const buzz = chatter > 0.01 && !airborne ? Math.sin(this.rumblePhase) * Math.min(0.012, chatter * 0.01) : 0;

    // Animate POV knees & shadow silhouette so turns, squats, and airs read in the shadow on the snow.
    const kneeFlex = 0.14 + this.squat * 0.28;
    this.frontKnee.rotation.z = kneeFlex + this.sway * 0.18;
    this.backKnee.rotation.z = kneeFlex + this.sway * 0.18;
    this.shadowTorso.position.y = 0.72 - this.squat * 0.16;
    this.shadowTorso.rotation.z = -this.sway * 0.28;
    const armLift = (airborne ? 0.38 : 0) + Math.abs(this.sway) * 0.22;
    this.shadowArmL.rotation.x = 0.95 + armLift;
    this.shadowArmL.rotation.z = 0.22 - this.sway * 0.35;
    this.shadowArmR.rotation.x = -0.95 - armLift;
    this.shadowArmR.rotation.z = 0.22 + this.sway * 0.35;

    // Head: above the board, leaning into the turn, looking along travel and slightly down.
    this.head.position.copy(pos)
      .addScaledVector(this.toe, Math.sin(this.sway) * 0.35 - 0.32)
      .addScaledVector(travel, -0.25);
    this.head.position.y += (this.stanceHeight - this.squat * 0.18) * Math.cos(this.sway * 0.7) + buzz;
    this.target.copy(this.head.position).addScaledVector(travel, 10 * Math.cos(this.lookYaw));
    this.target.addScaledVector(this.toe, 10 * Math.sin(this.lookYaw));
    this.target.y -= 10 * Math.tan(this.lookPitch);
    this.tmpUp.set(0, 1, 0).applyAxisAngle(travel, -this.sway * 0.35);
    this.tmpM.lookAt(this.head.position, this.target, this.tmpUp);
    this.lookQ.setFromRotationMatrix(this.tmpM);
    this.head.quaternion.slerp(this.lookQ, Math.min(1, dt * 6));
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();
    // Hands counter-balance the lean and subtly absorb chatter.
    this.leftHand.position.y = -0.3 + this.sway * 0.12 - buzz * 1.4;
    this.rightHand.position.y = -0.27 - this.sway * 0.12 + buzz * 1.2;
  }

  /** Anchor the camera parent to the avatar's animated head/eye pose after the rider is posed. */
  anchorToEye(position: THREE.Vector3, orientation: THREE.Quaternion): void {
    this.head.position.copy(position);
    this.head.quaternion.copy(orientation);
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.copy(orientation).invert().multiply(this.lookQ);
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
