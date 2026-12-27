import { grabHold, placeBoot, strappedAnkle } from './RiderModel';
import * as THREE from 'three';
import { bootsOf, makeBoardModel, STANCE_HALF } from './BoardModel';
import { HoloHud } from './HoloHud';
import { PovBody, type PovHand } from './PovBody';
import { Act, type WalkBody } from './WalkBody';
import type { Bindings } from '../physics/Bindings';
import { SLAM_AT, type Stunt } from '../physics/Stunts';

/** How steeply the view follows the way down at most, as a slope: on the snow, and in a fall. */
const LOOK_RIDING = 0.72, LOOK_FALLING = 0.5;
/** The body hangs behind the eyes along the way travelled as long as they look no further aside than this, rad. */
const LOOK_ASIDE = 0.9;
/** How far a leg out of its binding reaches from the hip (a little less than it is long), metres. */
const KICK = 0.86;
/** Walking: the eyes ahead of the walker's middle, and the height of the hips they stand at `stanceHeight` over, metres. */
const EYE_AHEAD = 0.1, EYE_HIPS = 0.88;
/**
 * Hands that work at the hips are out of the picture of anybody who looks ahead. From their own eyes the walker holds the ball up
 * before the chest and forms it there: ahead, up and out to the side of the eyes, metres. Whatever else they do is seen a little higher than it is.
 */
const HOLD_UP = [0.4, -0.27, 0.2] as const, FORM_AHEAD = 0.36, HIGHER = 0.2, THROWN = 0.2, POINT_PAST = 0.24;
/** The glove that holds the ball up: fingers ahead and in, palm to the sky (as WalkBody has gloves, but x = where the eyes look). */
const HOLD_F = new THREE.Vector3(0.8, 0.3, -0.42).normalize(), HOLD_PALM = new THREE.Vector3(-0.12, 0.9, -0.35).addScaledVector(HOLD_F, -new THREE.Vector3(-0.12, 0.9, -0.35).dot(HOLD_F)).normalize();
const HOLD_Q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(HOLD_F, HOLD_PALM), HOLD_PALM.clone().negate(), HOLD_F));
const IDENTITY = new THREE.Quaternion(), HALF_TURN = new THREE.Quaternion(0, 1, 0, 0);
/** The eyes in a handstand: this far over the board and behind the hands, m, and how much further down they look, rad. */
const NO_STUNT = { from: '', to: '', u: 1 } as const;
const LOW = 0.46, LOW_BACK = 0.64, LOW_LOOK = 0.18;
type Off = Pick<Bindings, 'front' | 'back' | 'board' | 'look'> & { readonly stunt?: Stunt };
const smooth01 = (t: number): number => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

/**
 * Desktop first-person stand-in for the XR rig: eye at stance height, looking along the line of
 * travel over the lead shoulder, with the board and the rider's own body (PovBody), whose shadow on
 * the snow mirrors every move.
 */
export class FirstPersonRig {
  readonly root = new THREE.Group();
  readonly board = makeBoardModel();
  readonly hud = new HoloHud();
  private readonly head = new THREE.Group();
  /** The rider's own body as seen from the helmet: the same one-piece clothes and gloves the headset draws. */
  readonly pov = new PovBody();
  private readonly feet = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly hands: PovHand[] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
  /** Walking: how the gloves are turned and the elbows bent. */
  private readonly walkQ = [new THREE.Quaternion(), new THREE.Quaternion()];
  private readonly walkElbow = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly across = new THREE.Vector3();
  /** How far each hand is up before the chest, and where that puts the ball (world). */
  private readonly upS = [0, 0];
  private thrownS = 0;
  private aimS = 0;
  readonly ballAt = new THREE.Vector3();
  private readonly flat = new THREE.Vector3();
  /** Level direction of the board's nose side, and of the chest. */
  private readonly ahead = new THREE.Vector3();
  private readonly chest = new THREE.Vector3();
  /** Where the drawn board's nose points before a flip turns it over. */
  private readonly heading = new THREE.Vector3(0, 0, -1);
  /** The flip the board is drawn in this frame: the turn it makes in space, and the point it turns about. */
  private readonly over = new THREE.Quaternion();
  readonly overAt = new THREE.Vector3();
  private readonly back = new THREE.Quaternion();
  /** The eyes and the body go over with the board (else they stay upright). */
  private goesOver = false;
  private airS = 0;
  private readonly armPos = new Float32Array(7);
  private readonly armVel = new Float32Array(7);
  private armPrimed = false;
  private time = 0;
  private readonly lookQ = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  /** The level direction of travel while there was one (a fall straight down has none). */
  private readonly lastWay = new THREE.Vector3(0, 0, -1);
  /** Level direction the eyes look in with the spin, before a flip turns them over; and where the body lies behind them. */
  private readonly gaze = new THREE.Vector3(0, 0, -1);
  private readonly front = new THREE.Vector3(0, 0, -1);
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
  lookPitch = 0.34;

  constructor(readonly camera: THREE.PerspectiveCamera) {
    this.root.add(this.board, this.head);
    this.head.add(camera);
    this.root.add(this.pov.group);
    // Looking down the line the knee stands beside the board, not in front of the binding, and the jacket ends behind it.
    this.pov.kneesApart = -0.05;
    this.pov.hipAt = 0.68;
    this.pov.setBack = 0.28;
    camera.add(this.hud.mesh);
    this.hud.mesh.position.set(-0.19, -0.16, -0.42);
    this.hud.mesh.rotation.set(-0.15, 0.35, 0.05);
  }

  /**
   * pos: board contact point (render space); forward: board nose; normal: ground normal;
   * travel: velocity direction; edge: radians (+ toe); compression: squat 0..1; chatter: snow vibration 0..1;
   * speed: m/s (standing still the gaze lifts to the horizon).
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
    speed = 10,
  ): void {
    // Board: nose along forward, base on the ground normal, rolled by the edge angle.
    this.toe.crossVectors(forward, normal).normalize();
    this.tmpUp.copy(normal).applyAxisAngle(forward, edge); // + edge tips the base normal toward the toe (into the turn)
    this.tmpM.lookAt(pos, this.tmpV.copy(pos).add(forward), this.tmpUp);
    this.boardQ.setFromRotationMatrix(this.tmpM);
    this.board.position.copy(pos);
    this.board.quaternion.copy(this.boardQ);
    this.over.identity();
    this.goesOver = false;

    // Smooth lean & knee compression.
    this.sway += (edge - this.sway) * Math.min(1, dt * 4.5);
    this.squat += (compression - this.squat) * Math.min(1, dt * 8);
    this.rumblePhase += dt * 42;
    const buzz = chatter > 0.01 && !airborne ? Math.sin(this.rumblePhase) * Math.min(0.012, chatter * 0.01) : 0;

    // Head: above the board, leaning into the turn, looking along travel and slightly down.
    this.head.position.copy(pos)
      .addScaledVector(this.toe, Math.sin(this.sway) * 0.35 - 0.14)
      .addScaledVector(travel, -0.15);
    this.head.position.y += (this.stanceHeight - this.squat * 0.18) * Math.cos(this.sway * 0.7) + buzz;
    // In a handstand the eyes are down between the arms, and still look down the line the right way up.
    const low = smooth01(this.downS);
    if (low > 0) this.head.position.lerp(this.tmpV.copy(pos).addScaledVector(travel, -LOW_BACK).addScaledVector(THREE.Object3D.DEFAULT_UP, LOW), low);
    this.dip = Math.max(0, this.dip - dt * 3.2);
    this.head.position.y -= 0.2 * this.dip * this.dip * (1 - low);
    // Look along the line of travel but only half-follow the pitch of the slope: the horizon stays
    // in the upper third instead of the view staring into the snow on steep faces. The head turn is
    // a turn about the vertical (turning the head must not tip the view down the slope beside the
    // board), and standing still the rider looks up and out across the valley, not at their feet.
    const calm = 1 - Math.min(1, speed / 4);
    this.tmpV.copy(travel);
    this.tmpV.y *= 0.5 * (1 - calm);
    // In a long fall the way points almost straight down: followed all the way, the eyes ended up looking into
    // the collar of their own jacket. The steepest look still shows the landing, over the board.
    let level = Math.hypot(this.tmpV.x, this.tmpV.z);
    if (level < 1e-3) { this.tmpV.x = this.lastWay.x; this.tmpV.z = this.lastWay.z; level = 1; } else this.lastWay.set(this.tmpV.x / level, 0, this.tmpV.z / level);
    this.tmpV.y = Math.max(-(airborne ? LOOK_FALLING : LOOK_RIDING) * level, this.tmpV.y);
    this.tmpV.normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP, -this.lookYaw);
    this.target.copy(this.head.position).addScaledVector(this.tmpV, 10);
    this.target.y -= 10 * Math.tan(this.lookPitch * (1 - 0.6 * calm) + LOW_LOOK * low);
    this.tmpUp.set(0, 1, 0).applyAxisAngle(travel, -this.sway * 0.35);
    this.tmpM.lookAt(this.head.position, this.target, this.tmpUp);
    this.lookQ.setFromRotationMatrix(this.tmpM);
    this.head.quaternion.slerp(this.lookQ, Math.min(1, dt * 6));
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();
    this.buzz = buzz;
  }
  private buzz = 0;
  private dip = 0;
  /** The board hammered back on under the feet: the knees and the eyes sink into it for a moment. */
  thump(): void { this.dip = 1; }
  private grabS = 0;
  private unS = 0;
  private lastHold: ReturnType<typeof grabHold> = undefined;
  private readonly grabP = new THREE.Vector3();

  /**
   * World positions of the two bindings (front, back), valid after the board has been posed; upright: where
   * they would be without the flip, for a body that is posed standing and then turned over as a whole.
   */
  bindings(upright = false): THREE.Vector3[] {
    this.board.updateMatrixWorld(true);
    this.feet[0]!.set(0, 0.16, -STANCE_HALF).applyMatrix4(this.board.matrixWorld);
    this.feet[1]!.set(0, 0.16, STANCE_HALF).applyMatrix4(this.board.matrixWorld);
    if (upright) { this.upright(this.feet[0]!); this.upright(this.feet[1]!); }
    return this.feet;
  }

  /** A point of the flipped board, back where it was before the flip. */
  private upright(p: THREE.Vector3): THREE.Vector3 {
    return p.sub(this.overAt).applyQuaternion(this.back.copy(this.over).invert()).add(this.overAt);
  }

  /** At the bar of a snowmobile: where the two hands hold it, render space. */
  grips: readonly THREE.Vector3[] | null = null;
  /**
   * Desktop: pose the visible body under the camera, after flips and presses have moved the board.
   * The leading hand reaches down the line, the other rides out over the toe edge; both counter
   * the lean, lift in the air and shake with the snow. Each glove stays on its own side of the body.
   */
  updatePov(dt: number, travel: THREE.Vector3, airborne: boolean, grab = 0, grabKind = '', off: Off | null = null): void {
    this.time += dt;
    this.airS += ((airborne ? 1 : 0) - this.airS) * Math.min(1, dt * 6);
    const up = THREE.Object3D.DEFAULT_UP;
    this.flat.copy(travel).addScaledVector(up, -travel.dot(up));
    if (this.flat.lengthSq() < 1e-6) this.flat.copy(this.lastWay);
    this.flat.normalize();
    this.faceFront();
    const drift = Math.sin(this.time * 1.3) * 0.015, lift = this.airS * 0.16;
    const t = this.toe, sw = this.sway;
    // The body's own frame: the nose side (the left hand's) and the toe side, level. Arms, shoulders
    // and chest are all posed in it, so they go round together in a spin; posed along the line of
    // travel instead, the left hand stayed in front while its shoulder went round to the back.
    this.ahead.crossVectors(up, t).normalize();
    // Which end leads: 1 = the nose, -1 = the tail (switch), in between while the board comes round.
    const lead = this.ahead.dot(this.flat);
    const h = Math.min(dt, 1 / 30), breathe = Math.sin(this.time * 0.9) * 0.008;
    // Counter-rotation: on a toe turn the lead hand swings in over the toe edge and the back hand
    // drops; on a heel turn the lead hand opens out and the back hand comes up for balance.
    // The lead hand points down the line, low and just to the heel side so the board's nose shows
    // beside it; the rear hand rides beside the hip, out over the toe edge. Riding switch the right
    // hand leads and the left one trails.
    const low = this.squat * 0.05;
    const leadY = -0.6 + lift * 1.3 + drift + breathe + sw * 0.05 + low - this.buzz * 1.4;
    const rearY = -0.74 + lift - drift + breathe - sw * 0.1 + low + this.buzz * 1.2;
    const leadOut = 0.6 - this.squat * 0.06 + Math.abs(sw) * 0.03, rearOut = -0.24 - this.airS * 0.06 + sw * 0.08;
    const leadToe = -0.27 + sw * 0.12, rearToe = 0.42 + sw * 0.08;
    // Board across the line, neither hand leads: both ride out to their own side, a little ahead.
    const wide = 0.15 * (1 - lead * lead);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1, w = (1 + side * lead) / 2;
      const out = this.spring(i * 3, rearOut + (leadOut - rearOut) * w + wide, h);
      const toe = this.spring(i * 3 + 1, rearToe + (leadToe - rearToe) * w + wide, h);
      const y = this.spring(i * 3 + 2, rearY + (leadY - rearY) * w, h);
      // From the base of the neck, which hangs behind the eyes.
      this.tmpV.copy(this.head.position).addScaledVector(this.front, -this.pov.setBack)
        .addScaledVector(this.ahead, side * out).addScaledVector(t, toe);
      const hand = this.hands[i]!;
      hand.x = this.tmpV.x; hand.y = this.tmpV.y + y; hand.z = this.tmpV.z;
    }
    // The shoulders open with the same give as the arms, so they stay together.
    const opened = this.spring(6, lead, h);
    this.armPrimed = true;
    // Shoulder line: along the board, the leading shoulder back toward the heels, so the chest opens
    // down the line whichever end leads. The board's heading is the one before a flip turned it over.
    this.tmpV.copy(this.heading).multiplyScalar(0.74).addScaledVector(t, -0.67 * opened);
    this.tmpV.y = 0;
    if (this.tmpV.dot(this.ahead) < 0.05) this.tmpV.addScaledVector(this.ahead, 0.05 - this.tmpV.dot(this.ahead));
    this.chest.crossVectors(this.tmpV, up).normalize();
    const over = this.goesOver, feet = this.bindings(over);
    const stunt = off?.stunt?.active ? off.stunt : null;
    this.superMove(dt, up, feet, airborne && !stunt ? off : null);
    this.stuntMove(dt, up, feet, stunt);
    // Grabs: the glove goes down to the named spot on the rim and holds it; super moves take both
    // hands to the bindings first. Eased, so it reaches and lets go like the body seen from behind.
    const hold = grabHold(grabKind) ?? this.lastHold;
    if (grabHold(grabKind)) this.lastHold = hold;
    this.grabS += Math.max(-dt * 4, Math.min(dt * 4.5, (grab > 0.5 && airborne && hold ? 1 : 0) - this.grabS));
    this.unS += Math.max(-dt * 3, Math.min(dt * 6, this.strapping - this.unS));
    const gk = this.grabS * this.grabS * (3 - 2 * this.grabS), uk = this.unS * this.unS * (3 - 2 * this.unS);
    for (let i = 0; i < 2; i++) {
      const hand = this.hands[i]!;
      this.tmpV.set(hand.x, hand.y, hand.z);
      if (uk > 0.001) this.tmpV.lerp(this.onBoard(0.04, 0.16, i === 0 ? -STANCE_HALF : STANCE_HALF), uk);
      if (gk > 0.001 && hold && hold.arm === i) this.tmpV.lerp(this.onBoard(hold.spot[0], hold.spot[1] + 0.02, hold.spot[2]), gk);
      // Superman: both hands on the tip that leads (riding switch the tail). The board up in the hands: one near each end.
      if (this.flyS > 0) this.tmpV.lerp(this.onBoard((i === 0 ? -0.1 : 0.1) * this.tip, 0.05, -0.72 * this.tip), this.flyS);
      if (this.liftS > 0) this.tmpV.lerp(this.onBoard(-0.13, 0.02, i === 0 ? -0.36 : 0.36), this.liftS);
      if (this.stuntHands[i]! > 0) this.tmpV.lerp(this.stuntAt[i]!, this.stuntHands[i]!);
      if (this.grips) this.tmpV.copy(this.grips[i]!);
      hand.x = this.tmpV.x; hand.y = this.tmpV.y; hand.z = this.tmpV.z;
    }
    this.pov.update(this.head.position, up, this.ahead, t, this.front.multiplyScalar(-1), feet[0]!, feet[1]!, this.hands[0]!, this.hands[1]!, true, this.chest);
    if (this.downS > 0) {
      // Upside down round the eyes: the arms come down past them to the board, the legs are up behind.
      this.pov.group.quaternion.copy(this.turned);
      this.pov.group.position.copy(this.head.position).sub(this.tmpV.copy(this.head.position).applyQuaternion(this.turned));
    }
    // In a flip the whole body goes over with the board, about the same point as the eyes (turnView).
    else if (over) { this.pov.group.quaternion.copy(this.over); this.pov.group.position.copy(this.overAt).sub(this.tmpV.copy(this.overAt).applyQuaternion(this.over)); }
    else { this.pov.group.quaternion.identity(); this.pov.group.position.set(0, 0, 0); }
    this.bootsWithFeet();
    // Loosely open while riding, closed round the board's edge in a grab.
    for (const i of [0, 1] as const) this.pov.fingers.pose(i, this.pov.gloves[i], 0.34 + 0.5 * Math.max(this.grips ? 1 : 0, uk, this.flyS, this.liftS, this.gripS, hold && hold.arm === i ? gk : 0));
  }

  /**
   * Off the board, in place of updatePov: the eyes over the walker and the same body the others see under them
   * (`walk`, in `frame`, which stands in the world), looking along `yaw`, `pitch` above level. The eyes go down with the knees,
   * but only a little: the picture stays quiet to aim in while the hands do the work.
   */
  walkPov(dt: number, walk: WalkBody, frame: THREE.Object3D, yaw: number, pitch: number): void {
    const up = THREE.Object3D.DEFAULT_UP, q = frame.quaternion;
    const sway = walk.hip.y + walk.sink - EYE_HIPS, throwing = walk.doing === Act.Throw || walk.doing === Act.Wind;
    this.head.position.set(EYE_AHEAD + walk.hip.x * 0.4, this.stanceHeight - walk.sink + sway * 0.3, 0).applyQuaternion(q).add(frame.position);
    this.head.quaternion.setFromEuler(this.euler.set(pitch - 0.08, yaw, 0, 'YXZ'));
    this.front.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    // The body's own frame: left as the hips stand, and where they and the chest face.
    this.across.set(0, 0, -1).applyQuaternion(walk.pelvisQ).applyQuaternion(q).setY(0).normalize();
    this.flat.crossVectors(this.across, up);
    this.chest.set(1, 0, 0).applyQuaternion(walk.chestQ).applyQuaternion(q).setY(0).normalize();
    this.thrownS += ((walk.doing === Act.Throw ? 1 : 0) - this.thrownS) * (1 - Math.exp(-dt * 22));
    this.aimS += ((throwing ? POINT_PAST : 0) - this.aimS) * (1 - Math.exp(-dt * 9));
    this.ballAt.copy(walk.ball).applyQuaternion(q).add(frame.position);
    for (let i = 0; i < 2; i++) {
      this.feet[i]!.copy(walk.ankles[i]!).applyQuaternion(q).add(frame.position);
      this.feet[i]!.y -= 0.1; // (PovBody wants the binding under the ankle)
      const hand = this.hands[i]!, elbow = this.walkElbow[i]!;
      // The palm, a little further than the wrist; and the elbow on the side of the arm it bends out to.
      this.tmpV.set(0, 0, 0.06).applyQuaternion(walk.gloveQ[i]!).add(walk.hands[i]!);
      elbow.set(0, 0.42, i === 0 ? -0.2 : 0.2).applyQuaternion(walk.chestQ).add(walk.hip).add(this.tmpV).multiplyScalar(-0.5).add(walk.elbows[i]!).applyQuaternion(q);
      this.tmpV.applyQuaternion(q).add(frame.position);
      // Up into the picture.
      const want = i === 1 ? (throwing ? 0 : walk.ballSize) : walk.both;
      this.upS[i] = this.upS[i]! + (want - this.upS[i]!) * (1 - Math.exp(-dt * (throwing ? 16 : 9)));
      const up2 = smooth01(this.upS[i]!), out = i === 0 ? -1 : 1, low = this.head.position.y - 0.08 - this.tmpV.y;
      this.held.copy(this.tmpV);
      this.tmpV.y += (HIGHER + (i === 1 ? THROWN * this.thrownS : 0)) * smooth01(low / 0.4);
      // (what the stride and the forming do to the hand goes on up there)
      this.goal.copy(this.head.position).addScaledVector(this.front, HOLD_UP[0] + (FORM_AHEAD - HOLD_UP[0]) * walk.both + walk.hands[i]!.x * 0.12).addScaledVector(up, HOLD_UP[1] + (walk.hands[i]!.y - walk.hip.y - 0.12) * 0.3)
        .add(this.side.crossVectors(this.front, up).multiplyScalar(out * (HOLD_UP[2] + (Math.abs(walk.hands[i]!.z) - HOLD_UP[2]) * walk.both)));
      this.tmpV.lerp(this.goal, up2);
      // The arm that points at the target goes past the aim, not over it.
      if (i === 0) {
        this.side.crossVectors(this.front, up);
        this.tmpV.addScaledVector(this.side, -this.aimS).addScaledVector(up, -0.35 * this.aimS);
        elbow.addScaledVector(this.side, -this.aimS * 1.5);
      }
      this.held.subVectors(this.tmpV, this.held);
      this.ballAt.addScaledVector(this.held, i === 0 ? walk.both * 0.5 : 1 - walk.both * 0.5);
      hand.x = this.tmpV.x; hand.y = this.tmpV.y; hand.z = this.tmpV.z;
      hand.elbow = elbow;
      // (the drawn glove's fingers run along -z, the walking body's along +z)
      const glove = this.walkQ[i]!.copy(q).multiply(walk.gloveQ[i]!), holds = i === 1 ? up2 * (1 - walk.both) : 0;
      if (holds > 0) {
        this.lookQ.setFromAxisAngle(up, yaw + Math.PI / 2);
        glove.slerp(this.back.copy(this.lookQ).multiply(HOLD_Q), holds);
        this.ballAt.lerp(this.goal.copy(HOLD_PALM).multiplyScalar(0.062).addScaledVector(HOLD_F, 0.02).applyQuaternion(this.lookQ).add(this.tmpV), holds);
      }
      hand.orientation = glove.multiply(HALF_TURN);
    }
    const pov = this.pov, set = pov.setBack;
    pov.across = this.across;
    pov.setBack = 0.2;
    pov.group.quaternion.identity(); pov.group.position.set(0, 0, 0);
    pov.update(this.head.position, up, this.across, this.flat, this.tmpUp.copy(this.front).negate(), this.feet[0]!, this.feet[1]!, this.hands[0]!, this.hands[1]!, true, this.chest);
    pov.across = null;
    pov.setBack = set;
    for (const i of [0, 1] as const) {
      pov.fingers.pose(i, pov.gloves[i], i === 1 ? 0.34 + 0.4 * walk.ballSize : 0.34);
      this.hands[i]!.orientation = this.hands[i]!.elbow = null;
    }
    this.armPrimed = false; // back on the board the arms start from where they belong
  }

  /** 1 while a foot goes out of its binding or back in: the hands are down at the straps. */
  private strapping = 0;
  /** Eased 0..1: each foot out, the body laid out behind the board (Superman), the board up in the hands. */
  private readonly outS = [0, 0];
  private flyS = 0;
  private liftS = 0;
  private bootsOut = false;
  /** 1 with the nose leading, -1 riding switch. */
  private tip = 1;
  private readonly side = new THREE.Vector3();
  private readonly held = new THREE.Vector3();
  private readonly goal = new THREE.Vector3();
  private readonly heldQ = new THREE.Quaternion();

  /**
   * Super moves as the rider sees them: a leg out of its binding is kicked long out in front, both of them to either
   * side of the board; laid out behind the board (Superman) they are out of sight and the board flies under the
   * chest; with no hand on it the board comes up in front of the chest. Before that the feet stayed strapped in here,
   * whatever the rider did.
   */
  private superMove(dt: number, up: THREE.Vector3, feet: readonly THREE.Vector3[], off: Pick<Bindings, 'front' | 'back' | 'board' | 'look'> | null): void {
    const ease = (v: number, to: number, rate: number): number => v + Math.max(-dt * rate, Math.min(dt * rate, to - v));
    const a = off?.front ?? 0, b = off?.back ?? 0;
    this.strapping = (a > 0 && a < 1) || (b > 0 && b < 1) ? 1 : 0;
    this.outS[0] = ease(this.outS[0]!, a, 5); this.outS[1] = ease(this.outS[1]!, b, 5);
    this.flyS = ease(this.flyS, off?.look === 'Superman' ? Math.min(a, b) : 0, 3.5);
    this.liftS = ease(this.liftS, off?.board ?? 0, 3.5);
    const fly = smooth01(this.flyS), lift = smooth01(this.liftS), away = this.pov.away;
    // (the body's frame: ahead as it faces, and to its right)
    this.side.crossVectors(this.front, up);
    const ahead = this.tip = this.ahead.dot(this.front) < 0 ? -1 : 1, right = this.toe.dot(this.side) < 0 ? -1 : 1;
    for (let i = 0; i < 2; i++) {
      const out = smooth01(this.outS[i]!);
      if (out <= 0) { away[i]!.set(0, 0, 0); continue; }
      const kick = out * (1 - lift), lead = (i === 0 ? 1 : -1) * ahead > 0;
      // Where the hips are (PovBody), and from there out: the leg that leads to the heel side, the other to the toes.
      this.held.addVectors(feet[0]!, feet[1]!).multiplyScalar(0.5);
      this.tmpV.copy(this.head.position).addScaledVector(up, -0.26).addScaledVector(this.front, -this.pov.setBack);
      this.held.lerp(this.tmpV, this.pov.hipAt);
      this.tmpV.copy(this.front).multiplyScalar(0.86 - 1.7 * fly).addScaledVector(this.side, (lead ? -0.05 - 0.2 * smooth01(this.outS[1 - i]!) : 0.36) * right).addScaledVector(up, -0.12 + 0.07 * Math.sin(this.time * 2.1 + i) + 0.3 * fly);
      this.held.addScaledVector(this.tmpV.normalize(), KICK);
      away[i]!.copy(this.held).sub(feet[i]!).addScaledVector(up, -0.1).multiplyScalar(kick);
    }
    if (fly <= 0 && lift <= 0) return;
    // The board leaves the feet: turned back out of a flip, moved, and turned over again.
    const over = this.goesOver ? this.over : IDENTITY;
    this.heldQ.copy(over).invert();
    this.held.copy(this.board.position).sub(this.overAt).applyQuaternion(this.heldQ).add(this.overAt);
    this.heldQ.multiply(this.board.quaternion);
    if (fly > 0) this.held.addScaledVector(up, 0.86 * fly).addScaledVector(this.front, 0.1 * fly);
    if (lift > 0) {
      // Across in front of the chest, the topsheet to the eyes.
      this.held.lerp(this.tmpV.copy(this.head.position).addScaledVector(this.front, 0.62).addScaledVector(up, -0.42), lift);
      this.tmpM.makeBasis(
        this.tmpV.copy(up).multiplyScalar(0.86).addScaledVector(this.front, 0.5).normalize(),
        this.tmpUp.copy(up).multiplyScalar(0.5).addScaledVector(this.front, -0.86).normalize(),
        this.side,
      );
      this.lookQ.setFromRotationMatrix(this.tmpM);
      this.heldQ.slerp(this.lookQ, lift);
    }
    this.board.position.copy(this.held).sub(this.overAt).applyQuaternion(over).add(this.overAt);
    this.board.quaternion.copy(over).multiply(this.heldQ);
    this.board.updateMatrixWorld(true);
  }

  /** Stunts (Stunts.ts) as the rider sees them, 0..1: on the hands; the board out in one of them; played as a guitar; the free leg; fingers closed. */
  private downS = 0;
  private sideS = 0;
  private guitarS = 0;
  private legS = 0;
  private gripS = 0;
  private readonly turned = new THREE.Quaternion();
  /** Where a stunt has each hand, in the frame the body is posed in, and how much. */
  private readonly stuntAt = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly stuntHands = [0, 0];

  /**
   * A stunt in own eyes. The view stays level and only sinks to the board in a handstand, the gloves planted on it
   * in front; on one arm the board stands out at the other side; the guitar hangs in front of the chest, goes up out
   * of sight and comes down through the picture onto the feet.
   */
  private stuntMove(dt: number, up: THREE.Vector3, feet: readonly THREE.Vector3[], st: Stunt | null): void {
    this.stuntWeights(dt, st);
    if (this.stuntOut <= 0) return;
    const { from, to, u } = st ?? NO_STUNT, down = smooth01(this.downS), side = smooth01(this.sideS), guitar = this.guitarS, leg = smooth01(this.legS);
    this.side.crossVectors(this.front, up);
    const right = this.toe.dot(this.side) < 0 ? -1 : 1, eye = this.head.position;
    const over = this.goesOver && down <= 0 ? this.over : IDENTITY;
    this.turned.setFromAxisAngle(this.front, Math.PI * down);
    // The free leg of the squat: long out ahead over the board's end.
    if (leg > 0) this.away[this.legI]!.copy(this.front).multiplyScalar(0.5).addScaledVector(this.side, (this.legI === 0 ? -0.05 : 0.2) * right).addScaledVector(up, 0.5).multiplyScalar(leg);
    if (side > 0 || guitar > 0) {
      this.heldQ.copy(over).invert();
      this.held.copy(this.board.position).sub(this.overAt).applyQuaternion(this.heldQ).add(this.overAt);
      this.heldQ.multiply(this.board.quaternion);
      if (side > 0) {
        // Standing upright beside the head, the topsheet to the eyes.
        this.held.lerp(this.tmpV.copy(eye).addScaledVector(this.front, 0.62).addScaledVector(this.side, 0.5 * right).addScaledVector(up, 0.3), side);
        this.tmpV.copy(this.side).multiplyScalar(0.25 * right).addScaledVector(up, 0.97).normalize(); // the nose
        this.basis(this.tmpV, this.tmpUp.copy(this.front).negate().addScaledVector(this.side, -0.45 * right), side);
      }
      if (guitar > 0) {
        const raise = to === '' && from === 'Headliner' ? smooth01((u - 0.12) / 0.32) : 0, beat = Math.abs(Math.sin(this.time * 5.2)) * (1 - raise);
        const g = Math.min(1, guitar);
        this.held.lerp(this.tmpV.copy(eye).addScaledVector(this.front, 0.52 - 0.07 * raise).addScaledVector(up, -0.41 - 0.035 * beat + 0.95 * raise), g);
        const tilt = (0.42 + 0.08 * Math.sin(this.time * 2.6)) * (1 - raise);
        this.tmpV.copy(this.side).multiplyScalar(-Math.cos(tilt) * right).addScaledVector(up, Math.sin(tilt)).normalize();
        this.basis(this.tmpV, this.tmpUp.copy(up).multiplyScalar(0.96 - 1.66 * raise).addScaledVector(this.front, 0.22 - 0.67 * raise), g);
      }
      this.board.position.copy(this.held).sub(this.overAt).applyQuaternion(over).add(this.overAt);
      this.board.quaternion.copy(over).multiply(this.heldQ);
      this.board.updateMatrixWorld(true);
    }
    // Hands: planted on the topsheet ahead of the eyes; one of them on the rail, the other out with the board; at the strings.
    this.back.copy(this.turned).invert();
    for (let i = 0; i < 2; i++) {
      const at = this.stuntAt[i]!, n = i === 0 ? -1 : 1;
      if (guitar > 0 && down < 0.5) {
        const strum = i === 1 ? 0.13 * Math.sin(this.time * 20.8) * (to === 'Headliner' && u === 1 ? 1 : 0) : 0;
        const play = to === '' ? 0 : 1; // (going up and coming down both hands are on the rim)
        at.copy(this.onBoard(0.11 * (1 - play * i) + strum, 0.05, i === 0 ? -0.42 : 0.34 - 0.26 * play));
      } else {
        // (upside down the arms stand on the other sides)
        at.copy(eye).addScaledVector(this.front, LOW_BACK - 0.12).addScaledVector(this.side, -n * 0.11 * right).addScaledVector(up, 0.04 - LOW);
        if (side > 0 && i === 0) at.lerp(this.tmpV.set(-0.12, 0.03, 0).applyMatrix4(this.board.matrixWorld), side);
        else if (side > 0) at.addScaledVector(this.side, -0.15 * right * side);
        at.sub(eye).applyQuaternion(this.back).add(eye);
      }
    }
    // Feet: up in the air over a handstand, on the bare rail with the board in the hands.
    if (down > 0) for (let i = 0; i < 2; i++) {
      this.tmpV.copy(eye).addScaledVector(up, -1.35).addScaledVector(this.ahead, i === 0 ? 0.2 : -0.2);
      (feet[i] as THREE.Vector3).lerp(this.tmpV, down);
    }
  }

  /** How far each part of a stunt is in the picture. */
  private stuntWeights(dt: number, st: Stunt | null): void {
    const u = st ? st.u : 1, from = st?.from ?? '', to = st?.to ?? '';
    const onHands = (k: string): boolean => k === 'Skyscraper' || k === 'Whirlybird' || k === 'Lighthouse';
    /** How far a part of a move is, from a to b of it; a shape held on both sides stays. */
    const part = (inn: boolean, was: boolean, a: number, b: number, c: number, d: number): number =>
      inn ? (was ? 1 : smooth01((u - a) / (b - a))) : was ? 1 - smooth01((u - c) / (d - c)) : 0;
    // (straight from the move, only held back from ever jumping: a fall cuts a stunt off anywhere)
    const go = (v: number, want: number): number => v + Math.max(-dt * 7, Math.min(dt * 7, want - v));
    this.downS = go(this.downS, part(onHands(to), onHands(from), 0.1, 0.55, 0.2, 0.55));
    this.sideS = go(this.sideS, part(to === 'Lighthouse', from === 'Lighthouse', 0.3, 0.7, 0.3, SLAM_AT));
    const slam = Math.max(0, (u - 0.56) / (SLAM_AT - 0.56));
    this.guitarS = go(this.guitarS, to === '' && from === 'Headliner' ? 1 - Math.min(1, slam * slam) : part(to === 'Headliner', from === 'Headliner', 0.3, 0.65, 0.2, 0.5));
    this.legS = go(this.legS, part(to === 'Flamingo', from === 'Flamingo', 0, 0.8, 0.1, 0.9));
    const down = smooth01(this.downS), side = smooth01(this.sideS), guitar = this.guitarS, leg = smooth01(this.legS);
    this.stuntHands[0] = this.stuntHands[1] = Math.max(down, side, smooth01(guitar * 1.5));
    this.gripS = Math.max(guitar, side);
    this.stuntOut = Math.max(down, side, guitar, leg > 0 ? 0.001 : 0);
    this.legI = st && to === 'Flamingo' || from === 'Flamingo' ? st!.foot : this.legI;
  }

  /**
   * A stunt in the headset's own-eyes view, after the body was posed under the head (`body`): the eyes and hands are the
   * player's own and nothing moves them. The board comes up into the real hands, one or both; the legs kick up behind.
   */
  stuntInHands(dt: number, st: Stunt, body: PovBody): void {
    if (!st.active && this.stuntOut <= 0) return;
    this.stuntWeights(dt, st.active ? st : null);
    const down = smooth01(this.downS), side = smooth01(this.sideS), guitar = smooth01(Math.min(1, this.guitarS)), up = THREE.Object3D.DEFAULT_UP;
    if (side > 0 || guitar > 0) {
      body.group.updateMatrixWorld(true);
      const a = body.gloves[0].getWorldPosition(this.stuntAt[0]!), b = body.gloves[1].getWorldPosition(this.stuntAt[1]!);
      this.held.copy(this.board.position); this.heldQ.copy(this.board.quaternion);
      if (side > 0) {
        const hand = a.y > b.y ? a : b;
        this.held.lerp(hand, side);
        this.basis(this.tmpV.copy(up), this.tmpUp.copy(this.toe), side);
      }
      if (guitar > 0) {
        // The nose lies out along the higher hand, the strings away from the chest.
        const neck = a.y > b.y ? a : b, body0 = neck === a ? b : a;
        this.held.lerp(this.tmpV.copy(neck).lerp(body0, 0.55), guitar);
        this.tmpV.subVectors(neck, body0);
        if (this.tmpV.lengthSq() < 0.01) this.tmpV.copy(this.ahead);
        this.basis(this.tmpV.normalize(), this.tmpUp.copy(this.toe).addScaledVector(up, 0.3), guitar);
      }
      this.board.position.copy(this.held); this.board.quaternion.copy(this.heldQ);
      this.board.updateMatrixWorld(true);
    }
    body.group.getWorldQuaternion(this.back).invert(); // (its own space is the room's)
    for (let i = 0; i < 2; i++) body.away[i]!.copy(this.toe).multiplyScalar(-0.75).addScaledVector(up, 0.95).multiplyScalar(down * (1 - side * 0.4)).applyQuaternion(this.back);
    this.bootsWithFeet(body);
  }

  private stuntOut = 0;
  private legI: 0 | 1 = 0;
  private get away(): readonly THREE.Vector3[] { return this.pov.away; }

  /** Turn the held board (heldQ) toward one with its nose along `nose` and the topsheet as near `top` as that allows. */
  private basis(nose: THREE.Vector3, top: THREE.Vector3, k: number): void {
    top.addScaledVector(nose, -top.dot(nose)).normalize();
    this.grabP.copy(nose).negate(); // +z, the tail
    this.boardX.crossVectors(top, this.grabP);
    this.tmpM.makeBasis(this.boardX, top, this.grabP);
    this.heldQ.slerp(this.lookQ.setFromRotationMatrix(this.tmpM), k);
  }
  private readonly boardX = new THREE.Vector3();

  /** The boots go with feet that are out of their bindings, and stand in them again after. */
  private bootsWithFeet(body: PovBody = this.pov): void {
    const out = Math.max(this.outS[0]!, this.outS[1]!, this.stuntOut);
    if (out <= 0 && !this.bootsOut) return;
    this.bootsOut = out > 0;
    body.group.updateMatrixWorld(true);
    const boots = bootsOf(this.board);
    for (let i = 0; i < 2 && i < boots.length; i++) {
      const k = Math.max(smooth01(this.outS[i]!), this.downS, this.sideS, this.guitarS, i === this.legI ? smooth01(this.legS) : 0);
      this.board.worldToLocal(body.group.localToWorld(this.held.copy(body.ankles[i]!)));
      this.board.worldToLocal(body.group.localToWorld(this.tmpV.copy(body.knees[i]!))).sub(this.held).normalize();
      placeBoot(boots[i]!, i, strappedAnkle(i, this.grabP).lerp(this.held, k), this.tmpV, k);
    }
  }

  /**
   * Which way the body faces under the eyes (into front): along the way travelled, as it leans into it. But whoever
   * looks far aside or back, by the mouse, in a spin or because a long fall drifts off sideways, has turned the whole neck:
   * with the body still behind the eyes along the way travelled, they stood in front of their own collar and looked in.
   */
  private faceFront(): void {
    this.front.copy(this.flat);
    this.camera.getWorldQuaternion(this.headWQ);
    this.tmpV.set(0, 0, -1).applyQuaternion(this.headWQ);
    if (this.goesOver) this.tmpV.applyQuaternion(this.back.copy(this.over).invert());
    this.tmpV.y = 0;
    if (this.tmpV.lengthSq() > 0.01) this.gaze.copy(this.tmpV).normalize();
    // From the gaze round to the way travelled, + = to the left.
    const g = this.gaze, f = this.flat, off = Math.atan2(g.z * f.x - g.x * f.z, g.dot(f)), wide = Math.abs(off);
    if (wide <= LOOK_ASIDE) return;
    // (back to straight behind the eyes when they look right back, so it does not jump from one side to the other)
    this.front.copy(g).applyAxisAngle(THREE.Object3D.DEFAULT_UP, Math.sign(off) * LOOK_ASIDE * (Math.PI - wide) / (Math.PI - LOOK_ASIDE));
  }

  /** A spot on the board as the body reaches for it (into grabP). */
  private onBoard(x: number, y: number, z: number): THREE.Vector3 {
    this.grabP.set(x, y, z).applyMatrix4(this.board.matrixWorld);
    return this.goesOver ? this.upright(this.grabP) : this.grabP;
  }

  /**
   * Each hand chases its target on a slightly under-damped spring, so the arms carry weight: they
   * lag into a turn, overshoot a touch, float up off a lip and settle after a landing.
   */
  private spring(n: number, want: number, h: number): number {
    const o = this.armPos, v = this.armVel;
    if (!this.armPrimed) { o[n] = want; v[n] = 0; }
    v[n] = v[n]! + ((want - o[n]!) * 70 - v[n]! * 10.5) * h;
    return (o[n] = o[n]! + v[n]! * h);
  }

  /**
   * Turn the board (and the rider on it) over for flips, pivoting at the rider's centre of mass so a
   * backflip rotates around the hips, not the base. axis: the line in space it turns about (left out:
   * the board's own toe axis). + = backflip.
   */
  applyFlip(angle: number, pivotHeight = 0.9, axis?: THREE.Vector3): void {
    this.heading.set(0, 0, -1).applyQuaternion(this.board.quaternion);
    if (angle === 0) return;
    this.flipQ.setFromAxisAngle(axis ?? this.flipAxis, angle);
    this.flipP.set(0, pivotHeight, 0).applyQuaternion(this.board.quaternion); // pivot before
    this.board.position.add(this.flipP);
    this.overAt.copy(this.board.position);
    this.over.copy(this.flipQ);
    if (axis) this.board.quaternion.premultiply(this.flipQ);
    else { this.over.premultiply(this.board.quaternion).multiply(this.back.copy(this.board.quaternion).invert()); this.board.quaternion.multiply(this.flipQ); }
    this.flipP.set(0, pivotHeight, 0).applyQuaternion(this.board.quaternion); // pivot after
    this.board.position.sub(this.flipP);
  }

  /**
   * Press (butter) tilt: + = nose press. The pressed end stays on the snow as the pivot and the
   * other end lifts, carrying the rider with it. Negative angles also draw the powder plane: the
   * tail stays down in the snow and the nose rides up over the surface.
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

  /**
   * Turn the eye with the trick in progress (desktop): q is a world rotation, see TrickView. Where the
   * view goes over in flips, the eyes go round the hips with the body as well: held where they were,
   * the boots and the board came up through the rider's face half way round.
   */
  turnView(view: { mode: string; local(parentWorld: THREE.Quaternion, out: THREE.Quaternion): THREE.Quaternion }): void {
    this.head.getWorldQuaternion(this.headWQ);
    view.local(this.headWQ, this.camera.quaternion);
    this.goesOver = view.mode === 'full';
    if (!this.goesOver) return;
    this.camera.position.copy(this.head.position).sub(this.overAt).applyQuaternion(this.over).add(this.overAt).sub(this.head.position)
      .applyQuaternion(this.headWQ.invert());
  }

  private readonly headWQ = new THREE.Quaternion();
  private readonly flipQ = new THREE.Quaternion();
  private readonly flipP = new THREE.Vector3();
  private readonly flipAxis = new THREE.Vector3(1, 0, 0);
}
