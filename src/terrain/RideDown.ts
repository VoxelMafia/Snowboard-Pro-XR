/** This jump at a lip, m/s, and this much speed kept over it found the spot 632 test riders came down on: half of them within 5 m. */
const JUMP = 3, KEPT = 0.96;
const G = 9.81, DT = 0.03;

/**
 * Sends a rider off a lip `top` high that points `up` (rise per metre) at v m/s, down the snow y (a height every metre
 * of s from there on, a metre of s being cp metres of map): through the air, on over the snow, and through the air
 * again wherever it falls away under them. They jump `jump` metres on: at a kicker's lip at once, at a natural one as they
 * come to it. Returns the hardest they come down between `from` and `to`, m/s into the snow.
 */
export function rideDown(y: Float64Array, cp: number, top: number, up: number, v: number, jump: number, from: number, to: number): number {
  const a = Math.atan(up);
  let vx = KEPT * v * Math.cos(a), vy = v * Math.sin(a) + (jump === 0 ? JUMP : 0), s = 0, h = top, hardest = 0, jumped = jump === 0;
  for (let t = 0; t < 12 && s < to && vx > 3; t += DT) {
    vy -= G * DT;
    // (SnowboardPhysics: the air brakes from 18 m/s on)
    const w = Math.hypot(vx, vy), keep = 1 - (Math.max(0, 0.012 * (w * w - 324)) * DT) / w;
    vx *= keep; vy *= keep; s += (vx * DT) / cp; h += vy * DT;
    if (!jumped && s >= jump) { jumped = true; vy += JUMP; }
    if (s < 3 && jump === 0) continue;
    const i = Math.floor(s), rise = y[i + 1]! - y[i]!, ground = y[i]! + rise * (s - i);
    if (h > ground) continue;
    const slope = rise / cp, long = Math.hypot(slope, 1), into = (slope * vx - vy) / long;
    if (s > from) hardest = Math.max(hardest, into);
    // (what went into the snow is gone, the rest goes on along it)
    const on = (vx + slope * vy) / long;
    vx = on / long; vy = (on * slope) / long; h = ground;
  }
  return hardest;
}
