import { Matrix4, Quaternion, Vector3 } from 'three';

/** The mountain as a snowmobile feels it, by world position. Nothing here may wait or allocate. */
export interface SledWorld {
  /** Height of the snow, for somebody at height `y` (in a tunnel: its floor). NaN: not known yet. */
  height(x: number, z: number, y: number): number;
  /** Something solid within `r` at height `y`? */
  solid(x: number, z: number, r: number, y: number): boolean;
  /** 0 packed or ice .. 1 deep powder. */
  loose(x: number, z: number): number;
  /** Walls that are no snow to stand on (ice faces, a tunnel's sides) push it out and take its speed into them. */
  walls(body: { position: Vector3; velocity: Vector3 }): void;
}

/** What the hands ask for: gas and brake 0..1, `steer` -1..1, + to the left. */
export interface SledHands { gas: number; brake: number; steer: number; /** To a stop and stay there: braking never backs it up. */ halt?: boolean }

const G = 9.81;
/** Flat out on packed snow and in deep powder, and backing up (m/s). */
export const TOP = 28, TOP_DEEP = 23, TOP_BACK = 4;
/** The engine's pull from a standstill, and what the track can hold of the machine's weight (climbs of ~42°). */
const PULL = 12, HOLD = 0.92;
/** Skis' and track's touch down, m ahead of and behind the middle, and half the way between the skis. */
const FRONT = 1, BACK = 1.15, HALF = 0.42;
/** The bar's full lock, rad. */
export const LOCK = 0.55;

const UP = new Vector3(0, 1, 0);

/**
 * How a snowmobile moves over the mountain: pulled by its track as far as the snow holds it, steered
 * by its skis, drifting where the snow is loose, thrown by lips and landing on its springs. It
 * climbs what a snowboarder would have to hike, stands still where it is left, and slides along
 * whatever it cannot go through. Pure state in world space; nothing is allocated after construction.
 */
export class SledDrive {
  /** On the snow, midway along the track. */
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  /** Which way it points on the level (Stance.yawOf). */
  yaw = 0;
  /** As it stands: +z ahead, +x to its left. */
  readonly q = new Quaternion();
  /** The snow's own way up under it, smoothed. */
  readonly up = new Vector3(0, 1, 0);
  /** The skis' turn now (rad), the springs' travel (m), the track's way (m). */
  steer = 0;
  squash = 0;
  roll = 0;
  /** Along its own nose, and sideways to the left, m/s. */
  speed = 0;
  slip = 0;
  /** Off the snow, and for how long. */
  air = false;
  airTime = 0;
  /** This step: how hard it came down, or ran into something (m/s); 0 if not. */
  landed = 0;
  bumped = 0;
  /** What it drives on: 0 packed .. 1 deep. */
  loose = 0;
  /** How far it leans into a turn (rad, + to its left). */
  lean = 0;
  private squashV = 0;
  private backFor = 0;
  private readonly f = new Vector3();
  private readonly left = new Vector3();
  private readonly n = new Vector3(0, 1, 0);
  private readonly t = new Vector3();
  private readonly m = new Matrix4();
  private readonly free = { x: 0, z: 0 };

  constructor(private readonly world: SledWorld) {}

  /** Put it down at (x, z), pointing along `yaw`; `y`: about how high that is. */
  place(x: number, y: number, z: number, yaw: number): void {
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.up.copy(UP);
    this.steer = this.squash = this.squashV = this.speed = this.slip = this.lean = this.airTime = this.backFor = 0;
    this.air = false;
    const h = this.ground(y);
    if (h === h) this.position.y = h;
    this.up.copy(this.n);
    this.stand();
  }

  step(dt: number, hands: SledHands): void {
    const p = this.position, v = this.velocity, w = this.world;
    this.landed = this.bumped = 0;
    // The bar follows the hands; the faster it goes, the less it is turned.
    const lock = LOCK / (1 + Math.abs(this.speed) / 30);
    this.steer += (clamp(hands.steer, -1, 1) * lock - this.steer) * Math.min(1, dt * 9);
    const wish = this.steer / lock;
    const k = w.loose(p.x, p.z);
    if (k === k) this.loose += (k - this.loose) * Math.min(1, dt * 6);
    if (this.air) this.fly(dt, wish); else this.drive(dt, hands, wish);

    p.addScaledVector(v, dt);
    this.clear(dt);
    w.walls(this as { position: Vector3; velocity: Vector3 });
    const h = this.ground(p.y);
    if (h === h) this.touch(dt, h);
    else if (!this.air) v.y = Math.min(v.y, 0); // (snow not known: as it was)

    // The springs: pushed down by a landing, back up and a little over.
    this.squashV += (-this.squash * 210 - this.squashV * 17) * dt;
    this.squash = clamp(this.squash + this.squashV * dt, -0.05, 0.14);
    this.roll += (this.air ? Math.max(this.speed, hands.gas * 20) : this.speed + hands.gas * this.loose * 3) * dt;
    if (this.roll > 1e4) this.roll -= 1e4;
    // In loose snow the driver lays it over into the turn; on packed snow it stays flat.
    const over = this.air ? 0 : wish * Math.min(1, Math.abs(this.speed) / 11) * (0.05 + 0.24 * this.loose);
    this.lean += (over - this.lean) * Math.min(1, dt * 5);
    this.stand();
  }

  private axes(): void {
    // Ahead and to the left, along the snow.
    const f = this.f.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)), n = this.up;
    f.addScaledVector(n, -f.dot(n)).normalize();
    this.left.crossVectors(n, f);
  }

  private drive(dt: number, hands: SledHands, wish: number): void {
    const v = this.velocity, n = this.up, loose = this.loose;
    this.axes();
    const f = this.f, left = this.left;
    let vf = v.dot(f), vl = v.dot(left);
    const flat = Math.max(0.2, n.y), hold = HOLD * G * flat, gf = -G * f.y, gl = -G * left.y;
    const gas = clamp(hands.gas, 0, 1), halt = hands.halt === true, brake = clamp(hands.brake, 0, 1), top = TOP + (TOP_DEEP - TOP) * loose;
    // Brake to a stop; held on, it backs up.
    this.backFor = !halt && brake > 0.3 && gas < 0.1 && vf < 0.4 ? this.backFor + dt : 0;
    const back = this.backFor > 0.3;
    let pull = 0, drag = 0;
    if (gas > 0.02 && !back) pull = Math.min(hold, gas * PULL * Math.max(0, 1 - Math.max(0, vf) / (top * (0.35 + 0.65 * gas))));
    if (back) pull = -Math.min(hold, 5 * Math.max(0, 1 + vf / TOP_BACK));
    // Snow in the way, the track dragging without gas, and the brake: they slow it, never push it.
    const quick = Math.abs(vf);
    drag = 0.35 + 0.8 * loose + quick * 0.02 + (back ? 0 : (1 - gas) * (2.2 + 0.24 * quick) + brake * 10 * (1 - 0.25 * loose));
    // (the brake also takes up what the slope pulls: it stops in a few seconds on a steep face too)
    drag = Math.min(drag, hold) + (back ? 0 : brake * Math.max(0, gf * Math.sign(vf)));
    vf += (pull + gf) * dt;
    // (at rest without gas its track grips: it stays where it is left, on any slope it could climb)
    const grip = Math.abs(vf) < (halt ? 1.5 : 0.5) && gas < 0.05 && !back ? hold : drag;
    vf = toward(vf, 0, grip * dt);
    // Sideways the skis and the track hold, up to a point; loose snow and full gas let the tail run out.
    const side = (17 - 7.5 * loose) * flat * (1 - 0.3 * gas * Math.abs(wish));
    vl += gl * dt;
    vl = toward(vl, 0, Math.min(side, 2 + Math.abs(gl) + Math.abs(vl) * 14) * dt);
    v.copy(f).multiplyScalar(vf).addScaledVector(left, vl);
    // It goes round as its skis point: tightly when slow, wide when fast, and backing up the other way.
    const round = Math.min(Math.abs(vf) / 3.6, 1.75 / (1 + Math.abs(vf) / 24));
    this.yaw = wrap(this.yaw + wish * Math.sign(vf) * round * dt);
    this.speed = vf; this.slip = vl;
  }

  private fly(dt: number, wish: number): void {
    const v = this.velocity;
    this.airTime += dt;
    v.y -= G * dt;
    this.yaw = wrap(this.yaw + wish * 0.7 * dt);
    // The nose comes down with the flight, and near the snow it lines up with it.
    this.axes();
    this.speed = v.dot(this.f); this.slip = v.dot(this.left);
    const flat = Math.hypot(v.x, v.z), dip = clamp(v.y / Math.max(6, flat), -0.5, 0.5) * 0.7;
    this.t.set(Math.sin(this.yaw) * dip, 1, Math.cos(this.yaw) * dip).normalize();
    this.up.lerp(this.t, Math.min(1, dt * 1.6));
    // (off a bank the driver puts their weight across: it comes level sideways well before it lands)
    this.up.addScaledVector(this.left, -this.up.dot(this.left) * Math.min(1, dt * 4)).normalize();
  }

  /** The height of the snow under the middle, and in `n` its way up under skis and track. NaN: not known. */
  private ground(y: number): number {
    const { x, z } = this.position, w = this.world, s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const mid = w.height(x, z, y);
    // (ahead is (-s, -c), left is (-c, s))
    const fl = w.height(x - s * FRONT - c * HALF, z - c * FRONT + s * HALF, y), fr = w.height(x - s * FRONT + c * HALF, z - c * FRONT - s * HALF, y);
    const bl = w.height(x + s * BACK - c * HALF, z + c * BACK + s * HALF, y), br = w.height(x + s * BACK + c * HALF, z + c * BACK - s * HALF, y);
    let front = (fl + fr) / 2, back = (bl + br) / 2;
    if (!(mid + front + back === mid + front + back)) return mid;
    // Over an edge the skis hang free, the weight is on the track: it tips only once its middle is over.
    front = Math.max(front, mid + ((mid - back) * FRONT) / BACK - 0.1);
    back = Math.max(back, mid - 1.6);
    const rise = (front - back) / (FRONT + BACK), side = clamp((fl - fr + bl - br) / (4 * HALF), -1.2, 1.2);
    // Up = across the slope ahead and the slope to the left.
    this.n.set(s * rise + c * side, 1, c * rise - s * side).normalize();
    // A dip shorter than itself it bridges.
    return Math.max(mid, Math.min(mid + 0.25, (front * BACK + back * FRONT) / (FRONT + BACK)));
  }

  private touch(dt: number, h: number): void {
    const p = this.position, v = this.velocity, n = this.n, over = p.y - h;
    if (this.air) {
      if (over < 2.5 && over > 0) this.up.lerp(n, Math.min(1, dt * 7)).normalize();
      if (over > 0) return;
      const hit = -v.dot(n);
      this.air = false;
      this.airTime = 0;
      if (hit > 0) { v.addScaledVector(n, hit); this.landed = hit; this.squashV += Math.min(3.2, hit * 0.45); }
      p.y = h;
      this.up.lerp(n, 0.6).normalize();
      return;
    }
    // Thrown by a lip: the snow falls away faster than it can follow.
    if (over > 0.09 && v.dot(n) > 0.6 || over > 0.3) { this.air = true; this.airTime = 0; return; }
    if (over < 0) this.squashV += Math.min(0.6, -over * 5) * (Math.abs(this.speed) > 3 ? 1 : 0.3);
    // (a bank as high as a bumper is run up in a moment, not in one frame)
    p.y = over < -0.25 ? p.y + Math.max(0.25, -over * Math.min(1, dt * 30)) : h;
    this.up.lerp(n, Math.min(1, dt * 16)).normalize();
    // Its way follows the snow at the same pace.
    const pace = v.length();
    v.addScaledVector(n, -v.dot(n));
    const now = v.length();
    if (now > 0.01) v.multiplyScalar(pace / now);
  }

  /** Trees, rocks and huts: out of them, and along them with what speed is left. */
  private clear(dt: number): void {
    const p = this.position, v = this.velocity, w = this.world;
    for (let end = 1; end >= -1; end -= 2) for (let tries = 0; tries < 3; tries++) {
      const ox = -Math.sin(this.yaw) * 0.85 * end, oz = -Math.cos(this.yaw) * 0.85 * end, x = p.x + ox, z = p.z + oz;
      if (!w.solid(x, z, 0.45, p.y + 0.6)) break;
      const { free } = this;
      free.x = free.z = 0;
      for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6, sx = Math.sin(a), sz = Math.cos(a); if (!w.solid(x + sx * 0.5, z + sz * 0.5, 0.45, p.y + 0.6)) { free.x += sx; free.z += sz; } }
      let d = Math.hypot(free.x, free.z);
      if (d < 0.01) { free.x = -ox; free.z = -oz; d = Math.hypot(ox, oz); }
      const nx = free.x / d, nz = free.z / d, into = -(v.x * nx + v.z * nz);
      p.x += nx * 0.12; p.z += nz * 0.12;
      if (into <= 0) continue;
      this.bumped = Math.max(this.bumped, into);
      // (a little of it comes back, as from a bumper)
      const back = into + Math.min(1.2, into * 0.15);
      v.x += nx * back; v.z += nz * back;
      // The nose is turned the way that is free.
      if (end > 0) this.yaw = wrap(this.yaw + clamp(ox * nz - oz * nx, -1, 1) * -Math.min(0.5, dt * (2 + into)));
    }
  }

  private stand(): void {
    this.axes();
    this.m.makeBasis(this.left, this.up, this.f);
    this.q.setFromRotationMatrix(this.m);
    if (Math.abs(this.lean) > 1e-4) this.q.multiply(leanQ.setFromAxisAngle(AHEAD, -this.lean));
  }
}
const AHEAD = new Vector3(0, 0, 1), leanQ = new Quaternion();

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
const toward = (x: number, to: number, by: number): number => (x > to ? Math.max(to, x - by) : Math.min(to, x + by));
const wrap = (a: number): number => (a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a);
