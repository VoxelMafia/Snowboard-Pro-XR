const G = 9.81;

/**
 * How hard a rider comes down, m/s into the slope: off (s0, h0) at `v` m/s, `a` radians over level,
 * onto the ground y(s), where a metre of s is 1 / cp metres of map. Infinity where they are in the
 * air over three seconds.
 */
export function landingHit(y: (s: number) => number, cp: number, s0: number, h0: number, a: number, v: number): number {
  const vx = v * Math.cos(a), vy0 = v * Math.sin(a);
  for (let t = 0.1; t < 3; t += 0.05) {
    const s = s0 + (vx * t) / cp;
    if (h0 + vy0 * t - 0.5 * G * t * t > y(s)) continue;
    const slope = (y(s + 3) - y(s - 3)) / (6 * cp);
    return Math.abs(slope * vx - vy0 + G * t) / Math.hypot(slope, 1);
  }
  return Infinity;
}

/** Does a roll in the 40 m above a throw a rider of one of these speeds, m/s, so that they come past a more than `most` metres over the snow y? */
export function thrownOver(y: (s: number) => number, cp: number, a: number, speeds: readonly number[], most: number): boolean {
  for (let s = a - 40; s <= a - 4; s += 4) {
    const y0 = y(s), up = (y0 - y(s - 3)) / (3 * cp);
    for (const v of speeds) {
      const vx = v * Math.cos(Math.atan(up));
      for (let q = s + 4; ; q += 4) {
        const at = Math.min(q, a), T = ((at - s) * cp) / vx, over = y0 + up * vx * T - 4.905 * T * T - y(at);
        if (over <= 0.05) break;
        if (q < a) continue;
        if (over > most) return true;
        break;
      }
    }
  }
  return false;
}
