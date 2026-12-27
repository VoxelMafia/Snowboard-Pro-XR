import { drivePoses } from '../sled/SledTraffic';
import * as THREE from 'three';
import { Doing, WINDING, still, type Motion } from '../net/Motion';
import { FootMotion, type FootGround, type Treader } from '../foot/FootMotion';
import { ARCADE_PHYSICS } from '../physics/SnowboardPhysics';
import { ROOM_SIZE, type Friend } from '../net/Room';
import { CrewCut, FREE_POSES, GRAB_POSES, POSE_COUNT, blendPoses, wrapForSpin, crewUniforms, drawOutfits, poseIndex } from './CrewModel';
import type { GhostRiders } from './GhostRiders';
import { NameTags } from './NameTags';
import { BODY } from './RiderModel';
import { Act, WalkBody } from './WalkBody';
import type { RiderTracks } from './RiderTracks';

const MAX = ROOM_SIZE - 1;
const STAND = poseIndex('stand'), LOOK = poseIndex('look'), CROUCH = poseIndex('crouch');
const RIDE = poseIndex('ride'), TOE = poseIndex('toe'), HEEL = poseIndex('heel'), AIR = poseIndex('air');
const FIFTY = poseIndex('fifty'), SLIDE = poseIndex('slide');
/** Only this many, the nearest, get the crew's full body; the rest a coarser cut. */
const NEAR = { desktop: 3, headset: 2 } as const;
/** Out of sight: silent this long (ms), or this far away (m). */
const SILENT = 2000, FAR = 1500;
/** A friend this close to the lens (m), or this close to the line from it to you, is left out of the picture; back once OUT times as far. */
const LENS = 0.9, SIGHT = 0.45, OUT = 1.35;
/** Heights of a body the lens is kept clear of, metres over the board. */
const HEIGHTS = [0.4, 1, 1.6] as const;

interface Spot { x: number; y: number; z: number }
/** Is the lens about to go through a friend standing at `p`, or do they stand between it and you? `was`: they were a frame ago. */
export function inTheWay(p: Spot, lens: Spot, rider: Spot, was: boolean): boolean {
  const wider = was ? OUT : 1, dx = rider.x - lens.x, dy = rider.y + 1 - lens.y, dz = rider.z - lens.z, long = Math.hypot(dx, dy, dz);
  for (const up of HEIGHTS) {
    const x = p.x - lens.x, y = p.y + up - lens.y, z = p.z - lens.z;
    if (Math.hypot(x, y, z) < LENS * wider) return true;
    const t = (x * dx + y * dy + z * dz) / (long * long || 1); // along the line of sight, 1 = at you
    if (long > 1.5 && t > 0 && t < 0.85 && Math.hypot(x - dx * t, y - dy * t, z - dz * t) < SIGHT * wider) return true;
  }
  return false;
}

/** A friend off their board: the same steps, throws and body as your own, worked out here from where they are. */
class Afoot {
  readonly on: Treader = { x: 0, y: 0, z: 0, yaw: 0, fx: 0, fz: -1 };
  readonly motion = new FootMotion();
  readonly body = new WalkBody(BODY);
  /** How far the throw is wound up, -1 = none. */
  charge = -1;
  /** Drawn on foot this frame. */
  now = false;
}

/**
 * The friends in the room, riding where they really are: the crew's body in poses picked from what
 * each one is doing, with a name over every head. Nothing is allocated per frame.
 */
export class FriendRiders {
  readonly group = new THREE.Group();
  private readonly near: CrewCut;
  private readonly far: CrewCut;
  private readonly tags = new NameTags(MAX);
  private readonly outfits = Array.from({ length: MAX }, () => crewUniforms(1));
  private readonly who: (Friend | null)[] = new Array<Friend | null>(MAX).fill(null);
  private readonly names: string[] = new Array<string>(MAX).fill('');
  /** Where each friend is drawn now, world space. */
  readonly at: readonly Motion[] = Array.from({ length: MAX }, still);
  private readonly fade = new Float32Array(MAX);
  private readonly dist = new Float32Array(MAX);
  /** How far out of the lens's way each one is, 0 = not drawn, 1 = solid; and whether they are in its way now. */
  private readonly clear = new Float32Array(MAX).fill(1);
  private readonly inWay = new Uint8Array(MAX);
  private readonly share = new Float32Array(MAX * POSE_COUNT);
  private readonly want = new Float32Array(POSE_COUNT);
  /** Seconds each has been in the air, and is still soaking up the landing. */
  private readonly flown = new Float32Array(MAX);
  /** The way each one's nose pointed a frame ago, and how fast they are turning (rad/s, + counter-clockwise from above). */
  private readonly lastYaw = new Float32Array(MAX);
  private readonly spin = new Float32Array(MAX);
  private readonly afoot: (Afoot | null)[] = new Array<Afoot | null>(MAX).fill(null);
  /** The snow their boots stand on (without it they stand about off the board). */
  snow: FootGround | null = null;
  private time = 0;
  private readonly m = new THREE.Matrix4();
  private readonly pos = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly nose = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);

  /** Where they leave their tracks: friend k rides in slot `firstTrack` + k. */
  tracks: Pick<RiderTracks, 'ride' | 'lift'> | null = null;
  firstTrack = 0;
  /** How many friends get the detailed body. */
  private readonly close: number;

  constructor(
    private readonly crew: Pick<GhostRiders, 'mesh' | 'look' | 'dressed' | 'coarse' | 'puppet'>,
    private readonly desktop: boolean,
  ) {
    this.close = desktop ? NEAR.desktop : NEAR.headset;
    this.near = new CrewCut(this.close, desktop);
    this.far = new CrewCut(MAX - this.close, desktop);
    // They stand beside you for minutes: solid right up to the lens, not a mesh of dots from 2.8 m on.
    for (const cut of [this.near, this.far]) cut.look.uLens.value.set(0.15, 0.45);
    this.group.add(this.near.mesh, this.far.mesh, this.tags.mesh);
  }

  /** How solidly friend `slot` is there, 0..1. */
  shown(slot: number): number { return this.fade[slot]!; }

  /** Friend `slot` has thrown a ball. Their arm mostly comes through already (see `walk`); a throw nobody saw wound up is only seen now. */
  threw(slot: number): void {
    const a = this.afoot[slot];
    if (a?.now && a.motion.pose.act !== Act.Throw) { a.charge = -1; a.motion.release(0.6, true); }
  }

  /** A ball flying at (vx, vz) has struck friend `slot`: on foot it rocks them. */
  struck(slot: number, vx: number, vz: number): void {
    const a = this.afoot[slot];
    if (a?.now) a.motion.struck(vx, vz, a.on);
  }

  /** The ball in friend `slot`'s hand: how big, 0 none .. 1, and where (into `out`, world space). */
  ball(slot: number, out: THREE.Vector3): number {
    const a = this.afoot[slot], p = this.at[slot]!;
    if (!a?.now || this.clear[slot]! * this.fade[slot]! < 0.5) return 0;
    out.copy(a.body.ball).applyQuaternion(this.q.set(p.qx, p.qy, p.qz, p.qw)).add(this.pos.set(p.x, p.y, p.z));
    return a.body.ballSize;
  }

  /** Called once everybody's place is known and before they are drawn: whoever rides on something else than the snow is put on it. */
  settle: (() => void) | null = null;

  /** Once per frame. `rider` = you, `lens` = what you see it through, both world space. */
  update(dt: number, now: number, friends: readonly (Friend | null)[], rider: THREE.Vector3, origin: THREE.Vector3, lens: THREE.Vector3): void {
    this.time += dt;
    let some = 0;
    for (let k = 0; k < MAX; k++) {
      const f = friends[k] ?? null;
      if (f !== this.who[k]) { this.who[k] = f; this.fade[k] = 0; if (f) this.dress(k, f.id); }
      const legs = this.afoot[k];
      if (legs) legs.now = legs.now && !!f && this.at[k]!.doing === Doing.Walking;
      if (!f) { this.tracks?.lift(this.firstTrack + k); continue; }
      some++;
      if (f.name !== this.names[k]) { this.names[k] = f.name; this.tags.write(k, f.name); }
      const there = f.track.read(now, this.at[k]!), p = this.at[k]!;
      this.dist[k] = Math.hypot(p.x - rider.x, p.y - rider.y, p.z - rider.z);
      const want = there && f.track.silence(now) < SILENT && this.dist[k]! < FAR ? 1 : 0;
      this.fade[k]! += Math.max(-dt * 2.5, Math.min(dt * 2.5, want - this.fade[k]!));
      this.track(k);
    }
    if (some > 0) this.settle?.();
    this.near.n = this.far.n = this.tags.n = 0;
    if (some > 0) {
      this.dressUp();
      if (this.near.dressed) for (let k = 0; k < MAX; k++) if (this.who[k] && this.fade[k]! > 0.01) { this.stepAside(k, dt, lens, rider); this.draw(k, dt); }
    }
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    this.near.flush();
    this.far.flush();
    this.tags.flush();
  }

  /** Their board cuts the snow while it lies on it and they can be seen. */
  private track(k: number): void {
    const p = this.at[k]!;
    if (p.doing === Doing.Riding && this.fade[k]! > 0.5 && this.near.dressed) {
      this.nose.set(0, 0, -1).applyQuaternion(this.q.set(p.qx, p.qy, p.qz, p.qw));
      this.tracks?.ride(this.firstTrack + k, p.x, p.z, this.nose.x, this.nose.z, p.edge * ARCADE_PHYSICS.maxEdgeAngle, p.y);
    } else this.tracks?.lift(this.firstTrack + k);
  }

  /**
   * All of a friend or nothing: gone within a blink when the lens is about to go through them or they stand
   * right between it and you, and solid at any other distance.
   */
  private stepAside(k: number, dt: number, lens: THREE.Vector3, rider: THREE.Vector3): void {
    const way = inTheWay(this.at[k]!, lens, rider, this.inWay[k] === 1), fresh = this.fade[k]! < 0.05;
    this.inWay[k] = way ? 1 : 0;
    const want = way ? 0 : 1;
    this.clear[k] = fresh ? want : this.clear[k]! + Math.max(-dt * 8, Math.min(dt * 8, want - this.clear[k]!));
  }

  private draw(k: number, dt: number): void {
    const p = this.at[k]!, { pos, q } = this, fresh = this.fade[k]! < 0.05;
    pos.set(p.x, p.y, p.z);
    q.set(p.qx, p.qy, p.qz, p.qw);
    let nearer = 0;
    for (let o = 0; o < MAX; o++) if (o !== k && this.who[o] && this.fade[o]! > 0.01 && (this.dist[o]! < this.dist[k]! || (this.dist[o] === this.dist[k] && o < k))) nearer++;
    const cut = nearer >= this.close ? this.far : this.near;
    if (cut.dressed && cut.n < cut.max) {
      const i = cut.add(this.m.compose(pos, q, this.one), this.fade[k]!, this.outfits[k]!.uPalette.value, p.doing === Doing.Walking || p.doing === Doing.Sledding, this.clear[k]!);
      if (p.doing === Doing.Walking && this.snow && this.crew.puppet) this.crew.puppet.take(this.walk(k, p, dt, this.snow)), cut.walkAs(i, this.crew.puppet);
      this.pose(k, p, dt);
      blendPoses(this.share, k, this.want, fresh ? 1 : Math.min(1, dt * (p.free > 0 || this.wasFree[k]! > 0 ? 16 : 9)), cut.pose, cut.weight, i);
    }
    this.tags.add(k, pos.x, pos.y + 2.05, pos.z, this.fade[k]!);
  }

  /** One frame on foot. */
  private walk(k: number, p: Motion, dt: number, snow: FootGround): WalkBody {
    const a = (this.afoot[k] ??= new Afoot()), on = a.on, { motion, body } = a;
    // Standing on no board their toes point ahead: the board's toe side is where they face.
    this.nose.set(1, 0, 0).applyQuaternion(this.q);
    on.x = p.x; on.y = p.y; on.z = p.z;
    on.yaw = Math.atan2(-this.nose.x, -this.nose.z);
    on.fx = -Math.sin(on.yaw); on.fz = -Math.cos(on.yaw);
    if (!a.now) { a.now = true; a.charge = -1; motion.place(on); body.reset(); }
    // They are drawn a tenth of a second late, but the ball they throw comes at once: the arm goes by the latest news.
    const late = this.who[k]!.track.latest, wound = late && late.doing === Doing.Walking ? (late.edge - WINDING) / (1 - WINDING) : -1;
    if (wound > -0.05) a.charge = Math.max(0, wound);
    else if (a.charge >= 0) { motion.release(a.charge); a.charge = -1; }
    motion.update(dt, on, a.charge, 0, snow);
    body.update(dt, motion.pose);
    return body;
  }

  /** Seconds since the feet were out: they come back in as quickly as they went. */
  private readonly wasFree = new Float32Array(MAX);

  private pose(k: number, p: Motion, dt: number): void {
    this.wasFree[k] = p.free > 0 ? 0.3 : Math.max(0, this.wasFree[k]! - dt);
    const w = this.want.fill(0);
    this.nose.set(0, 0, -1).applyQuaternion(this.q);
    const yaw = Math.atan2(this.nose.x, -this.nose.z), was = this.lastYaw[k]!, fresh = this.fade[k]! < 0.05;
    this.lastYaw[k] = yaw;
    const swung = fresh || dt <= 0 ? 0 : -Math.atan2(Math.sin(yaw - was), Math.cos(yaw - was)) / dt;
    this.spin[k] = fresh ? 0 : this.spin[k]! + (swung - this.spin[k]!) * Math.min(1, dt * 10);
    if (p.doing === Doing.Sledding) { this.flown[k] = 0; drivePoses(w, p.edge); return; }
    if (p.doing === Doing.Standing || p.doing >= Doing.Walking) {
      const t = this.time + k * 2.1, look = 0.5 + 0.5 * Math.sin(t * 0.55), bend = Math.max(p.crouch, 0.08 + 0.07 * Math.sin(t * 2.3));
      w[CROUCH] = bend;
      w[LOOK] = (1 - bend) * look;
      w[STAND] = (1 - bend) * (1 - look);
      return;
    }
    if (p.doing === Doing.Fallen) { w[CROUCH] = 1; return; }
    // Feet out of the bindings, on a rail or in the air: the body is where they are in the move, right now.
    if (p.free > 0) { w[FREE_POSES[p.free - 1]!] = 1; return; }
    // On a rail: flat on the base, board along it (50-50) or across it (slide), as they stand on it.
    if (p.doing === Doing.Rail) { this.flown[k] = 0; w[CROUCH] = p.crouch * 0.5; w[p.slide ? SLIDE : FIFTY] = 1 - w[CROUCH]!; return; }
    if (p.doing === Doing.Air) {
      this.flown[k] = Math.min(0.6, this.flown[k]! + dt);
      w[CROUCH] = p.grab ? 0 : p.crouch * 0.7;
      w[p.grab ? GRAB_POSES[p.grab - 1]! : AIR] = 1 - w[CROUCH]!;
      // Spinning with no grab they pull in tight, as they see themselves do.
      if (!p.grab) wrapForSpin(w, this.spin[k]!);
      return;
    }
    const soak = Math.max(p.crouch, this.flown[k]! > 0.3 ? 0.8 : 0), turned = Math.min(1, Math.abs(p.edge));
    this.flown[k] = Math.max(0, this.flown[k]! - dt);
    w[CROUCH] = soak;
    w[p.edge > 0 ? TOE : HEEL] = (1 - soak) * turned;
    w[RIDE]! += (1 - soak) * (1 - turned);
  }

  /** The bodies are the crew's own two, shared as soon as they are ready. */
  private dressUp(): void {
    const { near, far, crew } = this, { coarse } = crew;
    if (!near.dressed && crew.dressed) near.wear(crew.mesh.geometry, crew.look);
    if (!far.dressed && coarse.dressed) far.wear(coarse.mesh.geometry, coarse.look);
  }

  /** Everybody sees a friend in the same clothes: they follow from the friend's address. */
  private dress(k: number, id: string): void {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
    drawOutfits(this.outfits[k]!, () => { h = Math.imul(h ^ (h >>> 15), 2246822519) + 0x6d2b79f5 | 0; return (h >>> 0) / 4294967296; });
  }
}
