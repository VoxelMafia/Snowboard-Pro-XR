import * as THREE from 'three';
import type { SnowPuffs } from '../living/SnowPuffs';
import type { GhostRiders } from '../render/GhostRiders';
import { HeliCrew, type Act, type Hover } from './HeliCrew';
import { HeliModel } from './HeliModel';

/** The points of the menu that have a picture of their own. */
export type Point = 'ride' | 'tracks' | 'friends' | 'scores' | 'settings';

/**
 * One picture: where the camera stands and looks (metres, in the helicopter's own frame, but its
 * height over the snow), its lens, how high the helicopter hovers, how the crew gets out.
 */
interface Shot { eye: readonly [number, number, number]; look: readonly [number, number, number]; fov: number; hover: number; act: Act; doors: readonly [number, number] }

export const SHOTS: Readonly<Record<Point, Shot>> = {
  // From the snow, beside the nose: the door slides open and they jump straight into the powder.
  ride: { eye: [-6.6, 1.25, 5.4], look: [-0.5, 1.75, -0.1], fov: 46, hover: 0.55, act: 'jump', doors: [0, 1] },
  // From over their shoulders: out on the skid, looking down the hill.
  tracks: { eye: [-5.2, 8.3, -5.4], look: [0.4, 4.6, 2.2], fov: 48, hover: 4.2, act: 'lookout', doors: [0, 1] },
  // Straight ahead of the nose, low: the whole crew comes out on both sides.
  friends: { eye: [-2.2, 1.5, 12.2], look: [0, 1.9, 0], fov: 44, hover: 1.1, act: 'everyone', doors: [1, 1] },
  // From below, against the sky: every jump is a trick.
  scores: { eye: [-8.6, 0.9, -2.6], look: [-1.4, 3.7, 0], fov: 50, hover: 3.6, act: 'tricks', doors: [0, 1] },
  // Close to the open door: strapping in.
  settings: { eye: [-4.1, 2.75, 1.75], look: [-0.5, 1.8, -0.3], fov: 33, hover: 0.55, act: 'strap', doors: [0, 1] },
};

/** Seconds the camera takes from one picture to the next, and from the last one to the rider. */
const MOVE = 1.5, HAND_OVER = 1.7;
/** How far the helicopter is from the start, and the ring it is looked for in (m). */
const NEAR = 13, FAR = 26;
/** Snow blown up by the rotor, puffs a second. */
const WASH = { fine: 95, light: 60 };

const smooth = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * t * (t * (6 * t - 15) + 10); };
const angle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

type State = 'off' | 'hover' | 'leave';

/**
 * The menu's scene: a helicopter hovers just over the snow beside the start, its crew gets out, and
 * every point of the menu looks at it from another side. `aim(point)` picks the picture; `lead(camera)`
 * lends the camera to it for a frame and `giveBack(camera)` returns it, so whatever moves the
 * camera otherwise never notices. With `leave()` the helicopter climbs away and the view glides over
 * to where the game has its camera by then.
 */
export class HeliScene {
  readonly group = new THREE.Group();
  readonly model: HeliModel;
  readonly crew: HeliCrew;
  state: State = 'off';
  /** The spot on the snow under it (world), and the way it is turned. */
  readonly spot = new THREE.Vector3();
  yaw = 0;
  private down = 0;
  private point: Point = 'ride';
  private readonly hover: Hover = { x: 0, y: 0, z: 0, yaw: 0, q: new THREE.Quaternion() };
  private time = 0;
  /** Since the camera set off for this picture (s), and where it set off from: bearing, distance, height round the mast. */
  private moved = Infinity;
  private readonly from = { a: 0, r: 0, y: 0, look: new THREE.Vector3(), fov: 45, lift: 0 };
  private readonly now = { a: 0, r: 0, y: 0, look: new THREE.Vector3(), fov: 45 };
  private lift = 0;
  private gone = 0;
  private blown = 0;
  /** 1: the view is the scene's, 0: the game's. */
  private share = 0;
  private lent = false;
  private readonly keepP = new THREE.Vector3();
  private readonly keepQ = new THREE.Quaternion();
  private keepFov = 0;
  private readonly eye = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly gameP = new THREE.Vector3();
  private readonly gameQ = new THREE.Quaternion();
  private readonly q = new THREE.Quaternion();
  private readonly pq = new THREE.Quaternion();
  private readonly m = new THREE.Matrix4();
  private readonly e = new THREE.Euler();
  private readonly speed = new THREE.Vector3();

  constructor(private readonly ground: (x: number, z: number) => number, crew: Pick<GhostRiders, 'mesh' | 'look' | 'dressed'>, private readonly puffs: SnowPuffs | null, private readonly fine: boolean) {
    this.model = new HeliModel(fine);
    this.crew = new HeliCrew(crew, ground, puffs, fine);
    this.group.add(this.model.root, this.crew.cut.mesh);
    this.model.root.visible = false;
  }

  /** The menu is up in front of it. */
  get on(): boolean { return this.state === 'hover'; }
  /** How far the view is the scene's: 1 all of it, 0 the game's own again. */
  get view(): number { return this.share; }

  /**
   * Come and hover near (x, z), where the rider waits. down: the way down the hill (radians, sin = x).
   * The flattest spot in reach is taken, a little to the side of the rider's way.
   */
  arrive(x: number, z: number, down: number): void {
    if (this.state === 'hover') return;
    let best = Infinity;
    for (let r = NEAR; r <= FAR; r += 3) for (const side of [1, -1]) for (let a = 0.7; a <= 2.3; a += 0.2) {
      const b = down + side * a, px = x + Math.sin(b) * r, pz = z + Math.cos(b) * r, h = this.ground(px, pz);
      let low = h, high = h;
      for (let k = 0; k < 8; k++) { const g = this.ground(px + Math.sin(k * 0.785) * 5, pz + Math.cos(k * 0.785) * 5); low = Math.min(low, g); high = Math.max(high, g); }
      const cost = high - low + r * 0.03;
      if (cost < best) { best = cost; this.spot.set(px, h, pz); }
    }
    this.down = down;
    // The camera of the first picture looks down the hill past the nose.
    const s = SHOTS.ride, look = Math.atan2(s.look[0] - s.eye[0], s.look[2] - s.eye[2]);
    this.yaw = down - look + 0.12;
    this.state = 'hover';
    this.gone = 0;
    this.share = 1;
    this.moved = Infinity;
    this.lift = SHOTS[this.point].hover;
    this.model.power = 1;
    this.model.root.visible = true;
    this.crew.clear();
  }

  /** Look at it as this point of the menu does. */
  aim(point: Point): void {
    if (point === this.point) return;
    Object.assign(this.from, { a: this.now.a, r: this.now.r, y: this.now.y, fov: this.now.fov });
    this.from.look.copy(this.now.look);
    this.from.lift = this.lift;
    this.moved = this.time > 0 && this.state === 'hover' ? 0 : Infinity;
    this.point = point;
  }

  /** The rider is off: the helicopter climbs away, and the view goes over to the game (at once with `cut`). */
  leave(cut = false): void {
    if (this.state !== 'hover') return;
    this.state = 'leave';
    this.gone = 0;
    this.speed.set(0, 0, 0);
    this.crew.play('none');
    if (cut) this.share = 0;
  }

  /** Away at once (the game went on somewhere else). */
  clear(): void {
    this.state = 'off';
    this.share = 0;
    this.model.root.visible = false;
    this.crew.clear();
  }

  /** Once a frame. origin: the world point the drawing is centred on. night: 0 day .. 1 night. */
  update(dt: number, origin: THREE.Vector3, night: number, aspect: number): void {
    if (this.state === 'off') return;
    this.time += dt;
    const shot = SHOTS[this.point], h = this.hover, t = this.time;
    this.moved += dt;
    const k = smooth(this.moved / MOVE);
    if (this.state === 'hover') {
      this.lift = this.moved < MOVE ? this.from.lift + (shot.hover - this.from.lift) * k : shot.hover;
      // It hangs in the air: drifting a hand's breadth, never quite level, giving a little as somebody jumps.
      h.x = this.spot.x + Math.sin(t * 0.63) * 0.1; h.z = this.spot.z + Math.sin(t * 0.47 + 1) * 0.1;
      h.y = this.spot.y + this.lift + Math.sin(t * 1.1) * 0.05 + Math.sin(t * 1.9 + 2) * 0.02;
      h.yaw = this.yaw + Math.sin(t * 0.37) * 0.02;
      this.e.set(0.035 + Math.sin(t * 0.8) * 0.01, h.yaw, Math.sin(t * 0.9 + 1) * 0.014 - (this.crew.airborne ? 0.012 : 0), 'YXZ');
      this.crew.play(shot.act);
    } else {
      this.fly(dt, h);
      if (this.gone > 14) { this.clear(); return; }
    }
    h.q.setFromEuler(this.e);
    const model = this.model, open = this.state === 'hover' ? shot.doors : NONE;
    model.root.position.set(h.x, h.y, h.z).sub(origin);
    model.root.quaternion.copy(h.q);
    model.door += (open[0] - model.door) * Math.min(1, dt * 3.2);
    model.doorRight += (open[1] - model.doorRight) * Math.min(1, dt * 3.2);
    model.setNight(night);
    model.update(dt);
    this.crew.update(dt, h, this.down, origin);
    this.wash(dt, h);
    this.film(dt, shot, k, origin, aspect);
    this.share = this.state === 'hover' ? 1 : Math.max(0, this.share - dt / HAND_OVER);
  }

  /** Nose down and away over the valley. */
  private fly(dt: number, h: Hover): void {
    this.gone += dt;
    const g = this.gone, go = smooth((g - 0.6) / 3.2);
    this.speed.set(Math.sin(this.down) * 34 * go, 4.6 * smooth(g / 1.4) + 5 * go, Math.cos(this.down) * 34 * go);
    h.x += this.speed.x * dt; h.y += this.speed.y * dt; h.z += this.speed.z * dt;
    h.y = Math.max(h.y, this.ground(h.x, h.z) + 2 + Math.min(12, g * 4) * go);
    const off = angle(this.down - h.yaw);
    h.yaw += off * Math.min(1, dt * 0.9) * go;
    this.e.set(0.035 + 0.3 * go * (1 - 0.35 * smooth((g - 4) / 4)), h.yaw, -Math.max(-0.35, Math.min(0.35, off * 0.6)) * go, 'YXZ');
  }

  /** The rotor's wind: snow runs out over the ground in a ring and curls up at its edge. */
  private wash(dt: number, h: Hover): void {
    if (!this.puffs) return;
    const over = h.y - this.ground(h.x, h.z), force = Math.max(0, 1 - over / 11) * this.model.power;
    this.blown += dt * (this.fine ? WASH.fine : WASH.light) * force;
    while (this.blown >= 1) {
      this.blown--;
      const a = Math.random() * Math.PI * 2, r = 1.8 + Math.random() * 4.2, s = Math.sin(a), c = Math.cos(a), x = h.x + s * r, z = h.z + c * r, v = (5 + Math.random() * 5) * (0.5 + 0.5 * force), y = this.ground(x, z);
      const edge = r > 4 ? 2.6 : 0.5;
      this.puffs.puff(x, y + 0.12, z, s * v, edge * (0.6 + Math.random()) * force, c * v, 0.4 + Math.random() * 0.5, 1.8 + Math.random() * 2.6, 0.9 + Math.random() * 1.1);
      if (Math.random() < 0.35) this.puffs.flow(x, y + 0.06, z, s * v * 1.3, 0.1, c * v * 1.3, 0.16 + Math.random() * 0.14, 0.55);
    }
  }

  /** Where the camera is in this picture: it swings round the mast from one to the next, never through the hull. */
  private film(dt: number, shot: Shot, k: number, origin: THREE.Vector3, aspect: number): void {
    const { now, from } = this, t = this.time;
    const a = Math.atan2(shot.eye[0], shot.eye[2]), r = Math.hypot(shot.eye[0], shot.eye[2]);
    if (this.moved < MOVE) {
      const arc = Math.sin(Math.PI * k);
      now.a = from.a + angle(a - from.a) * k;
      now.r = from.r + (r - from.r) * k + arc * Math.max(0, 6 - Math.min(from.r, r)) * 0.55;
      now.y = from.y + (shot.eye[1] - from.y) * k;
      now.look.set(...shot.look).sub(from.look).multiplyScalar(k).add(from.look);
      now.fov = from.fov + (shot.fov - from.fov) * k;
    } else {
      now.a = a; now.r = r; now.y = shot.eye[1]; now.look.set(...shot.look); now.fov = shot.fov;
    }
    // On an upright screen: further back, and the helicopter over the words.
    const tall = Math.min(1, Math.max(0, (1.25 - aspect) / 0.8)), near = r < 5, back = 1 + tall * (near ? 0.7 : 0.55);
    // A hand holds it: it breathes.
    const sway = Math.sin(t * 0.31) * 0.035 + Math.sin(t * 0.83) * 0.006, rr = (now.r + Math.sin(t * 0.23) * now.r * 0.02) * back;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), ex = Math.sin(now.a + sway) * rr, ez = Math.cos(now.a + sway) * rr;
    const lookY = now.look.y - tall * (near ? 0.9 : 2.4);
    this.eye.set(this.spot.x + ex * c + ez * s, this.spot.y + now.y + Math.sin(t * 0.41) * 0.04, this.spot.z - ex * s + ez * c);
    this.eye.y = Math.max(this.eye.y, this.ground(this.eye.x, this.eye.z) + 0.55);
    this.at.set(this.spot.x + now.look.x * c + now.look.z * s, this.spot.y + lookY, this.spot.z - now.look.x * s + now.look.z * c);
    this.eye.sub(origin); this.at.sub(origin);
    this.q.setFromRotationMatrix(this.m.lookAt(this.eye, this.at, THREE.Object3D.DEFAULT_UP));
  }

  /** The camera is the scene's for the rest of the frame (or on its way over to the game's own place). */
  lead(camera: THREE.PerspectiveCamera): void {
    if (this.share <= 0 || this.lent) return;
    this.lent = true;
    this.keepP.copy(camera.position); this.keepQ.copy(camera.quaternion); this.keepFov = camera.fov;
    camera.updateWorldMatrix(true, false);
    camera.matrixWorld.decompose(this.gameP, this.gameQ, UNIT);
    const k = smooth(this.share);
    this.gameP.lerp(this.eye, k);
    this.gameQ.slerp(this.q, k);
    camera.fov += (this.now.fov - camera.fov) * k;
    if (camera.parent) {
      this.m.copy(camera.parent.matrixWorld).invert();
      camera.position.copy(this.gameP).applyMatrix4(this.m);
      this.m.decompose(this.at, this.pq, UNIT);
      camera.quaternion.copy(this.pq).multiply(this.gameQ);
    } else { camera.position.copy(this.gameP); camera.quaternion.copy(this.gameQ); }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  /** The camera back as the game had it. */
  giveBack(camera: THREE.PerspectiveCamera): void {
    if (!this.lent) return;
    this.lent = false;
    camera.position.copy(this.keepP); camera.quaternion.copy(this.keepQ);
    camera.fov = this.keepFov;
    camera.updateProjectionMatrix();
  }
}
const NONE = [0, 0] as const;
const UNIT = new THREE.Vector3();
