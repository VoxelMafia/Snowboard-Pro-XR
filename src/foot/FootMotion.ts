import { Act, LAUNCH, hipTurn, type FootPlace, type WalkPose } from '../render/WalkBody';

/** Whoever walks: where they stand (their feet on the snow) and face, world space (rad, 0 = -z, + left; (fx, fz) the same as a direction). */
export interface Treader { x: number; y: number; z: number; yaw: number; fx: number; fz: number }

const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
const clamp01 = (x: number): number => clamp(x, 0, 1);
const smooth = (x: number): number => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const wrap = (a: number): number => a - Math.round(a / TAU) * TAU;
/** Toward 1 by `rate` per second, whatever the frame time. */
const ease = (dt: number, rate: number): number => 1 - Math.exp(-rate * dt);

/** Metres the body goes in one stride (a left and a right step) at `v` m/s: short boots in snow, longer the faster. */
export function strideLength(v: number): number { return v < 1 ? 0.45 + 0.75 * v : 0.865 + 0.335 * v; }
/** Share of the stride a foot stands on the snow: over half of it walking (both feet down for a moment), a third running. */
export function stanceShare(v: number): number { return Math.min(0.62, 0.84 / strideLength(v)); }
/** 0 walking .. 1 jogging, and 0 jogging .. 1 sprinting. */
export const jogging = (v: number): number => smooth((v - 1.7) / 1.3);
export const sprinting = (v: number): number => smooth((v - 3.5) / 2);
/** Feet this far either side of the middle, metres. */
const apart = (v: number): number => 0.1 - 0.035 * jogging(v);
/** Where foot i (0 left, 1 right) is in its own stride, 0..1, 0 = it lands: the left one lands at a phase of a quarter turn. */
export function footCycle(i: number, phase: number): number { const c = phase / TAU - (i === 0 ? 0.25 : 0.75); return c - Math.floor(c); }

/** Tilt of a standing foot (rad, + toes up) `s` 0..1 through its time on the snow: heel first, flat, then up on the toes. */
function stanceTilt(s: number, v: number): number {
  const j = jogging(v);
  return (0.34 - 0.24 * j) * (1 - smooth(s / 0.2)) - (0.52 + 0.12 * j) * smooth((s - 0.55) / 0.45) ** 1.5;
}
/** The same for a foot in the air, `k` 0..1 from leaving the snow to landing, and how high its heel is drawn up, metres. */
function swingTilt(k: number, v: number): number {
  const j = jogging(v), off = -(0.52 + 0.12 * j), land = 0.34 - 0.24 * j;
  return off + (land - off) * smooth((k - 0.12) / 0.75) - (0.1 + 0.55 * j) * Math.sin(Math.PI * clamp01(k / 0.6)) ** 2;
}
function swingLift(k: number, v: number): number {
  const early = Math.sin(Math.PI * Math.pow(k, 0.75));
  return early * early * (0.07 + 0.13 * jogging(v) + 0.1 * sprinting(v)) + 0.02 * Math.sin(Math.PI * k);
}

/** Foot i of a rider going steadily straight ahead at `v`, for the crew's pictures: where the planned steps below put it. */
export function steadyFoot(i: number, phase: number, v: number, out: FootPlace): void {
  const c = footCycle(i, phase), b = stanceShare(v), S = b * strideLength(v), side = i === 0 ? -1 : 1;
  out.z = side * apart(v); out.y = 0; out.yaw = -side * 0.09; out.grade = out.bank = 0;
  if (c < b) { out.x = S * (0.5 - c / b); out.tilt = stanceTilt(c / b, v); out.lift = 0; out.down = 1; return; }
  const k = (c - b) / (1 - b), L = strideLength(v);
  // Seen from the body the foot loses what the body goes on meanwhile.
  out.x = -S / 2 + L * smooth(k) - (L - S) * k;
  out.tilt = swingTilt(k, v); out.lift = swingLift(k, v); out.down = smooth((k - 0.7) / 0.3);
}

/** One foot: where it stands in the world, or the step it is making. */
class Step {
  x = 0; z = 0; yaw = 0;
  /** From where the step began. */
  x0 = 0; z0 = 0; yaw0 = 0; lift0 = 0;
  /** 0..1 through the step, -1 = standing; and where in the stride it began. */
  k = -1; from = 0;
  /** Seconds a step on the spot takes (0: the stride times it). */
  time = 0;
  tilt = 0; lift = 0;
  /** Where a step on the spot is going (eased: what the body does may change under way). */
  tx = 0; tz = 0; tyaw = 0;
}

/** Furthest a standing foot gets from under the body, metres. */
const REACH = 0.72;
const NONE: FootPlace = { x: 0, y: 0, z: 0, yaw: 0, tilt: 0, lift: 0, down: 1, grade: 0, bank: 0 };
export const walkPose = (): WalkPose => ({
  feet: [{ ...NONE }, { ...NONE }], phase: 0, going: 0, speed: 0, way: 0, turn: 0, grade: 0, sink: 0,
  act: Act.Carry, t: 9, power: 1, pitch: 0, ball: 1, hitX: 0, hitZ: 0,
});

/** Ground under a foot: height, and the way it slopes. (Read at once: the answer may be used again for the next.) */
export interface FootGround { sample(x: number, z: number): { height: number; nx: number; ny: number; nz: number; /** How deep a boot goes in, metres. */ sink: number } }

/**
 * What the body on foot is doing, worked out from the walker and the throw button: every foot stands
 * locked to its place in the snow until it steps to the next one (walking any way, or a small step
 * on the spot when the body has turned or leaned away from it), and the arms' work goes from one act
 * to the next: carry a ball, wind up, throw, form the next one. Nothing is allocated per frame.
 */
export class FootMotion {
  readonly pose: WalkPose = walkPose();
  /** A boot came down this frame: -1 left, 1 right, 0 none; where, in the world, and how hard. */
  footfall = 0; fallX = 0; fallZ = 0; fallHard = 0;
  private readonly steps = [new Step(), new Step()];
  private px = NaN; private pz = 0; private yaw = 0;
  private vx = 0; private vz = 0;
  private going = false;
  private cocked = 0;

  /** Set down somewhere at rest: both feet under the body, about to form the first ball. */
  place(w: Treader): void {
    this.px = w.x; this.pz = w.z; this.yaw = w.yaw;
    this.vx = this.vz = this.pose.phase = this.pose.going = this.pose.speed = this.pose.turn = 0;
    this.going = false;
    this.act(Act.Scoop); this.pose.ball = 0;
    for (let i = 0; i < 2; i++) { const s = this.steps[i]!; this.home(i, w, s); s.x = this.hx; s.z = this.hz; s.yaw = this.hyaw; s.k = -1; s.tilt = s.lift = 0; }
  }

  /** Seconds from letting go of the button to the ball leaving the hand: an arm not yet drawn back has further to come. */
  get launchIn(): number { return LAUNCH + 0.1 * (1 - smooth(this.cocked / 0.2)); }

  /** Let go: the throw, `power` 0..1. `gone`: the ball is on its way already, the arm comes in at the end. */
  release(power: number, gone = false): void {
    const t = gone ? LAUNCH - 0.03 : LAUNCH - this.launchIn;
    this.act(Act.Throw);
    this.pose.power = power;
    this.pose.t = t;
  }

  private act(a: Act): void { this.pose.act = a; this.pose.t = 0; }

  private hx = 0; private hz = 0; private hyaw = 0;
  /** How far the feet go apart for what the arms do, 1 = as on the level: up or down a steep slope the step is short, or one leg folds up under the body. */
  private brace = 1;
  /** Where foot i wants to stand while the body is not going anywhere. */
  private home(i: number, w: Treader, s: Step): void {
    const p = this.pose, side = i === 0 ? -1 : 1;
    let x = i === 0 ? 0.045 : -0.045, z = side * 0.125, yaw = -side * 0.16;
    if (p.act === Act.Wind) { x = i === 0 ? 0.24 : -0.2; z = side * 0.1; yaw = i === 0 ? -0.15 : -0.95; }
    else if (p.act === Act.Throw) {
      if (i === 0) { x = p.t < 0.45 ? 0.24 + 0.2 * p.power : 0.2; z = -0.11; yaw = 0.05; }
      else if (p.t < 0.34) { x = s.x * w.fx + s.z * w.fz - (w.x * w.fx + w.z * w.fz); x = clamp(x, -0.24, 0); z = 0.1; yaw = -0.5; }
      else { x = 0.02; z = 0.13; yaw = -0.2; }
    } else if (p.act === Act.Scoop && p.t < 0.8) { x = i === 0 ? 0.16 : -0.14; z = side * 0.14; yaw = -side * 0.2; }
    x *= this.brace;
    this.hx = w.x + w.fx * x - w.fz * z; this.hz = w.z + w.fz * x + w.fx * z; this.hyaw = w.yaw + yaw;
  }

  /** Once a frame after the walker has moved. `charge` = the wind-up, 0..1, -1 none; `ground` = the snow. */
  update(dt: number, w: Treader, charge: number, pitch: number, ground: FootGround): void {
    const p = this.pose;
    this.footfall = 0;
    if (dt <= 0) return;
    if (!(Math.hypot(w.x - this.px, w.z - this.pz) < 1.5)) this.place(w);
    const k = ease(dt, 14);
    this.vx += ((w.x - this.px) / dt - this.vx) * k; this.vz += ((w.z - this.pz) / dt - this.vz) * k;
    this.px = w.x; this.pz = w.z;
    p.turn += (clamp(wrap(w.yaw - this.yaw) / dt, -8, 8) - p.turn) * ease(dt, 10);
    this.yaw = w.yaw;
    const v = Math.hypot(this.vx, this.vz), was = this.going;
    this.going = v > (was ? 0.2 : 0.35);
    p.speed = v;
    p.going += ((this.going ? 1 : 0) - p.going) * ease(dt, 9);
    const dx = v > 0.05 ? this.vx / v : w.fx, dz = v > 0.05 ? this.vz / v : w.fz;
    // Which way the body goes, seen from where it faces: + = to the left.
    if (this.going) p.way += wrap(Math.atan2(w.fz * -dx + w.fx * dz, w.fx * dx + w.fz * dz) * -1 - p.way) * ease(dt, 10);
    p.pitch = pitch;
    const here = ground.sample(w.x, w.z), sink = p.sink += (here.sink - p.sink) * Math.min(1, dt * 4), hill = (here.nx * w.fx + here.nz * w.fz) / Math.max(0.3, here.ny);
    this.brace += (1 / (1 + 2 * hill * hill) - this.brace) * ease(dt, 6);
    this.arms(dt, charge, v);

    const L = strideLength(v), b = stanceShare(v), S = b * L, turns = v / L;
    if (this.going && !was) {
      // Off we go: the foot further back steps first.
      const back = this.along(0, w, dx, dz) <= this.along(1, w, dx, dz) ? 0 : 1;
      p.phase = TAU * (b + 0.001 + (back === 0 ? 0.25 : 0.75));
    } else if (this.going) {
      // Off with a jerk the standing foot is left behind: the legs hurry until it is up.
      let hurry = 1;
      for (let i = 0; i < 2; i++) { const s = this.steps[i]!; if (s.k < 0 && this.along(i, w, dx, dz) < -0.5) hurry = Math.max(hurry, 1 + (-0.5 - this.along(i, w, dx, dz)) * 25); }
      p.phase = (p.phase + TAU * Math.min(turns * hurry, turns + 3.5) * dt) % TAU;
    }

    // Hips turn part of the way toward where the body goes; backwards they stay and the legs reach back.
    const hips = w.yaw + hipTurn(p.way);
    const rx = Math.cos(hips), rz = -Math.sin(hips); // right of the hips (yaw 0 faces -z)
    let slope = 0;
    for (let i = 0; i < 2; i++) {
      const s = this.steps[i]!, side = i === 0 ? -1 : 1, f = p.feet[i]!;
      let tilt = 0, lift = 0;
      if (this.going) {
        const c = footCycle(i, p.phase), forth = Math.cos(p.way), roll = Math.max(0.2, forth);
        if (c >= b) {
          if (s.k < 0 || s.time > 0) { this.begin(s, 0); s.from = Math.min(0.9, (c - b) / (1 - b)); }
          const at = (c - b) / (1 - b), left = (1 - c) / Math.max(0.4, turns), wide = apart(v);
          s.k = clamp01((at - s.from) / (1 - s.from));
          const e = smooth(s.k), tx = w.x + this.vx * left + dx * S * 0.5 + rx * side * wide, tz = w.z + this.vz * left + dz * S * 0.5 + rz * side * wide;
          s.x = s.x0 + (tx - s.x0) * e; s.z = s.z0 + (tz - s.z0) * e;
          s.yaw = s.yaw0 + wrap(hips - side * 0.09 - s.yaw0) * e;
          tilt = swingTilt(at, v) * roll; lift = swingLift(at, v) + s.lift0 * (1 - s.k) ** 2;
        } else {
          if (s.k >= 0) this.land(i, s, 0.6 + 0.4 * jogging(v));
          tilt = stanceTilt(c / b, v) * roll;
          if (forth > 0) tilt = Math.min(tilt, 0.1 + (this.along(i, w, dx, dz) + 0.15) * 1.9 * forth); // left behind it comes up on its toes, wherever in the stride
        }
      } else {
        this.home(i, w, s);
        if (s.k >= 0 && s.time === 0) this.begin(s, 0.2); // caught in mid stride by a stop: straight down under the body
        else if (s.k < 0) {
          const off = Math.hypot(this.hx - s.x, this.hz - s.z), round = Math.abs(wrap(this.hyaw - s.yaw)), other = this.steps[1 - i]!;
          const quick = p.act === Act.Throw && p.t < 0.3, busy = p.act !== Act.Carry;
          if ((off > (busy ? 0.07 : 0.13) || round > (busy ? 0.3 : 0.5)) && (other.k < 0 || off > 0.45 || quick)) this.begin(s, quick ? 0.1 : 0.2 + 0.25 * Math.min(0.3, off));
        }
        if (s.k >= 0) {
          const q = s.k === 0 ? 1 : ease(dt, 14);
          s.tx += (this.hx - s.tx) * q; s.tz += (this.hz - s.tz) * q; s.tyaw += wrap(this.hyaw - s.tyaw) * q;
          s.k = Math.min(1, s.k + dt / s.time);
          const e = smooth(s.k), far = Math.min(1, Math.hypot(s.tx - s.x0, s.tz - s.z0) / 0.3 + 0.3);
          s.x = s.x0 + (s.tx - s.x0) * e; s.z = s.z0 + (s.tz - s.z0) * e; s.yaw = s.yaw0 + wrap(s.tyaw - s.yaw0) * e;
          lift = 0.09 * far * Math.sin(Math.PI * s.k) + s.lift0 * (1 - s.k) ** 2;
          tilt = -0.35 * far * Math.sin(Math.PI * Math.min(1, s.k * 1.6));
          if (s.k >= 1) this.land(i, s, 0.35 * far);
        } else if (i === 1 && p.act === Act.Throw && p.t > -0.05) tilt = -0.95 * smooth((p.t + 0.06) / 0.12) * (1 - smooth((p.t - 0.34) / 0.2)); // the back foot turns up onto its toes behind the throw
      }
      // A leg is only so long: a foot left behind by a sudden turn is dragged along.
      const ox = s.x - w.x, oz = s.z - w.z, far = Math.hypot(ox, oz);
      if (far > REACH && s.k < 0) { s.x = w.x + (ox * REACH) / far; s.z = w.z + (oz * REACH) / far; }
      s.tilt += (tilt - s.tilt) * ease(dt, this.going ? 30 : 15); s.lift += (lift - s.lift) * ease(dt, 40);
      const g = ground.sample(s.x, s.z), qx = s.x - w.x, qz = s.z - w.z, yaw = wrap(s.yaw - w.yaw);
      f.x = qx * w.fx + qz * w.fz; f.z = -qx * w.fz + qz * w.fx;
      f.y += (clamp(g.height - w.y, -0.5, 0.5) - f.y) * (s.k < 0 ? 1 : ease(dt, 30));
      f.yaw = yaw; f.tilt = s.tilt; f.lift = s.lift + (s.k >= 0 ? sink * 0.8 * Math.sin(Math.PI * s.k) : 0);
      f.down = s.k < 0 ? 1 : 0.999 * Math.max(smooth((s.k - 0.7) / 0.3), 1 - smooth(s.k / 0.2)); // (the body comes off it and onto it gradually)
      // The sole lies on the slope: seen along the foot (+ = toes uphill) and across it (+ = the right edge uphill).
      const tx = -Math.sin(s.yaw), tz = -Math.cos(s.yaw), n = Math.max(0.3, g.ny), q = ease(dt, 18);
      f.grade += (clamp(-(g.nx * tx + g.nz * tz) / n, -1, 1) - f.grade) * q;
      f.bank += (clamp(-(g.nx * -tz + g.nz * tx) / n, -1, 1) - f.bank) * q;
      slope += -(g.nx * dx + g.nz * dz) / n / 2;
    }
    p.grade += (clamp(slope, -1, 1) * p.going - p.grade) * ease(dt, 6);
    // A hit rocks the body: it springs back over a good half second.
    this.rock(dt);
  }

  /** The arms' work: one act after the other. */
  private arms(dt: number, charge: number, v: number): void {
    const p = this.pose;
    p.t += dt;
    if (charge >= 0) { if (p.act !== Act.Wind) { this.act(Act.Wind); this.cocked = 0; } this.cocked = p.t; }
    else if (p.act === Act.Wind) this.act(Act.Carry);
    else if (p.act === Act.Throw && p.t > (v > 1 ? 0.5 : 0.6)) this.act(v > 1 ? Act.Pack : Act.Scoop);
    else if (p.act === Act.Scoop && v > 0.9 && p.t < 0.55) this.act(Act.Pack); // walking off: no time to bend down
    else if ((p.act === Act.Scoop && p.t > 1.5) || (p.act === Act.Pack && p.t > 0.95)) this.act(Act.Carry);
    // The ball: gone as it leaves the hand, grown again between the gloves.
    const want = p.act === Act.Throw ? (p.t < LAUNCH ? 1 : 0) : p.act === Act.Scoop ? 0.45 * smooth((p.t - 0.32) / 0.14) + 0.55 * smooth((p.t - 0.7) / 0.35) : p.act === Act.Pack ? smooth((p.t - 0.2) / 0.4) : 1;
    if (p.act === Act.Throw && p.t >= LAUNCH) p.ball = 0;
    else p.ball += clamp(want - p.ball, -dt * 8, dt * 8);
  }

  private hvx = 0; private hvz = 0;
  /** Struck: (x, z) the way the ball flew, world, in m/s. */
  struck(x: number, z: number, w: Treader): void {
    const m = Math.hypot(x, z) || 1, ax = (x * w.fx + z * w.fz) / m, az = (-x * w.fz + z * w.fx) / m;
    this.hvx += ax * 9; this.hvz += az * 9;
  }
  private rock(dt: number): void {
    const p = this.pose, W = 11, Z = 0.38, n = Math.ceil(dt / 0.01), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.hvx += (-W * W * p.hitX - 2 * Z * W * this.hvx) * h; p.hitX += this.hvx * h;
      this.hvz += (-W * W * p.hitZ - 2 * Z * W * this.hvz) * h; p.hitZ += this.hvz * h;
    }
  }

  private along(i: number, w: Treader, dx: number, dz: number): number { const s = this.steps[i]!; return (s.x - w.x) * dx + (s.z - w.z) * dz; }
  private begin(s: Step, time: number): void { s.x0 = s.x; s.z0 = s.z; s.yaw0 = s.yaw; s.lift0 = s.lift; s.k = 0; s.time = time; s.from = 0; }
  private land(i: number, s: Step, hard: number): void {
    s.k = -1; s.time = 0;
    this.footfall = i === 0 ? -1 : 1; this.fallX = s.x; this.fallZ = s.z; this.fallHard = hard;
  }
}

