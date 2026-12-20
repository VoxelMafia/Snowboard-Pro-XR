import * as THREE from 'three';
import { Doing, still, type Motion } from '../net/Motion';
import { ARCADE_PHYSICS } from '../physics/SnowboardPhysics';
import { ROOM_SIZE, type Friend } from '../net/Room';
import { POSE_COUNT, bakeCrew, blendPoses, wrapForSpin, crewMaterial, crewGroundGlow, crewShadowMaterial, crewUniforms, drawOutfits, poseIndex, type CrewUniforms } from './CrewModel';
import type { GhostRiders } from './GhostRiders';
import { NameTags } from './NameTags';
import type { RiderTracks } from './RiderTracks';

const MAX = ROOM_SIZE - 1;
const STAND = poseIndex('stand'), LOOK = poseIndex('look'), CROUCH = poseIndex('crouch');
const RIDE = poseIndex('ride'), TOE = poseIndex('toe'), HEEL = poseIndex('heel'), AIR = poseIndex('air');
const GRABS = [AIR, poseIndex('method'), poseIndex('indy'), poseIndex('nose')];
/** Only this many, the nearest, get the crew's full body; the rest a coarser cut. */
const NEAR = { desktop: 3, headset: 2 } as const;
/** The coarser cut (see bakeCrew: detail, weld of the hard parts, weld of the clothes). */
const COARSE = { desktop: [0.65, 0.09, 0.1], headset: [0.3, 0.3, 0.2] } as const;
/** Out of sight: silent this long (ms), or this far away (m). */
const SILENT = 2000, FAR = 1500;

/** One body mesh drawn for up to `max` riders, refilled every frame with those to show. */
class Cut {
  readonly look: CrewUniforms;
  readonly mesh: THREE.InstancedMesh;
  readonly pose: THREE.InstancedBufferAttribute;
  readonly weight: THREE.InstancedBufferAttribute;
  private readonly fade: THREE.InstancedBufferAttribute;
  /** 1 = walking, off the board (CrewModel hides the board). */
  private readonly walk: THREE.InstancedBufferAttribute;
  dressed = false;
  n = 0;

  constructor(readonly max: number, shadows: boolean) {
    const dyn = (size: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(max * size), size).setUsage(THREE.DynamicDrawUsage);
    this.fade = dyn(1);
    this.walk = dyn(1);
    this.pose = dyn(4);
    this.weight = dyn(4);
    this.look = crewUniforms(max);
    this.mesh = new THREE.InstancedMesh(this.attach(new THREE.BufferGeometry()), crewMaterial(this.look), max);
    this.mesh.add(crewGroundGlow(this.look, this.mesh)); // neon pool under each board at night
    this.mesh.add(crewGroundGlow(this.look, this.mesh, true)); // and the underglow riding with it
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.castShadow = shadows;
    this.mesh.customDepthMaterial = crewShadowMaterial(this.look);
  }

  /** Wear this body: the geometry's own vertices with this mesh's riders. */
  wear(body: THREE.BufferGeometry, poses?: CrewUniforms): void {
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv', 'color', 'aSlot']) g.setAttribute(name, body.getAttribute(name));
    g.setIndex(body.index);
    this.mesh.geometry = this.attach(g);
    if (poses) {
      this.look.uPoses.value = poses.uPoses.value;
      this.look.uPoseSize.value.copy(poses.uPoseSize.value);
      this.look.uDeck.value = poses.uDeck.value;
    }
    this.dressed = true;
  }

  private attach(g: THREE.BufferGeometry): THREE.BufferGeometry {
    return g.setAttribute('aFade', this.fade).setAttribute('aWalk', this.walk).setAttribute('aPose', this.pose).setAttribute('aWeight', this.weight);
  }

  /** Add a rider; their poses are written by the caller at the index returned. */
  add(m: THREE.Matrix4, fade: number, outfit: readonly THREE.Color[], walking = false): number {
    const i = this.n++;
    this.walk.setX(i, walking ? 1 : 0);
    this.mesh.setMatrixAt(i, m);
    this.fade.setX(i, fade);
    for (let c = 0; c < outfit.length; c++) this.look.uPalette.value[i * outfit.length + c]!.copy(outfit[c]!);
    return i;
  }

  flush(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n === 0) return;
    this.mesh.instanceMatrix.needsUpdate = this.fade.needsUpdate = this.walk.needsUpdate = this.pose.needsUpdate = this.weight.needsUpdate = true;
  }
}

/**
 * The friends in the room, riding where they really are: the crew's body in poses picked from what
 * each one is doing, with a name over every head. Nothing is allocated per frame.
 */
export class FriendRiders {
  readonly group = new THREE.Group();
  private readonly near: Cut;
  private readonly far: Cut;
  private readonly tags = new NameTags(MAX);
  private readonly outfits = Array.from({ length: MAX }, () => crewUniforms(1));
  private readonly who: (Friend | null)[] = new Array<Friend | null>(MAX).fill(null);
  private readonly names: string[] = new Array<string>(MAX).fill('');
  /** Where each friend is drawn now, world space. */
  readonly at: readonly Motion[] = Array.from({ length: MAX }, still);
  private readonly fade = new Float32Array(MAX);
  private readonly dist = new Float32Array(MAX);
  private readonly share = new Float32Array(MAX * POSE_COUNT);
  private readonly want = new Float32Array(POSE_COUNT);
  /** Seconds each has been in the air, and is still soaking up the landing. */
  private readonly flown = new Float32Array(MAX);
  /** The way each one's nose pointed a frame ago, and how fast they are turning (rad/s, + counter-clockwise from above). */
  private readonly lastYaw = new Float32Array(MAX);
  private readonly spin = new Float32Array(MAX);
  private time = 0;
  private baking = false;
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
    private readonly crew: Pick<GhostRiders, 'mesh' | 'look' | 'dressed'>,
    private readonly desktop: boolean,
  ) {
    this.close = desktop ? NEAR.desktop : NEAR.headset;
    this.near = new Cut(this.close, desktop);
    this.far = new Cut(MAX - this.close, desktop);
    this.group.add(this.near.mesh, this.far.mesh, this.tags.mesh);
  }

  /** How solidly friend `slot` is there, 0..1. */
  shown(slot: number): number { return this.fade[slot]!; }

  /** Once per frame. `rider` = you, world space. */
  update(dt: number, now: number, friends: readonly (Friend | null)[], rider: THREE.Vector3, origin: THREE.Vector3): void {
    this.time += dt;
    let some = 0;
    for (let k = 0; k < MAX; k++) {
      const f = friends[k] ?? null;
      if (f !== this.who[k]) { this.who[k] = f; this.fade[k] = 0; if (f) this.dress(k, f.id); }
      if (!f) { this.tracks?.lift(this.firstTrack + k); continue; }
      some++;
      if (f.name !== this.names[k]) { this.names[k] = f.name; this.tags.write(k, f.name); }
      const there = f.track.read(now, this.at[k]!), p = this.at[k]!;
      this.dist[k] = Math.hypot(p.x - rider.x, p.y - rider.y, p.z - rider.z);
      const want = there && f.track.silence(now) < SILENT && this.dist[k]! < FAR ? 1 : 0;
      this.fade[k]! += Math.max(-dt * 2.5, Math.min(dt * 2.5, want - this.fade[k]!));
      this.track(k);
    }
    this.near.n = this.far.n = this.tags.n = 0;
    if (some > 0) {
      this.bake(some);
      if (this.near.dressed) for (let k = 0; k < MAX; k++) if (this.who[k] && this.fade[k]! > 0.01) this.draw(k, dt);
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
      this.tracks?.ride(this.firstTrack + k, p.x, p.z, this.nose.x, this.nose.z, p.edge * ARCADE_PHYSICS.maxEdgeAngle);
    } else this.tracks?.lift(this.firstTrack + k);
  }

  private draw(k: number, dt: number): void {
    const p = this.at[k]!, { pos, q } = this, fresh = this.fade[k]! < 0.05;
    pos.set(p.x, p.y, p.z);
    q.set(p.qx, p.qy, p.qz, p.qw);
    let nearer = 0;
    for (let o = 0; o < MAX; o++) if (o !== k && this.who[o] && this.fade[o]! > 0.01 && (this.dist[o]! < this.dist[k]! || (this.dist[o] === this.dist[k] && o < k))) nearer++;
    const cut = nearer >= this.close ? this.far : this.near;
    if (cut.dressed && cut.n < cut.max) {
      const i = cut.add(this.m.compose(pos, q, this.one), this.fade[k]!, this.outfits[k]!.uPalette.value, p.doing === Doing.Walking);
      this.pose(k, p, dt);
      blendPoses(this.share, k, this.want, fresh ? 1 : Math.min(1, dt * 9), cut.pose, cut.weight, i);
    }
    this.tags.add(k, pos.x, pos.y + 2.05, pos.z, this.fade[k]!);
  }

  private pose(k: number, p: Motion, dt: number): void {
    const w = this.want.fill(0);
    this.nose.set(0, 0, -1).applyQuaternion(this.q);
    const yaw = Math.atan2(this.nose.x, -this.nose.z), was = this.lastYaw[k]!, fresh = this.fade[k]! < 0.05;
    this.lastYaw[k] = yaw;
    const swung = fresh || dt <= 0 ? 0 : -Math.atan2(Math.sin(yaw - was), Math.cos(yaw - was)) / dt;
    this.spin[k] = fresh ? 0 : this.spin[k]! + (swung - this.spin[k]!) * Math.min(1, dt * 10);
    if (p.doing === Doing.Standing || p.doing === Doing.Walking) {
      const t = this.time + k * 2.1, look = 0.5 + 0.5 * Math.sin(t * 0.55), bend = Math.max(p.crouch, 0.08 + 0.07 * Math.sin(t * 2.3));
      w[CROUCH] = bend;
      w[LOOK] = (1 - bend) * look;
      w[STAND] = (1 - bend) * (1 - look);
      return;
    }
    if (p.doing === Doing.Fallen) { w[CROUCH] = 1; return; }
    if (p.doing === Doing.Air) {
      this.flown[k] = Math.min(0.6, this.flown[k]! + dt);
      w[CROUCH] = p.grab ? 0 : p.crouch * 0.7;
      w[GRABS[p.grab]!] = 1 - w[CROUCH]!;
      // Spinning with no grab they pull in tight, as they see themselves do.
      if (!p.grab) wrapForSpin(w, this.spin[k]!);
      return;
    }
    const soak = Math.max(p.crouch, this.flown[k]! > 0.3 ? 0.8 : 0), turned = p.doing === Doing.Rail ? 0 : Math.min(1, Math.abs(p.edge));
    this.flown[k] = Math.max(0, this.flown[k]! - dt);
    w[CROUCH] = soak;
    w[p.edge > 0 ? TOE : HEEL] = (1 - soak) * turned;
    w[RIDE]! += (1 - soak) * (1 - turned);
  }

  /** The bodies: the crew's own one, shared as soon as it is ready, and a coarser one for a crowd. */
  private bake(some: number): void {
    if (!this.near.dressed && this.crew.dressed) this.near.wear(this.crew.mesh.geometry, this.crew.look);
    if (this.baking || some <= this.close) return;
    this.baking = true;
    const [detail, weld, cloth] = this.desktop ? COARSE.desktop : COARSE.headset;
    void bakeCrew(this.far.look, detail, weld, cloth).then((g) => this.far.wear(g));
  }

  /** Everybody sees a friend in the same clothes: they follow from the friend's address. */
  private dress(k: number, id: string): void {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
    drawOutfits(this.outfits[k]!, () => { h = Math.imul(h ^ (h >>> 15), 2246822519) + 0x6d2b79f5 | 0; return (h >>> 0) / 4294967296; });
  }
}
