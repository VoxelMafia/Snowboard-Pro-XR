import { wrapAngle, yawOf } from '../vr/Stance';

/**
 * Flying the helicopter, without any drawing: how it moves, what the pilot does by himself, and the
 * way from take-off to the jump. Everything is in world space and asks the mountain only for the
 * height at a place, so it flies the same down, across, up and all the way round it.
 *
 * It is flown like a camera drone: let go and it hangs still, and it keeps its height over the snow
 * by itself. The lower it is, the slower it goes, so there is no crashing and the fine snow is there
 * before anybody jumps onto it.
 */

/** What the hands ask for, each -1..1. */
export interface Sticks { /** + = forward. */ move: number; /** + = to the right. */ slide: number; /** + = turn right. */ turn: number; /** + = up. */ lift: number }
export const hands = (): Sticks => ({ move: 0, slide: 0, turn: 0, lift: 0 });

export interface FlightWorld {
  /** Height of the snow, or NaN where nothing is known yet. Must not stall. */
  height(x: number, z: number): number;
  /** Is the snow to ride on made there? (Asking has it made.) */
  ready(x: number, z: number): boolean;
  /** No tree, rock or building within `r` metres. */
  open(x: number, z: number, r: number): boolean;
}

/** Top speed high up, and just over the snow, m/s; and the heights between which it grows. */
export const CRUISE = 42, CREEP = 9, LOW = 8, HIGH = 38;
/** Least and most height over the snow, metres (skids to snow); over trees never lower than TREETOPS. */
export const LEAST = 3.4, MOST = 170, TREETOPS = 15;
/** Height it takes off to, and height over the snow a rider jumps from; at most JUMP_MOST and JUMP_FAST. */
export const TAKE_OFF = 26, JUMP_FROM = 4.2, JUMP_MOST = 8.5, JUMP_FAST = 14;
/** Two presses this close together are one double press, s; raising a bare hand twice takes longer. */
export const TWICE = 0.45, TWICE_HAND = 1.3;
/** Longest the double press waits for the snow below, s. */
const LET_GO_WAIT = 1.2;
const CLIMB = 13, SINK = 19;
/** Following a face that falls away it sinks faster than that, at most this fast on the screen and in the headset; a steeper face is flown slower. */
const FOLLOW = 30, FOLLOW_GENTLE = 22;
/** Fastest turn in the headset, rad/s (by looking it is two thirds of this). */
const GENTLE = 0.45;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Fastest it goes at this height over the snow, m/s. */
export const topSpeed = (clear: number): number => CREEP + (CRUISE - CREEP) * smooth(LOW, HIGH, clear);

/** The machine in the air. (x, y, z) is the ground between its skids; yaw as everywhere (0 = -z, + = left). */
export class FlightModel {
  x = 0; y = 0; z = 0; yaw = 0;
  vx = 0; vy = 0; vz = 0;
  yawRate = 0;
  /** How it leans, radians: nose down, and over to the right. Only to look at. */
  dip = 0; bank = 0;
  /** Height over the snow it holds, and the one it has. */
  hold = 0; clear = 0;
  /** Lowest it may hold here (higher over trees). */
  floor = LEAST;
  /** In the headset: turns slowly and rises and sinks softly, as the whole view goes with it. */
  gentle = false;
  private ground = 0;
  private treeIn = 0;

  get speed(): number { return Math.hypot(this.vx, this.vz); }

  place(x: number, y: number, z: number, yaw: number): void {
    this.x = x; this.y = this.ground = y; this.z = z; this.yaw = yaw;
    this.vx = this.vy = this.vz = this.yawRate = this.dip = this.bank = this.hold = this.clear = 0;
    this.floor = LEAST;
    this.treeIn = 0;
  }

  /** At rest in the air, at once: it goes on from a standstill. */
  still(): void { this.vx = this.vy = this.vz = this.yawRate = 0; }

  step(dt: number, st: Sticks, w: FlightWorld): void {
    if (this.hold === 0 && st.lift <= 0) return; // still standing on the snow
    const here = w.height(this.x, this.z);
    if (here === here) this.ground = here;
    this.clear = this.y - this.ground;

    // Up and down: the height it holds, quicker the higher it is.
    // (never far ahead of the machine, or it would climb on after the stick is let go, or pulled the other way)
    if (st.lift > 0) this.hold = Math.max(this.hold, this.clear - 3); else if (st.lift < 0) this.hold = Math.min(this.hold, this.clear + 3);
    this.hold = clamp(this.hold + st.lift * Math.min(24, 7 + this.hold * 0.35) * dt, 0, Math.min(MOST, st.lift > 0 ? Math.max(this.hold, this.clear + 13) : MOST));
    // Trees under it or just ahead: over the tops, not through them.
    if ((this.treeIn -= dt) <= 0) {
      this.treeIn = 0.15;
      this.floor = w.open(this.x, this.z, 6) && w.open(this.x + this.vx * 1.2, this.z + this.vz * 1.2, 6) ? LEAST : TREETOPS;
    }
    if (this.hold > 0) this.hold = Math.max(LEAST, this.hold);

    // The snow ahead: a slope coming up is climbed in time, a face falling away is followed down, and
    // the sinking ends before the valley does. (Looking as far ahead as it takes to stop sinking.)
    const most = this.gentle ? FOLLOW_GENTLE : FOLLOW, soft = this.gentle ? 5 : 9, v = this.speed;
    let want = this.ground + Math.max(this.hold, this.hold > 0 ? this.floor : 0), rise = 0, steep = 0;
    if (this.hold > 0) for (let i = 1; i <= 6; i++) {
      const t = i * (this.gentle ? 0.8 : 0.6), g = w.height(this.x + this.vx * t, this.z + this.vz * t);
      if (g !== g) break;
      const r = (g - this.ground) / t;
      if (i === 1) rise = r; else if (rise < 0) rise = Math.max(rise, Math.min(0, r));
      if (v > 3) steep = Math.max(steep, -r / v);
      want = Math.max(want, g + Math.min(this.hold, 16));
    }
    // (too high: down only as fast as it can still ease off again)
    const off = want - this.y, back = off > 0 ? off * 0.9 : -Math.min(-off * 0.9, Math.sqrt(1.2 * soft * -off));
    const vy = clamp(back + rise, Math.min(-SINK, Math.max(rise, -most) - 6), CLIMB), a = soft * dt;
    this.vy += clamp(vy - this.vy, -a, a);

    // Turning: with the turn stick, and with the slide stick too once it flies forward (then it banks round instead of slipping).
    const flying = smooth(6, 16, this.speed);
    const rate = -clamp(st.turn + st.slide * flying, -1, 1) * (this.gentle ? GENTLE : 1.15 - 0.45 * flying);
    this.yawRate += (rate - this.yawRate) * Math.min(1, dt * 3.2);
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);

    // Not enough room under it for this slope: slower, until it has climbed.
    const short = clamp(1 - (want - this.y - 3) / 22, 0.12, 1);
    const top = Math.min(topSpeed(Math.min(this.clear, this.hold)) * (this.hold > 0 ? short : 0), steep > 0 ? Math.max(CREEP, most / steep) : Infinity);
    const along = st.move * top * (st.move < 0 ? 0.4 : 1), across = st.slide * Math.min(top, 14) * (1 - flying);
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let ax = (fx * along - fz * across - this.vx) * 1.5, az = (fz * along + fx * across - this.vz) * 1.5;
    const m = Math.hypot(ax, az), hard = 8.5;
    if (m > hard) { ax *= hard / m; az *= hard / m; }
    this.vx += ax * dt; this.vz += az * dt;

    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    if (this.hold > 0 && this.y < this.ground + 1.2 && this.clear > 1.2) { this.y = this.ground + 1.2; this.vy = Math.max(0, this.vy); }
    if (this.y < this.ground) { this.y = this.ground; this.vy = Math.max(0, this.vy); }

    const push = ax * fx + az * fz, over = -ax * fz + az * fx, k = Math.min(1, dt * 2.6);
    this.dip += (clamp(push * 0.022 + (this.vx * fx + this.vz * fz) * 0.0026, -0.2, 0.26) - this.dip) * k;
    this.bank += (clamp(over * 0.03, -0.34, 0.34) - this.bank) * k;
  }
}

/** The hands of a pilot who flies to (x, z) and stops over it, at `high` over the snow. Returns how far it still is. */
export function pilotTo(m: FlightModel, x: number, z: number, high: number, out: Sticks): number {
  const dx = x - m.x, dz = z - m.z, d = Math.hypot(dx, dz);
  out.slide = out.turn = out.move = 0;
  if (d > 6) {
    const off = wrapAngle(yawOf(dx, dz) - m.yaw);
    out.turn = clamp(-off * 1.4, -1, 1);
    out.move = Math.max(0, Math.cos(off)) ** 2 * clamp(Math.sqrt(2 * 3.2 * d) / topSpeed(m.clear), 0, 1);
  } else {
    // Close: slide over it without turning.
    const fx = -Math.sin(m.yaw), fz = -Math.cos(m.yaw), top = topSpeed(m.clear);
    out.move = clamp(((dx * fx + dz * fz) * 0.8) / top, -1, 1);
    out.slide = clamp(((-dx * fz + dz * fx) * 0.8) / 9, -1, 1);
  }
  // (down only as it gets there: high is fast)
  out.lift = clamp(((d > 90 ? Math.max(high, TAKE_OFF + 12) : high) - m.hold) * 0.12, -1, 1);
  return d;
}

/** The way straight down the hill at (x, z), yaw; NaN where it is flat or unknown. */
export function downhill(w: FlightWorld, x: number, z: number): number {
  const e = 7, gx = w.height(x + e, z) - w.height(x - e, z), gz = w.height(x, z + e) - w.height(x, z - e);
  return Math.hypot(gx, gz) > 0.6 ? yawOf(-gx, -gz) : NaN;
}

/** Even enough for the machine to come down on: no wall, bank or slot within reach of its rotor and tail. */
function roomy(w: FlightWorld, x: number, z: number, h: number): boolean {
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 8, r = i % 2 ? 5 : 9, dx = Math.sin(a) * r, dz = Math.cos(a) * r, p = w.height(x + dx, z + dz), q = w.height(x - dx, z - dz);
    // (a plain slope is as much higher on one side as it is lower on the other)
    if (Math.abs((p + q) / 2 - h) > r * 0.2 || Math.abs(p - q) > r * 2.2) return false;
  }
  return true;
}

/** The nearest place to (x, z) to be let down on: open, and sloping enough to ride off. False if there is none close by. */
export function findDrop(w: FlightWorld, x: number, z: number, out: { x: number; z: number }): boolean {
  for (let ring = 0; ring <= 6; ring++) {
    const r = ring * 7, n = ring === 0 ? 1 : 6 + ring * 2;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      const h = w.height(px, pz);
      if (h !== h || !roomy(w, px, pz, h) || !w.open(px, pz, 6)) continue;
      const down = downhill(w, px, pz);
      if (down !== down) continue;
      // (open below too: the first moments of the ride)
      if (!w.open(px - Math.sin(down) * 11, pz - Math.cos(down) * 11, 3)) continue;
      out.x = px; out.z = pz;
      return true;
    }
  }
  return false;
}

/**
 * Jump asked for twice, quickly: off the skid right here, however high it is (the first press alone
 * still brings the machine down). It lets go at once where the snow is made all the way to where the
 * rider will land; else it has that made first, for a moment, so the fall never stops in mid-air.
 */
export class LetGo {
  /** Seconds since the last press, and since it was asked for (-1 = it was not). */
  private since = Infinity;
  private asked = -1;

  reset(): void { this.since = Infinity; this.asked = -1; }

  /** `within`: how quickly the second press must follow, s. The rest: where the rider is and how they move. True on the step they let go. */
  step(dt: number, jump: boolean, within: number, w: FlightWorld, x: number, y: number, z: number, vx: number, vy: number, vz: number): boolean {
    this.since += dt;
    if (jump) {
      if (this.since <= within && this.asked < 0) this.asked = 0;
      this.since = 0;
    }
    if (this.asked < 0) return false;
    this.asked += dt;
    if (!snowBelow(w, x, y, z, vx, vy, vz) && !(this.asked > LET_GO_WAIT && w.ready(x, z))) return false;
    this.reset();
    return true;
  }
}

/** Is the snow made under the whole fall from here? (Asking has it made.) */
function snowBelow(w: FlightWorld, x: number, y: number, z: number, vx: number, vy: number, vz: number): boolean {
  let all = true;
  for (let t = 0; t <= 7; t += 0.5) {
    const px = x + vx * t, pz = z + vz * t;
    all = w.ready(px, pz) && all;
    if (t > 0 && y + (vy - 4.905 * t) * t < w.height(px, pz)) break;
  }
  return all;
}

/**
 * off     nobody flies
 * start   the rotor comes up and it lifts off by itself
 * fly     the player's (or, left alone with somewhere to go, the pilot's)
 * drop    asked to jump: the pilot comes down over the nearest good place, nose down the hill
 * guest   aboard a friend's helicopter
 */
export type Phase = 'off' | 'start' | 'fly' | 'drop' | 'guest';
export interface Target { x: number; z: number; name: string }

/** One flight from boarding to the jump. The host moves the rider along with it and is told when they jump. */
export class Flight {
  readonly model = new FlightModel();
  phase: Phase = 'off';
  /** Seconds in this phase. */
  time = 0;
  /** The rotor, 0..1. */
  power = 0;
  target: Target | null = null;
  /** Seconds the sticks have been left alone. */
  idle = 0;
  /** Where the pilot is letting down. */
  readonly spot = { x: 0, z: 0 };
  /** Set for one step when the rider jumps. */
  jumped = false;
  /** Skipped ahead, and the snow there is not made yet: nothing to see for a moment. */
  waiting = false;
  private readonly auto = hands();
  private stuck = 0;

  constructor(readonly world: FlightWorld) {}

  /** The way straight down the hill there, yaw, NaN = flat. */
  downhillAt(x: number, z: number): number { return downhill(this.world, x, z); }
  get active(): boolean { return this.phase !== 'off'; }
  /** Metres to where the flight is meant to go, -1 = nowhere special. */
  get toGo(): number { return this.target ? Math.hypot(this.target.x - this.model.x, this.target.z - this.model.z) : -1; }
  /** Low and slow enough to jump right now. */
  get canJump(): boolean { return this.model.clear <= JUMP_MOST && this.model.speed <= JUMP_FAST && this.world.ready(this.model.x, this.model.z); }

  /** Aboard, on the snow at (x, y, z). `power`: how fast the rotor already turns. */
  board(x: number, y: number, z: number, yaw: number, power = 0, target: Target | null = null): void {
    // On a slope it stands level, light on its skids, with the uphill end just touching.
    let top = y;
    for (let i = 0; i < 6; i++) {
      const along = ((i % 3) - 1) * 1.8, across = i < 3 ? -1.1 : 1.1;
      const g = this.world.height(x - Math.sin(yaw) * along - Math.cos(yaw) * across, z - Math.cos(yaw) * along + Math.sin(yaw) * across);
      if (g > top) top = g;
    }
    this.model.place(x, top, z, yaw);
    this.power = power;
    this.target = target;
    this.jumped = false;
    this.idle = 0;
    this.enter('start');
  }

  /** At the controls of a machine already in the air (the friend who flew it has jumped). */
  takeOver(x: number, y: number, z: number, yaw: number, vx: number, vz: number): void {
    const m = this.model, g = this.world.height(x, z);
    m.place(x, y, z, yaw);
    m.vx = vx; m.vz = vz;
    m.hold = Math.max(LEAST, g === g ? y - g : TAKE_OFF);
    this.power = 1;
    this.target = null;
    this.enter('fly');
  }

  /** Straight to where the flight was going (or to a good place right here), low, ready to jump. The snow there may still have to be made: see `waiting`. */
  skip(): void {
    const m = this.model;
    this.spot.x = this.target?.x ?? m.x; this.spot.z = this.target?.z ?? m.z;
    m.place(this.spot.x, m.y, this.spot.z, m.yaw);
    m.hold = JUMP_FROM;
    this.power = 1;
    this.waiting = true;
    this.stuck = 0;
    this.enter('drop');
  }

  end(): void { this.waiting = false; this.enter('off'); this.target = null; }
  guest(): void { this.power = 1; this.target = null; this.enter('guest'); }

  /** `letGo`: off right here, from any height (LetGo). */
  step(dt: number, st: Sticks, jump: boolean, letGo = false): void {
    this.jumped = false;
    if (this.phase === 'off' || this.phase === 'guest') return;
    this.time += dt;
    if (this.waiting && !this.arrive()) return;
    const m = this.model, touched = Math.max(Math.abs(st.move), Math.abs(st.slide), Math.abs(st.turn), Math.abs(st.lift)) > 0.15;
    this.idle = touched ? 0 : this.idle + dt;
    if (letGo && m.clear > 2) { this.leap(); return; }
    const a = this.auto;
    if (this.phase === 'start') {
      this.power = Math.min(1, this.power + dt / 2.6);
      a.move = a.slide = a.lift = 0; a.turn = 0;
      if (this.power > 0.92) {
        m.hold = TAKE_OFF;
        // Off the snow the nose comes round to where it goes.
        const to = this.target ? yawOf(this.target.x - m.x, this.target.z - m.z) : NaN;
        if (to === to && m.clear > 5) a.turn = clamp(-wrapAngle(to - m.yaw) * 1.2, -1, 1);
      }
      m.step(dt, a, this.world);
      if (m.clear > TAKE_OFF * 0.55 || (touched && m.clear > 7)) this.enter('fly');
      return;
    }
    if (this.phase === 'fly') {
      if (jump) {
        if (this.canJump) { this.leap(); return; }
        if (!findDrop(this.world, m.x + m.vx * 1.6, m.z + m.vz * 1.6, this.spot)) { this.spot.x = m.x + m.vx; this.spot.z = m.z + m.vz; }
        this.stuck = 0;
        this.enter('drop');
      } else if (this.target && this.idle > 2.5) {
        // Hands off: the pilot knows the way.
        pilotTo(m, this.target.x, this.target.z, 14, a);
        m.step(dt, a, this.world);
        return;
      } else { m.step(dt, st, this.world); return; }
    }
    // Coming down to jump. Taking the sticks again calls it off.
    if (touched && this.time > 0.6 && Math.max(Math.abs(st.move), Math.abs(st.slide), Math.abs(st.lift)) > 0.5) { this.enter('fly'); m.hold = Math.max(m.hold, m.clear); return; }
    const far = pilotTo(m, this.spot.x, this.spot.z, JUMP_FROM, a);
    if (far < 25) {
      const down = downhill(this.world, m.x, m.z);
      if (down === down) a.turn = clamp(-wrapAngle(down - m.yaw) * 1.6, -1, 1);
      m.floor = LEAST;
    }
    m.step(dt, a, this.world);
    this.stuck += dt;
    const settled = far < 3 && m.clear < JUMP_FROM + 1.2 && m.speed < 2.5 && Math.abs(m.yawRate) < 0.25;
    if ((settled || (jump && this.time > 0.25) || this.stuck > 14) && this.canJump) this.leap();
  }

  /** After a skip: over the spot as soon as its snow is known. */
  private arrive(): boolean {
    const m = this.model, p = this.spot;
    if (!this.world.ready(p.x, p.z)) return false;
    findDrop(this.world, p.x, p.z, p);
    const g = this.world.height(p.x, p.z), down = downhill(this.world, p.x, p.z);
    if (g !== g) return false;
    m.place(p.x, g, p.z, down === down ? down : m.yaw);
    m.y = g + JUMP_FROM;
    m.hold = m.clear = JUMP_FROM;
    this.waiting = false;
    this.time = 0;
    return true;
  }

  private leap(): void { this.jumped = true; this.enter('off'); this.target = null; }
  private enter(p: Phase): void { this.phase = p; this.time = 0; }
}
