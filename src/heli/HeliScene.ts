import * as THREE from 'three';
import type { SnowPuffs } from '../living/SnowPuffs';
import type { GhostRiders } from '../render/GhostRiders';
import { HeliCrew, type Act, type Hover , type Crew } from './HeliCrew';
import { HeliModel } from './HeliModel';
import { pushOut } from '../living/Vehicles';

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
/** So far from the rider it may be put down somewhere else unseen (m), and how fast it flies on (m/s). */
const UNSEEN = 600, CRUISE = 52;
/** How far the helicopter is from the start, and the ring it is looked for in (m). */
const NEAR = 13, FAR = 26;
/** Snow blown up by the rotor, puffs a second. */
const WASH = { fine: 95, light: 60 };

const smooth = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * t * (t * (6 * t - 15) + 10); };
const angle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

type State = 'off' | 'hover' | 'leave' | 'ferry' | 'wait' | 'lent';

/**
 * The menu's scene: a helicopter hovers just over the snow beside the start, its crew gets out, and
 * every point of the menu looks at it from another side. `aim(point)` picks the picture; `lead(camera)`
 * lends the camera to it for a frame and `giveBack(camera)` returns it, so whatever moves the
 * camera otherwise never notices. With `leave()` the helicopter climbs away and the view glides over
 * to where the game has its camera by then.
 *
 * It is the same helicopter all day: `send(spot)` has it fly on to a pull-out down the mountain, set
 * down and wait there, and `open()` lifts it off again under the menu for a rider who stopped by.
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
  private close = false;
  /** Where the camera stands round the rider, and where it is on its way to (rad, 0 = straight down the hill). */
  private orbit = 0;
  private round = 0;
  /** The picture of the rider, in the helicopter's frame like the others: worked out every frame it is up. */
  private readonly rider = { eye: [0, 0, 0] as [number, number, number], look: [0, 0, 0] as [number, number, number], fov: 34, hover: 1.1, act: 'strap', doors: [0, 1] } satisfies Shot;
  private readonly hover: Hover = { x: 0, y: 0, z: 0, yaw: 0, q: new THREE.Quaternion() };
  private time = 0;
  /** Since the camera set off for this picture (s), and where it set off from: bearing, distance, height round the mast. */
  private moved = Infinity;
  private readonly from = { a: 0, r: 0, y: 0, look: new THREE.Vector3(), fov: 45, lift: 0, wide: 1 };
  private readonly now = { a: 0, r: 0, y: 0, look: new THREE.Vector3(), fov: 45, wide: 1 };
  private lift = 0;
  private gone = 0;
  /** Where it waits next, and the way down the hill from there. */
  private readonly goal = { x: 0, z: 0, down: 0, set: false };
  private readonly was = new THREE.Vector3();
  /** The snow over the rough height, where it was last known. */
  private over = 0;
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

  /** ground: the snow's height; NaN where it is not made yet (only ever asked far from the rider). */
  constructor(private readonly ground: (x: number, z: number) => number, /** About how high the mountain is there, always known. */ private readonly rough: (x: number, z: number) => number, crew: Crew, private readonly puffs: SnowPuffs | null, private readonly fine: boolean) {
    this.model = new HeliModel(fine);
    this.crew = new HeliCrew(crew, ground, puffs, fine);
    this.group.add(this.model.root, this.crew.group);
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
    if (this.state === 'hover' || this.state === 'lent') return;
    let best = Infinity;
    for (let r = NEAR; r <= FAR; r += 3) for (const side of [1, -1]) for (let a = 0.7; a <= 2.3; a += 0.2) {
      const b = down + side * a, px = x + Math.sin(b) * r, pz = z + Math.cos(b) * r, h = this.ground(px, pz);
      let low = h, high = h;
      for (let k = 0; k < 8; k++) { const g = this.ground(px + Math.sin(k * 0.785) * 5, pz + Math.cos(k * 0.785) * 5); low = Math.min(low, g); high = Math.max(high, g); }
      const cost = high - low + r * 0.03;
      if (cost < best) { best = cost; this.spot.set(px, h, pz); }
    }
    this.down = down;
    this.yaw = parked(down);
    this.goal.set = false;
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
    if (!this.close) this.turn();
    this.point = point;
  }

  /** Look at the rider instead, close, whatever the point: at the jacket ('front') or down on the board ('back'); '' = no more. */
  set portrait(from: '' | 'front' | 'back') {
    if (from) this.round = ROUND[from];
    if ((from !== '') === this.close) return;
    this.turn();
    this.close = from !== '';
    this.orbit = this.round;
  }

  /** The view leaves for another picture. */
  private turn(): void {
    Object.assign(this.from, { a: this.now.a, r: this.now.r, y: this.now.y, fov: this.now.fov, wide: this.now.wide });
    this.from.look.copy(this.now.look);
    this.from.lift = this.lift;
    this.moved = this.time > 0 && this.state === 'hover' ? 0 : Infinity;
  }

  /** Fly on to (x, z) and wait there on its skids; false if it can't now. Far from the rider it is simply there. */
  send(x: number, z: number, down: number, rider: THREE.Vector3): boolean {
    const off = this.state === 'off', there = Math.hypot(x - rider.x, z - rider.z) > UNSEEN * 0.8;
    if (this.state === 'lent' || (off && !there)) return false;
    Object.assign(this.goal, { x, z, down, set: true });
    const unseen = off || (this.state === 'ferry' || this.state === 'wait') && Math.hypot(this.hover.x - rider.x, this.hover.z - rider.z) > UNSEEN;
    if (!unseen || !there) {
      if (this.state === 'wait') { this.state = 'ferry'; this.gone = 0; this.speed.set(0, 0, 0); this.crew.play('none'); }
      return true;
    }
    this.crew.clear();
    this.hover.x = x; this.hover.z = z; this.hover.y = NaN;
    this.settle();
    return true;
  }

  /** On its skids at the goal. */
  private settle(): void {
    this.state = 'wait';
    this.share = 0;
    this.down = this.goal.down;
    this.yaw = this.hover.yaw = parked(this.down);
    this.spot.set(this.goal.x, this.hover.y, this.goal.z);
    this.goal.set = false;
  }

  /** The rider has stopped beside it: it lifts off into the pictures of the menu, and the view glides over to them. */
  open(): void {
    if (this.state !== 'wait') return;
    this.state = 'hover';
    const s = SHOTS[this.point];
    Object.assign(this.from, { a: Math.atan2(s.eye[0], s.eye[2]), r: Math.hypot(s.eye[0], s.eye[2]), y: s.eye[1], fov: s.fov, lift: 0, wide: 1 });
    this.from.look.set(...s.look);
    this.moved = 0;
  }

  /** It is somebody else's to fly from here on (until clear()): its model, where it is and the way it points (world). */
  release(): { model: HeliModel; position: THREE.Vector3; yaw: number } {
    this.state = 'lent';
    this.share = 0;
    this.crew.play('none');
    return { model: this.model, position: new THREE.Vector3(this.hover.x, this.hover.y, this.hover.z), yaw: this.hover.yaw };
  }

  /** Solid while it stands: a rider who runs into it is put back outside. True on a hit. */
  push(pos: THREE.Vector3, vel: THREE.Vector3): boolean {
    const h = this.hover;
    if (this.state !== 'wait' || pos.y > h.y + 3 || Math.abs(pos.x - h.x) > 6 || Math.abs(pos.z - h.z) > 6) return false;
    return pushOut(pos, vel, h.x, h.z, h.yaw, 1.15, 2.4, 0, 0);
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
    this.goal.set = false;
    this.model.root.visible = false;
    this.crew.clear();
  }

  /** Once a frame. origin: the world point the drawing is centred on. night: 0 day .. 1 night. rider: where the game is watched from, world. */
  update(dt: number, origin: THREE.Vector3, night: number, aspect: number, rider: THREE.Vector3): void {
    if (this.state === 'off') return;
    if (this.state === 'lent') {
      // Somebody flies it: whoever had got out rides away.
      const h = this.hover, r = this.model.root;
      h.x = r.position.x + origin.x; h.y = r.position.y + origin.y; h.z = r.position.z + origin.z;
      h.q.copy(r.quaternion);
      this.crew.update(dt, h, this.down, origin);
      return;
    }
    this.time += dt;
    if (this.close) this.pose(dt, rider, aspect);
    const shot: Shot = this.close ? this.rider : SHOTS[this.point], h = this.hover, t = this.time;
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
      this.spin(dt, 1);
    } else if (this.state === 'wait') {
      if (!this.stand(h)) return;
      this.crew.play('huddle');
      this.spin(dt, 0.45);
    } else {
      this.spin(dt, 1);
      if (this.state === 'leave') {
        this.fly(dt, h);
        if (this.gone > 5 && this.goal.set) this.state = 'ferry';
        else if (this.gone > 14) { this.clear(); return; }
      } else this.ferry(dt, h);
    }
    h.q.setFromEuler(this.e);
    const model = this.model, open = this.state === 'hover' ? shot.doors : this.state === 'wait' ? SHOTS.ride.doors : NONE;
    model.root.position.set(h.x, h.y, h.z).sub(origin);
    model.root.quaternion.copy(h.q);
    model.door += (open[0] - model.door) * Math.min(1, dt * 3.2);
    model.doorRight += (open[1] - model.doorRight) * Math.min(1, dt * 3.2);
    model.setNight(night);
    const off = this.share > 0 ? 0 : Math.hypot(h.x - rider.x, h.y - rider.y, h.z - rider.z);
    model.update(dt, off);
    this.crew.update(dt, h, this.down, origin, off);
    this.wash(dt, h);
    this.share = this.state === 'hover' ? Math.min(1, this.share + dt / HAND_OVER) : Math.max(0, this.share - dt / HAND_OVER);
    if (this.share > 0) this.film(shot, k, origin, aspect);
  }

  private spin(dt: number, to: number): void { this.model.power += (to - this.model.power) * Math.min(1, dt * 0.8); }

  /** Down on its skids; false while the snow there is still being made. */
  private stand(h: Hover): boolean {
    if (h.y !== h.y) {
      h.y = this.spot.y = this.ground(h.x, h.z);
      if (h.y !== h.y) return false;
      this.model.root.visible = true;
      this.model.power = 0.45;
    }
    const s = Math.sin(h.yaw), c = Math.cos(h.yaw), y = this.ground(h.x, h.z);
    const pitch = Math.atan2(this.ground(h.x - s * 1.4, h.z - c * 1.4) - this.ground(h.x + s * 1.4, h.z + c * 1.4), 2.8), roll = Math.atan2(this.ground(h.x + c, h.z - s) - this.ground(h.x - c, h.z + s), 2);
    if (y === y && pitch === pitch && roll === roll) { h.y = this.spot.y = y + 0.02; this.e.set(pitch, h.yaw, roll, 'YXZ'); }
    return true;
  }

  /** On to where it waits next: up, across at height, a flare, and down on the spot. */
  private ferry(dt: number, h: Hover): void {
    this.gone += dt;
    const g = this.goal, v = this.speed, dx = g.x - h.x, dz = g.z - h.z, d = Math.hypot(dx, dz), known = this.ground(h.x, h.z), there = this.ground(g.x, g.z), rough = this.rough(h.x, h.z);
    if (known === known) this.over += (known - rough - this.over) * Math.min(1, dt * 2);
    const under = known === known ? known : rough + this.over;
    this.was.copy(v);
    // As fast as it can still stop from, and not before it is clear of the snow.
    const sp = Math.min(CRUISE, Math.sqrt(2 * 5 * d) * 0.8, d * 0.9) * smooth((this.gone - 1.2) / 3), k = Math.min(1, dt * 1.1);
    v.x += ((d > 0.01 ? dx / d : 0) * sp - v.x) * k; v.z += ((d > 0.01 ? dz / d : 0) * sp - v.z) * k;
    let y = d > 200 ? under + 48 : there + (d < 3 ? 0 : 3 + (d - 3) * 0.23);
    if (d <= 200) y = Math.max(y, under + Math.min(12, d * 0.4 - 1));
    if (y !== y) y = under + 48; // (no snow there yet: it waits over the spot)
    const sink = d < 3 ? 0.6 + Math.max(0, h.y - under) * 0.5 : 34;
    v.y += (Math.max(-sink, Math.min(10, (y - h.y) * 0.9)) - v.y) * Math.min(1, dt * 1.6);
    if (d < 3) { v.x = dx * 1.2; v.z = dz * 1.2; }
    h.x += v.x * dt; h.y += v.y * dt; h.z += v.z * dt;
    if (known === known) h.y = Math.max(h.y, known + 0.02);
    const fast = Math.hypot(v.x, v.z), off = angle((fast > 9 ? Math.atan2(v.x, v.z) : parked(g.down)) - h.yaw), turn = Math.max(-0.9, Math.min(0.9, off * 1.1)) * smooth(this.gone / 1.5);
    h.yaw += turn * dt;
    // Nose down to gather speed, up in the flare; banked into the turn.
    const push = dt > 0 ? ((v.x - this.was.x) * Math.sin(h.yaw) + (v.z - this.was.z) * Math.cos(h.yaw)) / dt : 0, lean = Math.min(1, dt * 2);
    this.e.x += (0.03 + Math.max(-0.22, Math.min(0.24, push * 0.035)) + fast * 0.002 - this.e.x) * lean;
    this.e.z += (-turn * Math.min(1, fast / 25) * 0.45 - this.e.z) * lean;
    this.e.y = h.yaw;
    if (d < 0.6 && Math.abs(off) < 0.05 && there === there && h.y - there < 0.06) { h.x = g.x; h.z = g.z; this.settle(); }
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
    const over = h.y - this.ground(h.x, h.z);
    if (over !== over) return;
    const force = Math.max(0, 1 - over / 11) * this.model.power;
    this.blown += dt * (this.fine ? WASH.fine : WASH.light) * force;
    while (this.blown >= 1) {
      this.blown--;
      const a = Math.random() * Math.PI * 2, r = 1.8 + Math.random() * 4.2, s = Math.sin(a), c = Math.cos(a), x = h.x + s * r, z = h.z + c * r, v = (5 + Math.random() * 5) * (0.5 + 0.5 * force), y = this.ground(x, z);
      const edge = r > 4 ? 2.6 : 0.5;
      this.puffs.puff(x, y + 0.12, z, s * v, edge * (0.6 + Math.random()) * force, c * v, 0.4 + Math.random() * 0.5, 1.8 + Math.random() * 2.6, 0.9 + Math.random() * 1.1);
      if (Math.random() < 0.35) this.puffs.flow(x, y + 0.06, z, s * v * 1.3, 0.1, c * v * 1.3, 0.16 + Math.random() * 0.14, 0.55);
    }
  }

  /** The rider at the start, from where `orbit` is by now. */
  private pose(dt: number, rider: THREE.Vector3, aspect: number): void {
    this.orbit += (this.round - this.orbit) * Math.min(1, dt * 2.6);
    const a = this.down + this.orbit, y = this.ground(rider.x, rider.z), tall = Math.min(1, Math.max(0, (1.25 - aspect) / 0.8)), far = 4.5 + 3 * tall;
    this.local(rider.x + Math.sin(a) * far, y + 2.1, rider.z + Math.cos(a) * far, this.rider.eye);
    this.local(rider.x, y + 0.8 - 1.3 * tall, rider.z, this.rider.look);
  }
  /** A point of the world in the helicopter's frame. */
  private local(x: number, y: number, z: number, out: [number, number, number]): void {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), dx = x - this.spot.x, dz = z - this.spot.z;
    out[0] = dx * c - dz * s; out[1] = y - this.spot.y; out[2] = dx * s + dz * c;
  }

  /** Where the camera is in this picture: it swings round the mast from one to the next, never through the hull. */
  private film(shot: Shot, k: number, origin: THREE.Vector3, aspect: number): void {
    const { now, from } = this, t = this.time;
    const a = Math.atan2(shot.eye[0], shot.eye[2]), r = Math.hypot(shot.eye[0], shot.eye[2]), wide = this.close ? 0 : 1;
    if (this.moved < MOVE) {
      const arc = Math.sin(Math.PI * k);
      now.a = from.a + angle(a - from.a) * k;
      now.r = from.r + (r - from.r) * k + arc * Math.max(0, 6 - Math.min(from.r, r)) * 0.55;
      now.y = from.y + (shot.eye[1] - from.y) * k;
      now.look.set(...shot.look).sub(from.look).multiplyScalar(k).add(from.look);
      now.fov = from.fov + (shot.fov - from.fov) * k;
      now.wide = from.wide + (wide - from.wide) * k;
    } else {
      now.a = a; now.r = r; now.y = shot.eye[1]; now.look.set(...shot.look); now.fov = shot.fov; now.wide = wide;
    }
    // On an upright screen: further back, and the helicopter over the words.
    // (`wide` 0: the rider's picture sees to that itself, and is so far from the mast that less of a sway will do)
    const tall = now.wide * Math.min(1, Math.max(0, (1.25 - aspect) / 0.8)), hand = 0.2 + 0.8 * now.wide, near = r < 5, back = 1 + tall * (near ? 0.7 : 0.55);
    // A hand holds it: it breathes.
    const sway = (Math.sin(t * 0.31) * 0.035 + Math.sin(t * 0.83) * 0.006) * hand, rr = (now.r + Math.sin(t * 0.23) * now.r * 0.02 * hand) * back;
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
/** How it stands on a slope: the camera of the first picture looks down the hill past its nose. */
function parked(down: number): number {
  const s = SHOTS.ride;
  return angle(down - Math.atan2(s.look[0] - s.eye[0], s.look[2] - s.eye[2]) + 0.12);
}
const NONE = [0, 0] as const;
/** On the side the rider's chest is turned to; the board stands on its heel edge, so its deck is only seen from up the hill. */
const ROUND = { front: 0.55, back: 2.6 } as const;
const UNIT = new THREE.Vector3();
