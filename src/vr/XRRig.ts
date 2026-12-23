import * as THREE from 'three';
import { GloveFingers } from '../render/GloveFingers';
import { PovBody, type PovHand } from '../render/PovBody';
import { BodyShell } from '../render/BodyShell';
import type { HoloHud } from '../render/HoloHud';
import { usable, type TrackedBody, type TrackedHand } from './PoseMapper';
import { stanceAxes, yawOf, type Stance } from './Stance';

/**
 * Player space for VR. The headset moves the camera freely inside it (independent head look);
 * the game only translates it with the board and yaws it to the comfort-smoothed line of travel,
 * so the horizon never tilts and the world never spins with the board. The calibrated stance spot
 * on the real floor is placed exactly on the virtual board.
 */
/** Eye height of the unscaled first-person body standing on the board with the knees a little bent, metres. */
const POV_EYE = 1.88;

export class XRRig {
  readonly dolly = new THREE.Group();
  /** The rider's own body in first person: mittens, red sleeves, jacket and legs under the headset. */
  readonly body = new PovBody();
  readonly leftGlove = this.body.gloves[0];
  readonly rightGlove = this.body.gloves[1];
  /** The fingers of both gloves (one draw): tracked joint by joint, or posed when there are no joints. */
  readonly fingers: GloveFingers;
  /**
   * How a glove sits on a hand that holds a controller, radians. A controller reports its grip
   * pose, not the hand's: tilt turns the glove about the palm toward the thumb (the handle is not
   * square to the forearm), roll turns it about the forearm, pitch lifts the fingers.
   */
  gloveTilt = 20 * Math.PI / 180;
  gloveRoll = 0;
  glovePitch = 0;
  private readonly hands: [PovHand, PovHand] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
  private readonly shown = [new HandState(), new HandState()] as const;
  private readonly restP = new THREE.Vector3();
  private readonly restQ = new THREE.Quaternion();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly bx = new THREE.Vector3();
  private readonly by = new THREE.Vector3();
  private readonly bz = new THREE.Vector3();
  private readonly bm = new THREE.Matrix4();
  private readonly shift = new THREE.Vector3();
  private readonly headV = new THREE.Vector3();
  private readonly noseV = new THREE.Vector3();
  private readonly backV = new THREE.Vector3();
  private readonly toeV = new THREE.Vector3();
  private readonly footA = new THREE.Vector3();
  private readonly footB = new THREE.Vector3();
  private readonly axes = { tx: 0, tz: 0, nx: 0, nz: 0 };
  private readonly off = new THREE.Vector3();
  /** Where the rider's real chest faces in the room, radians about up (atan2(x, z)); NaN = not found yet. */
  private chestYaw = NaN;
  private readonly chestV = new THREE.Vector3();
  private readonly hipV = new THREE.Vector3();

  private home: { parent: THREE.Object3D | null; hudParent: THREE.Object3D | null; hudPos: THREE.Vector3; hudRot: THREE.Euler } | null = null;

  constructor() {
    this.dolly.add(this.body.group);
    this.body.group.visible = false;
    // In the headset the gloves have real fingers (the desktop view keeps its mittens).
    // One continuous skinned mesh per glove (palm and fingers), drawn as the body's own glove.
    this.fingers = new GloveFingers();
    this.leftGlove.geometry = this.fingers.geometry(0);
    this.rightGlove.geometry = this.fingers.geometry(1);
    // Jacket, shoulders, sleeves and pants are one continuous skin as well.
    this.body.useSkin(new BodyShell());
  }

  /** Move the camera into player space and the holo HUD onto the tracked left hand. */
  enter(camera: THREE.Camera, hud: HoloHud): void {
    this.home = { parent: camera.parent, hudParent: hud.mesh.parent, hudPos: hud.mesh.position.clone(), hudRot: hud.mesh.rotation.clone() };
    camera.position.set(0, 0, 0);
    camera.quaternion.identity();
    this.dolly.add(camera);
    this.leftGlove.add(hud.mesh);
    hud.mesh.position.set(0.02, 0.09, -0.02);
    hud.mesh.rotation.set(-0.9, 0.2, 0);
  }

  /** Restore the desktop arrangement. */
  exit(camera: THREE.Camera, hud: HoloHud): void {
    if (!this.home) return;
    this.home.parent?.add(camera);
    this.home.hudParent?.add(hud.mesh);
    hud.mesh.position.copy(this.home.hudPos);
    hud.mesh.rotation.copy(this.home.hudRot);
    this.body.group.visible = false;
    this.home = null;
  }

  /**
   * Third-person "drone" view: the player space floats behind and above the rider instead of on
   * the board. It still only translates with the board and yaws with the comfort-smoothed line of
   * travel (never pitch or roll, so the horizon stays level), and its height is damped so bumps and
   * airs don't bob the view. The headset looks around freely; the avatar mirrors the tracked body.
   */
  thirdPerson = true;
  /** Drone offset: metres behind along the line of travel and metres above the rider's head. */
  droneBack = 2.6;
  droneUp = 0.75;
  /** How far the elbows are carried out to the side (0 = hanging down, 1 = lifted level with the hands). */
  elbowOut = 0.3;
  /** Furthest the drawn hips turn away from the chest toward the board's toe (or heel) side, radians. */
  maxTwist = 50 * Math.PI / 180;
  /** Gloves are drawn this share of the real hand's distance from the shoulder (see PovBody.reachScale). */
  reachScale = 0.85;
  /** Calm view: where the camera glides (render space), instead of the drone tied to the board; null = the drone. */
  glide: THREE.Vector3 | null = null;
  /** Set when the rider holds both hands above the head (view toggle gesture); consumer clears it. */
  toggleRequested = false;
  private droneY = NaN;
  /** Room yaw the line of travel is drawn along (set from BodyInput.viewYaw); NaN = along the board's nose. */
  lineYaw = NaN;
  /** The rider stands turned round in the room (after a real 180). */
  reversed = false;
  private gestureTime = 0;
  private readonly dir = new THREE.Vector3();

  /** boardPos: render-space board contact point. travelYaw: comfort-smoothed yaw of travel. */
  update(boardPos: THREE.Vector3, travelYaw: number, stance: Stance, body: TrackedBody, dt = 1 / 72, bindings?: THREE.Vector3[]): void {
    const ax = stanceAxes(stance, this.axes);
    const noseYaw = yawOf(ax.nx, ax.nz);
    // The room direction the line of travel is drawn along: where this rider looks when riding
    // straight (BodyInput.viewYaw), so what is in the middle of the view is where the board goes.
    const lineYaw = Number.isNaN(this.lineYaw) ? noseYaw : this.lineYaw;
    const yaw = travelYaw - lineYaw;
    this.dolly.rotation.set(0, yaw, 0);
    this.off.set(stance.cx, 0, stance.cz).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    this.dolly.position.copy(boardPos).sub(this.off);
    if (this.thirdPerson && this.glide) {
      // The player's calibrated spot sits under the gliding eye; the head moves freely round it.
      this.dolly.position.set(this.glide.x - this.off.x, this.glide.y - stance.headHeight, this.glide.z - this.off.z);
      this.droneY = NaN;
    } else if (this.thirdPerson) {
      this.dir.set(-Math.sin(travelYaw), 0, -Math.cos(travelYaw)); // world line of travel
      this.dolly.position.addScaledVector(this.dir, -this.droneBack);
      const want = boardPos.y + this.droneUp;
      this.droneY = Number.isNaN(this.droneY) ? want : this.droneY + (want - this.droneY) * Math.min(1, dt * 2.5);
      // Never let the damped height lag more than 1.2 m behind (big drops).
      this.droneY = Math.max(want - 1.2, Math.min(want + 1.2, this.droneY));
      this.dolly.position.y = this.droneY;
    } else {
      this.droneY = NaN;
    }

    // The first-person body (mittens, sleeves, jacket, legs) hangs under the tracked head and
    // stands in the virtual bindings; in third person the avatar is the body instead.
    this.body.group.visible = !this.thirdPerson;
    if (!this.thirdPerson) {
      // The upper body is the rider's own, as it stands in the room (the other way round once
      // they have turned a 180), opened half way toward the line the feet and board are drawn on.
      const rv = this.reversed ? -1 : 1;
      const turn = (lineYaw - noseYaw) * 0.5;
      this.noseV.set(ax.nx * rv, 0, ax.nz * rv).applyAxisAngle(THREE.Object3D.DEFAULT_UP, turn);
      this.toeV.set(ax.tx * rv, 0, ax.tz * rv).applyAxisAngle(THREE.Object3D.DEFAULT_UP, turn);
      if (bindings) {
        this.dolly.updateMatrixWorld(true);
        this.dolly.worldToLocal(this.footA.copy(bindings[0]!));
        this.dolly.worldToLocal(this.footB.copy(bindings[1]!));
        // The hips and knees belong to the board as it is drawn: toes to the right of the nose
        // for a regular rider, to the left for a goofy one.
        const nx = this.footA.x - this.footB.x, nz = this.footA.z - this.footB.z, nl = Math.hypot(nx, nz);
        if (nl > 1e-3) this.toeV.set(-nz / nl, 0, nx / nl).multiplyScalar(stance.side === 'regular' ? 1 : -1);
      } else {
        this.footA.set(stance.cx + ax.nx * 0.295, 0.16, stance.cz + ax.nz * 0.295);
        this.footB.set(stance.cx - ax.nx * 0.295, 0.16, stance.cz - ax.nz * 0.295);
      }
      // Size the body to the measured floor-to-headset height: a standing rider with slightly bent
      // knees whose eyes are exactly where the player's are (seated, short or tall).
      this.body.scale = Math.max(0.55, Math.min(1.2, (stance.headHeight - 0.16) / (POV_EYE - 0.16)));
      this.body.measureArms = true;
      this.body.elbowOut = this.elbowOut;
      this.headV.set(body.head.x, body.head.y, body.head.z);
      this.backV.set(-body.head.fx, 0, -body.head.fz);
      if (this.backV.lengthSq() < 1e-4) this.backV.set(0, 0, 1);
      this.backV.normalize();
      const chest = this.chest(body, dt);
      const hl = this.hand(0, usable(body.left), dt, stance), hr = this.hand(1, usable(body.right), dt, stance);
      this.body.update(this.headV, THREE.Object3D.DEFAULT_UP, this.noseV, this.hips(), this.backV, this.footA, this.footB, hl, hr, stance.side === 'regular', chest);
      this.fingersFor(0, usable(body.left), hl);
      this.fingersFor(1, usable(body.right), hr);
    }

    // Toggle gesture: both hands held above the head for 0.8 s.
    const h = body.head.y;
    const up = !!body.left && !!body.right && body.left.y > h + 0.15 && body.right.y > h + 0.15;
    if (up) {
      this.gestureTime += dt;
      if (this.gestureTime > 0.8) { this.toggleRequested = true; this.gestureTime = -1.5; }
    } else if (this.gestureTime > 0) this.gestureTime = 0;
    else this.gestureTime = Math.min(0, this.gestureTime + dt);
  }

  /**
   * Where the rider's own chest faces, so the drawn jacket, shoulders and arms turn with the real
   * upper body (through a 180 too) instead of standing with the board. The line between the two
   * hands gives it (left hand to the left of the chest); the head keeps it honest, because a neck
   * only turns so far. With no usable hands the chest is carried along by the head.
   */
  private chest(body: TrackedBody, dt: number): THREE.Vector3 {
    const headYaw = Math.atan2(body.head.fx, body.head.fz);
    if (Number.isNaN(this.chestYaw)) this.chestYaw = Math.atan2(this.axes.tx, this.axes.tz);
    let target = this.chestYaw, w = 0;
    const l = usable(body.left), r = usable(body.right);
    if (body.chest) { target = Math.atan2(body.chest.fx, body.chest.fz); w = 1; }
    else if (l && r) {
      const rx = r.x - l.x, rz = r.z - l.z, sep = Math.hypot(rx, rz);
      // Forward is square to the hands' line, with the left hand on the left.
      const yaw = Math.atan2(rz, -rx);
      // Hands close together say little; hands that put the chest behind the head are crossed or lost.
      const apart = Math.max(0, Math.min(1, (sep - 0.2) / 0.25));
      const off = Math.abs(wrap(yaw - headYaw));
      w = apart * Math.max(0, Math.min(1, (2.3 - off) / 0.5));
      target = yaw;
    }
    this.chestYaw = wrap(this.chestYaw + wrap(target - this.chestYaw) * Math.min(1, dt * 9 * w));
    // The head turns at most a little past a right angle from the chest: beyond that the chest comes along.
    // A rider's arms often point along the board (lead hand ahead, rear hand behind), which says
    // nothing about the chest, so the head has the last word: the chest is within half a right angle of it.
    const NECK = 0.8;
    const d = wrap(this.chestYaw - headYaw);
    if (Math.abs(d) > NECK) this.chestYaw = wrap(headYaw + Math.sign(d) * NECK);
    return this.chestV.set(Math.sin(this.chestYaw), 0, Math.cos(this.chestYaw));
  }

  /**
   * Where the drawn hips face. A spine only twists so far, but the board may turn right round under
   * a rider who does not (a spin, riding switch). The shoulders must stay with the real arms, so it
   * is the hips that give: they stand square to the board as far as the spine lets them, come back
   * under the chest as the board turns across, and face its other edge once it has gone round.
   */
  private hips(): THREE.Vector3 {
    let d = wrap(Math.atan2(this.toeV.x, this.toeV.z) - this.chestYaw);
    if (Math.abs(d) > Math.PI / 2) d -= Math.sign(d) * Math.PI;
    const a = Math.abs(d), max = this.maxTwist;
    const yaw = this.chestYaw + Math.sign(d) * (a < max ? a : max * (Math.PI / 2 - a) / (Math.PI / 2 - max));
    return this.hipV.set(Math.sin(yaw), 0, Math.cos(yaw));
  }

  /** Snap the damped drone height on the next update (run start, view switch). */
  resetDrone(): void { this.droneY = NaN; }

  /**
   * The glove for one hand, in this player space (which is the room the hands are tracked in):
   * where the palm is and how it is turned. A bare hand gives both directly; a controller gives
   * its grip pose, which is turned into a hand's; a hand that is not tracked right now eases into
   * a relaxed riding position by the rider's side instead of freezing or vanishing.
   */
  private hand(i: 0 | 1, p: TrackedHand | null, dt: number, stance: Stance): PovHand {
    const st = this.shown[i];
    const side = i === 0 ? -1 : 1;
    if (p) {
      st.kind = p.kind ?? 'controller';
      const j = st.kind === 'hand' ? p.joints ?? null : null;
      if (j) {
        // Palm frame straight from the joints: wrist to the middle knuckle is "forward", the
        // knuckle line from little finger to index is "across" (toward the thumb).
        this.bz.set(j[0]! - j[33]!, j[1]! - j[34]!, j[2]! - j[35]!).normalize(); // model +z: knuckle -> wrist
        this.bx.set(j[18]! - j[63]!, j[19]! - j[64]!, j[20]! - j[65]!).multiplyScalar(-side); // index - little finger; thumb side is +x on a left hand
        this.bx.addScaledVector(this.bz, -this.bx.dot(this.bz)).normalize();
        this.by.crossVectors(this.bz, this.bx);
        st.q.setFromRotationMatrix(this.bm.makeBasis(this.bx, this.by, this.bz));
        st.p.set(j[0]! + (j[33]! - j[0]!) * 0.55, j[1]! + (j[34]! - j[1]!) * 0.55, j[2]! + (j[35]! - j[2]!) * 0.55);
      } else {
        st.p.set(p.x, p.y, p.z);
        if (p.orientation) st.q.set(p.orientation.x, p.orientation.y, p.orientation.z, p.orientation.w);
        if (st.kind === 'controller') {
          if (p.orientation) st.q.multiply(gripToHand(side, this.tmpQ)).multiply(this.tmpQ.setFromEuler(this.e.set(this.glovePitch, side * this.gloveTilt, side * this.gloveRoll, 'YZX')));
          // The grip pose sits in the middle of the fist; the palm is behind the curled fingers.
          st.p.add(this.restP.set(0, 0.022, 0.012).applyQuaternion(st.q));
        } else st.p.add(this.restP.set(0, 0, -0.05).applyQuaternion(st.q)); // wrist joint only: palm ahead of it
      }
      st.joints = j;
      st.seen = true;
    }
    // Where the hand rests when it is not tracked: low on its own side of the chest, however the
    // rider has turned, palm down, fingers relaxed out ahead.
    const h = this.headV, c = this.chestV;
    const sx = -side * c.z, sz = side * c.x; // from the spine out to this hand's side
    const drop = 0.26 * stance.headHeight + 0.14;
    this.restP.set(h.x + sx * 0.3 + c.x * 0.2, Math.max(0.3, h.y - drop), h.z + sz * 0.3 + c.z * 0.2);
    this.bz.set(-(c.x + sx * 0.45), 0.22, -(c.z + sz * 0.45)).normalize(); // fingers (-z) out and a little down
    this.bx.crossVectors(THREE.Object3D.DEFAULT_UP, this.bz).normalize();
    this.by.crossVectors(this.bz, this.bx);
    this.restQ.setFromRotationMatrix(this.bm.makeBasis(this.bx, this.by, this.bz));
    if (!st.seen) { st.p.copy(this.restP); st.q.copy(this.restQ); }
    // Lost: ease over to the rest pose in under half a second. Found again: straight back.
    st.rest = Math.max(0, Math.min(1, st.rest + (p ? -dt / 0.12 : dt / 0.45)));
    const w = st.rest * st.rest * (3 - 2 * st.rest);
    const out = this.hands[i];
    this.shift.copy(st.p).lerp(this.restP, w);
    out.x = this.shift.x; out.y = this.shift.y; out.z = this.shift.z;
    this.tmpQ.copy(st.q).slerp(this.restQ, w);
    const o = (out.orientation ??= { x: 0, y: 0, z: 0, w: 1 });
    o.x = this.tmpQ.x; o.y = this.tmpQ.y; o.z = this.tmpQ.z; o.w = this.tmpQ.w;
    // A tracked hand is drawn a little nearer the body (the fingers move with the glove).
    out.reach = 1 + (this.reachScale - 1) * (1 - w);
    return out;
  }

  /** Fingers of one glove, after the body has placed the palm (it may nudge a hand out of the jacket). */
  private fingersFor(i: 0 | 1, p: TrackedHand | null, placed: PovHand): void {
    const st = this.shown[i];
    const glove = this.body.gloves[i];
    if (!glove.visible) return;
    if (p && st.joints && st.rest <= 0) {
      this.fingers.track(i, st.joints, glove, this.shift.set(glove.position.x - placed.x, glove.position.y - placed.y, glove.position.z - placed.z));
    } else {
      // Round a controller the fingers are closed on the grip; a resting hand is loosely open.
      const held = st.kind === 'controller' ? 0.72 : 0.3;
      const w = st.rest * st.rest * (3 - 2 * st.rest);
      this.fingers.pose(i, glove, held + (0.3 - held) * w);
    }
  }
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

class HandState {
  readonly p = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  joints: Float32Array | null = null;
  kind: 'hand' | 'controller' = 'controller';
  /** 0 = tracked, 1 = fully in the rest pose. */
  rest = 1;
  seen = false;
}

const GRIP_R = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)));
const GRIP_L = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)));

/**
 * Rotation from the hand frame (fingers -z, palm -y, thumb toward -x on a right hand) to the
 * WebXR grip space of a controller held in that hand. The grip space is defined on the hand, not
 * on the controller: -Z runs along the handle toward the thumb, X goes through the palm (+X out of
 * the back of a right hand, -X out of the back of a left hand) and +Y points back along the arm.
 * So in grip space the fingers reach along -Y, and a glove drawn with the grip orientation as it
 * comes has its fingers pointing along the handle: straight up when the controller is held upright.
 */
export function gripToHand(side: 1 | -1 | number, out: THREE.Quaternion): THREE.Quaternion {
  return out.copy(side > 0 ? GRIP_R : GRIP_L);
}
