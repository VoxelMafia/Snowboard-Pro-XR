import type { GroundSample } from '../terrain/Ground';
import { floorUnderRoof, openRun, underRoof, type GetUpWorld } from '../flow/GetUp';
import { Doing, type Motion } from './Motion';

/** Where a jump to a friend arrives: metres behind them and to the side, nearest first. */
const SPOTS: readonly (readonly [number, number])[] = [[2, 1.8], [2, -1.8], [3.2, 3.2], [3.2, -3.2], [5, 0.6], [5, 5], [5, -5]];
/** A spot this close to somebody else is taken, metres. */
const ROOM = 1.6;
/** Slowest arrival beside a friend who is riding, m/s: enough to keep going. */
const ROLLING = 3;
const xz = new Float64Array(2), sl = new Float64Array(2);

/** `y`: height of the snow to land on, for a place under a tunnel's roof; Infinity: the top. */
export interface Arrival { x: number; z: number; s: number; l: number; dirX: number; dirZ: number; speed: number; y: number }
export const arrival = (): Arrival => ({ x: 0, z: 0, s: 0, l: 0, dirX: 0, dirZ: -1, speed: 0, y: Infinity });
export interface CrewWorld extends GetUpWorld {
  heading(s: number, l: number): number;
  project(x: number, z: number, hintS: number, out: Float64Array): unknown;
}

/**
 * Beside a riding friend: two to three metres off on the diagonal, going their way at their speed,
 * with open snow ahead and nobody else there. In a tunnel with them, if that is where they ride.
 */
export function besideFriend(w: CrewWorld, f: Motion, others: readonly Motion[], hintS: number, g: GroundSample, out: Arrival): Arrival {
  w.project(f.x, f.z, hintS, sl);
  const h = w.heading(sl[0]!, sl[1]!), v = f.doing === Doing.Walking ? 0 : Math.hypot(f.vx, f.vz);
  const dx = v > 1 ? f.vx / v : Math.sin(h), dz = v > 1 ? f.vz / v : -Math.cos(h);
  // Off the fall line, + = right; right of the way they ride is (-dz, dx).
  const angle = Math.atan2(Math.sin(Math.atan2(dx, -dz) - h), Math.cos(Math.atan2(dx, -dz) - h));
  const fs = sl[0]!, fl = sl[1]!, down = Math.cos(angle), across = Math.sin(angle);
  const roofed = underRoof(w, fs, fl, f.y, g);
  let best = -1;
  out.y = roofed ? f.y : Infinity;
  for (const [behind, side] of SPOTS) {
    const s = Math.max(0, fs - behind * down - side * across), l = fl - behind * across + side * down;
    w.toWorldXZ(s, l, xz);
    const x = xz[0]!, z = xz[1]!;
    if (others.some((o) => Math.hypot(o.x - x, o.z - z) < ROOM)) continue;
    // (the floor behind them lies higher)
    const floor = roofed ? floorUnderRoof(w, s, l, f.y + behind * 0.7, g) : NaN;
    if (roofed && floor !== floor) continue;
    const open = openRun(w, s, l, angle, g, floor);
    if (open <= best) continue;
    best = open;
    out.x = x; out.z = z; out.s = s; out.l = l;
    if (roofed) out.y = floor;
    if (open > 12) break;
  }
  if (best < 0) { out.x = f.x; out.z = f.z; out.s = fs; out.l = fl; }
  out.dirX = dx; out.dirZ = dz;
  out.speed = Math.max(ROLLING, Math.hypot(v, f.vy) / f.rush);
  return out;
}

/** Where the riders of a room stand at the start, metres across the hill from the middle: side by side, three apart. */
const LINE_UP: readonly number[] = [0, 3, -3, 6, -6, 9, -9, 12];

/** The place across the hill of start spot `spot`: its own in the line-up, moved a little if a tree or rock is in the way. */
export function startSpot(w: GetUpWorld, s: number, l: number, spot: number, g: GroundSample): number {
  const at = l + (LINE_UP[spot % LINE_UP.length] ?? 0);
  if (spot === 0) return at;
  for (const nudge of [0, 0.7, -0.7, 1.2, -1.2]) if (openRun(w, s, at + nudge, 0, g) > 12) return at + nudge;
  return at;
}

/** Beside a friend who stands waiting: the nearest free place across the hill from them. */
export function standBeside(w: CrewWorld, f: Motion, others: readonly Motion[], hintS: number, g: GroundSample, out: Arrival): Arrival {
  w.project(f.x, f.z, hintS, sl);
  const s = Math.max(0, sl[0]!), fl = sl[1]!, h = w.heading(s, fl);
  out.s = s; out.y = Infinity; out.dirX = Math.sin(h); out.dirZ = -Math.cos(h); out.speed = 0;
  for (const side of [2.4, -2.4, 4.8, -4.8, 7.2, -7.2, 9.6]) {
    out.l = fl + side;
    w.toWorldXZ(s, out.l, xz);
    out.x = xz[0]!; out.z = xz[1]!;
    if (!others.some((o) => Math.hypot(o.x - out.x, o.z - out.z) < ROOM) && openRun(w, s, out.l, 0, g) > 12) break;
  }
  return out;
}

/** Shoulder to shoulder, metres, and how far one may be above the other and still touch. */
const REACH = 0.85, TALL = 1.4;

/**
 * Riders are solid to each other, softly: you are pushed off whoever you ride into and lose the
 * speed you had toward them, they (in their own game) the same off you. Never a fall. Returns how
 * hard you met, m/s, 0 = no touch.
 */
export function bump(me: { position: { x: number; y: number; z: number }; velocity: { x: number; y: number; z: number } }, f: Motion, dt: number): number {
  if (f.doing === Doing.Standing || f.doing === Doing.Fallen || f.doing >= Doing.Walking) return 0;
  const p = me.position, v = me.velocity;
  let nx = p.x - f.x, nz = p.z - f.z;
  const d = Math.hypot(nx, nz);
  if (d >= REACH || Math.abs(p.y - f.y) > TALL) return 0;
  // On the very same spot: apart across the way you ride.
  if (d > 0.02) { nx /= d; nz /= d; } else { const s = Math.hypot(v.x, v.z) || 1; nx = -v.z / s; nz = v.x / s; }
  const into = -((v.x - f.vx) * nx + (v.z - f.vz) * nz);
  if (into > 0) { v.x += nx * into * 0.6; v.z += nz * into * 0.6; }
  const out = Math.min(REACH - d, 3 * dt);
  p.x += nx * out;
  p.z += nz * out;
  return Math.max(into, 0.01);
}
