import { OUTFIT } from './OutfitColors';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fabric } from './Fabric';

/** A hand in the body's parent space; the orientation is optional (tracked wrists have one). */
export interface PovHand {
  x: number; y: number; z: number;
  orientation?: { x: number; y: number; z: number; w: number } | null;
  /** Share of this hand's distance from the shoulder the glove is drawn at (default: the body's reachScale). */
  reach?: number;
}

/**
 * The clothes as one skinned piece (see BodyShell), drawn in place of the separate jacket, sleeve
 * and leg pieces once handed to useSkin(). Sides: +1 = the nose-side shoulder, -1 = the tail-side.
 */
export interface PovSkin {
  readonly mesh: THREE.Mesh;
  torso(hem: THREE.Vector3, neck: THREE.Vector3, axis: THREE.Vector3, chest: THREE.Vector3, scale: number, hip: THREE.Vector3, footA: THREE.Vector3, footB: THREE.Vector3, hipFront?: THREE.Vector3): void;
  shoulder(side: number, out: THREE.Vector3): THREE.Vector3;
  arm(side: number, elbow: THREE.Vector3 | null, end: THREE.Vector3 | null, girth: number): void;
  leg(i: number, hip: THREE.Vector3, knee: THREE.Vector3, ankle: THREE.Vector3, girth: number): void;
  commit(visible: boolean): void;
}

const RED = OUTFIT.jacket, RED_DARK = OUTFIT.jacketDark, PANTS = OUTFIT.pants;
const GLOVE = 0x474b55, PALM = 0x8a6a4a, CUFF = 0x5a606c, COLLAR = 0x2c2f36, STRAP = 0x191b20;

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

/** Padded snowboard mitten, one draw: fingers along -z, palm facing -y, wrist at +z. */
function gloveGeometry(side: 1 | -1): THREE.BufferGeometry {
  const k = 1.0;
  const parts = [
    tint(new THREE.SphereGeometry(0.06, 20, 14), GLOVE, trs(0, 0, 0, 0, 0, 0, 0.92 * k, 0.52 * k, 1.05 * k)),
    // Mitten pocket, curled a little.
    tint(new THREE.SphereGeometry(0.056, 20, 14), GLOVE, trs(0, -0.01 * k, -0.075 * k, 0.32, 0, 0, 0.9 * k, 0.5 * k, 1.25 * k)),
    // Leather palm patch peeking under the edge.
    tint(new THREE.SphereGeometry(0.05, 16, 10), PALM, trs(0, -0.012 * k, -0.03 * k, 0, 0, 0, 0.88 * k, 0.42 * k, 1.5 * k)),
    // Thumb on the inside of the hand, its tip angled forward and away from the mitten pocket.
    tint(new THREE.CapsuleGeometry(0.019, 0.05, 6, 12), GLOVE, trs(side * -0.07 * k, -0.008 * k, -0.028 * k, Math.PI / 2, 0, side * -0.45, k, k, k)),
    // Wrist strap and a padded knuckle panel.
    tint(new THREE.CylinderGeometry(0.053, 0.053, 0.016, 20), STRAP, trs(0, 0, 0.045 * k, Math.PI / 2, 0, 0, 0.95 * k, k, 0.62 * k)),
    tint(new THREE.SphereGeometry(0.04, 16, 10), CUFF, trs(0, 0.016 * k, -0.07 * k, 0.32, 0, 0, 0.95 * k, 0.3 * k, 1.1 * k)),
    // Long gauntlet cuff flaring back over the jacket sleeve.
    tint(new THREE.CylinderGeometry(0.05, 0.06, 0.075, 20), CUFF, trs(0, 0, 0.078 * k, Math.PI / 2, 0, 0, k, k, k)),
  ];
  return mergeGeometries(parts, false)!;
}

/** Smooth surface of revolution about +y from [radius, y] points. */
function lathe(points: [number, number][], color: number, flatX = 1): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 28);
  return tint(g, color, trs(0, 0, 0, 0, 0, 0, flatX, 1, 1));
}

/** Limb segment along +y: joint centres at y = 0 (radius r0) and y = len (radius r1), rounded at both. */
function limb(r0: number, r1: number, len: number, color: number, folds = 0): THREE.BufferGeometry {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 6; i++) { const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2); pts.push([Math.max(1e-4, r0 * Math.cos(a)), r0 * Math.sin(a)]); }
  // Loose shell cloth stacks into soft rings along the segment, deepest toward the far end.
  for (let i = 1; folds > 0 && i < 16; i++) {
    const t = i / 16;
    pts.push([r0 + (r1 - r0) * t + folds * Math.sin(t * Math.PI * 5.5) * (0.35 + 0.65 * t) * Math.sin(t * Math.PI), len * t]);
  }
  for (let i = 0; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); pts.push([Math.max(1e-4, r1 * Math.cos(a)), len + r1 * Math.sin(a)]); }
  return lathe(pts, color);
}

/**
 * Long shell jacket, unit height: hem at y = 0, base of the neck at y = 1. Chest depth along x,
 * shoulder line along z. The shoulders slope into a short dark collar instead of ending in a dome.
 */
function jacketGeometry(): THREE.BufferGeometry {
  const body = lathe([[0.25, 0], [0.262, 0.04], [0.255, 0.3], [0.232, 0.55], [0.215, 0.74], [0.207, 0.84], [0.19, 0.9], [0.155, 0.945], [0.11, 0.975], [0.082, 0.99]], RED, 0.66);
  const collar = lathe([[0.084, 0.985], [0.088, 1.02], [0.08, 1.05], [0.066, 1.055]], RED_DARK, 0.9);
  // Cap closing the collar, so a look straight down never sees into the jacket.
  const gaiter = lathe([[0.066, 1.05], [0.05, 1.075], [0.02, 1.085], [1e-4, 1.087]], RED_DARK, 0.9);
  // Storm flap down the chest (the front faces +x) and a turned hem band.
  const flap = tint(new THREE.BoxGeometry(0.012, 0.86, 0.03), COLLAR, trs(0.148, 0.5, 0, 0, 0, 0.045));
  const hem = lathe([[0.256, 0], [0.268, 0.012], [0.268, 0.04], [0.258, 0.05]], RED_DARK, 0.66);
  return mergeGeometries([body, collar, gaiter, flap, hem], false)!;
}

/** Arm bones (m) and how far behind the glove's centre the sleeve ends inside the cuff. */
// Proportions of a 1.8 m rider in a roomy shell: FORE runs from the elbow to the centre of the palm.
// Seen from the rider's own eyes a true-length forearm reads as too long, so it is cut a little short.
const UPPER = 0.31, FORE = 0.3, CUFF_BACK = 0.085;
const THIGH = 0.45, SHIN = 0.44, HIP_HALF = 0.1;
const SHOULDER_HALF = 0.205;

/**
 * What the rider sees of themselves in first person: mittens, jacket sleeves, the long
 * jacket below the chin and baggy pant legs bending down to the bindings. Eleven small draws that
 * share one material. Everything is posed from a head point, two feet and (optionally) two hands,
 * all in the parent's space, so the same body serves the desktop action-cam view (procedural
 * hands) and the headset (tracked head and hands).
 */
export class PovBody {
  readonly group = new THREE.Group();
  readonly gloves: [THREE.Mesh, THREE.Mesh];
  private readonly sleeves: [THREE.Mesh, THREE.Mesh];
  private readonly uppers: [THREE.Mesh, THREE.Mesh];
  private readonly legs: [THREE.Mesh, THREE.Mesh];
  private readonly thighs: [THREE.Mesh, THREE.Mesh];
  private readonly knee = new THREE.Vector3();
  private readonly chest = new THREE.Vector3();
  private readonly hem = new THREE.Vector3();
  private readonly spine = new THREE.Vector3(0, 1, 0);
  private torsoLen = 1;
  private readonly hint = new THREE.Vector3();
  private readonly jacket: THREE.Mesh;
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
  private skin: PovSkin | null = null;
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

  constructor() {
    // The rider's own shell cloth: weave and crease normal map, a soft sheen in the low sun and a
    // dusting of snow on upward-facing folds.
    const mat = fabric({ color: 0xffffff, vertexColors: true, sheen: 0.22, sheenColor: OUTFIT.sheen, repeat: [3, 2], normalScale: 0.35, snow: 0.12, side: THREE.DoubleSide });
    // Snow bounce: the body is mostly seen against the low sun, and must not go to silhouette.
    mat.emissive.set(0x171615);
    const mesh = (g: THREE.BufferGeometry): THREE.Mesh => {
      const o = new THREE.Mesh(g, mat);
      o.frustumCulled = false; // posed every frame right at the camera
      this.group.add(o);
      return o;
    };
    this.gloves = [mesh(gloveGeometry(-1)), mesh(gloveGeometry(1))];
    // Roomy shell sleeves: upper arm (shoulder to elbow) and forearm (elbow into the cuff).
    const upper = limb(0.074, 0.064, UPPER, RED, 0.004);
    this.uppers = [mesh(upper), mesh(upper)];
    const fore = limb(0.064, 0.05, FORE - CUFF_BACK, RED, 0.005);
    this.sleeves = [mesh(fore), mesh(fore)];
    // Baggy pants: thigh (hip to knee) and shin (knee down over the boot top).
    const thigh = limb(0.115, 0.098, THIGH, PANTS, 0.006);
    this.thighs = [mesh(thigh), mesh(thigh)];
    const shin = limb(0.096, 0.105, SHIN, PANTS, 0.008);
    this.legs = [mesh(shin), mesh(shin)];
    this.jacket = mesh(jacketGeometry());
  }

  /** Draw jacket, sleeves and legs as one skinned piece instead of nine separate ones. */
  useSkin(skin: PovSkin): void {
    this.skin = skin;
    for (const o of [this.jacket, ...this.uppers, ...this.sleeves, ...this.thighs, ...this.legs]) this.group.remove(o);
    this.group.add(skin.mesh);
  }

  /** Pose a +y segment of rest length `rest` from a to b; its local z leans toward `hint`. */
  private span(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, hint: THREE.Vector3, rest = 1, girth = 1): void {
    this.y.subVectors(b, a);
    const len = this.y.length();
    if (len < 1e-3) { o.visible = false; return; }
    this.y.multiplyScalar(1 / len);
    this.z.copy(hint).addScaledVector(this.y, -hint.dot(this.y));
    if (this.z.lengthSq() < 1e-4) this.z.set(this.y.y, -this.y.x, 0); // hint parallel to the segment
    this.z.normalize();
    this.x.crossVectors(this.y, this.z);
    this.m.makeBasis(this.x, this.y, this.z);
    o.quaternion.setFromRotationMatrix(this.m);
    o.position.copy(a);
    o.scale.set(girth, len / rest, girth);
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
    this.hip.lerpVectors(this.mid, this.neck, 0.6);
    // Shoulder line: along the board, opened a little toward the line of travel the way a rider
    // looking down the hill stands (lead shoulder back toward the heels, rear toward the toes).
    this.axis.copy(nose).multiplyScalar(0.74).addScaledVector(facing, -0.67);
    this.axis.addScaledVector(up, -this.axis.dot(up)).normalize();
    // A tracked chest: the shoulder line is square to it, the leading hand's shoulder first.
    if (chestDir) this.axis.crossVectors(up, chestDir).multiplyScalar(leftLeads ? 1 : -1).normalize();
    // Jacket: neck down past the hips to the upper thigh.
    this.a.subVectors(this.hip, this.neck);
    const torso = this.a.length();
    this.jacket.visible = torso > 0.25 * k;
    // Chest facing: square to the shoulder line, on the toe side.
    this.chest.copy(chestDir ?? facing).addScaledVector(this.axis, -(chestDir ?? facing).dot(this.axis));
    this.chest.addScaledVector(up, -this.chest.dot(up)).normalize();
    if (this.jacket.visible) {
      // The hem ends on the upper thigh: 20% shorter than the knee-length cut (neck to hip + 0.3 m).
      this.hem.copy(this.a).multiplyScalar(Math.max(0.05 * k, 0.24 * k - 0.2 * torso) / torso).add(this.hip);
      this.spine.subVectors(this.neck, this.hem);
      this.torsoLen = this.spine.length();
      this.spine.multiplyScalar(1 / this.torsoLen);
      this.span(this.jacket, this.hem, this.neck, this.axis, 1, k);
      this.skin?.torso(this.hem, this.neck, this.axis, this.chest, k, this.hip, footA, footB, chestDir ? facing : undefined);
    }
    for (let i = 0; i < 2; i++) {
      const foot = i === 0 ? footA : footB;
      const leg = this.legs[i]!, thigh = this.thighs[i]!;
      leg.visible = thigh.visible = this.jacket.visible;
      if (!leg.visible) continue;
      // Hip joint to ankle, the knee driven forward over the toes and a little out along the board.
      this.c.subVectors(foot, this.mid).normalize();
      this.b.copy(this.hip).addScaledVector(this.c, HIP_HALF * k);
      this.a.copy(foot).addScaledVector(up, 0.1);
      this.hint.copy(facing).addScaledVector(this.c, 0.35);
      this.bend(this.b, this.a, THIGH * k, SHIN * k, this.hint, this.knee);
      this.span(thigh, this.b, this.knee, facing, THIGH, k);
      this.span(leg, this.knee, this.a, facing, SHIN, k);
      this.skin?.leg(i, this.b, this.knee, this.a, k);
    }
    this.arm(0, left, up, leftLeads ? 1 : -1);
    this.arm(1, right, up, leftLeads ? -1 : 1);
    this.skin?.commit(this.jacket.visible);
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
    const glove = this.gloves[i]!, sleeve = this.sleeves[i]!, upper = this.uppers[i]!;
    glove.visible = sleeve.visible = upper.visible = !!hand && this.jacket.visible;
    if (!glove.visible || !hand) { if (this.jacket.visible) this.skin?.arm(side, null, null, this.scale); return; }
    glove.position.set(hand.x, hand.y, hand.z);
    // Shoulder joint, tucked into the slope of the jacket.
    const ks = this.scale;
    this.b.copy(this.neck).addScaledVector(this.axis, side * SHOULDER_HALF * ks).addScaledVector(up, -0.07 * ks);
    // The one-piece jacket carries its shoulders lower, on its own sloping shoulder line.
    this.skin?.shoulder(side, this.b);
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
    this.c.set(0, 0, CUFF_BACK).applyQuaternion(glove.quaternion).add(glove.position);
    // The forearm is the part the rider sees: it keeps its length whatever the reach, the pushes
    // out of the torso or the bend of the wrist did to the elbow. Any slack goes to the upper arm.
    this.elbow.sub(this.c);
    if (this.elbow.lengthSq() < 1e-6) this.elbow.copy(up).multiplyScalar(-1);
    // Only a hand far beyond the arm's reach (a tracking glitch) lets it give, and then only a little.
    const over = this.b.distanceTo(glove.position) / (ARM * ka);
    this.elbow.setLength((FORE - CUFF_BACK) * ka * Math.min(1.2, Math.max(1, Math.sqrt(over)))).add(this.c);
    this.span(upper, this.b, this.elbow, up, UPPER, Math.min(1.1, ka));
    this.span(sleeve, this.elbow, this.c, up, FORE - CUFF_BACK, Math.min(1.1, ka));
    this.skin?.arm(side, this.elbow, this.c, Math.min(1.1, ka));
  }

  /** Show or hide the whole body (third person: the avatar stands in). */
  setVisible(on: boolean): void { this.group.visible = on; }
}
