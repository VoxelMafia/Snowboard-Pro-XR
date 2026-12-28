import { describe, expect, it } from 'vitest';
import { read } from '../src/terrain/halls/Cave';
import { WINDERS } from '../src/terrain/halls/Winders';
import { hallWorld, rideHall } from './hallRider';
import { watchCamera } from './watchCamera';

const w = hallWorld({ winds: true });

describe.each(WINDERS.map((c) => [c.sa, c] as const))('the winding tunnel at s %s', (_, c) => {
  const lane = c.ways[0]!.lane;

  it('has snow over its whole roof, and opens at the snow', () => {
    const thin: string[] = [];
    for (const { a, room } of c.airs) for (let u = Math.max(c.roofed[0], a.from); u <= Math.min(c.roofed[1], a.to); u += 6) for (let q = -0.9; q < 0.95; q += 0.3) {
      const s = c.sa + u, l = c.l + read(a.c, u) + q * (read(a.w, u) + 2);
      const vault = w.features.runY(s) + read(a.f, u) + read(a.ht, u) * (room ? Math.sqrt(1 - q * q) : Math.cbrt(1 - Math.abs(q) ** 3)), over = w.height(s, l) - vault;
      if (over < 1.5) thin.push(`u ${u}, across ${q.toFixed(1)}: ${over.toFixed(1)}`);
    }
    expect(thin).toEqual([]);
  });

  it('has no wall before its way in, or where riders come out', () => {
    const f = w.features, L = f.sectionLength, near: string[] = [];
    for (let k = Math.floor((c.sa - 80) / L); k <= (c.sa + c.len + 100) / L; k++) for (let b = f.bandOf(c.l) - 1; b <= f.bandOf(c.l) + 1; b++) for (const wall of f.iceWalls(k, b)) for (const e of wall.blocks) {
      const u = e.s - c.sa;
      if (u < -60 || u > c.len + 90 || (u > c.roofed[0] && u < c.roofed[1])) continue;
      const off = Math.abs(e.l - c.l - read(lane.c, u));
      if (off < 14 + e.r) near.push(`u ${u.toFixed(0)}: ${off.toFixed(0)} m off`);
    }
    expect(near).toEqual([]);
  });

  it('cannot be seen through', () => {
    let straight = 0;
    for (let u = 80; u < c.len - 80; u += 10) for (let to = u + 10; to < c.len - 80; to += 10) {
      let free = true;
      for (let v = u; v <= to && free; v += 5) free = Math.abs(read(lane.c, u) + ((read(lane.c, to) - read(lane.c, u)) * (v - u)) / (to - u) - read(lane.c, v)) < read(lane.w, v);
      if (free) straight = Math.max(straight, to - u);
    }
    expect(straight).toBeLessThan(190);
  });

  it('lets slow and fast riders out, steering down its middle or doing nothing', () => {
    const rides: string[] = [];
    for (const v of [16, 24, 32]) for (const line of [(u: number) => read(lane.c, u), null]) for (const side of line ? [-3, 3] : [-3, -1.5, 0, 1.5, 3]) {
      const r = rideHall(w, c, { v, side, line, pop: false });
      rides.push(`${line ? 'steered' : 'hands off'} ${v} ${side}: ${r.went ? r.way : 'rode past'} ${r.falls.join()} ${r.time.toFixed(1)}s out ${r.out.toFixed(0)} slowest ${r.slowest.toFixed(0)} ${r.airs.join('; ')}`);
    }
    const out = (r: string): boolean => /: calm  /.test(r), all = rides.join('\n');
    expect(rides.filter((r) => r.startsWith('steered') && !out(r))).toEqual([]);
    // (the snow leans at the canyon's: whoever lets the board run there may slide past the way in)
    expect(rides.filter((r) => r.startsWith('hands') && out(r)).length, all).toBeGreaterThanOrEqual(5); // (of 15)
  });

  it.each([[18, 3], [30, 0]])('keeps the camera in the air and the rider in the picture, at %i m/s weaving %i m', (v, weave) => {
    // (the chase's own swing, 5 degrees in a picture, comes once in two of the six rides: it has nothing to do with the walls)
    expect(watchCamera(w, c, v, (u) => read(lane.c, u) + weave * Math.sin(u / 14), 0.09)).toBe('calm');
  }, 60_000);
});
