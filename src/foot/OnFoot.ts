import { snowballGeometry, snowballMaterial } from './SnowballMesh';
import * as THREE from 'three';
import { findPad, PAD } from '../input/GamepadInput';
import { Doing, WINDING, type Motion } from '../net/Motion';
import { ROOM_SIZE, type Friend, type Room } from '../net/Room';
import type { Ground, GroundSample } from '../terrain/Ground';
import { yawOf, wrapAngle } from '../vr/Stance';
import type { TrackedBody, TrackedHand } from '../vr/PoseMapper';
import { BODY } from '../render/RiderModel';
import { RELEASE, releaseSide, WalkBody } from '../render/WalkBody';
import { FootMotion, type FootGround } from './FootMotion';
import { BindingReach, HandThrow } from './HandThrow';
import { BallTargets, Snowballs, BALLS, ME, MISS, aimAt, arcTo, lookHits, speedFor } from './Snowballs';
import { Snowmen, SNOWMAN, SNOWMEN } from './Snowmen';
import { Walker, type WalkWorld } from './Walker';

/** Ball leaving a hand on the flat screen (pad, keys, phone), m/s, and how far above the level it goes, rad. */
/** A tap throws soft and short; held, the throw winds up to the hard long one over CHARGE seconds. m/s and rad. */
const THROW_SOFT = 13, THROW_HARD = 27, UP_SOFT = 0.14, UP_HARD = 0.3, CHARGE = 0.7;
/** A ball in the hand against one in the air (whose size is there to be seen, and to hit with). */
const HELD = 0.6;
/** Dots in the aim arc shown while winding up, and seconds of flight they cover. */
const ARC = 40, ARC_TIME = 3.5;
/** How far the aim goes up and down, rad. */
const PITCH_DOWN = -0.25, PITCH_UP = 0.6;
/** Seconds between two balls from the flat screen. */
const RELOAD = 0.45;
/** How far a throw is helped onto somebody: flat screen and headset, rad. */
const CONE_FLAT = 0.3, CONE_HAND = 0.12;
/** With a crosshair the help is only a nudge, rad; and how far the crosshair looks for a body, metres. */
const CONE_AIMED = 0.07, LOOK_REACH = 70;
/** Seconds a hit is remembered: a second one within it knocks you down. */
const STING = 6;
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
  /** The ball friend `slot` has in the hand: how big it is, 0 none .. 1, and where (into `out`, world space). */
  friendBall(slot: number, out: THREE.Vector3): number;
  /** Friend `slot` has thrown a ball; and one that flew at (vx, vz) has struck them. */
  friendThrew(slot: number): void;
  friendStruck(slot: number, vx: number, vz: number): void;
  /** Snow thrown up where a ball ends, render space. */
  splash(at: THREE.Vector3, size: number): void;
  isDown(code: string): boolean;
  /** Feedback: 'throw' as a ball leaves, 'hit' as one of yours lands on a friend, 'splash' in the snow, 'step' a boot coming down; render space. */
  feel(kind: 'throw' | 'hit' | 'splash' | 'step', at: THREE.Vector3, strength: number): void;
  /** One of your balls hit friend `slot` (or a snowman: slot < 0): on the head, the second hit (down), or a first hit. */
  scored(slot: number, how: 'head' | 'down' | 'hit'): void;
  /** A friend's ball hit you once: one more and you go down. */
  stung(): void;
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
  /** Where the hips face, level, and the feet, nose side of a rider standing on the board first (the headset's body stands on them). Render space. */
  readonly hips = new THREE.Vector3(0, 0, -1);
  readonly soles = [new THREE.Vector3(), new THREE.Vector3()];
  /** Hit by a friend's ball: velocity it carried. Set by the game. */
  onHit: ((vx: number, vy: number, vz: number, head: boolean) => void) | null = null;
  /** Practice targets while walking. */
  readonly snowmen: Snowmen;
  /** The crosshair's look, world space (set by the game each frame on a flat screen; NaN = none). */
  private readonly ray = new Float64Array([NaN, 0, 0, 0, 0, 0]);
  private readonly aimPt = new Float64Array(3);
  /** Hits taken and when the last one was (clock), and per friend the hits you gave them. */
  private stings = 0;
  private stungAt = -99;
  private clock = 0;
  private readonly gave = new Uint8Array(ROOM_SIZE);
  private readonly gaveAt = new Float32Array(ROOM_SIZE);
  /** Balls thrown and friends hit since the page opened. */
  thrown = 0;
  hits = 0;

  private readonly parked = new THREE.Vector3();
  private readonly parkedQ = new THREE.Quaternion();
  private bodyHome: THREE.Object3D | null = null;
  private bodyPart: THREE.Object3D | null = null;
  private reload = 0;
  private throwWas = true;
  /** Wind-up of the throw being held, 0..1; -1 = not holding one. */
  charge = -1;
  private mouseHeld = false;
  /** The aim arc's dots. */
  readonly arc: THREE.InstancedMesh;
  /** Where the aimed ball comes down. */
  readonly ring: THREE.Mesh;
  private toggleWas = true;
  private toggleKey = false;
  private readonly ballQ = new THREE.Quaternion();
  private readonly ballR = new THREE.Vector3();
  private readonly spin = new THREE.Vector3();
  private throwKey = false;
  private readonly hands = [new HandThrow(), new HandThrow()];
  private readonly reach = new BindingReach();
  /** The body: where its feet stand and what its arms do, and the pose that makes (RiderModel draws it, the first-person view too). */
  readonly motion = new FootMotion();
  readonly pose = new WalkBody(BODY);
  /** Seconds until the ball of a throw leaves the hand (< 0: none on its way), and how hard it goes. */
  private fuse = -1;
  private power = 0;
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
  private readonly ended = (owner: number, who: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, head: boolean): void => {
    this.host.splash(this.at.set(x - this.origin.x, y - this.origin.y, z - this.origin.z), who === MISS ? 1.6 : head ? 4.5 : 3);
    this.host.feel(who === MISS ? 'splash' : 'hit', this.at, owner === ME ? (head ? 1.4 : 1) : 0.4);
    if (who <= SNOWMAN && who > SNOWMAN - SNOWMEN) {
      const how = this.snowmen.struck(SNOWMAN - who, vx, vz, head);
      if (owner === ME) { this.hits++; this.host.scored(who, how); }
      return;
    }
    if (who >= 0) this.host.friendStruck(who, vx, vz);
    // The thrower's game decides: a ball of mine on a friend tells them, and calls it as their game will take it.
    if (owner !== ME || who < 0) return;
    if (this.clock - this.gaveAt[who]! > STING) this.gave[who] = 0;
    this.gaveAt[who] = this.clock;
    const down = head || ++this.gave[who]! >= 2;
    if (down) this.gave[who] = 0;
    this.host.scored(who, head ? 'head' : down ? 'down' : 'hit');
    const f = this.host.room.friends[who];
    if (!f) return;
    this.hits++;
    const h = this.hitView;
    h.setUint8(0, HIT_KIND);
    h.setUint8(1, head ? 1 : 0);
    h.setInt16(2, clampV(vx)); h.setInt16(4, clampV(vy)); h.setInt16(6, clampV(vz));
    f.wire.send(this.hitBytes, true);
  };

  constructor(private readonly host: FootHost) {
    this.mesh = new THREE.InstancedMesh(snowballGeometry(0.09), snowballMaterial(), BALLS + 1 + ROOM_SIZE);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.count = 0;
    this.mesh.visible = false; // (an empty instanced mesh is still drawn: three.js has no instances to cull it by)
    host.room.onData = (f, d) => this.hear(f, d);
    this.snowmen = new Snowmen(this.heightAt, (x, z) => !!host.world.obstacleAt(x, z, 0.6, this.heightAt(x, z) + 0.9));
    this.arc = new THREE.InstancedMesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0x5fd8ff, transparent: true, opacity: 0.85, depthWrite: false }), ARC);
    this.arc.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.arc.frustumCulled = false;
    this.arc.count = 0;
    this.arc.visible = false;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 24), new THREE.MeshBasicMaterial({ color: 0x5fd8ff, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    this.ring.matrixAutoUpdate = false;
    this.ring.visible = false;
    this.arc.add(this.ring);
    addEventListener('mouseup', () => { this.mouseHeld = false; });
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.code === 'KeyU') this.toggleKey = true;
    });
  }

  get active(): boolean { return this.walker.active; }

  /** A click on the snow while walking throws (the game passes it on). */
  click(): void { if (this.active) { this.throwKey = true; this.mouseHeld = true; } }

  /**
   * Off the board where it lies: the body is moved from the board (`board`, which holds `part`) to
   * the walker. `yaw` = where the rider looks.
   */
  unstrap(board: THREE.Object3D, part: THREE.Object3D, pos: THREE.Vector3, yaw: number): void {
    if (this.active) return;
    this.parked.copy(pos);
    this.parkedQ.copy(board.quaternion);
    // (a step off it, unless something stands there)
    const x = pos.x - Math.sin(yaw) * 0.6, z = pos.z - Math.cos(yaw) * 0.6, free = !this.host.world.obstacleAt(x, z, 0.4, pos.y + 0.9);
    this.walker.begin(free ? x : pos.x, free ? z : pos.z, yaw, this.host.world, pos.y);
    this.bodyHome = board;
    this.bodyPart = part;
    this.body.add(part);
    this.reload = RELOAD;
    this.fuse = -1;
    this.motion.place(this.walker);
    this.pose.reset();
    for (const h of this.hands) h.reset();
    this.snowmen.begin(this.walker.x, this.walker.z, this.walker.fx, this.walker.fz);
  }

  /** Staggering for a moment after a hit: the legs only half answer. */
  private get daze(): number { return this.clock - this.stungAt < 0.8 && this.stings > 0 ? 0.35 : 1; }

  /** Back on the board (strapped in, restarted, fallen, jumped to a friend): the body goes home. */
  end(): void {
    this.charge = this.fuse = -1;
    this.camAt.x = NaN;
    if (!this.active) return;
    this.walker.active = false;
    this.snowmen.end();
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
    let fire = d.isDown('Space') || d.isDown('KeyF') || this.throwKey || this.mouseHeld;
    let run = d.isDown('ShiftLeft') || d.isDown('ShiftRight');
    this.throwKey = false;
    const pad = findPad();
    if (pad) {
      const lx = pad.axes[0] ?? 0, ly = pad.axes[1] ?? 0, rx = pad.axes[2] ?? 0;
      const push = Math.hypot(lx, ly);
      if (push > 0.2) { fwd = -ly; strafe = lx; }
      if (push > 0.95 || (pad.buttons[PAD.LB]?.pressed ?? false)) run = true;
      if (Math.abs(rx) > 0.2) turn = -rx * Math.min(1, Math.abs(rx) * 1.3);
      const ry = pad.axes[3] ?? 0;
      if (Math.abs(ry) > 0.2) this.tilt(-ry * 1.2 * dt);
      const b = pad.buttons;
      fire ||= (b[PAD.A]?.pressed ?? false) || (b[PAD.X]?.pressed ?? false) || (b[PAD.RT]?.value ?? 0) > 0.5 || (b[PAD.RB]?.pressed ?? false);
    }
    yaw = wrapAngle(yaw + turn * 2.4 * dt);
    const daze = this.daze;
    this.walker.step(dt, fwd * daze, strafe * daze, yaw, d.world, run && daze === 1);
    this.reload = Math.max(0, this.reload - dt);
    // Press to wind up (a ball has to be in the hand), let go to throw: a tap is a quick lob, held it goes hard and far.
    if (fire && !this.throwWas && this.reload <= 0) this.charge = 0;
    if (this.charge >= 0) {
      if (fire) this.charge = Math.min(1, this.charge + dt / CHARGE);
      else { this.throwFlat(this.charge); this.charge = -1; }
    }
    this.throwWas = fire;
    // The arm comes through first; the ball goes as it leaves the hand.
    if (this.fuse >= 0 && (this.fuse -= dt) <= 0) {
      this.fuse = -1;
      this.aim(this.power);
      this.launch(this.at.x, this.at.y, this.at.z);
    }
    return yaw;
  }

  /** The walker in the headset (thumbstick click or pushed right out: sprint): the thumbstick walks where the head looks, the arms throw. `dolly` = the room in the world. */
  walkHeadset(dt: number, body: TrackedBody, headYaw: number, stickX: number, stickY: number, dolly: THREE.Object3D): void {
    const daze = this.daze;
    this.walker.step(dt, Math.abs(stickY) > 0.2 ? -stickY * daze : 0, Math.abs(stickX) > 0.2 ? stickX * daze : 0, headYaw, this.host.world, Math.hypot(stickX, stickY) > 0.95);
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

  /** Aim higher (+) or lower, rad. */
  tilt(by: number): void {
    this.pitch = Math.max(PITCH_DOWN, Math.min(PITCH_UP, this.pitch + by));
  }

  /** The flat-screen throw at wind-up `k` (0..1): its start in `at` (world) and its velocity in `v`, helped onto a friend. */
  private aim(k: number): void {
    const w = this.walker, speed = THROW_SOFT + (THROW_HARD - THROW_SOFT) * k, up = UP_SOFT + (UP_HARD - UP_SOFT) * k + this.pitch, c = Math.cos(up);
    this.v[0] = w.fx * speed * c; this.v[1] = speed * Math.sin(up); this.v[2] = w.fz * speed * c;
    // Out of the hand, over the right shoulder.
    const side = releaseSide(k);
    this.at.set(w.x + w.fx * RELEASE[0] - w.fz * side, w.y + RELEASE[1], w.z + w.fz * RELEASE[0] + w.fx * side);
    this.fill();
    if (this.ray[0] !== this.ray[0]) { aimAt(this.v, this.at.x, this.at.y, this.at.z, this.targets, CONE_FLAT); return; }
    // A crosshair: the ball goes where it points, at least as hard as the wind-up says, harder if that won't reach.
    const r = this.ray, p = this.aimPt;
    const k2 = lookHits(r[0]!, r[1]!, r[2]!, r[3]!, r[4]!, r[5]!, this.targets, LOOK_REACH, p);
    if (k2 < 0 && !this.groundHit(p)) {
      if (aimAt(this.v, this.at.x, this.at.y, this.at.z, this.targets, CONE_AIMED)) return;
      p[0] = r[0]! + r[3]! * LOOK_REACH; p[1] = r[1]! + r[4]! * LOOK_REACH; p[2] = r[2]! + r[5]! * LOOK_REACH;
    }
    let tx = p[0]!, ty = p[1]!, tz = p[2]!, fly = speed, angle = NaN;
    for (let n = 0; n < 3; n++) {
      const d = Math.hypot(tx - this.at.x, tz - this.at.z), rise = ty - this.at.y;
      fly = Math.min(THROW_HARD + 6, Math.max(speed, speedFor(d, rise) * 1.04));
      angle = arcTo(fly, d, rise);
      if (angle !== angle) { angle = Math.PI / 4; break; }
      if (k2 < 0) break;
      // A body on the move: aim where it will be when the ball gets there.
      const t = d / (fly * Math.cos(angle));
      tx = p[0]! + this.targets.vx[k2]! * t; ty = p[1]! + this.targets.vy[k2]! * t; tz = p[2]! + this.targets.vz[k2]! * t;
    }
    const lx = tx - this.at.x, lz = tz - this.at.z, l = Math.hypot(lx, lz) || 1, c2 = Math.cos(angle);
    this.v[0] = (lx / l) * fly * c2; this.v[1] = fly * Math.sin(angle); this.v[2] = (lz / l) * fly * c2;
  }

  /** The crosshair's look on the snow, within LOOK_REACH: the point in `p`, false when it meets none. */
  private groundHit(p: Float64Array): boolean {
    const r = this.ray;
    for (let d = 1; d <= LOOK_REACH; d += 1) {
      const x = r[0]! + r[3]! * d, y = r[1]! + r[4]! * d, z = r[2]! + r[5]! * d;
      if (y <= this.heightAt(x, z)) { p[0] = x; p[1] = y; p[2] = z; return true; }
    }
    return false;
  }

  /** The crosshair: the camera's place and the way it looks, world space; or none (headset). */
  setLook(cam: THREE.Vector3 | null, dir: THREE.Vector3 | null, origin: THREE.Vector3): void {
    if (!cam || !dir) { this.ray[0] = NaN; return; }
    this.ray[0] = cam.x + origin.x; this.ray[1] = cam.y + origin.y; this.ray[2] = cam.z + origin.z;
    this.ray[3] = dir.x; this.ray[4] = dir.y; this.ray[5] = dir.z;
  }

  private throwFlat(k: number): void {
    this.reload = RELOAD;
    this.power = k;
    this.fuse = this.motion.launchIn;
    this.motion.release(k);
  }

  private launch(x: number, y: number, z: number): void {
    const v = this.v;
    this.host.feel('throw', this.tmp.set(x - this.origin.x, y - this.origin.y, z - this.origin.z), Math.min(1, Math.hypot(v[0]!, v[1]!, v[2]!) / THROW_HARD));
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
      this.host.friendThrew(f.slot);
    } else if (kind === HIT_KIND && d.byteLength === HIT_BYTES) {
      // A headshot knocks you straight down; otherwise the second hit within a few seconds does.
      const head = d.getUint8(1) === 1;
      if (this.clock - this.stungAt > STING) this.stings = 0;
      this.stungAt = this.clock;
      this.motion.struck(d.getInt16(2), d.getInt16(6), this.walker);
      if (!head && ++this.stings < 2) { this.host.stung(); return; }
      this.stings = 0;
      this.onHit?.(d.getInt16(2) / V, d.getInt16(4) / V, d.getInt16(6) / V, head);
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
    if (this.active) this.snowmen.fill(t);
  }

  /** Once a frame: fly the balls and draw them, the one in the hand too (`inHand`: not in a headset, whose hands are the player's own). `origin` = the floating origin; `seenAt`: where the walker's own eyes see the ball in the hand, if not where the body has it. */
  frame(dt: number, origin: THREE.Vector3, inHand = true, seenAt: THREE.Vector3 | null = null): void {
    this.origin = origin;
    this.clock += dt;
    if (this.active) this.snowmen.frame(dt, origin, this.walker.x, this.walker.z, this.walker.fx, this.walker.fz);
    this.fill();
    this.balls.step(dt, this.heightAt, this.targets, this.ended);
    const b = this.balls;
    let n = 0;
    for (let i = 0; i < BALLS; i++) {
      if (!b.live[i]) continue;
      // It leaves the hand as big as the hand held it, and grows on its way: at 40 m a real snowball is not to be seen.
      const r = b.owner[i] !== ME || (this.active && inHand) ? HELD + (1 - HELD) * Math.min(1, b.age[i]! / 0.35) : 1;
      // (turning on itself, each its own way)
      const turn = b.age[i]! * (11 + (i % 5));
      this.m.compose(this.at.set(b.x[i]! - origin.x, b.y[i]! - origin.y, b.z[i]! - origin.z), this.ballQ.setFromAxisAngle(this.spin.set(Math.sin(i * 2.4), 0.35, Math.cos(i * 2.4)).normalize(), turn), this.ballR.setScalar(r));
      this.mesh.setMatrixAt(n++, this.m);
    }
    if (this.active && inHand && this.pose.ballSize > 0.01) {
      const r = HELD * this.pose.ballSize;
      this.at.copy(this.pose.ball).applyQuaternion(this.body.quaternion).add(this.body.position);
      if (seenAt) this.at.copy(seenAt);
      this.m.compose(this.at, this.body.quaternion, this.ballR.setScalar(r));
      this.mesh.setMatrixAt(n++, this.m);
    }
    for (let k = 0; k < this.host.friendAt.length; k++) {
      const r = HELD * this.host.friendBall(k, this.at);
      if (r < 0.01) continue;
      this.m.makeScale(r, r, r).setPosition(this.at.sub(origin));
      this.mesh.setMatrixAt(n++, this.m);
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (n > 0) this.mesh.instanceMatrix.needsUpdate = true;
    // Winding up: where the ball will go, as a line of dots (stops at the snow).
    let dots = 0;
    this.ring.visible = false;
    if (this.active && this.charge >= 0) {
      this.aim(this.charge);
      const v = this.v;
      for (let i = 1; i <= ARC; i++) {
        const t = (i / ARC) * ARC_TIME;
        const x = this.at.x + v[0]! * t, y = this.at.y + v[1]! * t - 4.905 * t * t, z = this.at.z + v[2]! * t;
        const g = this.heightAt(x, z);
        if (y < g) {
          // Where it comes down: a ring flat on the snow.
          this.m.makeRotationX(-Math.PI / 2).setPosition(x - origin.x, g - origin.y + 0.04, z - origin.z);
          this.ring.matrix.copy(this.m);
          this.ring.visible = true;
          break;
        }
        // Dots shrink a little with distance from the hand, so the near ones don't hide the target.
        const r = 1 - 0.5 * (i / ARC);
        this.m.makeScale(r, r, r).setPosition(x - origin.x, y - origin.y, z - origin.z);
        this.arc.setMatrixAt(dots++, this.m);
      }
    }
    this.arc.count = dots;
    this.arc.visible = dots > 0;
    if (dots > 0) this.arc.instanceMatrix.needsUpdate = true;
    // Boots in the snow: a print for every step, and a crunch.
    const step = this.motion;
    if (this.active && step.footfall !== 0) {
      this.tmp.set(step.fallX - origin.x, this.heightAt(step.fallX, step.fallZ) - origin.y, step.fallZ - origin.z);
      this.host.feel('step', this.tmp, step.fallHard);
      step.footfall = 0;
    }
  }

  /** Render space: where the walker stands, and (flat screen only) where they look; the board's nose for the rig. */
  place(renderPos: THREE.Vector3, travel: THREE.Vector3 | null, origin: THREE.Vector3): void {
    const w = this.walker;
    renderPos.set(w.x - origin.x, w.y - origin.y, w.z - origin.z);
    travel?.set(w.fx, 0, w.fz);
    this.nose.set(w.fz, 0, -w.fx);
    // The body stands sideways on a board: its toes face where the walker looks.
    this.body.position.copy(renderPos);
    this.body.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-w.fz, w.fx));
  }

  /** Aim above level, rad (mouse up and down, right stick up and down). */
  pitch = 0;
  private readonly feet: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
  private readonly under = { height: 0, nx: 0, ny: 1, nz: 0, sink: 0 };
  /** The snow under a boot, and how deep one goes into it (loose snow: at most to the knees). */
  readonly snow: FootGround = {
    sample: (x: number, z: number) => {
      this.feet.probeY = this.walker.y + 1; // (on a roof or a deck: that, not the snow below it)
      const s = this.host.ground.sample(x, z, this.feet), u = this.under;
      u.height = s.height; u.nx = s.normal.x; u.ny = s.normal.y; u.nz = s.normal.z;
      u.sink = 0.38 * (s.surface === 'powder' ? Math.min(1, s.depth ?? 1) : s.surface === 'crud' ? 0.4 : 0);
      return u;
    },
  };
  /**
   * The body for this frame (once, after the walker has moved): every boot on the snow under it, sunk
   * into loose snow at most to the knees, the arms at their work.
   */
  gait(dt: number, leftLeads = true): WalkBody {
    const w = this.walker, m = this.motion;
    m.update(dt, w, this.charge, this.pitch, this.snow);
    const p = this.pose, q = this.body.quaternion;
    p.update(dt, m.pose);
    this.hips.set(1, 0, 0).applyQuaternion(p.pelvisQ).applyQuaternion(q).setY(0).normalize();
    for (let i = 0; i < 2; i++) {
      const at = this.soles[leftLeads ? i : 1 - i]!.copy(p.ankles[i]!).applyQuaternion(q).add(this.body.position);
      at.y -= 0.1;
    }
    return p;
  }

  private readonly camAt = new THREE.Vector3(NaN, 0, 0);
  private readonly look = new THREE.Vector3();
  /**
   * The camera on foot, from behind: over the right shoulder, a little above, looking where the walker
   * looks (so the throw goes where the picture points). `groundAt` keeps it out of the snow. Render space.
   */
  follow(camera: THREE.Camera, renderPos: THREE.Vector3, dt: number, groundAt: (x: number, z: number) => number): void {
    const w = this.walker, back = 3.6, side = 0.7;
    this.tmp.set(renderPos.x - w.fx * back - w.fz * side, 0, renderPos.z - w.fz * back + w.fx * side);
    this.tmp.y = Math.max(renderPos.y + 2.1, groundAt(this.tmp.x, this.tmp.z) + 0.8);
    if (this.camAt.x !== this.camAt.x || this.camAt.distanceToSquared(this.tmp) > 100) this.camAt.copy(this.tmp);
    else this.camAt.lerp(this.tmp, Math.min(1, dt * 10));
    camera.position.copy(this.camAt);
    camera.lookAt(this.look.set(renderPos.x + w.fx * 6, renderPos.y + 1.2 + Math.tan(this.pitch) * 6 * 0.6, renderPos.z + w.fz * 6));
  }

  /** The board lies where it was left. Call after everything else has posed it. */
  park(board: THREE.Object3D, origin: THREE.Vector3): void {
    board.position.copy(this.parked).sub(origin);
    board.quaternion.copy(this.parkedQ);
  }

  /** What the others see of you while walking: where you are and how fast you go, facing your way; edge = the throw being wound up (WINDING at the start .. 1). */
  fillMotion(m: Motion): void {
    const w = this.walker;
    m.x = w.x; m.y = w.y; m.z = w.z;
    this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yawOf(this.nose.x, this.nose.z));
    m.qx = this.q.x; m.qy = this.q.y; m.qz = this.q.z; m.qw = this.q.w;
    m.vx = w.vx; m.vy = 0; m.vz = w.vz;
    m.rush = 1;
    m.edge = this.charge < 0 ? 0 : WINDING + (1 - WINDING) * this.charge;
    m.crouch = 0;
    m.doing = Doing.Walking;
    m.grab = 0;
  }
}

function clampV(v: number): number {
  return Math.round(Math.max(-300, Math.min(300, v)) * V);
}
