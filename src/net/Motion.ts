/** What a rider is doing, as far as drawing them goes. */
export const enum Doing { Standing, Riding, Air, Rail, Fallen, Walking, /** At the controls of a helicopter, on its left skid (src/heli). */ Flying, /** On the skid of a friend's: `grab` says whose and where (HeliRide). */ Aboard,
  /** Driving a snowmobile (src/sled): x..qw are the rider's own frame on it, `edge` the bar (+ left), `crouch` its springs, `grab` its colour, `slide` the brake. */ Sledding }
/** The grab held: 0 none, else 1 + its place in CrewModel's GRAB_KINDS (all ten). */
export type GrabLook = number;
/** Walking, `edge` says how far a throw is wound up, from this at the first moment to 1; 0 = no throw. */
export const WINDING = 0.1;
const GRABS = 10;

/** A rider as the others see them, in world space. */
export interface Motion {
  x: number; y: number; z: number;
  /** The board's attitude (nose along -z, base down), flips and falls included. */
  qx: number; qy: number; qz: number; qw: number;
  vx: number; vy: number; vz: number;
  /** Pace over the snow against the physics' own speed (SnowboardPhysics rush): vx..vz are the pace. */
  rush: number;
  /** -1 heel .. 1 toe (walking: see WINDING), and how far the knees are bent, 0..1. */
  edge: number; crouch: number;
  doing: Doing;
  grab: GrabLook;
  /** On a rail: across it (a slide) rather than along it (50-50). */
  slide: boolean;
  /** With the feet out of the bindings: 0 strapped in, else CrewModel's FREE_POSES, 1 = the first. The attitude above stays the board's as it rides. */
  free: number;
}
/** Shapes with the feet out that are sent (CrewModel's FREE_POSES). */
export const FREE_SHAPES = 11;
export const still = (): Motion => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, rush: 1, edge: 0, crouch: 0, doing: Doing.Standing, grab: 0, slide: false, free: 0 });

export const PACKET = 36;
const KIND = 1, Q = 32767, V = 100;
const clamp = (v: number, hi: number): number => Math.max(-hi, Math.min(hi, v));

/** Into a PACKET-byte view; `t` is the sender's own clock, ms. */
export function pack(m: Motion, t: number, v: DataView): void {
  v.setUint8(0, KIND);
  v.setUint8(1, m.doing | (m.grab << 4));
  v.setInt8(2, Math.round(clamp(m.edge, 1) * 127));
  v.setUint8(3, Math.round(Math.max(0, clamp(m.crouch, 1)) * 255));
  v.setUint32(4, t);
  v.setFloat32(8, m.x); v.setFloat32(12, m.y); v.setFloat32(16, m.z);
  v.setInt16(20, Math.round(m.qx * Q)); v.setInt16(22, Math.round(m.qy * Q)); v.setInt16(24, Math.round(m.qz * Q)); v.setInt16(26, Math.round(m.qw * Q));
  v.setUint8(34, Math.round(Math.max(0, clamp(m.rush - 1, 1)) * 255));
  v.setUint8(35, (m.slide ? 1 : 0) | (m.free << 1)); // (an older game reads the lowest bit alone)
  v.setInt16(28, Math.round(clamp(m.vx, 300) * V)); v.setInt16(30, Math.round(clamp(m.vy, 300) * V)); v.setInt16(32, Math.round(clamp(m.vz, 300) * V));
}

/** Reads a packet into `m`; returns its time, or NaN for anything that isn't a sound one (it comes from outside). */
export function unpack(v: DataView, m: Motion): number {
  if (v.byteLength !== PACKET || v.getUint8(0) !== KIND) return NaN;
  const doing = v.getUint8(1) & 15, grab = v.getUint8(1) >> 4;
  m.x = v.getFloat32(8); m.y = v.getFloat32(12); m.z = v.getFloat32(16);
  m.qx = v.getInt16(20) / Q; m.qy = v.getInt16(22) / Q; m.qz = v.getInt16(24) / Q; m.qw = v.getInt16(26) / Q;
  const len = Math.hypot(m.qx, m.qy, m.qz, m.qw);
  if (doing > Doing.Sledding || (grab > GRABS && doing !== Doing.Aboard) || !(Math.abs(m.x) + Math.abs(m.y) + Math.abs(m.z) < 1e6) || len < 0.9 || len > 1.1) return NaN;
  m.qx /= len; m.qy /= len; m.qz /= len; m.qw /= len;
  m.vx = v.getInt16(28) / V; m.vy = v.getInt16(30) / V; m.vz = v.getInt16(32) / V;
  m.rush = 1 + v.getUint8(34) / 255;
  m.edge = v.getInt8(2) / 127;
  m.crouch = v.getUint8(3) / 255;
  m.doing = doing;
  m.grab = grab;
  m.slide = (v.getUint8(35) & 1) === 1;
  const free = v.getUint8(35) >> 1;
  m.free = free <= FREE_SHAPES ? free : 0;
  return v.getUint32(4);
}

const KEEP = 16;
/** How far in the past a friend is drawn, ms: long enough that the next position has nearly always arrived. */
const DELAY = 100;
/** How long a missing position is bridged by riding straight on, ms. */
const BRIDGE = 250;
/** Two positions further apart than this were not ridden (a restart, a jump to a friend), metres. */
const LEAP = 25;

/** The last moments of a friend's ride, read back smoothly. Nothing is allocated after construction. */
export class MotionTrack {
  private readonly at: Motion[] = Array.from({ length: KEEP }, still);
  private readonly t = new Float64Array(KEEP).fill(-Infinity);
  private head = -1;
  private count = 0;
  /** Our clock minus theirs, as seen on the quickest messages, ms. */
  private offset = Infinity;
  /** The offset drawn by: follows `offset` gently, so a better one never shows as a skip. */
  private clock = NaN;
  private heard = -Infinity;
  private readonly spare = still();

  /** A packet that arrived at `now` (ms). False if it was unusable or older than what we have. */
  push(v: DataView, now: number): boolean {
    const t = unpack(v, this.spare);
    if (!(t > (this.head < 0 ? -Infinity : this.t[this.head]!))) return false;
    this.heard = now;
    // The quickest message sets the clock; a slow drift follows a line that has become slower for good.
    this.offset = Math.min(now - t, this.offset + 0.5);
    this.clock = Math.abs(this.offset - this.clock) < 300 ? this.clock + (this.offset - this.clock) * 0.05 : this.offset;
    this.head = (this.head + 1) % KEEP;
    Object.assign(this.at[this.head]!, this.spare);
    this.t[this.head] = t;
    this.count = Math.min(KEEP, this.count + 1);
    return true;
  }

  /** ms since anything was heard. */
  silence(now: number): number { return now - this.heard; }

  /** The latest position as it came in, or null. */
  get latest(): Motion | null { return this.head < 0 ? null : this.at[this.head]!; }

  /** Where the friend is drawn at `now`. False before the first position. */
  read(now: number, out: Motion): boolean {
    if (this.head < 0) return false;
    const t = now - this.clock - DELAY;
    let i = this.head, n = 1;
    while (n < this.count && this.t[i]! > t) { i = (i + KEEP - 1) % KEEP; n++; }
    const a = this.at[i]!;
    Object.assign(out, a);
    const dt = t - this.t[i]!;
    if (dt <= 0) return true;
    if (i === this.head) {
      const s = a.doing === Doing.Standing ? 0 : Math.min(BRIDGE, dt) / 1000;
      out.x += a.vx * s; out.y += a.vy * s; out.z += a.vz * s;
      return true;
    }
    const j = (i + 1) % KEEP, b = this.at[j]!;
    if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > LEAP) return true;
    const f = dt / (this.t[j]! - this.t[i]!), mix = (p: number, q: number): number => p + (q - p) * f;
    out.x = mix(a.x, b.x); out.y = mix(a.y, b.y); out.z = mix(a.z, b.z);
    // Close enough together that the straight blend, made unit length again, is the turn.
    const side = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw < 0 ? -1 : 1;
    const qx = mix(a.qx, b.qx * side), qy = mix(a.qy, b.qy * side), qz = mix(a.qz, b.qz * side), qw = mix(a.qw, b.qw * side);
    const len = Math.hypot(qx, qy, qz, qw) || 1;
    out.qx = qx / len; out.qy = qy / len; out.qz = qz / len; out.qw = qw / len;
    out.vx = mix(a.vx, b.vx); out.vy = mix(a.vy, b.vy); out.vz = mix(a.vz, b.vz);
    out.edge = mix(a.edge, b.edge); out.crouch = mix(a.crouch, b.crouch);
    return true;
  }
}
