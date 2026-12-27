import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Ground, GroundSample } from '../terrain/Ground';

/**
 * The fall as a body, not a pose: point masses for the board (a rigid plate with both boots on it),
 * pelvis, hips, shoulders, head and hands, tied together by lengths and joint ranges and thrown with
 * whatever the rider had when the run ended. The legs are telescopes between hips and bindings (the
 * rider stays strapped in), the arms are ropes from the shoulders. Snow is a soft layer over a firm
 * floor: bodies sink into it, drag through it and are held up by it, so a fall in powder ploughs to
 * a stop in a few metres while one on hardpack slides and tumbles on.
 *
 * Position-based, fixed cost, no allocation after construction, deterministic.
 */
const NOSE = 0, TAIL = 1, TOE = 2, HEEL = 3, FOOT_F = 4, FOOT_B = 5;
const PELVIS = 6, HIP_F = 7, HIP_B = 8, SH_F = 9, SH_B = 10, HEAD = 11, HAND_F = 12, HAND_B = 13;
const N = 14;
const BOARD_END = 6;

/** Rest pose in the board frame (x toe, y up, z tail). */
const REST: readonly (readonly [number, number, number])[] = [
  [0, 0, -0.78], [0, 0, 0.78], [0.13, 0, 0], [-0.13, 0, 0], [-0.03, 0.15, -0.27], [-0.03, 0.15, 0.27],
  [0, 0.8, 0], [0, 0.8, -0.1], [0, 0.8, 0.1], [0, 1.24, -0.185], [0, 1.24, 0.185], [0.015, 1.49, 0],
  [0.22, 0.86, -0.42], [0.22, 0.86, 0.42],
];
const RADIUS = [0.02, 0.02, 0.02, 0.02, 0.07, 0.07, 0.15, 0.13, 0.13, 0.13, 0.13, 0.13, 0.06, 0.06];
const MASS = [1.2, 1.2, 1.2, 1.2, 4, 4, 16, 8, 8, 9, 9, 5, 2.5, 2.5];
/** Sliding friction on the firm base: an edge or a boot bites less than a jacket. */
const FRICTION = [0.3, 0.3, 0.45, 0.45, 0.5, 0.5, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7];
/** How deep a body sinks into loose snow at most, metres. */
const MAX_SINK = 0.45;
/** The rider's feet, as the rest of the game knows them, are this far under the centre of mass, metres. */
export const FEET = 0.4;
/** Snow this far over a part while the body is on its own ground is a wall or a roof the part has got into, not its floor. */
const OVERHEAD = 1.2;
/** Being pushed up out of the snow gives nobody more speed than this, m/s, or than they had. */
const PUSHED = 4;
const ITERATIONS = 4;
/** On a wall of rock: sliding friction, the most speed it gives a part back, and the most a part deep in it is let out by, m/s. */
const ON_ROCK = 0.4, OFF_ROCK = 1.2, OUT_OF_ROCK = 12;

/** Walls that hold every part of the body by itself: how deep a ball of radius r at height y is in the rock, the level way out in nx, nz (terrain/RockWalls). */
export interface Rock { nx: number; nz: number; around(x: number, y: number, z: number, r: number): number }

export interface RagdollThrow {
  /** Board yaw rate about the slope normal carried into the fall, rad/s. */
  spin: number;
  /** 0..1 how much of its speed the board loses at once (an impact, a dug-in nose). */
  brake: number;
  /** The edge trips: the board loses its sideways speed and the body goes on over it. */
  trip: boolean;
  /** Push on the upper body along the toe axis, m/s (toppling out of balance). */
  push: number;
  /** Rider body at the moment of the fall: lean from the board normal (rad, + toe), weight shift along the board (m, + nose), centre-of-mass height (m). */
  lean: number;
  fore: number;
  height: number;
}

export class Ragdoll {
  /** Board centre (world), its nose direction and its orientation (x toe, y up, z tail). */
  readonly boardPos = new Vector3();
  readonly forward = new Vector3(0, 0, -1);
  readonly boardQ = new Quaternion();
  /** Body in the board frame, for the rider model: pelvis, pelvis and chest orientation, [nose-side, tail-side] hand. */
  readonly hip = new Vector3();
  readonly pelvisQ = new Quaternion();
  readonly chestQ = new Quaternion();
  readonly hands: [Vector3, Vector3] = [new Vector3(), new Vector3()];
  /** Centre of mass (world) and its velocity. */
  readonly com = new Vector3();
  readonly comVel = new Vector3();
  /**
   * The fallen body as the walls of a tunnel or the glacier meet it: where its feet are and how it moves. What
   * they change here, the whole body goes along with in the next step.
   */
  readonly solid = { position: new Vector3(), velocity: new Vector3() };
  rock: Rock | null = null;
  // The face of rock each part is at this step: the way out of it, and where along that it has to stay (-Infinity: none).
  private readonly wx = new Float64Array(N);
  private readonly wz = new Float64Array(N);
  private readonly wd = new Float64Array(N).fill(-Infinity);
  /** Any part of the body or board is on (or in) the snow. */
  contact = false;
  /** Radians the torso has turned over so far. */
  tumble = 0;
  settled = false;

  private readonly p = new Float64Array(N * 3);
  private readonly q = new Float64Array(N * 3);
  private readonly v = new Float64Array(N * 3);
  private readonly w = new Float64Array(N);
  /** Cached ground under each particle: sample point, firm floor height there, normal, loose depth. */
  private readonly gx = new Float64Array(N);
  private readonly gz = new Float64Array(N);
  private readonly gh = new Float64Array(N);
  private readonly gn = new Float64Array(N * 3);
  private readonly gd = new Float64Array(N);
  private readonly push = new Float64Array(N);
  private readonly ca: number[] = [];
  private readonly cb: number[] = [];
  private readonly cmin: number[] = [];
  private readonly cmax: number[] = [];
  /** The ground under the centre of mass: point, height, normal, loose depth. */
  private readonly under = { x: 0, z: 0, h: 0, n: new Vector3(0, 1, 0), d: 0 };
  private readonly gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };
  private readonly high: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer', heightOnly: true };
  /** The body is under a roof: in a tunnel. */
  private roofed = false;
  private readonly ax = new Vector3();
  private readonly ay = new Vector3();
  private readonly az = new Vector3();
  private readonly bx = new Vector3();
  private readonly by = new Vector3();
  private readonly bz = new Vector3();
  private readonly t = new Vector3();
  private readonly m = new Matrix4();
  private readonly lastUp = new Vector3(0, 1, 0);
  private readonly reach = new Vector3();
  private frame = 0;
  private quiet = 0;
  private time = 0;
  private tone = 0;

  constructor() {
    let total = 0;
    for (let i = 0; i < N; i++) total += MASS[i]!;
    for (let i = 0; i < N; i++) this.w[i] = total / (N * MASS[i]!);
    const fix = (a: number, b: number): void => { const d = restLength(a, b); this.link(a, b, d, d); };
    // The board with both boots on it: one rigid piece.
    for (let a = 0; a < BOARD_END; a++) for (let b = a + 1; b < BOARD_END; b++) fix(a, b);
    // Pelvis, hips and shoulders: one torso. The head rides on the shoulders with a little give in the neck.
    for (let a = PELVIS; a <= SH_B; a++) for (let b = a + 1; b <= SH_B; b++) fix(a, b);
    fix(HEAD, SH_F); fix(HEAD, SH_B);
    this.link(HEAD, PELVIS, 0.6, restLength(HEAD, PELVIS));
    // Legs: strapped in, they fold and stretch but never let go or overreach.
    this.link(HIP_F, FOOT_F, 0.34, 0.89); this.link(HIP_B, FOOT_B, 0.34, 0.89);
    this.link(HIP_F, FOOT_B, 0.4, 1.12); this.link(HIP_B, FOOT_F, 0.4, 1.12);
    // The body does not fold through the board or through itself.
    this.link(PELVIS, TOE, 0.3, 9); this.link(PELVIS, HEEL, 0.3, 9);
    this.link(SH_F, FOOT_F, 0.4, 9); this.link(SH_B, FOOT_B, 0.4, 9);
    this.link(HEAD, FOOT_F, 0.4, 9); this.link(HEAD, FOOT_B, 0.4, 9);
    this.link(HEAD, NOSE, 0.3, 9); this.link(HEAD, TAIL, 0.3, 9);
    // Arms: loose from the shoulders.
    this.link(HAND_F, SH_F, 0.2, 0.56); this.link(HAND_B, SH_B, 0.2, 0.56);
    this.link(HAND_F, PELVIS, 0.24, 9); this.link(HAND_B, PELVIS, 0.24, 9);
    this.link(HAND_F, HEAD, 0.2, 9); this.link(HAND_B, HEAD, 0.2, 9);
  }

  private link(a: number, b: number, min: number, max: number): void {
    this.ca.push(a); this.cb.push(b); this.cmin.push(min); this.cmax.push(max);
  }

  /**
   * Begin a fall. pos: board contact point; forward / normal: board nose and base normal (unit,
   * perpendicular); vel: the rider's velocity.
   */
  /**
   * flipAxis, flipAngle, flipRate: a rider caught part way round a flip starts the fall as they were,
   * turned that far about that line (through a point 0.9 m above the board, as the flip is drawn) and
   * still turning, instead of being stood upright on the snow first.
   */
  start(pos: Vector3, forward: Vector3, normal: Vector3, vel: Vector3, th: RagdollThrow, flipAxis: Vector3 | null = null, flipAngle = 0, flipRate = 0): void {
    const fa = flipAxis !== null && (Math.abs(flipAngle) > 0.05 || Math.abs(flipRate) > 0.5) ? flipAxis : null;
    const fc = Math.cos(flipAngle), fs = Math.sin(flipAngle);
    const x = this.ax.crossVectors(forward, normal).normalize();
    const y = normal, z = this.az.copy(forward).negate();
    const lean = Math.max(-1, Math.min(1, th.lean));
    const cs = Math.cos(lean), sn = Math.sin(lean);
    const drop = Math.max(-0.25, Math.min(0.05, th.height - 1));
    const vLat = vel.dot(x);
    const speed = vel.length();
    for (let i = 0; i < N; i++) {
      const r = REST[i]!;
      let lx = r[0], ly = r[1], lz = r[2];
      if (i >= BOARD_END) {
        // The body as it was: crouched, shifted along the board and leaning.
        ly += drop; lz -= th.fore;
        const tx = lx * cs + ly * sn; ly = -lx * sn + ly * cs; lx = tx;
      }
      const k = i * 3;
      let rx = x.x * lx + y.x * ly + z.x * lz, ry = x.y * lx + y.y * ly + z.y * lz, rz = x.z * lx + y.z * ly + z.z * lz;
      let wx = 0, wy = 0, wz = 0;
      if (fa !== null) {
        // Turned about the flip's line through the pivot (Rodrigues), and carried on round it.
        const qx = rx - y.x * 0.9, qy = ry - y.y * 0.9, qz = rz - y.z * 0.9;
        const dot = (fa.x * qx + fa.y * qy + fa.z * qz) * (1 - fc);
        const cx = fa.y * qz - fa.z * qy, cy = fa.z * qx - fa.x * qz, cz = fa.x * qy - fa.y * qx;
        const tx = qx * fc + cx * fs + fa.x * dot, ty = qy * fc + cy * fs + fa.y * dot, tz = qz * fc + cz * fs + fa.z * dot;
        wx = flipRate * (fa.y * tz - fa.z * ty); wy = flipRate * (fa.z * tx - fa.x * tz); wz = flipRate * (fa.x * ty - fa.y * tx);
        rx = tx + y.x * 0.9; ry = ty + y.y * 0.9; rz = tz + y.z * 0.9;
      }
      this.p[k] = pos.x + rx; this.p[k + 1] = pos.y + ry; this.p[k + 2] = pos.z + rz;
      // Carried rotation: v = w x r about the slope normal.
      let vx = vel.x + th.spin * (y.y * rz - y.z * ry);
      let vy = vel.y + th.spin * (y.z * rx - y.x * rz);
      let vz = vel.z + th.spin * (y.x * ry - y.y * rx);
      if (i < BOARD_END) {
        const keep = 1 - th.brake;
        const lat = th.trip ? vLat : 0;
        vx = (vx - x.x * lat) * keep; vy = (vy - x.y * lat) * keep; vz = (vz - x.z * lat) * keep;
      } else if (i >= SH_F) {
        vx += x.x * th.push; vy += x.y * th.push; vz += x.z * th.push;
      }
      this.v[k] = vx + wx; this.v[k + 1] = vy + wy; this.v[k + 2] = vz + wz;
      this.gx[i] = Infinity;
    }
    // Hands go out toward the fall for the first moment, then the arms go loose.
    if (speed > 0.5) this.reach.copy(vel).divideScalar(speed); else this.reach.copy(x).multiplyScalar(Math.sign(th.push) || 1);
    this.tone = 1;
    this.frame = 0;
    this.quiet = 0;
    this.time = 0;
    this.tumble = 0;
    this.settled = false;
    this.contact = this.roofed = false;
    this.under.x = pos.x; this.under.h = pos.y; this.under.z = pos.z;
    this.lastUp.copy(normal);
    this.wd.fill(-Infinity);
    this.solve();
    this.publish(0);
  }

  /** Floating origin: shift everything by -offset. */
  rebase(offset: Vector3): void {
    for (let i = 0; i < N; i++) {
      const k = i * 3;
      this.p[k] = this.p[k]! - offset.x; this.p[k + 1] = this.p[k + 1]! - offset.y; this.p[k + 2] = this.p[k + 2]! - offset.z;
      this.gx[i] = Infinity;
    }
    this.under.x -= offset.x; this.under.h -= offset.y; this.under.z -= offset.z;
    this.boardPos.sub(offset);
    this.com.sub(offset);
    this.solid.position.sub(offset);
    this.wd.fill(-Infinity);
  }

  step(dt: number, ground: Ground, g: number): void {
    if (this.settled || dt <= 0) return;
    const p = this.p, q = this.q, v = this.v;
    this.time += dt;
    this.tone = Math.max(0, 1 - this.time / 0.55);
    this.frame++;
    this.yieldToWalls();
    const had = Math.hypot(this.solid.velocity.x, this.solid.velocity.y, this.solid.velocity.z);
    if (this.frame === 1) {
      // (a fall begins over the floor the board was on or over)
      this.under.h = this.look(ground, this.under.x, this.under.h, this.under.z); this.under.n.copy(this.gs.normal); this.under.d = looseness(this.gs);
      this.roofed = this.top(ground, this.under.x, this.under.z) > this.under.h + OVERHEAD;
    }
    const floor = this.look(ground, this.com.x, this.com.y, this.com.z);
    // Lying in the wall of a tunnel, the only snow known there is the roof's, high above: the body keeps to
    // the floor it was on till the wall has pushed it out, or its parts would be torn up to the roof.
    // (sunk into its floor's powder, the body is still on it)
    const buried = floor > this.com.y + OVERHEAD, walled = this.roofed && buried, over = walled || !buried;
    if (!walled) {
      this.under.x = this.com.x; this.under.z = this.com.z; this.under.h = floor; this.under.n.copy(this.gs.normal); this.under.d = looseness(this.gs);
      this.roofed = this.top(ground, this.com.x, this.com.z) > floor + OVERHEAD;
    }
    for (let i = 0; i < N; i++) {
      const k = i * 3;
      // Ground under each part: half the body is sampled afresh each step, the rest rides its last plane.
      if (((i + this.frame) & 1) === 0 || this.gx[i] === Infinity) {
        const s = this.gs, wall = this.look(ground, p[k]!, p[k + 1]!, p[k + 2]!) > p[k + 1]! + OVERHEAD && over;
        // (an arm in a tunnel's wall has the whole roof over it: it stays on the floor the body is on)
        const u = this.under, h = wall ? u.h : s.height, n = wall ? u.n : s.normal, depth = wall ? u.d : looseness(s);
        this.gx[i] = wall ? u.x : p[k]!; this.gz[i] = wall ? u.z : p[k + 2]!;
        this.gh[i] = h - depth; this.gd[i] = depth;
        this.gn[k] = n.x; this.gn[k + 1] = n.y; this.gn[k + 2] = n.z;
      }
      v[k + 1] = v[k + 1]! - g * dt;
      if (i >= HAND_F && this.tone > 0) {
        const a = 14 * this.tone * dt;
        v[k] = v[k]! + this.reach.x * a; v[k + 1] = v[k + 1]! + (this.reach.y + 0.5) * a; v[k + 2] = v[k + 2]! + this.reach.z * a;
      }
      // Loose snow: the deeper a part is in it, the harder it drags and the more it carries.
      const sunk = this.sunk(i, p[k]!, p[k + 1]!, p[k + 2]!);
      if (sunk > 0) {
        const sp = Math.hypot(v[k]!, v[k + 1]!, v[k + 2]!);
        // Snow also holds: below a yield force it does not flow at all, so a body comes to rest in it.
        const f = Math.max(0, 1 - (1.6 * g * sunk * dt) / Math.max(sp, 1e-6)) / (1 + dt * sunk * (4 + 1.1 * sp));
        v[k] = v[k]! * f; v[k + 1] = v[k + 1]! * f; v[k + 2] = v[k + 2]! * f;
        const lift = 1.5 * g * sunk * dt;
        v[k] = v[k]! + this.gn[k]! * lift; v[k + 1] = v[k + 1]! + this.gn[k + 1]! * lift; v[k + 2] = v[k + 2]! + this.gn[k + 2]! * lift;
      }
      q[k] = p[k]!; q[k + 1] = p[k + 1]!; q[k + 2] = p[k + 2]!;
      p[k] = p[k]! + v[k]! * dt; p[k + 1] = p[k + 1]! + v[k + 1]! * dt; p[k + 2] = p[k + 2]! + v[k + 2]! * dt;
      this.push[i] = 0;
      if (this.rock === null) continue;
      const deep = this.rock.around(p[k]!, p[k + 1]!, p[k + 2]!, RADIUS[i]!);
      if (deep <= 0) { this.wd[i] = -Infinity; continue; }
      const nx = this.wx[i] = this.rock.nx, nz = this.wz[i] = this.rock.nz, vn = v[k]! * nx + v[k + 2]! * nz;
      this.wd[i] = p[k]! * nx + p[k + 2]! * nz + Math.min(deep, (OUT_OF_ROCK + Math.max(0, -vn)) * dt);
    }
    this.solve();
    // Velocities from what the constraints and the floor left, then friction where the floor pushed back.
    const idt = 1 / dt;
    let contact = false, fastest = 0;
    // Lying in the snow the body stops rolling: after the first seconds everything touching it bleeds speed.
    const rest = this.time > 2 ? 1 / (1 + dt * (this.time - 2) * 3) : 1;
    for (let i = 0; i < N; i++) {
      const k = i * 3;
      let vx = (p[k]! - q[k]!) * idt, vy = (p[k + 1]! - q[k + 1]!) * idt, vz = (p[k + 2]! - q[k + 2]!) * idt;
      const pushed = this.push[i]!;
      if (pushed > 0) {
        contact = true;
        const nx = this.gn[k]!, ny = this.gn[k + 1]!, nz = this.gn[k + 2]!;
        const vn = vx * nx + vy * ny + vz * nz;
        let tx = vx - nx * vn, ty = vy - ny * vn, tz = vz - nz * vn;
        const vt = Math.hypot(tx, ty, tz);
        if (vt > 1e-6) {
          const f = Math.max(0, 1 - (FRICTION[i]! * pushed * idt) / vt) * rest;
          tx *= f; ty *= f; tz *= f;
        }
        // No bounce off snow, and no launch out of it (v is still the speed before this step's pushes).
        const up = Math.max(0, Math.min(vn, Math.max(PUSHED, Math.hypot(v[k]!, v[k + 1]!, v[k + 2]!))));
        vx = tx + nx * up; vy = ty + ny * up; vz = tz + nz * up;
      } else if (rest < 1 && this.sunk(i, p[k]!, p[k + 1]!, p[k + 2]!) > 0) {
        contact = true;
        vx *= rest; vy *= rest; vz *= rest;
      }
      if (this.wd[i]! > -Infinity) {
        // Along the stone it scrapes, off it nothing is thrown.
        const nx = this.wx[i]!, nz = this.wz[i]!, vn = vx * nx + vz * nz, took = Math.max(0, vn - (v[k]! * nx + v[k + 2]! * nz));
        let tx = vx - nx * vn, tz = vz - nz * vn;
        const vt = Math.hypot(tx, vy, tz), f = vt > 1e-6 ? Math.max(0, 1 - (ON_ROCK * Math.min(took, OUT_OF_ROCK)) / vt) : 0, off = Math.min(vn, OFF_ROCK);
        tx *= f; tz *= f; vy *= f;
        vx = tx + nx * off; vz = tz + nz * off;
      }
      v[k] = vx; v[k + 1] = vy; v[k + 2] = vz;
      fastest = Math.max(fastest, vx * vx + vy * vy + vz * vz);
    }
    this.contact = contact;
    this.publish(dt);
    // Nor does the snow throw the whole body: part in a wall, part out of it, it is freed, not flung.
    const has = this.comVel.length(), most = had + PUSHED;
    if (has > most) {
      const f = most / has;
      for (let k = 0; k < N * 3; k++) v[k] = v[k]! * f;
      this.comVel.multiplyScalar(f);
      this.solid.velocity.copy(this.comVel);
    }
    this.quiet = contact && fastest < 0.5 * 0.5 && this.comVel.lengthSq() < 0.3 * 0.3 ? this.quiet + dt : 0;
    if (this.quiet > 0.3 || this.time > 9) {
      this.settled = true;
      v.fill(0);
      this.comVel.set(0, 0, 0);
      this.solid.velocity.set(0, 0, 0);
    }
  }

  /** The ground at (x, z) into gs, and its height. Seen from just above y, so inside a tunnel its floor holds the body, not the snow up on the roof. */
  private look(ground: Ground, x: number, y: number, z: number): number {
    this.gs.probeY = y + 1;
    return ground.sample(x, z, this.gs).height;
  }

  /** The height of the snow on top at (x, z), whatever is under it. */
  private top(ground: Ground, x: number, z: number): number {
    this.high.probeY = undefined;
    return ground.sample(x, z, this.high).height;
  }

  /** What walls have done to `solid` since the last step is done to every part. */
  private yieldToWalls(): void {
    const { position: at, velocity: go } = this.solid, p = this.p, v = this.v;
    const x = at.x - this.com.x, y = at.y + FEET - this.com.y, z = at.z - this.com.z;
    const vx = go.x - this.comVel.x, vy = go.y - this.comVel.y, vz = go.z - this.comVel.z;
    if (Math.abs(x) + Math.abs(y) + Math.abs(z) + Math.abs(vx) + Math.abs(vy) + Math.abs(vz) < 1e-9) return;
    for (let k = 0; k < N * 3; k += 3) {
      p[k] = p[k]! + x; p[k + 1] = p[k + 1]! + y; p[k + 2] = p[k + 2]! + z;
      v[k] = v[k]! + vx; v[k + 1] = v[k + 1]! + vy; v[k + 2] = v[k + 2]! + vz;
    }
    this.com.set(at.x, at.y + FEET, at.z);
  }

  /** 0..1 how deep a part is in the loose layer over its cached ground plane. */
  private sunk(i: number, x: number, y: number, z: number): number {
    const d = this.gd[i]!;
    if (d < 0.03) return 0;
    const k = i * 3;
    const above = (x - this.gx[i]!) * this.gn[k]! + (y - this.gh[i]!) * this.gn[k + 1]! + (z - this.gz[i]!) * this.gn[k + 2]! - RADIUS[i]!;
    return above >= d ? 0 : Math.min(1, (d - above) / d);
  }

  private solve(): void {
    const p = this.p, w = this.w, nc = this.ca.length;
    for (let it = 0; it < ITERATIONS; it++) {
      for (let c = 0; c < nc; c++) {
        const a = this.ca[c]! * 3, b = this.cb[c]! * 3;
        const dx = p[b]! - p[a]!, dy = p[b + 1]! - p[a + 1]!, dz = p[b + 2]! - p[a + 2]!;
        const d = Math.hypot(dx, dy, dz);
        const want = d < this.cmin[c]! ? this.cmin[c]! : d > this.cmax[c]! ? this.cmax[c]! : d;
        if (want === d || d < 1e-9) continue;
        const wa = w[this.ca[c]!]!, wb = w[this.cb[c]!]!;
        const f = (d - want) / (d * (wa + wb));
        p[a] = p[a]! + dx * f * wa; p[a + 1] = p[a + 1]! + dy * f * wa; p[a + 2] = p[a + 2]! + dz * f * wa;
        p[b] = p[b]! - dx * f * wb; p[b + 1] = p[b + 1]! - dy * f * wb; p[b + 2] = p[b + 2]! - dz * f * wb;
      }
      // The firm floor under the loose snow.
      for (let i = 0; i < N; i++) {
        if (this.gx[i] === Infinity) continue;
        const k = i * 3;
        const nx = this.gn[k]!, ny = this.gn[k + 1]!, nz = this.gn[k + 2]!;
        const dist = (p[k]! - this.gx[i]!) * nx + (p[k + 1]! - this.gh[i]!) * ny + (p[k + 2]! - this.gz[i]!) * nz - RADIUS[i]!;
        if (dist < 0) {
          p[k] = p[k]! - nx * dist; p[k + 1] = p[k + 1]! - ny * dist; p[k + 2] = p[k + 2]! - nz * dist;
          this.push[i] = this.push[i]! - dist;
        }
      }
      // The rock beside it.
      if (this.rock !== null) for (let i = 0; i < N; i++) {
        const nx = this.wx[i]!, nz = this.wz[i]!, k = i * 3, dist = p[k]! * nx + p[k + 2]! * nz - this.wd[i]!;
        if (dist < 0) { p[k] = p[k]! - nx * dist; p[k + 2] = p[k + 2]! - nz * dist; }
      }
    }
  }

  /** Work out what the rest of the game reads: board pose, body in the board frame, centre of mass. */
  private publish(dt: number): void {
    const p = this.p;
    const x = this.ax.set(p[TOE * 3]! - p[HEEL * 3]!, p[TOE * 3 + 1]! - p[HEEL * 3 + 1]!, p[TOE * 3 + 2]! - p[HEEL * 3 + 2]!).normalize();
    const z = this.az.set(p[TAIL * 3]! - p[NOSE * 3]!, p[TAIL * 3 + 1]! - p[NOSE * 3 + 1]!, p[TAIL * 3 + 2]! - p[NOSE * 3 + 2]!).normalize();
    const y = this.ay.crossVectors(z, x).normalize();
    x.crossVectors(y, z);
    this.boardPos.set((p[0]! + p[3]!) * 0.5, (p[1]! + p[4]!) * 0.5, (p[2]! + p[5]!) * 0.5);
    this.forward.copy(z).negate();
    this.boardQ.setFromRotationMatrix(this.m.makeBasis(x, y, z));

    this.local(PELVIS, this.hip);
    this.local(HAND_F, this.hands[0]);
    this.local(HAND_B, this.hands[1]);
    // Torso axes in the board frame: z from the nose-side to the tail-side joint, y up the spine, x out of the chest.
    const spine = this.local(SH_F, this.t).add(this.local(SH_B, this.bx)).multiplyScalar(0.5).sub(this.hip);
    this.by.copy(spine);
    this.orient(HIP_F, HIP_B, this.pelvisQ);
    this.by.copy(spine);
    this.orient(SH_F, SH_B, this.chestQ);

    let mx = 0, my = 0, mz = 0, ux = 0, uy = 0, uz = 0, total = 0;
    for (let i = 0; i < N; i++) {
      const k = i * 3, m = MASS[i]!;
      mx += p[k]! * m; my += p[k + 1]! * m; mz += p[k + 2]! * m;
      ux += this.v[k]! * m; uy += this.v[k + 1]! * m; uz += this.v[k + 2]! * m;
      total += m;
    }
    this.com.set(mx / total, my / total, mz / total);
    this.comVel.set(ux / total, uy / total, uz / total);
    this.solid.position.copy(this.com).y -= FEET;
    this.solid.velocity.copy(this.comVel);
    if (dt > 0) {
      // Tumbling: how far the spine has swung since the last step, in the world.
      const up = this.t.set(
        (p[SH_F * 3]! + p[SH_B * 3]!) * 0.5 - p[PELVIS * 3]!,
        (p[SH_F * 3 + 1]! + p[SH_B * 3 + 1]!) * 0.5 - p[PELVIS * 3 + 1]!,
        (p[SH_F * 3 + 2]! + p[SH_B * 3 + 2]!) * 0.5 - p[PELVIS * 3 + 2]!).normalize();
      this.tumble += Math.acos(Math.max(-1, Math.min(1, up.dot(this.lastUp))));
      this.lastUp.copy(up);
    }
  }

  /** Quaternion of the frame whose z runs from part a to part b and whose y is nearest `this.by` (board frame). */
  private orient(a: number, b: number, out: Quaternion): void {
    const z = this.bz.copy(this.local(b, this.bx)).sub(this.local(a, this.t)).normalize();
    const y = this.by.addScaledVector(z, -this.by.dot(z)).normalize();
    const x = this.bx.crossVectors(y, z);
    out.setFromRotationMatrix(this.m.makeBasis(x, y, z));
  }

  /** A part's position in the board frame. Uses ax/ay/az as set by publish(). */
  private local(i: number, out: Vector3): Vector3 {
    const k = i * 3;
    const dx = this.p[k]! - this.boardPos.x, dy = this.p[k + 1]! - this.boardPos.y, dz = this.p[k + 2]! - this.boardPos.z;
    return out.set(
      dx * this.ax.x + dy * this.ax.y + dz * this.ax.z,
      dx * this.ay.x + dy * this.ay.y + dz * this.ay.z,
      dx * this.az.x + dy * this.az.y + dz * this.az.z);
  }
}

/** How deep a body sinks into this snow, metres. */
function looseness(s: GroundSample): number {
  return Math.min(MAX_SINK, Math.max(0, s.depth ?? (s.surface === 'powder' ? 0.6 : 0)));
}

function restLength(a: number, b: number): number {
  const p = REST[a]!, q = REST[b]!;
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}
