import * as THREE from 'three';

/** What the arms are doing on foot: carrying a ball, winding up, throwing, bending down for snow and forming it, or forming it on the move. */
export const enum Act { Carry, Wind, Throw, Scoop, Pack }
/** Seconds from the start of the throw to the ball leaving the hand. */
export const LAUNCH = 0.12;
/** Where the ball leaves the hand, from the walker's feet: ahead, up, to the right, metres (a full throw, standing). */
export const RELEASE = [0.5, 1.69, 0.39] as const;
/** The same to the right for a throw of `power` 0..1: a soft one comes further round the side, the body leans out of its way less. */
export const releaseSide = (power: number): number => RELEASE[2] + 0.17 * (1 - power);

/** A foot on the ground, seen from the walker: x ahead, y the snow under it against the snow under the body, z to the right, metres. */
export interface FootPlace {
  x: number; y: number; z: number;
  /** Turned out from where the body faces (rad, + left), tipped (+ toes up), and how high it is off the snow, metres. */
  yaw: number; tilt: number; lift: number;
  /** 1 = the body stands on it, 0 = in the air. */
  down: number;
  /** The snow under the sole: rise toward the toes, and toward its right edge. */
  grade: number; bank: number;
}

/** What the body on foot is doing (FootMotion works it out). */
export interface WalkPose {
  /** Left, right. */
  feet: [FootPlace, FootPlace];
  /** Through the stride, rad: the left foot is furthest forward, and lands, at pi/2. */
  phase: number;
  /** 0 standing .. 1 going, how fast (m/s), which way against where the body faces (rad, + left), and how fast it turns (rad/s, + left). */
  going: number; speed: number; way: number; turn: number;
  /** Rise of the snow the way the body goes. */
  grade: number;
  /** How deep the boots go into loose snow, m. */
  sink: number;
  /** The arms: what they do, seconds into it, how hard the throw (0..1), the aim above level (rad), and how much of a ball is in the hand. */
  act: Act; t: number; power: number; pitch: number; ball: number;
  /** Rocked by a hit: ahead, to the right (rad or so). */
  hitX: number; hitZ: number;
}

/** The body's own measures, metres. */
export interface Measures { thigh: number; shin: number; upper: number; fore: number; shoulderY: number; shoulderZ: number; /** Ankle over the sole; the ball of the foot ahead of the ankle, the heel behind it. */ ankle: number; ball: number; heel: number }

// A pose is a row of numbers, so that any two can be mixed. Angles in the tables in degrees.
/** Hips off their place (ahead, up, right); hips turned (+ left), tipped forward, to the left; chest the same three. */
const HX = 0, HY = 1, HZ = 2, PY = 3, PP = 4, PR = 5, CY = 6, CL = 7, CR = 8;
/**
 * Arms, left then right, seven numbers each: the way the upper arm points in the chest's frame
 * (ahead, up, out to its side), the bend of the elbow, the arm turned out about its own length
 * (0 = the forearm bends forward and up, 90 with the arm out sideways = straight up, more = laid back
 * for the throw), the palm turned down from facing inward, and the wrist (+ bent toward the palm).
 */
const ARM_L = 9, ARM_R = 16, ARM = 7;
/** Hands led to a point: how much, then the point (ahead, up from the snow, right). Left, right. */
const TO_L = 23, TO_R = 27, N = 31;

type ArmKey = readonly [number, number, number, number, number, number, number];
interface Key { hx?: number; hy?: number; hz?: number; py?: number; pp?: number; pr?: number; cy?: number; cl?: number; cr?: number; L: ArmKey; R: ArmKey; toL?: readonly [number, number, number, number]; toR?: readonly [number, number, number, number] }
const RAD = Math.PI / 180;

function row(k: Key): Float32Array {
  const o = new Float32Array(N);
  o.set([k.hx ?? 0, k.hy ?? 0, k.hz ?? 0, (k.py ?? 0) * RAD, (k.pp ?? 0) * RAD, (k.pr ?? 0) * RAD, (k.cy ?? 0) * RAD, (k.cl ?? 0) * RAD, (k.cr ?? 0) * RAD]);
  for (const [at, a] of [[ARM_L, k.L], [ARM_R, k.R]] as const) {
    const n = Math.hypot(a[0], a[1], a[2]);
    o.set([a[0] / n, a[1] / n, a[2] / n, a[3] * RAD, a[4] * RAD, a[5] * RAD, a[6] * RAD], at);
  }
  if (k.toL) o.set(k.toL, TO_L);
  if (k.toR) o.set(k.toR, TO_R);
  return o;
}

/** Key poses at their times, read smoothly in between (each passes through its neighbours' slope, so nothing stops at a key). */
class Track {
  private readonly at: number[]; private readonly rows: Float32Array[];
  constructor(...keys: readonly (readonly [number, Key])[]) { this.at = keys.map((k) => k[0]); this.rows = keys.map((k) => row(k[1])); }
  read(t: number, out: Float32Array): void {
    const { at, rows } = this, last = at.length - 1;
    if (t <= at[0]!) { out.set(rows[0]!); return; }
    if (t >= at[last]!) { out.set(rows[last]!); return; }
    let i = 0;
    while (t >= at[i + 1]!) i++;
    const t0 = at[i]!, t1 = at[i + 1]!, h = t1 - t0, u = (t - t0) / h, u2 = u * u, u3 = u2 * u;
    const a = rows[i]!, b = rows[i + 1]!, p = i > 0 ? rows[i - 1]! : null, q = i + 1 < last ? rows[i + 2]! : null;
    const hp = p ? t0 - at[i - 1]! : 1, hq = q ? at[i + 2]! - t1 : 1;
    const A = 2 * u3 - 3 * u2 + 1, B = u3 - 2 * u2 + u, C = -2 * u3 + 3 * u2, D = u3 - u2;
    for (let k = 0; k < N; k++) {
      const d = (b[k]! - a[k]!) / h, d0 = p ? (a[k]! - p[k]!) / hp : 0, d1 = q ? (q[k]! - b[k]!) / hq : 0;
      // Harmonic mean of the slopes on both sides: smooth, and never past a key it should stop at.
      const m0 = p && d0 * d > 0 ? (2 * d0 * d) / (d0 + d) : 0, m1 = q && d1 * d > 0 ? (2 * d1 * d) / (d1 + d) : 0;
      out[k] = A * a[k]! + B * h * m0 + C * b[k]! + D * h * m1;
    }
  }
}

const HANG: ArmKey = [0.02, -0.96, 0.24, 20, -8, 15, 6];
/** The ball lies in the hand, forearm up in front of the hip. */
const HOLD: ArmKey = [0.08, -0.95, 0.24, 78, -4, -55, 0];

/** Drawing back: the hand drops, goes back and up behind the head while the body turns side-on and sits onto the back leg; the other arm finds the target. */
const DRAWN: Key = { hx: -0.12, hy: -0.09, py: -36, cy: -78, cl: -7, cr: -9, L: [0.2, 0.02, 0.96, 16, 0, 60, 0], R: [-0.32, 0.03, 0.92, 96, 84, 60, -25] };
const WOUND: Key = { hx: -0.16, hy: -0.13, py: -40, cy: -86, cl: -11, cr: -13, L: [0.14, 0.14, 0.97, 10, 0, 65, 0], R: [-0.44, 0.1, 0.88, 104, 94, 60, -35] };
const WIND = new Track(
  [0, { L: HANG, R: HOLD }],
  [0.13, { hx: -0.04, hy: -0.05, py: -24, cy: -34, cl: 5, cr: -3, L: [0.5, -0.62, 0.3, 62, -12, 25, 0], R: [-0.28, -0.88, 0.4, 42, 5, 40, 0] }],
  [0.25, { hx: -0.09, hy: -0.08, py: -40, cy: -64, cl: -1, cr: -6, L: [0.42, -0.18, 0.85, 34, -5, 45, 0], R: [-0.5, -0.4, 0.77, 62, 40, 55, -15] }],
  [0.38, DRAWN], [0.75, WOUND],
);
/**
 * The throw, from the ground up: the front foot lands, the hips turn, the chest follows, the forearm
 * is left lying back until the elbow has come through, then whips straight, and the ball is gone.
 * The arm runs on down across the body to the other hip.
 */
const THROW = new Track(
  [0, WOUND],
  [0.045, { hx: -0.03, hy: -0.12, py: -22, cy: -70, cl: 0, cr: -2, L: [0.3, 0, 0.92, 42, -10, 60, 0], R: [-0.4, 0.12, 0.9, 102, 125, 70, -45] }],
  [0.085, { hx: 0.08, hy: -0.12, py: 2, cy: -32, cl: 13, cr: 14, L: [-0.02, -0.5, 0.82, 92, -20, 40, 0], R: [-0.1, 0.14, 0.96, 88, 150, 80, -50] }],
  [LAUNCH, { hx: 0.12, hy: -0.13, py: 12, pp: 5, cy: 4, cl: 20, cr: 22, L: [-0.25, -0.76, 0.5, 112, -22, 20, 0], R: [0.12, 0.28, 0.93, 34, 114, 90, -12] }],
  [0.165, { hx: 0.18, hy: -0.15, py: 24, pp: 14, cy: 31, cl: 35, cr: 18, L: [-0.4, -0.8, 0.46, 104, -12, 20, 0], R: [0.82, -0.02, 0.42, 14, 45, 110, 45] }],
  [0.26, { hx: 0.2, hy: -0.17, py: 30, pp: 24, cy: 47, cl: 43, cr: 10, L: [-0.56, -0.7, 0.44, 74, 0, 20, 0], R: [0.68, -0.68, -0.24, 26, -20, 95, 35] }],
  [0.4, { hx: 0.17, hy: -0.14, py: 26, pp: 20, cy: 40, cl: 36, cr: 7, L: [-0.42, -0.8, 0.42, 52, 0, 20, 0], R: [0.56, -0.79, -0.22, 40, -32, 70, 15] }],
  [0.62, { hx: 0.05, hy: -0.04, py: 8, cy: 10, cl: 11, L: [-0.04, -0.95, 0.27, 28, -4, 15, 0], R: [0.2, -0.95, 0.2, 38, -14, 30, 0] }],
);
const PRESS_L: ArmKey = [0.36, -0.88, 0.22, 98, -52, 0, 0], PRESS_R: ArmKey = PRESS_L, APART: ArmKey = [0.32, -0.88, 0.28, 92, -40, 0, 0];
/** Down on bent knees, one hand on the knee, the other through the snow; up again, the ball pressed between both gloves, a turn, and once more. */
const SCOOP = new Track(
  [0, { L: HANG, R: HANG }],
  [0.3, { hx: -0.08, hy: -0.43, py: -10, pp: 32, cy: 10, cl: 66, cr: -8, L: [0.5, -0.8, 0.3, 50, -10, 40, 0], R: [0.8, -0.6, 0.15, 12, -10, 20, 0], toL: [0.85, 0.3, 0.46, -0.16], toR: [1, 0.4, 0.09, 0.22] }],
  [0.46, { hx: -0.05, hy: -0.46, py: -4, pp: 34, cy: 16, cl: 72, cr: -10, L: [0.5, -0.8, 0.3, 50, -10, 40, 0], R: [0.8, -0.6, 0.1, 16, -20, -20, 20], toL: [0.85, 0.3, 0.44, -0.16], toR: [1, 0.5, 0.05, 0.06] }],
  [0.78, { hy: -0.08, cl: 15, cy: 2, L: APART, R: APART }],
  [0.92, { hy: -0.03, cl: 9, L: PRESS_L, R: PRESS_R }],
  [1.02, { hy: -0.03, cl: 8, cy: -4, L: APART, R: [0.3, -0.88, 0.26, 100, -40, 40, 0] }],
  [1.12, { hy: -0.02, cl: 8, cy: 3, L: PRESS_L, R: PRESS_R }],
  [1.22, { cl: 6, L: PRESS_L, R: PRESS_R }],
  [1.5, { L: HANG, R: HOLD }],
);
/** Formed on the move: only the arms. */
const PACK = new Track(
  [0, { L: HANG, R: HANG }], [0.24, { L: APART, R: APART }], [0.36, { L: PRESS_L, R: PRESS_R }], [0.47, { L: APART, R: [0.3, -0.88, 0.26, 100, -40, 40, 0] }],
  [0.58, { L: PRESS_L, R: PRESS_R }], [0.66, { L: PRESS_L, R: PRESS_R }], [0.95, { L: HANG, R: HOLD }],
);

const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
const smooth = (x: number): number => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const DOWN = new THREE.Vector3(0, -1, 0), Y = new THREE.Vector3(0, 1, 0);

/** How far the hips turn from where the body faces toward where it goes (`way`, + left), rad. */
export function hipTurn(way: number): number {
  const back = smooth((Math.abs(way) - 1.7) / 0.5); // backwards they face the other way along the same line
  return clamp(way * 0.6, -0.85, 0.85) * (1 - back) + clamp((way - Math.sign(way) * Math.PI) * 0.6, -0.85, 0.85) * back;
}

/**
 * The body off the board: hips, chest, legs and arms of a rider who walks, runs, winds up, throws
 * and forms the next ball. Everything is worked out as joint angles, so hands move on arcs and no
 * joint bends further than a real one; acts flow into each other by letting what is left of the old
 * pose die away. Frame: x where the rider faces, y up from the snow, z to the right; 0 = left, 1 = right.
 * Nothing is allocated per frame.
 */
export class WalkBody {
  readonly hip = new THREE.Vector3();
  readonly pelvisQ = new THREE.Quaternion();
  readonly chestQ = new THREE.Quaternion();
  readonly ankles = [new THREE.Vector3(), new THREE.Vector3()];
  /** The boots: toes along x, sole down. */
  readonly footQ = [new THREE.Quaternion(), new THREE.Quaternion()];
  /** Which way each knee bends. */
  readonly kneeTo = [new THREE.Vector3(), new THREE.Vector3()];
  readonly elbows = [new THREE.Vector3(), new THREE.Vector3()];
  readonly hands = [new THREE.Vector3(), new THREE.Vector3()];
  /** The gloves: fingers along z, thumb to the side of the other hand's x, palm toward -y. */
  readonly gloveQ = [new THREE.Quaternion(), new THREE.Quaternion()];
  /** Where the eyes look (a direction). */
  readonly look = new THREE.Vector3(1, 0, 0);
  /** The ball in the hand, and how big it is (0 none .. 1). */
  readonly ball = new THREE.Vector3();
  ballSize = 0;
  /** How deep it stands in the snow, metres. */
  sink = 0;
  /** What the arms are at, and how much the ball is between both hands (0..1). */
  doing = Act.Carry;
  both = 0;

  private readonly gait = new Float32Array(N);
  private readonly key = new Float32Array(N);
  /** The pose as shown, how it was a frame ago, and what is left of the last act's pose and its speed. */
  private readonly now = new Float32Array(N);
  private readonly was = new Float32Array(N);
  private readonly wasV = new Float32Array(N);
  private readonly rest = new Float32Array(N);
  private readonly restV = new Float32Array(N);
  private primed = false;
  private act = -1; private actT = 0;
  private time = 0;
  private weight = 0;
  private hipY = 0;
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly u = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly f = new THREE.Vector3();
  private readonly thumb = new THREE.Vector3();
  private readonly palm = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly t = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly palms = [new THREE.Vector3(), new THREE.Vector3()];

  constructor(private readonly is: Measures) {}

  /** Starts afresh: the next pose is taken up at once. */
  reset(): void { this.primed = false; this.act = -1; }

  update(dt: number, w: WalkPose): void {
    this.time += dt;
    this.sink = w.sink; this.doing = w.act;
    this.stride(w);
    // The act's own pose, over the stride. A body that is running keeps its hips for the running.
    const fresh = w.act !== this.act || w.t < this.actT - 1e-4;
    this.act = w.act; this.actT = w.t;
    const { now, gait, key } = this;
    let on = 0;
    if (w.act === Act.Wind) { WIND.read(w.t, key); on = 1; }
    else if (w.act === Act.Throw) { THROW.read(w.t, key); on = 1 - smooth((w.t - 0.42) / 0.2); }
    else if (w.act === Act.Scoop) { SCOOP.read(w.t, key); on = 1 - smooth((w.t - 1.2) / 0.3); }
    else if (w.act === Act.Pack) { PACK.read(w.t, key); on = smooth(w.t / 0.2) * (1 - smooth((w.t - 0.66) / 0.28)); }
    this.weight = on;
    const run = smooth((w.speed - 0.5) / 1.5) * w.going, soft = w.act === Act.Throw ? 0.6 + 0.4 * w.power : 1;
    const legs = w.act === Act.Pack ? 0 : on * (1 - 0.75 * run) * soft, trunk = w.act === Act.Pack ? 0 : on * soft;
    for (let k = 0; k < N; k++) {
      const share = k <= PR ? legs : k <= CR ? trunk : on;
      now[k] = gait[k]! + (key[k]! - gait[k]!) * share;
    }
    // Leaning into the run stays under a throw; the throwing shoulders turn less when the hips cannot help.
    if (on > 0 && run > 0) { now[CL] = now[CL]! * (1 - 0.2 * run * trunk) + gait[CL]! * 0.35 * run * trunk; now[CY] = now[CY]! * (1 - 0.32 * run * trunk); }
    if (w.act === Act.Wind || w.act === Act.Throw) now[CL] = now[CL]! - w.pitch * 0.35 * trunk; // aiming high leans back
    // Rocked by a hit: the chest goes with the ball, the hips a little against it, the arms fly up.
    const hx = clamp(w.hitX, -1, 1), hz = clamp(w.hitZ, -1, 1), hit = Math.min(1, Math.hypot(hx, hz) * 2.2);
    this.settle(dt, fresh);
    if (hit > 0.01) {
      now[CL] = now[CL]! + hx * 0.9; now[CR] = now[CR]! - hz * 0.9; now[HX] = now[HX]! - hx * 0.08; now[HZ] = now[HZ]! - hz * 0.08; now[HY] = now[HY]! - hit * 0.06;
      for (const a of [ARM_L, ARM_R]) { now[a] = now[a]! + (0.15 - now[a]!) * hit * 0.6; now[a + 1] = now[a + 1]! + (-0.35 - now[a + 1]!) * hit * 0.7; now[a + 2] = now[a + 2]! + (0.9 - now[a + 2]!) * hit * 0.7; }
    }
    this.build(dt, w);
  }

  /** The stride itself (and standing about), as a pose. */
  private stride(w: WalkPose): void {
    const g = this.gait, a = w.going * smooth(w.speed / 0.9), v = w.speed;
    const jog = smooth((v - 1.7) / 1.3) * a, sprint = smooth((v - 3.5) / 2) * a, idle = 1 - a, t = this.time;
    // Backwards the legs swing the other way round under the same arms.
    const way = 1 - 2 * smooth((Math.abs(w.way) - 1.7) / 0.5);
    const sin = Math.sin(w.phase) * a * way, late = Math.sin(w.phase - 0.3) * a * way, cos = Math.cos(w.phase) * a;
    const breathe = Math.sin(t * 1.7), shift = Math.sin(t * 0.43) * idle;
    g.fill(0);
    g[HX] = 0.02 * a + 0.05 * jog + 0.05 * sprint;
    // Walking the body rides highest over the standing leg; running it sinks onto it and flies between.
    g[HY] = -0.012 - 0.01 * a - 0.045 * jog - 0.02 * sprint + breathe * 0.003 * idle + a * ((1 - jog) * 0.014 * Math.cos(2 * w.phase) - jog * (0.03 + 0.008 * sprint) * Math.cos(2 * (w.phase - 0.35)));
    g[HZ] = cos * (0.026 - 0.016 * jog) + shift * 0.022;
    g[PY] = hipTurn(w.way) * a - sin * (0.12 + 0.05 * jog) + shift * 0.03;
    g[PP] = 0.04 * a + 0.06 * jog;
    g[PR] = cos * 0.055 + shift * 0.035;
    const accel = clamp(w.turn, -4, 4);
    g[CY] = hipTurn(w.way) * a * 0.32 + sin * (0.13 + 0.09 * jog + 0.05 * sprint) + accel * 0.045 - shift * 0.03;
    g[CL] = 0.05 + 0.045 * a + 0.11 * jog + 0.1 * sprint + breathe * 0.006 + clamp(w.grade, -0.6, 0.8) * (w.grade > 0 ? 0.3 : 0.2) * a - jog * 0.02 * Math.cos(2 * (w.phase - 0.2));
    g[CR] = -cos * 0.02 + accel * 0.02 * a - shift * 0.03 + Math.sin(w.way) * 0.06 * a * (1 - 0.5 * jog);
    for (let i = 0; i < 2; i++) {
      const at = i === 0 ? ARM_L : ARM_R, side = i === 0 ? -1 : 1;
      // Each arm swings with the other leg, the forearm a little behind the upper arm.
      const fwd = side * sin, lag = side * late;
      const holds = i === 1 ? 1 - 0.75 * jog : 0, still = 1 - 0.45 * holds;
      const ang = (0.03 + 0.34 * fwd * still) * (1 - jog) + jog * (-0.24 - 0.05 * sprint + (0.52 + 0.24 * sprint) * fwd) + idle * (0.02 * Math.sin(t * 0.9 + i * 2) + 0.02);
      const wide = 0.24 + 0.07 * jog + 0.015 * breathe * idle;
      g[at] = Math.sin(ang) * Math.cos(wide); g[at + 1] = -Math.cos(ang) * Math.cos(wide); g[at + 2] = Math.sin(wide);
      const bend = 0.34 + 0.2 * Math.max(0, lag) * (1 - jog) + jog * (1.24 + 0.1 * sprint + 0.26 * lag);
      g[at + 3] = bend + (1.36 - bend) * holds;
      g[at + 4] = -0.14 - jog * (0.32 + 0.25 * lag); // running, the hand comes in toward the middle as it comes forward
      g[at + 5] = 0.26 - 1.2 * holds;
      g[at + 6] = 0.1 - 0.12 * lag;
    }
  }

  /** Let what is left of the pose before die away, so that any act flows out of any other from where the body is. */
  private settle(dt: number, fresh: boolean): void {
    const { now, was, wasV, rest, restV } = this;
    const first = !this.primed;
    if (first) { rest.fill(0); restV.fill(0); wasV.fill(0); this.primed = true; }
    else if (fresh) for (let k = 0; k < N; k++) { rest[k] = was[k]! - now[k]!; restV[k] = wasV[k]!; }
    const w = this.act === Act.Throw ? 30 : this.act === Act.Wind ? 15 : 12, e = Math.exp(-w * dt);
    for (let k = 0; k < N; k++) {
      const x = rest[k]!, j = restV[k]! + w * x;
      rest[k] = (x + j * dt) * e; restV[k] = (restV[k]! - j * w * dt) * e;
      now[k] = now[k]! + rest[k]!;
      if (!first && dt > 0) wasV[k] = (now[k]! - was[k]!) / dt;
      was[k] = now[k]!;
    }
  }

  private build(dt: number, w: WalkPose): void {
    const p = this.now, is = this.is, stand = is.thigh + is.shin;
    // Feet: the boot turned, tipped on its heel or toes, and laid on the slope; the ankle follows from what it stands on.
    for (let i = 0; i < 2; i++) {
      const f = w.feet[i]!, tip = f.tilt, tilt = tip + Math.atan(f.grade) * f.down, side = this.footQ[i]!;
      side.setFromAxisAngle(Y, f.yaw).multiply(this.q.setFromAxisAngle(this.t.set(0, 0, 1), tilt)).multiply(this.q.setFromAxisAngle(this.t.set(1, 0, 0), -Math.atan(f.bank) * f.down * 0.7));
      // On its toes it turns about the ball of the foot, heel down about the heel.
      const pivot = tip < 0 ? is.ball : -is.heel;
      this.t.set(-pivot, is.ankle, 0).applyQuaternion(side);
      const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
      this.ankles[i]!.set(f.x + pivot * c + this.t.x, f.y + pivot * f.grade * f.down + f.lift - w.sink + this.t.y, f.z - pivot * s + this.t.z);
    }
    // Hips over the feet: between them when standing, and never higher than both legs reach.
    const L = this.ankles[0]!, R = this.ankles[1]!, idle = 1 - w.going;
    const base = Math.min(w.feet[0].y, w.feet[1].y) * 0.75 - w.sink;
    let y = base + is.ankle + stand * 0.985 + p[HY]!;
    this.pelvisQ.setFromEuler(EUL.set(-p[PR]!, 0, -p[PP]!)).multiply(this.q2.setFromAxisAngle(Y, p[PY]!));
    const hx = p[HX]! + (L.x + R.x) * 0.5 * idle * 0.6, hz = p[HZ]! + (L.z + R.z) * 0.5 * idle * 0.6;
    let low = y;
    for (let i = 0; i < 2; i++) {
      const a = this.ankles[i]!, down = w.feet[i]!.down;
      this.t.set(0, 0, i === 0 ? -0.1 : 0.1).applyQuaternion(this.pelvisQ);
      const far = Math.hypot(a.x - hx - this.t.x, a.z - hz - this.t.z), reach = stand * 0.988;
      const top = a.y + Math.sqrt(Math.max(0.04, reach * reach - far * far)) - this.t.y;
      if (top < y) low = Math.min(low, y + (top - y) * down);
    }
    y = low;
    this.hipY = dt === 0 || Math.abs(this.hipY - y) > 0.4 ? y : this.hipY + (y - this.hipY) * (1 - Math.exp(-dt * (y < this.hipY ? 45 : 22)));
    this.hip.set(hx, this.hipY, hz);
    for (let i = 0; i < 2; i++) {
      // A leg that would not reach takes the foot along.
      this.t.set(0, 0, i === 0 ? -0.1 : 0.1).applyQuaternion(this.pelvisQ).add(this.hip);
      const a = this.ankles[i]!, d = a.distanceTo(this.t), most = stand * 0.998;
      if (d > most) a.lerp(this.t, 1 - most / d);
      // Knees go the way between hips and toes, a little out.
      const f = w.feet[i]!, yaw = f.yaw * 0.6 + p[PY]! * 0.4;
      this.kneeTo[i]!.set(Math.cos(yaw), 0.15, -Math.sin(yaw) + (i === 0 ? -0.1 : 0.1));
    }
    // Chest: turned about the spine, then leaned as seen from outside.
    this.t.set(-p[CR]!, 0, -p[CL]!);
    const lean = this.t.length();
    this.chestQ.identity();
    if (lean > 1e-5) this.chestQ.setFromAxisAngle(this.t.multiplyScalar(1 / lean), lean);
    this.chestQ.multiply(this.q.setFromAxisAngle(Y, p[CY]!));
    for (let i = 0; i < 2; i++) this.arm(i, w);
    this.throwBall(w);
    // Eyes ahead where the aim is, wandering a little when nothing goes on, down at the snow while the hand is in it.
    const calm = (1 - this.weight) * idle, t = this.time;
    const yaw = (Math.sin(t * 0.31) * 0.4 + Math.sin(t * 0.83) * 0.12) * calm + clamp(w.turn, -4, 4) * 0.09 + hipTurn(w.way) * 0.1 * w.going;
    const dip = w.act === Act.Scoop ? smooth(w.t / 0.2) * (1 - smooth((w.t - 1.05) / 0.35)) : w.act === Act.Pack ? 0.35 * this.weight : 0;
    const up = clamp(w.pitch, -0.4, 0.5) * 0.8 - 0.06 - dip * 0.75 + clamp(w.hitX, -0.6, 0.6) * -0.8;
    this.t.set(Math.cos(yaw) * Math.cos(up), Math.sin(up), -Math.sin(yaw) * Math.cos(up));
    this.look.lerp(this.t, dt === 0 ? 1 : 1 - Math.exp(-dt * 11)).normalize();
  }

  private arm(i: number, w: WalkPose): void {
    const p = this.now, is = this.is, at = i === 0 ? ARM_L : ARM_R, side = i === 0 ? -1 : 1;
    const s = this.s.set(0, is.shoulderY, side * is.shoulderZ).applyQuaternion(this.chestQ).add(this.hip);
    const { u, b, f, thumb, palm } = this;
    u.set(p[at]!, p[at + 1]!, p[at + 2]! * side).normalize();
    // The bend's direction: forward for a hanging arm, carried along as the arm swings up, then turned about it.
    b.set(1, 0, 0).applyQuaternion(this.q.setFromUnitVectors(DOWN, u)).applyQuaternion(this.q.setFromAxisAngle(u, p[at + 4]! * side));
    const bend = clamp(p[at + 3]!, 0.06, 2.5), cos = Math.cos(bend), sin = Math.sin(bend);
    f.copy(u).multiplyScalar(cos).addScaledVector(b, sin);
    thumb.copy(u).multiplyScalar(-sin).addScaledVector(b, cos);
    const elbow = this.elbows[i]!.copy(u).multiplyScalar(is.upper).applyQuaternion(this.chestQ).add(s);
    const hand = this.hands[i]!.copy(f).multiplyScalar(is.fore).applyQuaternion(this.chestQ).add(elbow);
    f.applyQuaternion(this.chestQ); thumb.applyQuaternion(this.chestQ);
    // A hand led to a place (the snow, a knee): the elbow gives way for it, out to its own side.
    const to = i === 0 ? TO_L : TO_R, led = clamp(p[to]!, 0, 1);
    if (led > 0.001) {
      this.t.set(p[to + 1]!, p[to + 2]! - w.sink * 0.5, p[to + 3]!);
      hand.lerp(this.t, led);
      const d = this.t.subVectors(hand, s), far = d.length(), most = (is.upper + is.fore) * 0.985, reach = clamp(far, 0.12, most);
      d.multiplyScalar(1 / (far || 1));
      hand.copy(s).addScaledVector(d, reach);
      const along = (is.upper ** 2 - is.fore ** 2 + reach * reach) / (2 * reach), off = Math.sqrt(Math.max(0, is.upper ** 2 - along * along));
      this.palm.subVectors(elbow, s).multiplyScalar(2); this.palm.x -= 0.25; this.palm.z += side * 0.2; // where the elbow was, and out and back
      this.palm.addScaledVector(d, -this.palm.dot(d)).normalize();
      elbow.copy(s).addScaledVector(d, along).addScaledVector(this.palm, off);
      f.subVectors(hand, elbow).normalize();
      thumb.addScaledVector(f, -thumb.dot(f)).normalize();
    }
    // The palm faces in; turned down (or up, to carry) about the forearm; then the wrist.
    palm.crossVectors(thumb, f).multiplyScalar(side);
    this.q.setFromAxisAngle(f, -p[at + 5]! * side);
    palm.applyQuaternion(this.q); thumb.applyQuaternion(this.q);
    this.q.setFromAxisAngle(thumb, clamp(p[at + 6]!, -0.9, 0.9) * side);
    palm.applyQuaternion(this.q); f.applyQuaternion(this.q);
    this.t.crossVectors(f, palm); // x = y cross z, y = away from the palm
    this.u.copy(palm).negate();
    this.gloveQ[i]!.setFromRotationMatrix(this.m.makeBasis(this.t, this.u, f));
    this.palms[i]!.copy(hand).addScaledVector(f, 0.08).addScaledVector(palm, 0.06);
  }

  /** The ball lies in the right palm; while it is being formed, between both. */
  private throwBall(w: WalkPose): void {
    this.ballSize = w.ball;
    const both = this.both = w.act === Act.Scoop ? smooth((w.t - 0.6) / 0.18) * (1 - smooth((w.t - 1.2) / 0.15)) : w.act === Act.Pack ? 1 - smooth((w.t - 0.64) / 0.14) : 0;
    this.ball.copy(this.palms[1]!).lerp(this.t.addVectors(this.palms[0]!, this.palms[1]!).multiplyScalar(0.5), both);
  }
}
const EUL = new THREE.Euler();
