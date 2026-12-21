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
