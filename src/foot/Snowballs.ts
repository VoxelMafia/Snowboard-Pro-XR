/** Snowballs in the air at once, everybody's together. */
export const BALLS = 32;
export const GRAVITY = 9.81;
/** `owner` / `who` of the player at this screen; friends are their room slot (0 and up). */
export const ME = -1;
/** A ball that ended in the snow, not on anybody. */
export const MISS = -2;
/** Seconds a ball may fly. */
const LIFE = 6;
/** A body as a ball meets it: an upright cylinder from the snow up, metres. */
const BODY_R = 0.42, BODY_LOW = 0.05, BODY_TALL = 1.85;
/** A ball meeting a body this high above its feet or higher is a headshot, metres. */
export const HEAD_LOW = 1.45;

/** Whoever a ball can hit, feet on the snow, world space. Filled by the game every frame. */
export class BallTargets {
  n = 0;
  readonly x: Float64Array; readonly y: Float64Array; readonly z: Float64Array;
  readonly vx: Float32Array; readonly vy: Float32Array; readonly vz: Float32Array;
  readonly who: Int8Array;
  constructor(max: number) {
    this.x = new Float64Array(max); this.y = new Float64Array(max); this.z = new Float64Array(max);
    this.vx = new Float32Array(max); this.vy = new Float32Array(max); this.vz = new Float32Array(max);
    this.who = new Int8Array(max);
  }
  add(who: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    const i = this.n++;
    this.who[i] = who;
    this.x[i] = x; this.y[i] = y; this.z[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
  }
}

/** Called as a ball ends: on `who` (ME, a friend's slot, a snowman) or in the snow (MISS), where, how fast it was flying, and whether it met the head. */
export type BallEnd = (owner: number, who: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, head: boolean) => void;

/**
 * Every snowball in flight: a fixed pool, plain arrays, nothing allocated after construction.
 * A ball flies a clean arc and ends on the first body it crosses (never its thrower) or in the snow.
 */
export class Snowballs {
  readonly x = new Float64Array(BALLS); readonly y = new Float64Array(BALLS); readonly z = new Float64Array(BALLS);
  readonly vx = new Float32Array(BALLS); readonly vy = new Float32Array(BALLS); readonly vz = new Float32Array(BALLS);
  readonly owner = new Int8Array(BALLS);
  readonly live = new Uint8Array(BALLS);
  /** Seconds in the air. */
  readonly age = new Float32Array(BALLS);
  /** Balls in the air. */
  count = 0;

  /** A ball leaves a hand. With the pool full the oldest one makes room. Returns its place in the pool. */
  throw(owner: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): number {
    let at = -1, oldest = -1;
    for (let i = 0; i < BALLS; i++) {
      if (!this.live[i]) { at = i; break; }
      if (oldest < 0 || this.age[i]! > this.age[oldest]!) oldest = i;
    }
    if (at < 0) at = oldest; else this.count++;
    this.live[at] = 1;
    this.owner[at] = owner;
    this.age[at] = 0;
    this.x[at] = x; this.y[at] = y; this.z[at] = z;
    this.vx[at] = vx; this.vy[at] = vy; this.vz[at] = vz;
    return at;
  }

  clear(): void {
    this.live.fill(0);
    this.count = 0;
  }

  /** Fly every ball on by `dt`. `heightAt` is the snow under (x, z). */
  step(dt: number, heightAt: (x: number, z: number) => number, targets: BallTargets, end: BallEnd): void {
    if (this.count === 0 || dt <= 0) return;
    for (let i = 0; i < BALLS; i++) {
      if (!this.live[i]) continue;
      const x0 = this.x[i]!, y0 = this.y[i]!, z0 = this.z[i]!;
      const vx = this.vx[i]!, vy = this.vy[i]! - GRAVITY * dt, vz = this.vz[i]!;
      const dx = vx * dt, dy = (this.vy[i]! + vy) * 0.5 * dt, dz = vz * dt;
      this.vy[i] = vy;
      // The first body along this stretch of the flight.
      let who = MISS, best = 2, height = 0;
      const len2 = dx * dx + dz * dz;
      for (let k = 0; k < targets.n; k++) {
        if (targets.who[k] === this.owner[i]) continue;
        const tx = targets.x[k]! - x0, tz = targets.z[k]! - z0;
        const t = len2 > 1e-9 ? Math.max(0, Math.min(1, (tx * dx + tz * dz) / len2)) : 0;
        const ox = tx - dx * t, oz = tz - dz * t;
        if (ox * ox + oz * oz > BODY_R * BODY_R) continue;
        const h = y0 + dy * t - targets.y[k]!;
        if (h < BODY_LOW || h > BODY_TALL || t >= best) continue;
        best = t;
        height = h;
        who = targets.who[k]!;
      }
      if (who !== MISS) {
        this.live[i] = 0; this.count--;
        end(this.owner[i]!, who, x0 + dx * best, y0 + dy * best, z0 + dz * best, vx, vy, vz, height >= HEAD_LOW);
        continue;
      }
      const x = x0 + dx, y = y0 + dy, z = z0 + dz;
      this.x[i] = x; this.y[i] = y; this.z[i] = z;
      const ground = heightAt(x, z);
      if (y <= ground || (this.age[i]! += dt) > LIFE) {
        this.live[i] = 0; this.count--;
        end(this.owner[i]!, MISS, x, Math.max(y, ground), z, vx, vy, vz, false);
      }
    }
  }
}

/** The flat arc that carries a ball thrown at `speed` over `dist` metres and `rise` metres up: its elevation, rad, or NaN when out of reach. */
export function arcTo(speed: number, dist: number, rise: number): number {
  const v2 = speed * speed, root = v2 * v2 - GRAVITY * (GRAVITY * dist * dist + 2 * rise * v2);
  if (root < 0 || dist < 1e-3) return NaN;
  return Math.atan2(v2 - Math.sqrt(root), GRAVITY * dist);
}

/** The slowest throw that still reaches `dist` metres away and `rise` metres up, m/s. */
export function speedFor(dist: number, rise: number): number {
  return Math.sqrt(GRAVITY * (rise + Math.hypot(dist, rise)));
}

/**
 * Where a look along (dx, dy, dz) from (ox, oy, oz) first meets a body in `targets` (not ME), within
 * `reach` metres: writes the point into `out` and returns the target's index, or -1 for nobody.
 */
export function lookHits(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, targets: BallTargets, reach: number, out: Float64Array): number {
  let pick = -1, best = reach;
  const lv = Math.hypot(dx, dz);
  if (lv < 1e-4) return -1;
  for (let k = 0; k < targets.n; k++) {
    if (targets.who[k] === ME) continue;
    const tx = targets.x[k]! - ox, tz = targets.z[k]! - oz;
    // Along the look to where it passes the body's axis most closely (level), then how high it is there.
    const t = (tx * dx + tz * dz) / (lv * lv);
    if (t <= 0) continue;
    const ox2 = tx - dx * t, oz2 = tz - dz * t;
    if (ox2 * ox2 + oz2 * oz2 > BODY_R * BODY_R) continue;
    const h = oy + dy * t - targets.y[k]!;
    if (h < BODY_LOW || h > BODY_TALL) continue;
    const d = t * Math.hypot(dx, dy, dz);
    if (d >= best) continue;
    best = d; pick = k;
    out[0] = ox + dx * t; out[1] = oy + dy * t; out[2] = oz + dz * t;
  }
  return pick;
}

/** How far a thrower's aim is helped, metres. */
const HELP_REACH = 45;

/**
 * A throw helped onto somebody: `v` (a velocity, 3 numbers) from (ox, oy, oz) is bent onto the
 * body nearest to its level direction, within `cone` radians, leading them by their own speed.
 * The ball keeps its speed. False (and `v` untouched) when nobody is there or in reach.
 */
export function aimAt(v: Float64Array, ox: number, oy: number, oz: number, targets: BallTargets, cone: number): boolean {
  const speed = Math.hypot(v[0]!, v[1]!, v[2]!), level = Math.hypot(v[0]!, v[2]!);
  if (speed < 1 || level < 1e-3) return false;
  const hx = v[0]! / level, hz = v[2]! / level;
  let pick = -1, nearest = Math.cos(cone);
  for (let k = 0; k < targets.n; k++) {
    if (targets.who[k] === ME) continue;
    const dx = targets.x[k]! - ox, dz = targets.z[k]! - oz, d = Math.hypot(dx, dz);
    if (d < 0.8 || d > HELP_REACH) continue;
    const c = (dx * hx + dz * hz) / d;
    if (c > nearest) { nearest = c; pick = k; }
  }
  if (pick < 0) return false;
  // At the chest, where they will be when the ball gets there.
  let tx = targets.x[pick]!, ty = targets.y[pick]! + 1.1, tz = targets.z[pick]!, angle = NaN, d = 0;
  for (let n = 0; n < 3; n++) {
    d = Math.hypot(tx - ox, tz - oz);
    angle = arcTo(speed, d, ty - oy);
    if (angle !== angle) return false;
    const t = d / (speed * Math.cos(angle));
    tx = targets.x[pick]! + targets.vx[pick]! * t;
    ty = targets.y[pick]! + 1.1 + targets.vy[pick]! * t;
    tz = targets.z[pick]! + targets.vz[pick]! * t;
  }
  d = Math.hypot(tx - ox, tz - oz);
  const flat = speed * Math.cos(angle);
  v[0] = ((tx - ox) / d) * flat;
  v[1] = speed * Math.sin(angle);
  v[2] = ((tz - oz) / d) * flat;
  return true;
}
