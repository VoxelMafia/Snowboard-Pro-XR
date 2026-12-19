import * as THREE from 'three';
import { findPad, PAD } from '../input/GamepadInput';
import { Doing, type Motion } from '../net/Motion';
import { ROOM_SIZE, type Friend, type Room } from '../net/Room';
import type { Ground, GroundSample } from '../terrain/Ground';
import { yawOf, wrapAngle } from '../vr/Stance';
import type { TrackedBody, TrackedHand } from '../vr/PoseMapper';
import { BindingReach, HandThrow } from './HandThrow';
import { BallTargets, Snowballs, BALLS, ME, MISS, aimAt } from './Snowballs';
import { Walker, type WalkWorld } from './Walker';

/** Ball leaving a hand on the flat screen (pad, keys, phone), m/s, and how far above the level it goes, rad. */
const THROW_SPEED = 19, THROW_UP = 0.2;
/** Seconds between two balls from the flat screen. */
const RELOAD = 0.45;
/** How far a throw is helped onto somebody: flat screen and headset, rad. */
const CONE_FLAT = 0.3, CONE_HAND = 0.12;
/** A real arm thrown sitting down is slower than one thrown standing: the headset throw is carried this much further, and no faster than this, m/s. */
const HAND_GAIN = 1.5, HAND_MAX = 30;
/** The pad's D-pad down: off the board and back on. */
const DPAD_DOWN = 13;
/** Packets: a ball thrown (where, how fast), and "my ball hit you" (how fast it was flying). */
export const BALL_KIND = 2, HIT_KIND = 3, BALL_BYTES = 20, HIT_BYTES = 8;
const V = 100;

/** What the game hands over: the parts of it the rider on foot uses. */
export interface FootHost {
  ground: Ground;
  world: WalkWorld;
  room: Room;
  /** Where each friend is drawn, world space, and how solidly (FriendRiders). */
  friendAt: readonly Motion[];
  friendShown(slot: number): number;
  /** Snow thrown up where a ball ends, render space. */
  splash(at: THREE.Vector3, size: number): void;
  isDown(code: string): boolean;
}

/**
 * Off the board: unstrap (U, D-pad down, the boot key on a phone, or in the headset a hand down at
 * the bindings for a second), walk the mountain, throw snowballs at friends, strap in again. The
 * same keys and sticks that ride walk here; a headset throws with the real arm. Balls fly in every
 * game in the room, and the thrower's game says who was hit: that friend falls (their ragdoll).
 * Nothing is allocated per frame.
 */
export class OnFoot {
  readonly walker = new Walker();
  readonly balls = new Snowballs();
  readonly targets = new BallTargets(ROOM_SIZE + 1);
  /** The drawn balls. */
  readonly mesh: THREE.InstancedMesh;
  /** The rider's body while walking (RiderModel.root is moved under it). */
  readonly body = new THREE.Group();
  /** The board's nose while walking, as the first-person rig wants it (toes toward where the walker faces). */
  readonly nose = new THREE.Vector3(0, 0, -1);
  /** Hit by a friend's ball: velocity it carried. Set by the game. */
  onHit: ((vx: number, vy: number, vz: number) => void) | null = null;
  /** Balls thrown and friends hit since the page opened. */
  thrown = 0;
  hits = 0;

  private readonly parked = new THREE.Vector3();
  private readonly parkedQ = new THREE.Quaternion();
  private bodyHome: THREE.Object3D | null = null;
  private bodyPart: THREE.Object3D | null = null;
  private reload = 0;
  private throwWas = true;
  private toggleWas = true;
  private toggleKey = false;
  private throwKey = false;
  private readonly hands = [new HandThrow(), new HandThrow()];
  private readonly reach = new BindingReach();
  private readonly v = new Float64Array(3);
  private readonly bytes = new Uint8Array(BALL_BYTES);
  private readonly view = new DataView(this.bytes.buffer);
  private readonly hitBytes = new Uint8Array(HIT_BYTES);
  private readonly hitView = new DataView(this.hitBytes.buffer);
  private readonly m = new THREE.Matrix4();
  private readonly at = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer', heightOnly: true };
  private origin = new THREE.Vector3();
  private readonly heightAt = (x: number, z: number): number => this.host.ground.sample(x, z, this.gs).height;
  private readonly ended = (owner: number, who: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): void => {
    this.host.splash(this.at.set(x - this.origin.x, y - this.origin.y, z - this.origin.z), who === MISS ? 1.2 : 2.5);
    // The thrower's game decides: a ball of mine on a friend tells them.
    if (owner !== ME || who < 0) return;
    const f = this.host.room.friends[who];
    if (!f) return;
    this.hits++;
    const h = this.hitView;
    h.setUint8(0, HIT_KIND);
    h.setInt16(2, clampV(vx)); h.setInt16(4, clampV(vy)); h.setInt16(6, clampV(vz));
    f.wire.send(this.hitBytes, true);
  };

  constructor(private readonly host: FootHost) {
    const ball = new THREE.SphereGeometry(0.09, 10, 8);
    this.mesh = new THREE.InstancedMesh(ball, new THREE.MeshStandardMaterial({ color: 0xf4f8ff, roughness: 0.85, emissive: 0x8a96a8 }), BALLS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.count = 0;
    host.room.onData = (f, d) => this.hear(f, d);
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.code === 'KeyU') this.toggleKey = true;
    });
  }

  get active(): boolean { return this.walker.active; }

  /** A click on the snow while walking throws (the game passes it on). */
  click(): void { if (this.active) this.throwKey = true; }

  /**
   * Off the board where it lies: the body is moved from the board (`board`, which holds `part`) to
   * the walker. `yaw` = where the rider looks.
   */
  unstrap(board: THREE.Object3D, part: THREE.Object3D, pos: THREE.Vector3, yaw: number): void {
    if (this.active) return;
    this.parked.copy(pos);
    this.parkedQ.copy(board.quaternion);
    this.walker.begin(pos.x - Math.sin(yaw) * 0.6, pos.z - Math.cos(yaw) * 0.6, yaw, this.host.world);
    this.bodyHome = board;
    this.bodyPart = part;
    this.body.add(part);
    this.reload = RELOAD;
    for (const h of this.hands) h.reset();
  }

  /** Back on the board (strapped in, restarted, fallen, jumped to a friend): the body goes home. */
  end(): void {
    if (!this.active) return;
    this.walker.active = false;
    if (this.bodyHome && this.bodyPart) this.bodyHome.add(this.bodyPart);
    this.bodyPart?.position.set(0, 0, 0);
    this.bodyPart?.quaternion.identity();
    this.bodyHome = this.bodyPart = null;
  }

  /**
   * Off / on asked this frame: U, D-pad down, the phone's boot key, a hand down at the bindings.
   * `body` = the tracked body in the headset (null on the flat screen).
   */
  takeToggle(dt: number, body: TrackedBody | null): boolean {
    const pad = findPad();
    const down = (pad?.buttons[DPAD_DOWN]?.pressed ?? false);
    let ask = (down && !this.toggleWas) || this.toggleKey;
    this.toggleWas = down;
    this.toggleKey = false;
    if (body?.left && body.right && body.head.fy !== undefined && this.reach.update(dt, body.head.fy, body.head.y, body.left.y, body.right.y)) ask = true;
    return ask;
  }

  /**
   * The walker for one frame on the flat screen: keys, pad or phone move and throw. `yaw` = where the
   * rider looks (the mouse); returns where they look now (the arrows and the right stick turn).
   */
  walkFlat(dt: number, yaw: number, mouseLook: boolean): number {
    const d = this.host;
    let fwd = 0, strafe = 0, turn = 0;
    if (d.isDown('KeyW') || d.isDown('ArrowUp')) fwd += 1;
    if (d.isDown('KeyS') || d.isDown('ArrowDown')) fwd -= 1;
    const right = d.isDown('KeyD') ? 1 : 0, left = d.isDown('KeyA') ? 1 : 0;
    if (mouseLook) strafe += right - left; else turn += left - right;
    if (d.isDown('ArrowLeft')) turn += 1;
    if (d.isDown('ArrowRight')) turn -= 1;
    let fire = d.isDown('Space') || d.isDown('KeyF') || this.throwKey;
    this.throwKey = false;
    const pad = findPad();
    if (pad) {
      const lx = pad.axes[0] ?? 0, ly = pad.axes[1] ?? 0, rx = pad.axes[2] ?? 0;
      if (Math.hypot(lx, ly) > 0.2) { fwd = -ly; strafe = lx; }
      if (Math.abs(rx) > 0.2) turn = -rx * Math.min(1, Math.abs(rx) * 1.3);
      const b = pad.buttons;
      fire ||= (b[PAD.A]?.pressed ?? false) || (b[PAD.X]?.pressed ?? false) || (b[PAD.RT]?.value ?? 0) > 0.5 || (b[PAD.RB]?.pressed ?? false);
    }
    yaw = wrapAngle(yaw + turn * 2.4 * dt);
    this.walker.step(dt, fwd, strafe, yaw, d.world);
    this.reload = Math.max(0, this.reload - dt);
    if (fire && !this.throwWas && this.reload <= 0) this.throwFlat();
    this.throwWas = fire;
    return yaw;
  }

  /** The walker in the headset: the thumbstick walks where the head looks, the arms throw. `dolly` = the room in the world. */
  walkHeadset(dt: number, body: TrackedBody, headYaw: number, stickX: number, stickY: number, dolly: THREE.Object3D): void {
    this.walker.step(dt, Math.abs(stickY) > 0.2 ? -stickY : 0, Math.abs(stickX) > 0.2 ? stickX : 0, headYaw, this.host.world);
    this.throwHand(dt, 0, body.left, body, dolly);
    this.throwHand(dt, 1, body.right, body, dolly);
  }

  private throwHand(dt: number, i: number, hand: TrackedHand | null, body: TrackedBody, dolly: THREE.Object3D): void {
    if (!this.hands[i]!.update(dt, hand, body.head.fx, body.head.fz) || !hand) return;
    const v = this.hands[i]!.v;
    dolly.updateMatrixWorld();
    // From the room into the world: the hand's place and its swing.
    dolly.getWorldQuaternion(this.q);
    this.tmp.set(v[0]!, v[1]!, v[2]!).applyQuaternion(this.q).multiplyScalar(HAND_GAIN);
    const s = this.tmp.length();
    if (s > HAND_MAX) this.tmp.multiplyScalar(HAND_MAX / s);
    this.v[0] = this.tmp.x; this.v[1] = this.tmp.y; this.v[2] = this.tmp.z;
    dolly.localToWorld(this.at.set(hand.x, hand.y, hand.z)).add(this.origin);
    this.fill();
    aimAt(this.v, this.at.x, this.at.y, this.at.z, this.targets, CONE_HAND);
    this.launch(this.at.x, this.at.y, this.at.z);
  }

  private throwFlat(): void {
    const w = this.walker;
    this.reload = RELOAD;
    const c = Math.cos(THROW_UP);
    this.v[0] = w.fx * THROW_SPEED * c; this.v[1] = THROW_SPEED * Math.sin(THROW_UP); this.v[2] = w.fz * THROW_SPEED * c;
    // Over the right shoulder, from head height.
    const x = w.x - w.fz * 0.25, y = w.y + 1.6, z = w.z + w.fx * 0.25;
    this.fill();
    aimAt(this.v, x, y, z, this.targets, CONE_FLAT);
    this.launch(x, y, z);
  }

  private launch(x: number, y: number, z: number): void {
    const v = this.v;
    this.balls.throw(ME, x, y, z, v[0]!, v[1]!, v[2]!);
    this.thrown++;
    const p = this.view;
    p.setUint8(0, BALL_KIND);
    p.setFloat32(2, x); p.setFloat32(6, y); p.setFloat32(10, z);
    p.setInt16(14, clampV(v[0]!)); p.setInt16(16, clampV(v[1]!)); p.setInt16(18, clampV(v[2]!));
    this.host.room.broadcast(this.bytes);
  }

  private hear(f: Friend, d: DataView): void {
    const kind = d.getUint8(0);
    if (kind === BALL_KIND && d.byteLength === BALL_BYTES) {
      const x = d.getFloat32(2), y = d.getFloat32(6), z = d.getFloat32(10);
      if (!(Math.abs(x) + Math.abs(y) + Math.abs(z) < 1e6)) return;
      this.balls.throw(f.slot, x, y, z, d.getInt16(14) / V, d.getInt16(16) / V, d.getInt16(18) / V);
    } else if (kind === HIT_KIND && d.byteLength === HIT_BYTES) {
      this.onHit?.(d.getInt16(2) / V, d.getInt16(4) / V, d.getInt16(6) / V);
    }
  }

  /** Who a ball can hit now: you (`me`, world space, with your velocity) and every friend standing in view. */
  private meX = 0; private meY = 0; private meZ = 0; private meVx = 0; private meVy = 0; private meVz = 0; private meIn = false;
  setMe(inPlay: boolean, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    this.meIn = inPlay;
    if (this.active) { x = this.walker.x; y = this.walker.y; z = this.walker.z; vx = vy = vz = 0; }
    this.meX = x; this.meY = y; this.meZ = z; this.meVx = vx; this.meVy = vy; this.meVz = vz;
  }

  private fill(): void {
    const t = this.targets, h = this.host;
    t.n = 0;
    if (this.meIn) t.add(ME, this.meX, this.meY, this.meZ, this.meVx, this.meVy, this.meVz);
    for (let k = 0; k < h.friendAt.length; k++) {
      const p = h.friendAt[k]!;
      if (!h.room.friends[k] || h.friendShown(k) < 0.5 || p.doing === Doing.Fallen) continue;
      t.add(k, p.x, p.y, p.z, p.vx, p.vy, p.vz);
    }
  }

  /** Once a frame: fly the balls and draw them. `origin` = the floating origin. */
  frame(dt: number, origin: THREE.Vector3): void {
    this.origin = origin;
    this.fill();
    this.balls.step(dt, this.heightAt, this.targets, this.ended);
    const b = this.balls;
    let n = 0;
    for (let i = 0; i < BALLS; i++) {
      if (!b.live[i]) continue;
      this.m.makeTranslation(b.x[i]! - origin.x, b.y[i]! - origin.y, b.z[i]! - origin.z);
      this.mesh.setMatrixAt(n++, this.m);
    }
    this.mesh.count = n;
    if (n > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Render space: where the walker stands, and (flat screen only) where they look; the board's nose for the rig. */
  place(renderPos: THREE.Vector3, travel: THREE.Vector3 | null, origin: THREE.Vector3): void {
    const w = this.walker;
    renderPos.set(w.x - origin.x, w.y - origin.y - w.bob, w.z - origin.z);
    travel?.set(w.fx, 0, w.fz);
    this.nose.set(w.fz, 0, -w.fx);
    // The body stands sideways on a board: its toes face where the walker looks.
    this.body.position.copy(renderPos);
    this.body.position.y -= 0.12; // no boots and no board under them: the soles stand in the snow
    this.body.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-w.fz, w.fx));
  }

  /** The board lies where it was left. Call after everything else has posed it. */
  park(board: THREE.Object3D, origin: THREE.Vector3): void {
    board.position.copy(this.parked).sub(origin);
    board.quaternion.copy(this.parkedQ);
  }

  /** What the others see of you while walking: standing, where you are, facing your way. */
  fillMotion(m: Motion): void {
    const w = this.walker;
    m.x = w.x; m.y = w.y; m.z = w.z;
    this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yawOf(this.nose.x, this.nose.z));
    m.qx = this.q.x; m.qy = this.q.y; m.qz = this.q.z; m.qw = this.q.w;
    m.vx = m.vy = m.vz = 0;
    m.rush = 1;
    m.edge = 0;
    m.crouch = 0;
    m.doing = Doing.Walking;
    m.grab = 0;
  }
}

function clampV(v: number): number {
  return Math.round(Math.max(-300, Math.min(300, v)) * V);
}
