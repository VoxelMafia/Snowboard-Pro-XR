import * as THREE from 'three';
import { OUTFIT } from './OutfitColors';
import { fabric } from './Fabric';
import { povGloves, povShell } from './PovClothes';
import { castSimply } from './ShadowShape';
import { shadeByRider, type RiderShadow } from './RiderShadow';
import { WRIST, type GloveFingers } from './GloveFingers';

/** A hand in the body's parent space; the orientation is optional (tracked wrists have one). */
export interface PovHand {
  x: number; y: number; z: number;
  orientation?: { x: number; y: number; z: number; w: number } | null;
  /** Share of this hand's distance from the shoulder the glove is drawn at (default: the body's reachScale). */
  reach?: number;
  /** The way the elbow bends out, where the pose knows it (default: hanging down, see PovBody.arm). */
  elbow?: THREE.Vector3 | null;
}

/**
 * The clothes as one skinned piece (see BodyShell), drawn in place of the separate jacket, sleeve
 * and leg pieces once handed to useSkin(). Sides: +1 = the nose-side shoulder, -1 = the tail-side.
 */
export interface PovSkin {
  readonly mesh: THREE.Mesh;
  /** Metres the jacket runs on below its hem point: such a one hangs from the hips. */
  readonly skirt: number;
  torso(hem: THREE.Vector3, neck: THREE.Vector3, axis: THREE.Vector3, chest: THREE.Vector3, scale: number, hip: THREE.Vector3, footA: THREE.Vector3, footB: THREE.Vector3, hipFront?: THREE.Vector3): void;
  shoulder(side: number, out: THREE.Vector3): THREE.Vector3;
  arm(side: number, elbow: THREE.Vector3 | null, end: THREE.Vector3 | null, girth: number): void;
  leg(i: number, hip: THREE.Vector3, knee: THREE.Vector3, ankle: THREE.Vector3, girth: number): void;
  commit(visible: boolean): void;
}

/** Arm bones (m) and how far behind the glove's centre the sleeve ends inside the cuff. */
// Proportions of a 1.8 m rider in a roomy shell: FORE runs from the elbow to the centre of the palm.
// Seen from the rider's own eyes a true-length forearm reads as too long, so it is cut a little short.
const UPPER = 0.31, FORE = 0.3, CUFF_BACK = 0.085;
const THIGH = 0.45, SHIN = 0.44, HIP_HALF = 0.1;
const SHOULDER_HALF = 0.205;

/**
 * What the rider sees of themselves in first person: gloves with real fingers, and jacket, sleeves
 * and pants as one skin (BodyShell). Three draws. Everything is posed from a head point, two feet
 * and (optionally) two hands, all in the parent's space, so the same body serves the desktop
 * action-cam view (procedural hands) and the headset (tracked head and hands).
 */
export class PovBody {
  readonly group = new THREE.Group();
  readonly gloves: [THREE.Mesh, THREE.Mesh];
  /** The fingers of both gloves: tracked joint by joint, or posed. */
  readonly fingers: GloveFingers = povGloves();
  /** Is there room for a body between the eyes and the board? (Not while the rider lies in the snow.) */
  private stands = true;
  /** The rider never sees their own helmet, only its shadow on the snow. */
  private readonly helmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 12, 8), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  private readonly knee = new THREE.Vector3();
  private readonly chest = new THREE.Vector3();
  private readonly hem = new THREE.Vector3();
  private readonly spine = new THREE.Vector3(0, 1, 0);
  private torsoLen = 1;
  private readonly hint = new THREE.Vector3();
  /**
   * Body size against the 1.8 m build the meshes are modelled at. The headset sets it from the
   * rider's measured eye height (floor to headset), so the body between the eyes and the board is
   * always a standing rider with the knees a little bent: never squashed when the player sits or
   * is short, never on tiptoe when they are tall.
   */
  scale = 1;
  /**
   * Shoulder-to-palm length of the drawn arms, metres; 0 = follow `scale`. With measureArms on it
   * learns the rider's real reach from the furthest the hands have been from the shoulders, so the
   * sleeves meet the real hands without stretching.
   */
  armReach = 0;
  measureArms = false;
  /**
   * How far from its shoulder a glove is drawn, against where the tracked hand really is. A real
   * arm is longer than the drawn one looks good at from the rider's own eyes, and a drawn hand
   * held at the real one's full reach pulls the sleeve out into a pole. Under 1 the gloves sit a
   * little nearer the body, so the arms stay bent and short; nobody feels the few centimetres.
   */
  reachScale = 1;
  /** How far behind the eyes the base of the neck sits, metres at scale 1. */
  setBack = 0.24;
  /** 0 = elbows hang down (the posed desktop arms); 1 = carried out to the side, the way a rider holds them with the hands up. */
  elbowOut = 0;
  /** How far each foot is from its binding (super moves), metres: the leg goes with it, the hips stay. */
  readonly away = [new THREE.Vector3(), new THREE.Vector3()] as const;
  /** The ankles and knees as last posed (nose side first). */
  readonly ankles = [new THREE.Vector3(), new THREE.Vector3()] as const;
  readonly knees = [new THREE.Vector3(), new THREE.Vector3()] as const;
  /** Walking: the way from the right hip to the left one (unit); null = the feet stand side by side on the board. */
  across: THREE.Vector3 | null = null;
  /** Height of the hips between the feet and the base of the neck. */
  hipAt = 0.6;
  /** How far the knees are driven out along the board against forward over the toes. */
  kneesApart = 0.35;
  private skin: PovSkin = povShell();
  private readonly neck = new THREE.Vector3();
  private readonly hip = new THREE.Vector3();
  private readonly mid = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly elbow = new THREE.Vector3();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly z = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly back = new THREE.Quaternion();

  constructor() {
    const mat = fabric({ color: 0xffffff, vertexColors: true, sheen: 0.22, sheenColor: OUTFIT.sheen, repeat: [3, 2], normalScale: 0.35, snow: 0.12, flow: true, side: THREE.DoubleSide });
    // Snow bounce: the body is mostly seen against the low sun, and must not go to silhouette.
    mat.emissive.set(0x171615);
    shadeByRider(mat);
    const glove = (i: 0 | 1): THREE.Mesh => {
      const o = new THREE.Mesh(this.fingers.geometry(i), mat);
      o.frustumCulled = false; // posed every frame right at the camera
      o.castShadow = o.receiveShadow = true;
      castSimply(o, 0.02, this.fingers.skins[i].restPos);
      this.group.add(o);
      return o;
    };
    this.gloves = [glove(0), glove(1)];
    this.helmet.castShadow = true;
    this.group.add(this.helmet);
    this.dress();
  }

  /** Dress the body in another skin than the one it comes with. */
  useSkin(skin: PovSkin): void {
    this.group.remove(this.skin.mesh);
    this.skin = skin;
    this.dress();
  }

  private dress(): void {
    this.skin.mesh.castShadow = true;
    this.group.add(this.skin.mesh);
  }

  /**
   * head: eye point. up: world up in parent space. nose: board nose direction. facing: chest
   * facing (toe side). back: unit horizontal direction from the eyes to the spine (opposite to
   * where the head looks). feet: binding points on the deck (nose side first). Hands may be null
   * (not tracked). leftLeads: the left hand is the nose-side hand (regular stance). chestDir: where
   * the rider's real chest faces (unit, horizontal), when that is tracked: the jacket, shoulders and
   * arms then turn with the rider's own upper body while the legs stay with the board.
   */
  update(
    head: THREE.Vector3, up: THREE.Vector3, nose: THREE.Vector3, facing: THREE.Vector3, back: THREE.Vector3,
    footA: THREE.Vector3, footB: THREE.Vector3, left: PovHand | null, right: PovHand | null, leftLeads = true,
    chestDir?: THREE.Vector3,
  ): void {
    // Base of the neck: below and behind the eyes.
    const k = this.scale;
    // Further behind the eyes than anatomy has it: with the shoulders along the board the jacket's
    // whole width lies down the line of sight, and at the true distance its front and hem cover the
    // board, both legs and the boots. Set back, the view down the line opens on the board running
    // out ahead with the front knee and boot across it.
    this.neck.copy(head).addScaledVector(up, -0.26 * k).addScaledVector(back, this.setBack * k);
    this.mid.addVectors(footA, footB).multiplyScalar(0.5);
    this.helmet.position.copy(head).addScaledVector(back, 0.09 * k).addScaledVector(up, 0.03 * k);
    this.helmet.scale.setScalar(k);
    this.hip.lerpVectors(this.mid, this.neck, this.hipAt);
    // Shoulder line: along the board, opened a little toward the line of travel the way a rider
    // looking down the hill stands (lead shoulder back toward the heels, rear toward the toes).
    this.axis.copy(nose).multiplyScalar(0.74).addScaledVector(facing, -0.67);
    this.axis.addScaledVector(up, -this.axis.dot(up)).normalize();
    // A tracked chest: the shoulder line is square to it, the leading hand's shoulder first.
    if (chestDir) this.axis.crossVectors(up, chestDir).multiplyScalar(leftLeads ? 1 : -1).normalize();
    // Jacket: neck down past the hips to the upper thigh.
    this.a.subVectors(this.hip, this.neck);
    const torso = this.a.length();
    this.stands = torso > 0.25 * k;
    // Chest facing: square to the shoulder line, on the toe side.
    this.chest.copy(chestDir ?? facing).addScaledVector(this.axis, -(chestDir ?? facing).dot(this.axis));
    this.chest.addScaledVector(up, -this.chest.dot(up)).normalize();
    if (this.stands) {
      // The hem ends on the upper thigh: 20% shorter than the knee-length cut (neck to hip + 0.3 m).
      this.hem.copy(this.a).multiplyScalar(Math.max(0.05 * k, 0.24 * k - 0.2 * torso) / torso).add(this.hip);
      this.spine.subVectors(this.neck, this.hem);
      this.torsoLen = this.spine.length();
      this.spine.multiplyScalar(1 / this.torsoLen);
      // (a walker's feet pass each other: there the hips tell left from right)
      const a = this.across ? this.x.copy(this.hip).add(this.across) : footA, b = this.across ? this.hip : footB;
      this.skin.torso(this.skin.skirt > 0 ? this.hip : this.hem, this.neck, this.axis, this.chest, k, this.hip, a, b, chestDir ? facing : undefined);
    }
    for (let i = 0; i < 2; i++) {
      const foot = i === 0 ? footA : footB;
      if (!this.stands) break;
      // Hip joint to ankle, the knee driven forward over the toes and a little out along the board.
      if (this.across) this.c.copy(this.across).multiplyScalar(i === 0 ? 1 : -1);
      else this.c.subVectors(foot, this.mid).normalize();
      this.b.copy(this.hip).addScaledVector(this.c, HIP_HALF * k);
      this.a.copy(foot).addScaledVector(up, 0.1).add(this.away[i]!);
      this.hint.copy(facing).addScaledVector(this.c, this.kneesApart);
      this.bend(this.b, this.a, THIGH * k, SHIN * k, this.hint, this.knee);
      this.skin.leg(i, this.b, this.knee, this.a, k);
      this.ankles[i]!.copy(this.a); this.knees[i]!.copy(this.knee);
    }
    this.arm(0, left, up, leftLeads ? 1 : -1);
    this.arm(1, right, up, leftLeads ? -1 : 1);
    this.skin.commit(this.stands);
  }

  /**
   * Push point p out of the torso: an elliptical column from hem to neck (wide along the shoulder
   * line, shallower through the chest, tapering upward), padded by the limb's own radius r.
   */
  private clear(p: THREE.Vector3, r: number): void {
    this.x.subVectors(p, this.hem);
    const t = this.x.dot(this.spine) / this.torsoLen;
    if (t < -0.05 || t > 0.97) return;
    const k = Math.min(1, Math.max(0, t));
    const w = this.x.dot(this.axis), d = this.x.dot(this.chest);
    const a = (0.26 - 0.05 * k) * this.scale + r, b = (0.175 - 0.035 * k) * this.scale + r;
    const q = Math.hypot(w / a, d / b);
    if (q >= 1) return;
    if (q < 1e-3) { p.addScaledVector(this.chest, b); return; }
    const push = 1 / q - 1;
    p.addScaledVector(this.axis, w * push).addScaledVector(this.chest, d * push);
  }

  /** Two-bone joint: where the middle joint sits between root and end, bending toward `hint`. */
  private bend(root: THREE.Vector3, end: THREE.Vector3, l1: number, l2: number, hint: THREE.Vector3, out: THREE.Vector3): void {
    this.y.subVectors(end, root);
    const reach = this.y.length() || 1e-3;
    this.y.multiplyScalar(1 / reach);
    const d = Math.min(reach, l1 + l2 - 0.005);
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const off = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    out.copy(hint).addScaledVector(this.y, -hint.dot(this.y));
    if (out.lengthSq() < 1e-4) out.set(this.y.y, -this.y.x, 0);
    out.normalize().multiplyScalar(off).addScaledVector(this.y, along * (reach / d)).add(root);
  }

  /** side: +1 = this arm hangs from the nose-side shoulder, -1 = from the tail-side one. */
  private arm(i: number, hand: PovHand | null, up: THREE.Vector3, side: number): void {
    const glove = this.gloves[i]!;
    glove.visible = !!hand && this.stands;
    if (!glove.visible || !hand) { if (this.stands) this.skin.arm(side, null, null, this.scale); return; }
    glove.position.set(hand.x, hand.y, hand.z);
    // Shoulder joint, tucked into the slope of the jacket.
    const ks = this.scale;
    this.b.copy(this.neck).addScaledVector(this.axis, side * SHOULDER_HALF * ks).addScaledVector(up, -0.07 * ks);
    // The one-piece jacket carries its shoulders lower, on its own sloping shoulder line.
    this.skin.shoulder(side, this.b);
    const reach = hand.reach ?? this.reachScale;
    if (reach !== 1) glove.position.sub(this.b).multiplyScalar(reach).add(this.b);
    // The rider's real reach: the furthest a hand has been from its shoulder (eased in, so one
    // tracking glitch cannot stretch the arms).
    const ARM = UPPER + FORE;
    // Arms go with the body's height; a measured reach may only correct that by a little (a
    // controller lying on a table, or a hand reported at the room's origin, is not a reach).
    if (this.armReach <= 0) this.armReach = ARM * ks * (this.measureArms ? 0.94 : 1);
    if (this.measureArms) {
      const d = Math.min(ARM * ks, this.b.distanceTo(glove.position));
      if (d > this.armReach) this.armReach = Math.min(d, this.armReach + 0.004);
    }
    const ka = this.armReach / ARM;
    // A hand never sits inside the jacket.
    this.clear(glove.position, 0.065);
    // Elbow: an arm only folds one way. It hangs down, behind the chest and a little out to the
    // side; that direction never lines up with a reach in front of the body, so it cannot flip.
    // Tracked arms held up for balance carry the elbow higher and further out (elbowOut).
    const eo = this.elbowOut;
    this.hint.copy(up).multiplyScalar(-0.75 + 0.4 * eo).addScaledVector(this.axis, side * (0.35 + 0.3 * eo)).addScaledVector(this.chest, -0.45);
    if (hand.elbow) this.hint.copy(hand.elbow);
    this.bend(this.b, glove.position, UPPER * ka, FORE * ka, this.hint, this.elbow);
    // Neither the elbow nor the middle of the forearm may cut through the torso: swing the elbow out.
    this.clear(this.elbow, 0.07);
    this.c.addVectors(this.elbow, glove.position).multiplyScalar(0.5);
    this.z.copy(this.c);
    this.clear(this.c, 0.06);
    this.elbow.addScaledVector(this.c.sub(this.z), 2);
    if (hand.orientation) glove.quaternion.set(hand.orientation.x, hand.orientation.y, hand.orientation.z, hand.orientation.w);
    else {
      // Fingers follow the forearm, but the wrist levels the mitten out instead of letting it droop.
      this.c.subVectors(glove.position, this.elbow);
      this.c.addScaledVector(up, -0.6 * this.c.dot(up)).add(glove.position);
      this.m.lookAt(glove.position, this.c, up);
      glove.quaternion.setFromRotationMatrix(this.m);
    }
    // Upper arm shoulder to elbow, forearm on into the cuff.
    // The hand may be turned any way at the wrist: the sleeve's end lies along the forearm, not along the hand.
    this.z.set(0, 0, WRIST).applyQuaternion(glove.quaternion).add(glove.position);
    this.c.subVectors(this.elbow, this.z).normalize().applyQuaternion(this.back.copy(glove.quaternion).invert());
    const girth = Math.min(1.1, ka);
    this.fingers.bend(i as 0 | 1, this.c, girth);
    this.c.multiplyScalar(CUFF_BACK - WRIST).applyQuaternion(glove.quaternion).add(this.z);
    // The forearm is the part the rider sees: it keeps its length whatever the reach, the pushes
    // out of the torso or the bend of the wrist did to the elbow. Any slack goes to the upper arm.
    this.elbow.sub(this.c);
    if (this.elbow.lengthSq() < 1e-6) this.elbow.copy(up).multiplyScalar(-1);
    // Only a hand far beyond the arm's reach (a tracking glitch) lets it give, and then only a little.
    const over = this.b.distanceTo(glove.position) / (ARM * ka);
    this.elbow.setLength((FORE - CUFF_BACK) * ka * Math.min(1.2, Math.max(1, Math.sqrt(over)))).add(this.c);
    this.skin.arm(side, this.elbow, this.c, girth);
  }

  /** Show or hide the whole body (third person: the avatar stands in). */
  setVisible(on: boolean): void { this.group.visible = on; }

  /** Let `shadow` draw this body: sleeves, gloves and the head shade the jacket the rider looks down on. */
  castInto(shadow: RiderShadow): void {
    shadow.cast(this.skin.mesh);
    shadow.cast(this.helmet);
    // (fingers are 2 cm thick: no coarser than the sun's own map draws them)
    for (const g of this.gloves) shadow.cast(g, 0, 0.02);
  }

  /** Middle of the hips, world. */
  centre(out: THREE.Vector3): THREE.Vector3 { return this.group.localToWorld(out.copy(this.hip)); }
}
