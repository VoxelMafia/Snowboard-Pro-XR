import * as THREE from 'three';
import type { SnowPuffs } from '../living/SnowPuffs';
import { Doing, type Motion } from '../net/Motion';
import { wrapAngle } from '../vr/Stance';
import { CRUISE, Flight, FlightModel, JUMP_FAST, JUMP_MOST, LetGo, TWICE, TWICE_HAND, hands, type FlightWorld, type Target } from './Flight';
import { FlightHints, headsetHint } from './FlightHints';
import { FlightInput } from './FlightInput';
import { HeliModel, SKID } from './HeliModel';
import { HighView, type Tiles } from './HighView';
import { RotorSound } from './RotorSound';

/**
 * The flight as the game shows it: your helicopter with you standing on its right skid, board
 * strapped on, friends' helicopters with them on theirs, the machine that flies on once its rider
 * has jumped, the snow its rotor blows up, its sound, and the camera behind it.
 *
 * The rider on the skid is the game's own rider: while you fly, physics stands still and its board
 * is moved along with the skid, so the mountain, the friends and the headset follow as on the snow.
 */
export interface HeliHost {
  world: FlightWorld;
  scene: THREE.Scene;
  /** Snow in the air (world space), or null. */
  puffs: SnowPuffs | null;
  desktop: boolean;
  touch: boolean;
  /** The friends in the room by slot, as they are drawn, and whether slot k can be seen. */
  friends: readonly Motion[];
  here(slot: number): boolean;
  /** The start spot (0..7) of the friend in `slot`, or with -1 your own: what everybody in the room calls a rider by. */
  spot(slot: number): number;
  /** The fine snow near the rider, to be drawn lighter from the air where the budget is small. */
  tiles: Tiles;
  /** The helicopter to fly, where the menu has one (else it is built here), and that it is free again. */
  lend?(): HeliModel;
  giveBack?(): void;
  /** Where sound goes, or null before the page may play any. */
  audio(): { ctx: AudioContext; node: AudioNode } | null;
}

/** Whoever flies it stands on the right skid by the open door (the boards' basket is on the left). The helicopter's own frame. */
const PILOT = new THREE.Vector3(-SKID.x, SKID.y, SKID.z);
/** Friends who fly along: the other places on the skids, clear of the basket and of the pilot. */
const PLACES: readonly THREE.Vector3[] = [new THREE.Vector3(SKID.x, SKID.y, 1.32), new THREE.Vector3(-SKID.x, SKID.y, 1.32)];
const UP = new THREE.Vector3(0, 1, 0), LEFT = new THREE.Vector3(1, 0, 0), AHEAD = new THREE.Vector3(0, 0, 1);
/** Friends' helicopters drawn at once: the headset has less to spare. */
const FRIENDS = { desktop: 7, light: 2 } as const;

class Machine {
  /** Where the ground between its skids is, world space, how it stands and moves. */
  readonly at = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  readonly v = new THREE.Vector3();
  /** Somebody flew it last frame. */
  flown = false;
  /** With nobody aboard: on its way home by itself. */
  readonly pilot = new FlightModel();
  away = false;
  awayFor = 0;
  constructor(readonly model: HeliModel) {}
}

export class HeliRide {
  readonly flight: Flight;
  readonly input = new FlightInput();
  private readonly letGo = new LetGo();
  /** The friend whose helicopter you are on (slot), -1 = your own. */
  host = -1;
  /** Where the helicopter points (level), and its own up, for the rider on the skid. */
  readonly nose = new THREE.Vector3(0, 0, -1);
  readonly up = new THREE.Vector3(0, 1, 0);
  /** For the headset's panel: what to say now, or null. */
  note: { title: string; body: string } | null = null;
  /** The place you stand on: the pilot's, or as a guest one of the others. */
  private place: THREE.Vector3 = PILOT;
  private mine: Machine | null = null;
  /** By slot, made when first needed. */
  private readonly theirs: (Machine | null)[] = [];
  private readonly ring: THREE.Mesh;
  private readonly beam: THREE.Mesh;
  private readonly high: HighView | null;
  private readonly sound = new RotorSound();
  private readonly hints: FlightHints;
  private readonly auto = hands();
  private readonly guestAt = new THREE.Vector3();
  private readonly guestV = new THREE.Vector3();
  private readonly guestQ = new THREE.Quaternion();
  private puffIn = 0;
  private flownFor = 0;
  /** Jumped once: it need not be said at such length again. */
  private known = false;
  private loud = 0;
  private loudPower = 0;
  // The camera, world space, kept so that the ride's own camera can take over from it smoothly.
  private camYaw = NaN;
  private camBlend = 0;
  private readonly camAt = new THREE.Vector3();
  private readonly camQ = new THREE.Quaternion();
  private readonly want = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly tq = new THREE.Quaternion();
  private readonly tv = new THREE.Vector3();

  constructor(private readonly o: HeliHost) {
    this.flight = new Flight(o.world);
    this.hints = new FlightHints(o.touch);
    this.high = new HighView(o.tiles, o.desktop);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.85, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x5dff3b, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 500, 20, 1, true).translate(0, 250, 0), beamMaterial());
    this.beam.frustumCulled = false;
    this.ring.visible = this.beam.visible = false;
    this.beam.renderOrder = 5;
    o.scene.add(this.ring, this.beam);
  }

  get active(): boolean { return this.flight.active; }
  /** Guest aboard a friend's machine. */
  get guest(): boolean { return this.flight.phase === 'guest'; }
  /** Nothing to see yet: skipped ahead to a place whose snow is still being made. */
  get blind(): boolean { return this.flight.waiting; }

  /** Build your helicopter ahead of time (it takes a moment); returns it for its shaders to be made ready. */
  prepare(): THREE.Object3D { return this.machine().model.root; }
  private machine(): Machine { return (this.mine ??= new Machine(this.o.lend?.() ?? this.build(this.o.desktop))); }
  private build(fine: boolean): HeliModel {
    const m = new HeliModel(fine);
    m.root.visible = false;
    this.o.scene.add(m.root);
    return m;
  }
  /** Nobody needs yours any more: it goes back to whom it belongs. */
  giveBack(): void {
    const h = this.mine;
    if (!h || (this.active && this.host < 0)) return;
    h.away = h.model.root.visible = false;
    if (!this.o.giveBack) return;
    this.mine = null;
    this.o.giveBack();
  }

  /** Aboard your own, standing on the snow at world (x, y, z). `power`: how fast its rotor turns already. */
  board(x: number, y: number, z: number, yaw: number, power = 0, target: Target | null = null): void {
    this.host = -1;
    this.place = PILOT;
    this.flight.board(x, y, z, yaw, power, target);
    this.machine().away = false;
    this.begin();
  }

  /** Onto the skid of the friend in `slot`. False if they don't fly or there is no place left. */
  boardFriend(slot: number): boolean {
    const them = this.o.friends;
    // (a guest: onto the same machine)
    if (them[slot]!.doing === Doing.Aboard) slot = them.findIndex((o, k) => this.o.here(k) && o.doing === Doing.Flying && this.o.spot(k) === them[slot]!.grab >> 1);
    const f = them[slot];
    if (!f || f.doing !== Doing.Flying) return false;
    this.machineOf(f, this.guestAt, this.guestQ);
    for (const p of PLACES) {
      this.tv.copy(p).applyQuaternion(this.guestQ).add(this.guestAt);
      if (them.some((o, k) => k !== slot && this.o.here(k) && Math.hypot(o.x - this.tv.x, o.y - this.tv.y, o.z - this.tv.z) < 1)) continue;
      this.host = slot;
      this.place = p;
      this.flight.guest();
      this.begin();
      return true;
    }
    return false;
  }

  /** How the friends are told whose helicopter you are on, and where (Motion.grab, 4 bits). */
  get berth(): number { return (Math.max(0, this.o.spot(this.host)) & 7) * 2 + Math.max(0, PLACES.indexOf(this.place)); }

  /**
   * Guests are where their machine is drawn, not where they were when they sent it: their own picture
   * of it is a moment old already. `board`: your own, render space. Before the friends are drawn.
   */
  settle(board: THREE.Vector3, origin: THREE.Vector3): void {
    const them = this.o.friends;
    for (let k = 0; k < them.length; k++) {
      const f = them[k]!;
      if (f.doing !== Doing.Aboard || !this.o.here(k)) continue;
      const spot = f.grab >> 1, place = PLACES[f.grab & 1]!;
      if (this.active && this.host < 0 && this.o.spot(-1) === spot) {
        this.pose(this.flight.model, this.seatQ);
        this.tv.copy(place).sub(PILOT).applyQuaternion(this.seatQ).add(board).add(origin);
      } else {
        let h = -1;
        for (let i = 0; i < them.length; i++) if (i !== k && this.o.here(i) && them[i]!.doing === Doing.Flying && this.o.spot(i) === spot) h = i;
        if (h < 0) continue;
        this.machineOf(them[h]!, this.tv2, this.seatQ);
        this.tv.copy(place).applyQuaternion(this.seatQ).add(this.tv2);
      }
      f.x = this.tv.x; f.y = this.tv.y; f.z = this.tv.z;
      this.seatQ.multiply(this.tq.set(0, 1, 0, 0));
      f.qx = this.seatQ.x; f.qy = this.seatQ.y; f.qz = this.seatQ.z; f.qw = this.seatQ.w;
    }
  }
  private readonly seatQ = new THREE.Quaternion();
  private readonly tv2 = new THREE.Vector3();

  private begin(): void {
    this.input.reset();
    this.letGo.reset();
    this.camYaw = NaN;
    this.camBlend = 0;
    this.flownFor = 0;
  }

  /** Off without a jump (a new run was asked for). */
  end(): void {
    if (!this.active) return;
    if (this.host < 0) this.leave(this.machine(), this.flight.model);
    this.flight.end();
    this.hints.show('');
  }

  /** Fixed step: fly on, and put the board on the skid. Returns true on the step the rider jumps. */
  step(dt: number, position: THREE.Vector3, velocity: THREE.Vector3): boolean {
    const f = this.flight, m = f.model, jump = this.input.jump, skip = this.input.skip;
    this.input.jump = this.input.skip = false;
    const within = this.input.device === 'barehands' ? TWICE_HAND : TWICE;
    if (f.phase === 'guest') return this.stepGuest(dt, jump, within, position, velocity);
    if (skip && f.phase !== 'drop') f.skip();
    if (f.waiting) this.letGo.reset();
    f.step(dt, this.input.st, jump, !f.waiting && this.letGo.step(dt, jump, within, this.o.world, m.x, m.y, m.z, m.vx, m.vy, m.vz));
    // The board stands on the level skid; how the machine leans is only drawn (see frame).
    position.copy(this.place).applyQuaternion(this.tq.setFromAxisAngle(UP, m.yaw + Math.PI));
    position.x += m.x; position.y += m.y; position.z += m.z;
    velocity.set(m.vx, m.vy, m.vz);
    this.nose.set(-Math.sin(m.yaw), 0, -Math.cos(m.yaw));
    if (f.jumped) { this.leave(this.machine(), m); this.jumpedOff(); }
    return f.jumped;
  }

  private jumpedOff(): void {
    this.known = true;
    this.camBlend = Number.isNaN(this.camYaw) ? 0 : 1;
    this.hints.show('');
  }

  private stepGuest(dt: number, jump: boolean, within: number, position: THREE.Vector3, velocity: THREE.Vector3): boolean {
    const f = this.o.friends[this.host]!;
    if (this.o.here(this.host) && f.doing === Doing.Flying) {
      this.machineOf(f, this.guestAt, this.guestQ);
      this.guestV.set(f.vx, f.vy, f.vz);
      position.copy(this.place).applyQuaternion(this.guestQ).add(this.guestAt);
      velocity.copy(this.guestV);
      this.nose.set(0, 0, 1).applyQuaternion(this.guestQ).setY(0).normalize();
      const off = this.letGo.step(dt, jump, within, this.o.world, position.x, position.y, position.z, f.vx, f.vy, f.vz);
      if (!off && (!jump || !this.guestLow() || Math.hypot(f.vx, f.vz) > JUMP_FAST || !this.o.world.ready(position.x, position.z))) return false;
      this.flight.end();
      this.jumpedOff();
      return true;
    }
    // Whoever flew it has jumped (or gone): the machine is yours.
    const their = this.theirs[this.host];
    if (their) their.away = their.flown = false;
    this.host = -1;
    this.place = PILOT;
    this.machine().away = false;
    this.flight.takeOver(this.guestAt.x, this.guestAt.y, this.guestAt.z, Math.atan2(-this.nose.x, -this.nose.z), this.guestV.x, this.guestV.z);
    this.input.reset();
    return false;
  }

  private guestLow(): boolean {
    const g = this.o.world.height(this.guestAt.x, this.guestAt.z);
    return this.guestAt.y - g < JUMP_MOST;
  }

  /** A friend's machine from where they stand on its skid. */
  private machineOf(f: Motion, at: THREE.Vector3, q: THREE.Quaternion): void {
    // (their board's nose is -z, the helicopter's +z)
    q.set(f.qx, f.qy, f.qz, f.qw).multiply(this.tq.set(0, 1, 0, 0));
    at.copy(PILOT).applyQuaternion(q).negate();
    at.x += f.x; at.y += f.y; at.z += f.z;
  }

  private pose(m: FlightModel, q: THREE.Quaternion): void {
    q.setFromAxisAngle(UP, m.yaw + Math.PI)
      .multiply(this.tq.setFromAxisAngle(LEFT, m.dip))
      .multiply(this.tq.setFromAxisAngle(AHEAD, m.bank));
  }

  /** The rider is off: up and away it goes, by itself. */
  private leave(h: Machine, from: FlightModel): void {
    const a = h.pilot;
    a.place(from.x, from.y, from.z, from.yaw);
    a.vx = from.vx; a.vy = from.vy; a.vz = from.vz; a.dip = from.dip; a.bank = from.bank;
    a.clear = from.clear;
    a.hold = Math.max(from.clear, 6);
    h.away = true;
    h.awayFor = 0;
  }

  /** The same for a friend's, of which only its picture is known. */
  private leaveSeen(h: Machine): void {
    const a = h.pilot;
    this.tv.set(0, 0, 1).applyQuaternion(h.q);
    a.place(h.at.x, h.at.y, h.at.z, Math.atan2(-this.tv.x, -this.tv.z));
    a.vx = h.v.x; a.vy = h.v.y; a.vz = h.v.z;
    const g = this.o.world.height(h.at.x, h.at.z);
    a.clear = g === g ? h.at.y - g : 10;
    a.hold = Math.max(6, a.clear);
    h.away = true;
    h.awayFor = 0;
  }

  /** Rider's attitude on the skid, before the board is drawn. */
  lean(): THREE.Vector3 {
    if (this.guest) return this.up.copy(UP).applyQuaternion(this.guestQ);
    this.pose(this.flight.model, this.machine().q);
    return this.up.copy(UP).applyQuaternion(this.machine().q);
  }

  /**
   * Once a drawn frame, after the rider has been placed: `board` is where the board is drawn, render
   * space (on the skid, while you fly). Draws every machine and its snow, and says what to press.
   */
  frame(dt: number, board: THREE.Vector3, origin: THREE.Vector3, eye: THREE.Vector3, night: number, headset: boolean): void {
    this.loud = 0;
    this.puffIn -= dt;
    this.high?.update(this.active, this.guest ? 30 : this.flight.model.clear, eye);
    const me = this.mine;
    if (me) {
      if (this.active && this.host < 0) {
        this.pose(this.flight.model, me.q);
        this.hang(me, board);
        me.at.copy(me.model.root.position).add(origin);
        me.model.power = this.flight.power;
        me.model.doorRight = 1;
        me.model.door = Math.max(0, me.model.door - dt * 0.7);
        this.draw(me, dt, night, eye);
        if (this.blind) me.model.root.visible = false;
      } else this.home(me, dt, night, origin, eye);
    }
    let drawn = 0;
    for (let k = 0; k < this.o.friends.length; k++) {
      const f = this.o.friends[k]!, here = this.o.here(k), on = here && f.doing === Doing.Flying;
      let h = this.theirs[k] ?? null;
      if (on && !h && drawn < (this.o.desktop ? FRIENDS.desktop : FRIENDS.light)) h = this.theirs[k] = new Machine(this.build(this.o.desktop));
      if (!h) continue;
      if (on) {
        drawn++;
        this.machineOf(f, h.at, h.q);
        h.v.set(f.vx, f.vy, f.vz);
        h.away = false;
        h.model.power = h.model.doorRight = 1;
        // Aboard it: hung on your own board, so it does not tremble under you.
        if (this.guest && k === this.host) this.hang(h, board);
        else { h.model.root.position.copy(h.at).sub(origin); h.model.root.quaternion.copy(h.q); }
        this.draw(h, dt, night, eye);
      } else {
        if (h.flown && here) this.leaveSeen(h);
        this.home(h, dt, night, origin, eye);
      }
      h.flown = on;
    }
    this.sound.update(this.loud, this.loudPower, this.o.audio());
    this.marks(origin, dt);
    this.say(dt, headset);
  }

  /** Hung on the board, not the other way round: nothing may slip under the feet, least of all in the headset. */
  private hang(h: Machine, board: THREE.Vector3): void {
    h.model.root.position.copy(this.place).applyQuaternion(h.q).negate().add(board);
    h.model.root.quaternion.copy(h.q);
  }

  /** On its way with nobody aboard: straight up first, clear of whoever has just jumped, then round and off until it is far away. */
  private home(h: Machine, dt: number, night: number, origin: THREE.Vector3, eye: THREE.Vector3): void {
    if (!h.away) { h.model.root.visible = false; return; }
    const a = h.pilot, s = this.auto, t = (h.awayFor += dt);
    s.lift = a.hold < 60 ? 1 : 0; s.move = t < 0.8 ? 0 : 1; s.slide = 0; s.turn = t > 1 && t < 3.4 ? 0.55 : 0;
    a.step(dt, s, this.o.world);
    h.at.set(a.x, a.y, a.z);
    this.pose(a, h.q);
    h.model.root.position.copy(h.at).sub(origin);
    h.model.root.quaternion.copy(h.q);
    h.model.power = 1;
    h.model.door = Math.max(0, h.model.door - dt * 0.7);
    h.model.doorRight = Math.max(0, h.model.doorRight - dt * 0.7);
    this.draw(h, dt, night, eye);
    if (h.model.root.position.distanceTo(eye) > CRUISE * 34) { if (h === this.mine) this.giveBack(); else h.away = false; }
  }

  private draw(h: Machine, dt: number, night: number, eye: THREE.Vector3): void {
    h.model.root.visible = true;
    h.model.setNight(night);
    const off = h.model.root.position.distanceTo(eye), near = 1 / (1 + (off / 26) ** 2);
    h.model.update(dt, off);
    if (near > this.loud) { this.loud = near; this.loudPower = h.model.power; }
    this.blow(h);
  }

  /** The rotor's wind on the snow: a ring of powder driven outward, thick when it is close over it. */
  private blow(h: Machine): void {
    const puffs = this.o.puffs;
    if (!puffs || h.model.power < 0.5 || this.puffIn > 0) return;
    const w = this.o.world, g = w.height(h.at.x, h.at.z), k = (1 - (h.at.y - g) / 15) * h.model.power;
    if (!(k > 0.05) || Math.random() > k + 0.25) return;
    this.puffIn = this.o.desktop ? 0.022 : 0.07;
    const a = Math.random() * Math.PI * 2, r = 3.5 + Math.random() * 3.5, v = 6 + 6 * k * Math.random();
    const x = h.at.x + Math.sin(a) * r, z = h.at.z + Math.cos(a) * r, y = w.height(x, z);
    if (y === y) puffs.puff(x, y + 0.3, z, Math.sin(a) * v, 0.6 + k, Math.cos(a) * v, 0.8 + 1.2 * k, 3.2, 0.9 + Math.random() * 0.8);
  }

  /** Where you would come down, on the snow; and the light over the place you are headed for. */
  private marks(origin: THREE.Vector3, dt: number): void {
    const f = this.flight, m = f.model, w = this.o.world, own = this.active && this.host < 0 && !f.waiting, t = f.target;
    this.beam.visible = own && !!t && f.toGo > 25;
    if (this.beam.visible) {
      const g = w.height(t!.x, t!.z);
      this.beam.position.set(t!.x - origin.x, (g === g ? g : m.y - m.clear) - 40 - origin.y, t!.z - origin.z);
      // (never thinner than can be seen from far off)
      this.beam.scale.x = this.beam.scale.z = 3 + f.toGo * 0.009;
    }
    this.ring.visible = own && (f.phase === 'fly' || f.phase === 'drop') && m.clear < 60;
    if (!this.ring.visible) return;
    const low = f.phase === 'drop', x = low ? f.spot.x : m.x, z = low ? f.spot.z : m.z, g = w.height(x, z), e = 1.5;
    this.tv.set(w.height(x - e, z) - w.height(x + e, z), 2 * e, w.height(x, z - e) - w.height(x, z + e));
    if (g !== g || !(this.tv.lengthSq() > 0)) { this.ring.visible = false; return; }
    this.ring.quaternion.slerp(this.tq.setFromUnitVectors(UP, this.tv.normalize()), Math.min(1, dt * 8));
    this.ring.position.set(x - origin.x, g + 0.25 - origin.y, z - origin.z);
  }

  private say(dt: number, headset: boolean): void {
    this.note = null;
    const f = this.flight;
    if (!this.active) return;
    if (f.phase !== 'start') this.flownFor += dt;
    if (headset) {
      this.hints.show('');
      if (this.flownFor < (this.known ? 4 : 10) && f.phase !== 'drop' && !this.guest) this.note = headsetHint(this.input.device);
      return;
    }
    const keys = this.hints.keys(this.input.device);
    let text = '';
    if (f.waiting) text = 'Flying ahead';
    else if (this.guest) text = this.guestLow() ? `${keys.jump} jump off` : this.flownFor < 7 ? `${keys.twice} jump off from any height` : '';
    else if (f.phase === 'drop') text = f.canJump ? `${keys.jump} jump now` : `Going down   ·   ${keys.twice} jump from here`;
    else if (this.flownFor < (this.known ? 5 : 11)) text = keys.fly;
    if (f.target && f.phase !== 'drop' && f.toGo > 25) {
      const far = f.toGo > 950 ? `${(f.toGo / 1000).toFixed(1)} km` : `${Math.round(f.toGo / 10) * 10} m`;
      text = `${f.target.name}   ${far}${text ? `\n${text}` : ''}`;
    }
    this.hints.show(text);
  }

  /** At the start: that there is a helicopter to take. */
  offer(on: boolean): void { if (!this.active) this.hints.show(on ? `${this.hints.keys(this.input.device).heli}   take the helicopter` : ''); }

  /** Screen: the camera behind the machine, a little to the right so that you see yourself on the skid. */
  follow(camera: THREE.PerspectiveCamera, dt: number, origin: THREE.Vector3, groundAt: (x: number, z: number) => number): void {
    const h = this.guest ? this.theirs[this.host] : this.mine;
    if (!h) return;
    const p = h.model.root.position, yaw = Math.atan2(-this.nose.x, -this.nose.z);
    const g = groundAt(p.x, p.z), high = Math.min(1, Math.max(0, ((g === g ? p.y - g : 40) - 4) / 26));
    const fresh = Number.isNaN(this.camYaw);
    this.camYaw = fresh ? yaw : wrapAngle(this.camYaw + wrapAngle(yaw - this.camYaw) * Math.min(1, dt * 2.6));
    const a = this.camYaw + (0.42 - 0.24 * high), back = 9.5 + 5 * high, up = 3 + 2.6 * high;
    this.want.set(p.x + Math.sin(a) * back, p.y + up, p.z + Math.cos(a) * back);
    const floor = groundAt(this.want.x, this.want.z), mid = groundAt((this.want.x + p.x) / 2, (this.want.z + p.z) / 2);
    if (floor === floor) this.want.y = Math.max(this.want.y, floor + 1.6);
    // (and over a bank between it and the machine)
    if (mid === mid) this.want.y = Math.max(this.want.y, Math.min(this.want.y + 9, 2 * (mid + 1) - p.y - 0.5));
    // Carried along with the machine, its rises and dips a beat behind.
    const y = this.want.y + origin.y;
    this.camAt.set(this.want.x + origin.x, fresh ? y : this.camAt.y + (y - this.camAt.y) * Math.min(1, dt * 6), this.want.z + origin.z);
    camera.position.copy(this.camAt).sub(origin);
    const ahead = 10 + 12 * high;
    camera.lookAt(this.look.set(p.x - Math.sin(this.camYaw) * ahead, p.y + 1.6 - 5 * high, p.z - Math.cos(this.camYaw) * ahead));
    this.camQ.copy(camera.quaternion);
    if (this.blind) this.camYaw = NaN; // (skipped ahead: it starts afresh there)
  }

  /** Just jumped: from the flight's camera over to the ride's own (which has set `camera`) in under a second. */
  handOver(camera: THREE.PerspectiveCamera, dt: number, origin: THREE.Vector3): void {
    if (this.camBlend <= 0) return;
    this.camBlend = Math.max(0, this.camBlend - dt / 0.9);
    const k = this.camBlend * this.camBlend * (3 - 2 * this.camBlend);
    camera.position.lerp(this.tv.copy(this.camAt).sub(origin), k);
    camera.quaternion.slerp(this.camQ, k);
  }
}

/** A soft pillar of light, gone toward its edges and its top. */
function beamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: `varying float vUp; varying vec3 vN; varying vec3 vV;
      void main() { vUp = position.y / 500.0; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vUp; varying vec3 vN; varying vec3 vV;
      void main() { float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.0); gl_FragColor = vec4(vec3(0.3, 1.0, 0.2) * edge * 0.42 * (1.0 - vUp), 1.0); }`,
  });
}
