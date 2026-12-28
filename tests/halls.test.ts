import { describe, expect, it } from 'vitest';
import { caveField, type Lane, read } from '../src/terrain/halls/Cave';
import { HEART } from '../src/terrain/halls/Heart';
import { hallWorld, rideHall } from './hallRider';

const w = hallWorld();
const laneOf = (i: number): Lane => HEART.ways[i]!.lane;
/** In by the shared way in, then along way i. */
const along = (i: number) => (u: number): number => read(laneOf(u < 100 ? 0 : i).c, u);

describe('the Heart', () => {
  it('has snow over its whole roof', () => {
    for (const { a: lane, room } of HEART.airs) {
      const inRoom = room !== null;
      for (let u = Math.max(HEART.roofed[0], lane.from); u <= Math.min(HEART.roofed[1], lane.to); u += 6) for (let q = -0.9; q < 0.95; q += 0.3) {
        const s = HEART.sa + u, l = HEART.l + read(lane.c, u) + q * (read(lane.w, u) + 2);
        const vault = w.features.runY(s) + read(lane.f, u) + read(lane.ht, u) * (inRoom ? Math.sqrt(1 - q * q) : Math.cbrt(1 - Math.abs(q) ** 3));
        expect(w.height(s, l) - vault, `u ${u}, across ${q.toFixed(1)}`).toBeGreaterThan(1.5);
      }
    }
  });

  it('has the snow of old rides cut away over its open mouths only, and the floor under a rider in its air', () => {
    const cut = (u: number, x: number): boolean => { const s = HEART.sa + u, l = HEART.l + x; return w.features.tunnels.cutAway(s, l, w.height(s, l)); };
    for (const [u, x] of [[32, -41], [484, -74], [484, -42], [484, -12]] as const) expect(cut(u, x), `u ${u}, x ${x}`).toBe(true);
    for (const [u, x] of [[-20, -41], [90, -48], [200, -42], [300, -80], [440, -74], [530, -42], [484, 60]] as const) expect(cut(u, x), `u ${u}, x ${x}`).toBe(false);
  });

  it('lets the ice between the gallery and its windows end round, not in a corner the mesh draws as steps', () => {
    const g = HEART.gallery!;
    for (const window of g.windows) for (const up of [2, 3, 4]) {
      const y = read(g.lane.f, window.to) + up;
      const wide = (u: number): number => { let n = 0; for (let x = -79; x < -62; x += 0.1) if (caveField(HEART, HEART.sa + u, HEART.l + x, y, 1e4, 0) > 0) n += 0.1; return n; };
      let tip = window.to - 14;
      while (wide(tip) < 0.05 && tip < window.to) tip += 0.1;
      expect(tip).toBeLessThan(window.to);
      expect(wide(tip + 0.8), `window to ${window.to}, ${up} m up`).toBeGreaterThan(1.5);
    }
  });

  it('holds nobody inside its walls: a rider on the snow over the second hall is not pulled down into it', () => {
    for (let u = 372; u <= 432; u += 4) for (let x = -112; x <= -84; x += 1) {
      const s = HEART.sa + u, l = HEART.l + x, h = w.height(s, l), f = w.features.tunnels.floorUnder(s, l, h + 1, h, (a, b) => w.height(a, b));
      if (f === f) expect(h - f, `u ${u}, x ${x}`).toBeLessThan(0.1);
    }
  });

  it('lets slow and fast riders out by each way, within two seconds of each other', () => {
    for (const v of [18, 33]) {
      const rides = [0, 1, 2].map((i) => rideHall(w, HEART, { v, line: along(i) }));
      expect(rides.map((r) => r.way)).toEqual(['calm', 'big', 'wild']);
      for (const r of rides) { expect(r.falls).toEqual([]); expect(r.out).toBeGreaterThan(26); }
      const times = rides.map((r) => r.time);
      expect(Math.max(...times) - Math.min(...times)).toBeLessThan(2);
    }
  });

  it('lets riders up into the gallery, back in by either window, or on into the second hall', () => {
    const up = HEART.gallery!, calm = laneOf(0), [near, far] = up.windows;
    for (const v of [18, 33]) {
      const plain = rideHall(w, HEART, { v, line: along(0) }).time;
      for (const leave of [near!.from + 8, far!.from + 6, up.lane.to]) {
        let high = 0;
        const r = rideHall(w, HEART, { v, line: (u) => read(u > 78 && u < leave ? up.lane.c : calm.c, u), each: ({ s, l, state }) => {
          const u = s - HEART.sa;
          if (u > 150 && u < 330 && l - HEART.l < -72 && state.position.y > w.features.runY(s) + read(up.lane.f, u) - 1) high = u;
        } });
        expect(r.falls).toEqual([]);
        expect(high, `left it at ${leave}`).toBeGreaterThan(Math.min(leave - 6, 325));
        expect(high).toBeLessThan(leave + 30);
        expect(r.way).toBe('calm');
        expect(Math.abs(r.time - plain)).toBeLessThan(2);
      }
    }
  });

  it('brings riders out who do nothing at all', () => {
    for (const v of [10, 18, 26, 33]) for (const side of [-3, 0, 3]) {
      const r = rideHall(w, HEART, { v, side, above: v < 12 ? 10 : 25, pop: false });
      expect(`${r.went ? r.way : 'rode past'} ${r.falls.join()}`, `${v} m/s, ${side} m off`).toMatch(/^(calm|big|wild) $/);
    }
  });
});
