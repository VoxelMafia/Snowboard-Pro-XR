import { describe, expect, it } from 'vitest';
import { type Lane, read } from '../src/terrain/halls/Cave';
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
