import * as THREE from 'three';
import type { SnowPuffs } from '../living/SnowPuffs';
import { overBase, pushOut } from '../living/Vehicles';
import { Doing, type Motion } from '../net/Motion';
import type { DrivePose } from '../render/RiderModel';
import { wrapAngle } from '../vr/Stance';
import { LOCK, SledDrive, type SledHands } from './SledDrive';
import { sledLook, type SledFleet, type SledLook } from './SledFleet';
import { SledHints } from './SledHints';
import { SledInput } from './SledInput';
import { ME, type ParkedSled, type SledPark } from './SledPark';
import { bootsOf } from '../render/BoardModel';
import { FROM_RIDER, SEAT, TO_RIDER, gripOnSeat } from './SledSeat';
import { BODY, RACK, SKI_X, SPINDLE_Z } from './SledShape';
import type { SledTraffic } from './SledTraffic';
import type { MountainWorld } from './SledWorld';

export interface SledHost {
  world: MountainWorld;
  park: SledPark;
  fleet: SledFleet;
  traffic: SledTraffic | null;
  scene: THREE.Scene;
  /** Snow in the air (world space), or null. */
  puffs: SnowPuffs | null;
  desktop: boolean;
  touch: boolean;
  /** The friends in the room by slot, as they are drawn, and whether slot k can be seen. */
  friends: readonly Motion[];
  here(slot: number): boolean;
  /** A groove in the snow from (x0, z0) to (x1, z1), world space. */
  mark(x0: number, z0: number, x1: number, z1: number, halfWidth: number, depth: number, half: number): void;
  /** It ran into something, this hard (0..1). */
  bump(strength: number): void;
}

/** From how far one gets on, m, and how slowly it must go to get off, m/s. */
export const REACH = 5;
const SLOW = 1;
/** Asked to get off, nobody waits longer than this for it to stop, s. */
const PATIENCE = 6;
/** Bodies less hard than this into something are not worth a jolt, m/s. */
const JOLT = 3;
const HOP = 0.55;
const STOP: SledHands = { gas: 0, brake: 0.6, steer: 0, halt: true }, OFF: SledHands = { gas: 0, brake: 1, steer: 0, halt: true };

/** Puts a rider who is inside the snowmobile at `at` back outside; true on a hit. */
function meets(pos: THREE.Vector3, vel: THREE.Vector3, at: THREE.Vector3, q: THREE.Quaternion, yaw: number, vx: number, vz: number): boolean {
  const up = overBase(pos, at.x, at.y, at.z, q);
  return up > -0.5 && up < BODY.top && pushOut(pos, vel, at.x, at.z, yaw, BODY.hw, BODY.hd, vx, vz);
}

/** The one of a friend in the room. */
class Theirs {
  on = false;
  readonly at = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  readonly v = new THREE.Vector3();
  yaw = 0;
  readonly look: SledLook = sledLook();
}

/**
 * Snowmobiles as the game shows them: those that stand waiting on the mountain, the one you drive, the
 * friends' and the working ones, the snow they throw and what to press.
 *
 * As in the helicopter the rider on it is the game's own: while you drive, physics stands still and its
 * board, which everything else follows (body, camera, friends, headset), is moved along with the sled.
 * The board itself lies on the rack behind you.
 */
export class SledRide {
  readonly drive: SledDrive;
  readonly input = new SledInput();
  active = false;
  /** Where it points, level enough for the view to follow. */
  readonly nose = new THREE.Vector3(0, 0, -1);
  /** The rider's own frame, for the rig: the nose of their board (their left) and their up. */
  readonly left = new THREE.Vector3(1, 0, 0);
  readonly up = new THREE.Vector3(0, 1, 0);
  /** Where the two hands hold the bar, render space. */
  readonly grips: readonly [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  readonly pose: DrivePose = { steer: 0, lean: 0, push: 0 };
  /** For the headset's panel: what to say now, or null. */
  note: { title: string; body: string } | null = null;
  readonly look: SledLook = sledLook();
  /** Where it is drawn, render space. */
  readonly at = new THREE.Vector3();
  readonly q = new THREE.Quaternion();
  /** Nobody on it any more, still rolling to a stop. */
  private rolling = false;
  /** For how long that one has as good as stood, s. */
  private rolled = 0;
  private leaving = false;
  private leavingFor = 0;
  private readonly was = new THREE.Vector3();
  private readonly wasQ = new THREE.Quaternion();
  private wasSquash = 0;
  private readonly theirs: readonly Theirs[];
  private readonly hints: SledHints;
  private readonly rack = new THREE.Group();
  private readonly stowed: THREE.Object3D[] = [];
  private from: THREE.Object3D | null = null;
  private drivenFor = 0;
  private known = false;
  private puffIn = 0;
  private readonly snowAt = new THREE.Vector3();
  /** Its skis were off the snow: the next groove starts afresh. */
  private lifted = true;
  private joltIn = 0;
  private readonly skiWas = [new THREE.Vector3(), new THREE.Vector3()];
  // Getting on and off: from where the rider was drawn over to where they are now.
  private hop = 0;
  private readonly hopAt = new THREE.Vector3();
  private readonly hopQ = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly tq = new THREE.Quaternion();

  constructor(private readonly o: SledHost) {
    this.drive = new SledDrive(o.world);
    this.hints = new SledHints(o.touch);
    this.theirs = o.friends.map(() => new Theirs());
    this.rack.visible = false;
    o.scene.add(o.fleet.group, this.rack);
    if (o.traffic) o.scene.add(o.traffic.group);
  }

  /** The one that can be taken from (x, y, z), or null. */
  near(x: number, y: number, z: number): ParkedSled | null { return this.active ? null : this.o.park.nearest(x, y, z, REACH); }

  /** Has the one you drive no snow under it (a picture's shade)? */
  get high(): boolean { return this.drive.air; }

  /** On to `p`. `board`: the rider's board (it goes on the rack; their `body` on it does not), `drawn`: where they were drawn last, render space, and the floating origin. */
  take(p: ParkedSled, board: THREE.Object3D, body: THREE.Object3D, drawn: THREE.Vector3, origin: THREE.Vector3, blink: boolean): void {
    this.rest();
    this.hopFrom(drawn, board.quaternion, origin, blink);
    this.o.park.take(p);
    this.drive.place(p.at.x, p.at.y, p.at.z, p.yaw);
    this.look.tint = p.look.tint;
    this.look.roll = 0;
    this.active = true;
    this.leaving = false;
    this.drivenFor = 0;
    this.lifted = true;
    this.input.release();
    this.aim();
    this.keep();
    this.stow(board, body);
  }

  /** The hands ask to get off: it stops first. */
  askOff(): void { this.leaving = !this.leaving; }

  /** Off it, now: it rolls to a stop by itself. Where the rider stands then is `offAt`. */
  end(origin: THREE.Vector3 | null = null, blink = true): void {
    if (!this.active) return;
    if (this.from && origin) this.hopFrom(this.from.position, this.from.quaternion, origin, blink);
    this.active = false;
    this.rolling = true;
    this.known = true;
    this.hints.show('');
    if (this.from) {
      for (const part of this.stowed) this.from.add(part);
      for (const boot of bootsOf(this.from)) { boot.position.copy(boot.userData['rest'] as THREE.Vector3); boot.quaternion.copy(boot.userData['restQ'] as THREE.Quaternion); }
    }
    this.stowed.length = 0;
    this.from = null;
    this.rack.visible = false;
    if (Math.abs(this.drive.speed) < 0.4 && !this.drive.air) this.rest();
  }

  /** A new run: the one left rolling is forgotten. */
  forget(): void { this.rolling = false; }

  /** Beside it, on the lower side if that is free: into `out` (world). */
  offAt(out: THREE.Vector3): THREE.Vector3 {
    const d = this.drive, p = d.position, w = this.o.world;
    this.v.set(1, 0, 0).applyQuaternion(d.q).setY(0).normalize();
    const lx = this.v.x, lz = this.v.z, h = w.height(p.x + lx * 1.4, p.z + lz * 1.4, p.y), r = w.height(p.x - lx * 1.4, p.z - lz * 1.4, p.y), first = h > r ? -1 : 1;
    for (const [side, back] of [[first, 0], [-first, 0], [first, 1.2], [-first, 1.2], [0, 2.4]] as const) {
      out.set(p.x + lx * 1.4 * side - this.nose.x * back, p.y, p.z + lz * 1.4 * side - this.nose.z * back);
      const y = w.height(out.x, out.z, p.y);
      if (Math.abs(y - p.y) < 2 && !w.solid(out.x, out.z, 0.4, y + 0.6)) return out;
    }
    return out;
  }

  /** Nobody on it and standing: one of the parked from now on. */
  private rest(): void {
    if (!this.rolling) return;
    this.rolling = false;
    const d = this.drive;
    this.look.steer = d.steer; this.look.squash = 0; this.look.brake = 0;
    this.o.park.leave(ME, d.position, d.q, d.yaw, this.look);
  }

  /** Its deck, its edges and bindings go on the rack; the rider and their boots stay where their feet are. */
  private stow(board: THREE.Object3D, body: THREE.Object3D): void {
    const boots: readonly THREE.Object3D[] = bootsOf(board);
    this.from = board;
    for (const part of [...board.children]) if (part !== body && !boots.includes(part)) { this.stowed.push(part); this.rack.add(part); }
  }

  private keep(): void { this.was.copy(this.drive.position); this.wasQ.copy(this.drive.q); this.wasSquash = this.drive.squash; }
  private aim(): void { const y = this.drive.yaw, n = this.nose.set(-Math.sin(y), 0, -Math.cos(y)); n.addScaledVector(this.drive.up, -n.dot(this.drive.up)).normalize(); }

  /** Fixed step: drive on. The rider's place in the world follows. True once they get off. */
  step(dt: number, position: THREE.Vector3, velocity: THREE.Vector3): boolean {
    const d = this.drive;
    this.keep();
    d.step(dt, this.leaving ? OFF : this.input.hands);
    position.copy(d.position);
    velocity.copy(d.velocity);
    this.aim();
    this.joltIn -= dt;
    if (d.bumped > JOLT && this.joltIn <= 0) { this.joltIn = 0.4; this.o.bump(Math.min(1, d.bumped / 14)); }
    this.groove();
    this.leavingFor = this.leaving ? this.leavingFor + dt : 0;
    return this.leaving && !d.air && (Math.abs(d.speed) < SLOW || this.leavingFor > PATIENCE);
  }

  /** Fixed step while you ride your board: the one you have just left rolls out. */
  roll(dt: number): void {
    if (!this.rolling) return;
    const d = this.drive;
    this.keep();
    d.step(dt, STOP);
    this.rolled = Math.hypot(d.speed, d.slip) < 0.4 && !d.air ? this.rolled + dt : 0;
    if (this.rolled > 0.3) this.rest();
  }

  /** The two grooves of the skis, a stretch at a time. */
  private groove(): void {
    const d = this.drive, was = this.skiWas;
    if (d.air) { this.lifted = true; return; }
    for (let i = 0; i < 2; i++) {
      this.v.set(i ? -SKI_X : SKI_X, 0, SPINDLE_Z).applyQuaternion(d.q).add(d.position);
      const gone = Math.hypot(this.v.x - was[i]!.x, this.v.z - was[i]!.z);
      if (!this.lifted && gone < 0.8) continue;
      if (!this.lifted && gone < 3) this.o.mark(was[i]!.x, was[i]!.z, this.v.x, this.v.z, 0.07, 0.3 + 0.4 * d.loose, 0.06);
      was[i]!.copy(this.v);
    }
    this.lifted = false;
  }

  /** Put a rider at `pos` (world) who is inside one of them back outside; true on a hit. */
  pushRider(pos: THREE.Vector3, vel: THREE.Vector3): boolean {
    let hit = false;
    for (const p of this.o.park.all) if (p.here && meets(pos, vel, p.at, p.q, p.yaw, 0, 0)) hit = true;
    for (const t of this.theirs) if (t.on && meets(pos, vel, t.at, t.q, t.yaw, t.v.x, t.v.z)) hit = true;
    return hit;
  }

  // --- The camera behind it -------------------------------------------------------------------------
  private camYaw = NaN;
  private camY = NaN;
  private camBlend = 0;
  private readonly camFrom = new THREE.Vector3();
  private readonly camFromQ = new THREE.Quaternion();
  private readonly want = new THREE.Vector3();

  /** Behind and over the driver, round to where the nose goes a beat later, lower and further back at speed. `look`: how far the player looks aside. */
  follow(camera: THREE.PerspectiveCamera, dt: number, origin: THREE.Vector3, groundAt: (x: number, z: number) => number, aside: number): void {
    const d = this.drive, p = this.at, w = this.want, fresh = this.camYaw !== this.camYaw, quick = Math.min(1, Math.abs(d.speed) / 25);
    this.camYaw = fresh ? d.yaw : wrapAngle(this.camYaw + wrapAngle(d.yaw - this.camYaw) * Math.min(1, dt * (2.4 + 2 * quick)));
    const a = this.camYaw + aside * 0.6, back = 4.7 + 1.1 * quick, up = 2.35 - 0.2 * quick;
    w.set(p.x + Math.sin(a) * back, p.y + up - this.nose.y * back * 0.75, p.z + Math.cos(a) * back);
    for (let k = 0.5; k <= 1; k += 0.25) {
      const g = groundAt(p.x + (w.x - p.x) * k, p.z + (w.z - p.z) * k);
      // (over a bank between it and the driver too)
      if (g === g) w.y = Math.max(w.y, k === 1 ? g + 0.9 : p.y + 1.1 + (g + 0.45 - p.y - 1.1) / k);
    }
    const y = w.y + origin.y;
    this.camY = fresh ? y : this.camY + (y - this.camY) * Math.min(1, dt * 9);
    w.y = this.camY - origin.y;
    camera.position.copy(w);
    const fov = 62 + 8 * quick;
    if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix(); }
    camera.lookAt(this.v.set(p.x - Math.sin(a) * 6, p.y + 1.15 + this.nose.y * 5, p.z - Math.cos(a) * 6));
    this.handOver(camera, dt, origin);
  }

  /** From the camera as it stood when the rider got on or off over to the one that has just been set. */
  handOver(camera: THREE.PerspectiveCamera, dt: number, origin: THREE.Vector3): void {
    if (this.camBlend <= 0) return;
    this.camBlend = Math.max(0, this.camBlend - dt / 0.9);
    const k = this.camBlend * this.camBlend * (3 - 2 * this.camBlend);
    camera.position.lerp(this.v.copy(this.camFrom).sub(origin), k);
    camera.quaternion.slerp(this.camFromQ, k);
  }

  /** The view goes over from here. */
  cut(camera: THREE.Camera, origin: THREE.Vector3): void {
    camera.getWorldPosition(this.camFrom).add(origin);
    camera.getWorldQuaternion(this.camFromQ);
    this.camBlend = 1;
    this.camYaw = NaN;
  }

  // --- Drawing ------------------------------------------------------------------------------------

  /** Between the last two steps: where it is drawn, and the rider's frame on it into `rider` (render space). */
  seat(alpha: number, origin: THREE.Vector3, rider: THREE.Vector3): void {
    const d = this.drive, squash = this.wasSquash + (d.squash - this.wasSquash) * alpha;
    this.at.lerpVectors(this.was, d.position, alpha).sub(origin);
    this.q.slerpQuaternions(this.wasQ, d.q, alpha);
    this.look.squash = squash;
    rider.copy(SEAT).setY(SEAT.y - squash).applyQuaternion(this.q).add(this.at);
    this.tq.copy(this.q).multiply(TO_RIDER);
    this.left.set(0, 0, -1).applyQuaternion(this.tq);
    this.up.set(0, 1, 0).applyQuaternion(this.tq);
    this.pose.steer = d.steer / LOCK;
    this.pose.lean = d.lean + (d.air ? 0 : (d.steer / LOCK) * Math.min(1, Math.abs(d.speed) / 12) * 0.35);
    this.pose.push = this.leaving ? -1 : this.input.hands.gas - this.input.hands.brake;
    for (let i = 0; i < 2; i++) gripAt(d.steer, i, squash, this.grips[i]!).applyQuaternion(this.q).add(this.at);
  }

  private hopFrom(at: THREE.Vector3, q: THREE.Quaternion, origin: THREE.Vector3, blink: boolean): void {
    this.hopAt.copy(at).add(origin);
    this.hopQ.copy(q);
    this.hop = blink ? 0 : 1;
  }
  /** Getting on or off: the rider's drawn place, eased over from where they were. */
  hopping(dt: number, rider: THREE.Vector3, origin: THREE.Vector3): void {
    if (this.hop <= 0) return;
    this.hop = Math.max(0, this.hop - dt / HOP);
    if (this.hopAt.distanceTo(this.v.copy(rider).add(origin)) > 12) { this.hop = 0; return; }
    const k = this.hop * this.hop * (3 - 2 * this.hop);
    rider.lerp(this.v.copy(this.hopAt).sub(origin), k);
    rider.y += Math.sin(this.hop * Math.PI) * 0.35;
  }
  /** The same for the way they stand. */
  turning(q: THREE.Quaternion): void { if (this.hop > 0) q.slerp(this.hopQ, this.hop * this.hop * (3 - 2 * this.hop)); }

  /**
   * Once a drawn frame, after the rider and the friends have their places. `eye`, `look`: the camera, render
   * space. `offer`: one stands within reach and may be taken.
   */
  frame(dt: number, alpha: number, origin: THREE.Vector3, eye: THREE.Vector3, look: THREE.Vector3, night: number, headset: boolean, offer: boolean, onTrack: boolean): void {
    const { fleet, park, traffic, world } = this.o, d = this.drive;
    fleet.setNight(night);
    fleet.begin(eye, look);
    if (this.active || this.rolling) {
      if (this.rolling && !this.active) { this.at.lerpVectors(this.was, d.position, alpha).sub(origin); this.q.slerpQuaternions(this.wasQ, d.q, alpha); this.look.squash = d.squash; }
      this.look.steer = d.steer; this.look.roll = d.roll; this.look.lamps = this.active ? 1 : 0;
      this.look.brake = this.active && (this.leaving || this.input.hands.brake > 0.1) ? 1 : 0;
      fleet.put(this.at, this.q, this.look);
      this.snow(dt);
      world.ahead(d.position.x, d.position.z, d.velocity.x, d.velocity.z);
    }
    if (this.active) {
      this.rack.visible = true;
      this.rack.position.copy(RACK).setY(RACK.y - this.look.squash).applyQuaternion(this.q).add(this.at);
      this.rack.quaternion.copy(this.q).multiply(ON_RACK);
    }
    if (!onTrack) for (const p of park.all) if (p.here) fleet.put(this.v.copy(p.at).sub(origin), p.q, p.look);
    this.others(dt, origin);
    if (!onTrack) traffic?.draw(fleet, dt, origin, eye);
    if (traffic) traffic.group.visible = !onTrack;
    fleet.end();
    this.say(dt, headset, offer);
  }

  private others(dt: number, origin: THREE.Vector3): void {
    for (let k = 0; k < this.theirs.length; k++) {
      const f = this.o.friends[k]!, t = this.theirs[k]!, on = this.o.here(k) && f.doing === Doing.Sledding;
      if (on) {
        t.q.set(f.qx, f.qy, f.qz, f.qw).multiply(FROM_RIDER);
        t.look.squash = f.crouch * 0.14;
        this.v.copy(SEAT).setY(SEAT.y - t.look.squash).applyQuaternion(t.q);
        t.at.set(f.x, f.y, f.z).sub(this.v);
        t.v.set(f.vx, f.vy, f.vz);
        this.v.set(0, 0, 1).applyQuaternion(t.q);
        t.yaw = Math.atan2(this.v.x, this.v.z);
        t.look.roll += t.v.dot(this.v) * dt;
        t.look.steer = f.edge * LOCK; t.look.lamps = 1; t.look.brake = f.slide ? 1 : 0; t.look.tint = f.grab;
        // They have taken one that stood here.
        if (!t.on) { const p = this.o.park.nearest(t.at.x, t.at.y, t.at.z, 9); if (p) this.o.park.take(p); }
        this.o.fleet.put(this.v.copy(t.at).sub(origin), t.q, t.look);
      } else if (t.on && this.o.here(k)) this.o.park.leave(k + 1, t.at, t.q, t.yaw + Math.PI, t.look);
      t.on = on;
    }
  }

  /** The track throws a tail of snow behind it, high in the deep and under full gas; it lands with a burst. */
  private snow(dt: number): void {
    const puffs = this.o.puffs, d = this.drive;
    if (!puffs || d.air) return;
    // (nothing flies while the ride stands still behind the menu)
    if (this.snowAt.equals(d.position) && Math.abs(d.speed) > 0.5) return;
    this.snowAt.copy(d.position);
    const p = d.position, n = this.nose, quick = Math.abs(d.speed), work = Math.min(1, quick / 12 + this.input.hands.gas * 0.5 * (this.active ? 1 : 0)) * (0.25 + 0.75 * d.loose);
    if (d.landed > 2) {
      for (let i = 0; i < 14; i++) { const a = Math.random() * Math.PI * 2, s = 1.5 + Math.random() * 2.5; puffs.puff(p.x + Math.sin(a), p.y + 0.15, p.z + Math.cos(a), Math.sin(a) * s, 0.8 + Math.random() * 1.6, Math.cos(a) * s, 0.4, 1.4 + Math.random(), 0.9); }
    }
    this.puffIn -= dt * (this.o.desktop ? 60 : 22) * work;
    if (quick < 0.6 && this.input.hands.gas < 0.1) return;
    while (this.puffIn < 0) {
      this.puffIn += 1;
      const side = (Math.random() - 0.5) * 0.42, back = 1.75, up = 1 + (1.5 + 3 * d.loose) * Math.random() * work, away = 1 + Math.random() * 3;
      const x = p.x - n.x * back + n.z * side, z = p.z - n.z * back - n.x * side;
      puffs.puff(x, p.y + 0.18, z, d.velocity.x * 0.35 - n.x * away, up, d.velocity.z * 0.35 - n.z * away, 0.25 + 0.2 * Math.random(), 1.2 + 1.3 * d.loose * Math.random(), 0.6 + 0.8 * Math.random());
      if (d.loose > 0.4 && Math.random() < 0.3) puffs.clump(x, p.y + 0.2, z, d.velocity.x * 0.3 - n.x * away * 1.4, up * 1.3, d.velocity.z * 0.3 - n.z * away * 1.4, 0.04 + Math.random() * 0.05, 0.7);
      // In a turn the skis plough: a sheet off the outer one.
      if (Math.abs(d.steer) * quick > 2.5 && Math.random() < 0.6) {
        const o = -Math.sign(d.steer);
        this.v.set(o * SKI_X, 0, SPINDLE_Z).applyQuaternion(d.q).add(p);
        const lx = -n.z * -o, lz = n.x * -o;
        puffs.puff(this.v.x, this.v.y + 0.08, this.v.z, d.velocity.x * 0.5 + lx * 2.2, 0.7 + Math.random(), d.velocity.z * 0.5 + lz * 2.2, 0.2, 1, 0.6);
      }
    }
  }

  private say(dt: number, headset: boolean, offer: boolean): void {
    this.note = null;
    if (this.active) this.drivenFor += dt;
    const teach = this.active && this.drivenFor < (this.known ? 3 : 9);
    if (headset) {
      this.hints.show('');
      if (teach || offer) this.note = this.hints.panel(this.input.device, this.active);
      return;
    }
    const words = this.hints.words(this.input.device);
    this.hints.show(teach ? words.drive : offer ? `${words.take}   take the snowmobile` : '');
  }
}

/** The board on the rack: nose ahead, base down. */
const ON_RACK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
/** Where hand i (0 = the left) holds the bar, turned by `steer`, in the sled's frame. */
function gripAt(steer: number, i: number, squash: number, out: THREE.Vector3): THREE.Vector3 {
  gripOnSeat(steer, i, out).applyQuaternion(TO_RIDER).add(SEAT);
  out.y -= squash;
  return out;
}
