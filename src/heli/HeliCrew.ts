import * as THREE from 'three';
import type { SnowPuffs } from '../living/SnowPuffs';
import { CrewCut, POSE_COUNT, blendPoses, crewUniforms, drawOutfits, poseIndex, type CrewPose, type CrewUniforms } from '../render/CrewModel';
import type { GhostRiders } from '../render/GhostRiders';

/** What the crew of a hovering helicopter does, one for each point of the menu. */
export type Act = 'jump' | 'lookout' | 'everyone' | 'tricks' | 'strap' | 'huddle' | 'none';

/** Where the helicopter is, as the crew needs it: over a spot on the snow, turned by `yaw`, `lift` metres up, leaning by q. */
export interface Hover { x: number; y: number; z: number; yaw: number; q: THREE.Quaternion }

/** Everything below is in the helicopter's own frame (HeliModel): +z its nose, +x the pilot's left, y up from its skids. */
export const FLOOR = 0.82;
const DOOR_Z = -0.22, SILL_X = 0.62, IN_X = 0.12, SKID_X = 1.08, SKID_Y = 0.14;
const G = 9.81;
/** Riders there are, and how far one rides before they melt into the distance (m). */
const CREW = 7, GONE = 95;

type Mode = 'away' | 'inside' | 'step' | 'wait' | 'fly' | 'ride' | 'huddle';

/** One of the crew: where they are, how they stand, what they do next. */
class Rider {
  mode: Mode = 'away';
  /** Seconds in this mode. */
  t = 0;
  /** Which door: 1 left, -1 right. */
  side = -1;
  /** In the helicopter's frame while aboard; in the world once off. */
  readonly at = new THREE.Vector3();
  readonly from = new THREE.Vector3();
  readonly to = new THREE.Vector3();
  readonly v = new THREE.Vector3();
  /** The way the board's nose points, world, counter-clockwise from +z when seen from above. */
  yaw = 0;
  /** Whole flips still to turn in the air, and how far it has turned. */
  flip = 0;
  turned = 0;
  speed = 0;
  edge = 0;
  soak = 0;
  fade = 0;
  leaving = false;
  /** Seconds to stand at the edge before the jump; Infinity: until told. */
  hold = 1;
  up = 1.7;
  pose: CrewPose = 'air';
  stance: CrewPose = 'crouch';
  airTime = 1;
  readonly share = new Float32Array(POSE_COUNT);
}

const P = (p: CrewPose): number => poseIndex(p);
const STAND = P('stand'), LOOK = P('look'), CROUCH = P('crouch'), RIDE = P('ride'), TOE = P('toe'), HEEL = P('heel'), STRAP = P('strap'), AIR = P('air');
const ease = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const TRICKS: readonly { pose: CrewPose; flip: number; up: number }[] = [
  { pose: 'method', flip: 0, up: 2.6 }, { pose: 'indy', flip: -1, up: 3.1 }, { pose: 'japan', flip: 0, up: 2.6 }, { pose: 'melon', flip: 1, up: 3.1 }, { pose: 'stalefish', flip: 0, up: 2.6 }, { pose: 'nose', flip: -1, up: 3.1 },
];

/** From here on (m) the headset and the phones draw them with the coarser body the ghosts have further off. */
const COARSE = 9;
export type Crew = Pick<GhostRiders, 'mesh' | 'look' | 'dressed' | 'coarse'>;

/**
 * The crew getting out: they come to the door, jump into the powder and ride off down the hill, over
 * and over, each point of the menu in its own way. One instanced draw, no garbage per frame.
 */
export class HeliCrew {
  readonly group = new THREE.Group();
  /** Those drawn now: with the full body near by, with the coarser one further off. */
  private cut: CrewCut;
  private readonly near: CrewCut;
  private readonly far: CrewCut | null;
  act: Act = 'none';
  private readonly riders = Array.from({ length: CREW }, () => new Rider());
  private readonly outfits: CrewUniforms[] = Array.from({ length: CREW }, () => crewUniforms(1));
  private readonly want = new Float32Array(POSE_COUNT);
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly turn = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly box = new THREE.Box3();
  private readonly around = new THREE.Sphere();
  private time = 0;
  private next = 0;
  private trick = 0;
  private quiet = 0;

  /** crew: whose baked body is borrowed, once it is there. down: the way down the hill, world. */
  constructor(private readonly crew: Crew, private readonly ground: (x: number, z: number) => number, private readonly puffs: SnowPuffs | null, fine: boolean) {
    this.cut = this.near = new CrewCut(CREW, fine);
    this.far = fine ? null : new CrewCut(CREW, false);
    // (drawn only while some of them are in the picture)
    for (const c of [this.near, this.far]) if (c) { c.mesh.frustumCulled = true; c.mesh.boundingSphere = this.around; }
    this.group.add(this.near.mesh, ...(this.far ? [this.far.mesh] : []));
    this.outfits.forEach((o, k) => drawOutfits(o, seeded(k * 7919 + 13)));
  }

  get ready(): boolean { return this.near.dressed; }

  /** From now on they get out like this. Whoever is off already rides on; whoever waits goes back in. */
  play(act: Act): void {
    if (act === this.act) return;
    this.act = act;
    this.quiet = 0.35;
    this.trick = 0;
    for (const r of this.riders) {
      if (r.mode === 'inside' || r.mode === 'step' || r.mode === 'wait') r.leaving = true;
      // (those down in the snow strap in and ride off)
      else if (r.mode === 'huddle') { r.mode = 'ride'; r.t = 0; r.speed = 0.5; r.soak = 1; r.edge = 0; }
    }
  }

  /** Nobody aboard or on the snow any more, at once. */
  clear(): void {
    for (const r of this.riders) { r.mode = 'away'; r.fade = 0; }
    this.act = 'none';
    this.cut.n = 0;
    this.cut.flush();
  }

  update(dt: number, h: Hover, down: number, origin: THREE.Vector3, off = 0): void {
    if (!this.near.dressed) {
      if (!this.crew.dressed) return;
      this.near.wear(this.crew.mesh.geometry, this.crew.look);
    }
    const { far } = this, coarse = this.crew.coarse;
    if (far && !far.dressed && coarse.dressed) far.wear(coarse.mesh.geometry, coarse.look);
    const cut = far?.dressed && off > (this.cut === far ? COARSE - 2 : COARSE) ? far : this.near;
    if (cut !== this.cut) { this.cut.n = 0; this.cut.flush(); this.cut = cut; }
    this.time += dt;
    this.quiet -= dt;
    if (this.quiet <= 0) this.direct(h);
    this.cut.n = 0;
    this.box.makeEmpty();
    for (const r of this.riders) {
      if (r.mode === 'away') continue;
      r.t += dt;
      this.live(r, dt, h, down);
      if ((r.mode as Mode) !== 'away' && r.fade > 0.01) this.draw(r, dt, h, origin);
    }
    if (this.cut.n > 0) { this.box.getBoundingSphere(this.around); this.around.radius += 3; }
    this.cut.flush();
  }

  /** Is one of them out of the door right now? (The camera and the snow answer to it.) */
  get airborne(): boolean { return this.riders.some((r) => r.mode === 'fly'); }

  // --- Who goes when -------------------------------------------------------------------------------

  private count(...modes: Mode[]): number { let n = 0; for (const r of this.riders) if (modes.includes(r.mode) && !r.leaving) n++; return n; }

  private direct(h: Hover): void {
    const aboard = this.count('inside', 'step', 'wait');
    switch (this.act) {
      case 'jump':
        // One at a time: the next comes to the door as soon as the last has landed.
        if (aboard === 0 && this.count('fly') === 0) this.call({ side: -1, hold: 0.9, up: 1.7, pose: 'air' });
        break;
      case 'tricks':
        if (aboard === 0 && this.count('fly') === 0) { const t = TRICKS[this.trick++ % TRICKS.length]!; this.call({ side: -1, hold: 0.8, up: t.up, pose: t.pose, flip: t.flip }); }
        break;
      case 'everyone':
        // The whole crew, both doors, one after the other; then the next load.
        if (aboard === 0 && this.riders.every((r) => r.mode === 'away' || (r.mode === 'ride' && r.t > 1.6))) for (let k = 0; k < 6; k++) this.call({ side: k % 2 ? 1 : -1, hold: 0.5 + k * 0.5, up: 1.7, pose: k % 3 === 1 ? 'indy' : 'air', depth: Math.floor(k / 2) });
        break;
      case 'lookout':
        // Two out on the skid, one in the door behind them, looking down the hill; now and then one lets go.
        while (this.count('inside', 'step', 'wait') < 3) this.call({ side: -1, hold: Infinity, up: 1.4, pose: 'air', perch: this.freePerch() });
        if (this.time > this.next) {
          const r = this.riders.find((o) => o.mode === 'wait' && !o.leaving && o.t > 2 && o.to.y < 0.5);
          if (r && this.count('wait') === 3) r.hold = r.t + 0.5;
          this.next = this.time + 5.5;
        }
        break;
      case 'huddle':
        // Set down: they have got out and crouch together ahead of the door, in the pilot's view, until it is away.
        if (this.count('huddle') === 0) for (let k = 0; k < HUDDLE.length; k++) this.crouch(k, h);
        break;
      case 'strap':
        if (aboard === 0) { this.call({ side: -1, hold: Infinity, up: 0, pose: 'air', stance: 'strap', z: -0.3, x: 0.6 }); this.call({ side: 1, hold: Infinity, up: 0, pose: 'air', stance: 'strap', z: -0.05, x: 0.5 }); }
        break;
    }
  }

  private freePerch(): number {
    for (let k = 0; k < 3; k++) if (!this.riders.some((r) => (r.mode === 'inside' || r.mode === 'step' || r.mode === 'wait') && !r.leaving && r.to.z === PERCH[k]![2])) return k;
    return 2;
  }

  private crouch(k: number, h: Hover): void {
    const r = this.riders.find((o) => o.mode === 'away'), at = HUDDLE[k]!;
    if (!r) return;
    r.mode = 'huddle'; r.t = 0; r.fade = 0; r.leaving = false; r.edge = r.turned = r.flip = 0;
    this.world(r.at.set(at[0], 0, at[1]), h);
    r.at.set(this.p.x, this.ground(this.p.x, this.p.z), this.p.z);
    r.yaw = h.yaw + at[2];
    r.share.fill(0);
    r.share[CROUCH] = 1;
  }

  private call(o: { side: number; hold: number; up: number; pose: CrewPose; flip?: number; stance?: CrewPose; perch?: number; depth?: number; x?: number; z?: number }): void {
    // (the one gone longest comes round again)
    let r: Rider | undefined;
    for (const c of this.riders) if (c.mode === 'away') { r = c; break; }
    if (!r) for (const c of this.riders) if (c.mode === 'ride' && (!r || c.t > r.t)) r = c;
    if (!r || (r.mode === 'ride' && r.t < 3)) return;
    r.mode = 'inside'; r.t = 0; r.fade = 0; r.leaving = false; r.soak = 0; r.edge = 0; r.turned = 0;
    r.side = o.side; r.hold = o.hold; r.up = o.up; r.pose = o.pose; r.flip = o.flip ?? 0; r.stance = o.stance ?? (o.perch !== undefined && PERCH[o.perch]![1] < 0.5 ? 'stand' : 'crouch');
    const perch = o.perch === undefined ? null : PERCH[o.perch]!;
    r.to.set(o.side * (perch ? perch[0] : o.x ?? SILL_X), perch ? perch[1] : FLOOR, perch ? perch[2] : o.z ?? DOOR_Z);
    r.from.set(o.side * (IN_X - (o.depth ?? 0) * 0.02), FLOOR, DOOR_Z);
    if (o.stance === 'strap') r.from.copy(r.to);
    r.at.copy(r.from);
    r.yaw = o.side > 0 ? Math.PI : 0; // (aboard: turned with the helicopter) facing out of the door, the board along the hull
    r.share.fill(0);
    r.share[CROUCH] = 1;
  }

  // --- One rider -----------------------------------------------------------------------------------

  private live(r: Rider, dt: number, h: Hover, down: number): void {
    if (r.leaving) {
      r.fade -= dt * 4;
      if (r.fade <= 0) { r.mode = 'away'; r.fade = 0; }
      return;
    }
    if (r.mode !== 'ride') r.fade = Math.min(1, r.fade + dt * 5);
    switch (r.mode) {
      case 'inside': {
        // Waiting in the dark of the cabin until it is their turn (everyone at once: in a row).
        const wait = this.act === 'everyone' ? Math.max(0, r.hold - 0.5) : 0.15;
        if (this.act === 'everyone') r.fade = r.t > wait - 0.15 ? r.fade : 0;
        if (r.t > wait) { r.mode = 'step'; r.t = 0; }
        break;
      }
      case 'step': {
        const time = this.act === 'everyone' ? 0.4 : 0.75, k = ease(0, time, r.t);
        r.at.lerpVectors(r.from, r.to, k);
        // Out onto the skid: over the sill first, then down.
        if (r.to.y < FLOOR) r.at.y = FLOOR + (r.to.y - FLOOR) * ease(0.45, 1, k);
        if (r.t >= time) { r.mode = 'wait'; r.t = 0; }
        break;
      }
      case 'wait':
        if (r.t > (this.act === 'everyone' ? 0.1 : r.hold)) this.letGo(r, h);
        break;
      case 'fly': {
        r.v.y -= G * dt;
        r.at.addScaledVector(r.v, dt);
        r.turned = r.flip * ease(0.08, 0.92, r.t / r.airTime);
        const y = this.ground(r.at.x, r.at.z);
        if (r.v.y < 0 && r.at.y <= y - 0.05) this.land(r, y);
        break;
      }
      case 'ride': {
        // Soak it up, then let the board run: round the nose of the helicopter and away down the hill.
        r.soak = Math.max(0, r.soak - dt * 1.5);
        r.speed = Math.min(15, r.speed + dt * (r.t < 0.5 ? 1.2 : 4.2));
        let off = Math.atan2(Math.sin(down - r.yaw), Math.cos(down - r.yaw));
        // Once in the fall line they carve from side to side.
        if (Math.abs(off) < 0.6 || r.edge !== 0 && r.t > 4) off += 0.75 * Math.sin((r.t + r.side) * 1.9);
        const rate = Math.max(-1.5, Math.min(1.5, off * 1.4)) * ease(0.2, 0.9, r.t);
        r.yaw += rate * dt;
        r.edge += (Math.max(-1, Math.min(1, rate * 0.75)) - r.edge) * Math.min(1, dt * 5);
        r.at.x += Math.sin(r.yaw) * r.speed * dt;
        r.at.z += Math.cos(r.yaw) * r.speed * dt;
        const y = this.ground(r.at.x, r.at.z);
        r.at.y += (y - 0.04 - r.at.y) * Math.min(1, dt * 14);
        if (this.puffs && r.speed > 3 && Math.abs(r.edge) > 0.25 && Math.random() < dt * 26) {
          this.puffs.puff(r.at.x - Math.sin(r.yaw) * 0.5, y + 0.1, r.at.z - Math.cos(r.yaw) * 0.5, -Math.cos(r.yaw) * r.edge * 2.4, 0.9, Math.sin(r.yaw) * r.edge * 2.4, 0.22, 0.9, 0.8);
        }
        const far = Math.hypot(r.at.x - h.x, r.at.z - h.z);
        r.fade = 1 - ease(GONE * 0.75, GONE, far);
        if (r.fade <= 0) r.mode = 'away';
        break;
      }
    }
  }

  /** Off the sill or the skid: out and up a little, the helicopter left behind. */
  private letGo(r: Rider, h: Hover): void {
    this.world(r.at, h);
    r.at.copy(this.p);
    const out = r.side > 0 ? h.yaw + Math.PI / 2 : h.yaw - Math.PI / 2, v = this.act === 'tricks' ? 3 : 2.5;
    r.v.set(Math.sin(out) * v, r.up, Math.cos(out) * v);
    r.yaw += h.yaw;
    r.mode = 'fly';
    r.t = 0;
    const fall = r.at.y - this.ground(r.at.x + r.v.x * 0.8, r.at.z + r.v.z * 0.8);
    r.airTime = (r.up + Math.sqrt(r.up * r.up + 2 * G * Math.max(0.1, fall))) / G;
  }

  private land(r: Rider, y: number): void {
    const hit = Math.min(1, -r.v.y / 9);
    r.at.y = y - 0.14;
    r.mode = 'ride';
    r.t = 0;
    r.turned = 0;
    r.soak = 0.75 + 0.35 * hit;
    r.speed = 1.6;
    if (!this.puffs) return;
    for (let k = 0; k < 16; k++) {
      const a = Math.random() * Math.PI * 2, s = 1.4 + Math.random() * 2.6 * hit;
      this.puffs.puff(r.at.x + Math.sin(a) * 0.35, y + 0.08, r.at.z + Math.cos(a) * 0.35, Math.sin(a) * s, 0.8 + Math.random() * 2.2 * hit, Math.cos(a) * s, 0.3 + Math.random() * 0.3, 1.1 + Math.random(), 0.8 + Math.random() * 0.7);
      if (k % 2) this.puffs.clump(r.at.x + Math.sin(a) * 0.3, y + 0.1, r.at.z + Math.cos(a) * 0.3, Math.sin(a) * s * 1.2, 1.8 + Math.random() * 2, Math.cos(a) * s * 1.2, 0.05 + Math.random() * 0.06, 0.8);
    }
  }

  /** A place in the helicopter's frame, in the world (into this.p). */
  private world(at: THREE.Vector3, h: Hover): void {
    this.p.copy(at).applyQuaternion(h.q);
    this.p.x += h.x; this.p.y += h.y; this.p.z += h.z;
  }

  // --- Drawing ------------------------------------------------------------------------------------

  private draw(r: Rider, dt: number, h: Hover, origin: THREE.Vector3): void {
    const aboard = r.mode === 'inside' || r.mode === 'step' || r.mode === 'wait', w = this.want.fill(0);
    // The crew's board points its nose along -z: half a turn on from ours.
    this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, r.yaw + Math.PI);
    if (aboard) {
      this.world(r.at, h);
      this.q.premultiply(h.q);
      // They stand in the wind: a little sway, a look round.
      const t = this.time + r.to.z * 9, sway = 0.5 + 0.5 * Math.sin(t * 0.8);
      if (r.stance === 'strap' && r.mode === 'wait') { const busy = ease(-0.5, 0.1, Math.sin(t * 0.7)); w[STRAP] = busy; w[CROUCH] = 1 - busy; }
      else if (r.stance === 'stand' && r.mode === 'wait') { const c = 0.22 + 0.1 * Math.sin(t * 1.7) + (Number.isFinite(r.hold) ? 0.5 : 0); w[CROUCH] = c; w[LOOK] = (1 - c) * sway; w[STAND] = (1 - c) * (1 - sway); }
      // (the roof is low: in the cabin nobody stands up)
      else { const c = 0.96 + 0.04 * Math.sin(t * 2.2); w[CROUCH] = c; w[LOOK] = 1 - c; }
    } else if (r.mode === 'huddle') {
      // Backs to the wind, heads down; one looks up now and then.
      const up = 0.3 * ease(0.75, 1, Math.sin(this.time * 0.6 + r.yaw * 5));
      this.p.copy(r.at);
      w[CROUCH] = 1 - up; w[LOOK] = up;
    } else {
      this.p.copy(r.at);
      if (r.mode === 'fly') {
        const u = r.t / r.airTime, out = ease(0, 0.18, u), grab = r.pose === 'air' ? 0 : ease(0.12, 0.35, u) * (1 - ease(0.74, 0.92, u)), brace = ease(0.8, 1, u) * 0.4;
        w[CROUCH] = Math.max(1 - out, brace); w[P(r.pose)]! += grab * (1 - w[CROUCH]!); w[AIR]! += (1 - grab) * (1 - w[CROUCH]!);
        if (r.turned !== 0) {
          // About the hips, end over end along the board.
          this.turn.setFromAxisAngle(this.v.set(1, 0, 0), r.turned * Math.PI * 2);
          this.v.set(0, 0.85, 0).applyQuaternion(this.q);
          this.p.add(this.v);
          this.q.multiply(this.turn);
          this.p.sub(this.v.set(0, 0.85, 0).applyQuaternion(this.q));
        }
      } else {
        const soak = Math.min(1, r.soak), lean = Math.min(1, Math.abs(r.edge));
        w[CROUCH] = soak; w[r.edge > 0 ? HEEL : TOE] = (1 - soak) * lean; w[RIDE] = (1 - soak) * (1 - lean);
        // On the snow the board lies on the slope.
        const e = 0.7, fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
        const pitch = Math.atan2(this.ground(r.at.x + fx * e, r.at.z + fz * e) - this.ground(r.at.x - fx * e, r.at.z - fz * e), 2 * e);
        const roll = Math.atan2(this.ground(r.at.x + fz * e, r.at.z - fx * e) - this.ground(r.at.x - fz * e, r.at.z + fx * e), 2 * e);
        this.q.multiply(this.turn.setFromAxisAngle(this.v.set(1, 0, 0), pitch * ease(0, 0.4, r.t)));
        this.q.multiply(this.turn.setFromAxisAngle(this.v.set(0, 0, 1), -roll * ease(0, 0.4, r.t)));
      }
    }
    this.p.sub(origin);
    this.box.expandByPoint(this.p);
    const i = this.cut.add(this.m.compose(this.p, this.q, this.one), r.fade, this.outfits[this.riders.indexOf(r)]!.uPalette.value, r.mode === 'huddle');
    blendPoses(r.share, 0, w, Math.min(1, dt * (r.mode === 'fly' ? 12 : 8)), this.cut.pose, this.cut.weight, i);
  }
  private readonly v = new THREE.Vector3();
}

/** Where they stand to look down the hill: two on the skid, one in the door behind. */
const PERCH: readonly (readonly [number, number, number])[] = [[SKID_X, SKID_Y, 0.62], [SKID_X, SKID_Y, -1.05], [SILL_X, FLOOR, DOOR_Z]];

/** Where they crouch once it has set down: ahead of the right door, close together (m, and the way each faces). */
const HUDDLE: readonly (readonly [number, number, number])[] = [[-3.3, 2.1, 0.9], [-4.1, 1.5, 1.5], [-3.9, 2.8, 2.2]];

function seeded(h: number): () => number {
  return () => { h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x6d2b79f5) | 0; return (h >>> 0) / 4294967296; };
}
