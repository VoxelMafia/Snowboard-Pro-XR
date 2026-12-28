import { describe, expect, it } from 'vitest';
import { Sunk } from '../src/flow/Wedged';
import { makeGround, ride, RIDERS, tunnelsIn, type Who } from '../tools/proof/headless/ride';

const LIMITS = { stopFrom: 7, stopShare: 0.5, stopTime: 0.1, jump: 0.5, lift: 0.3, under: 1.5, stuckRound: 8, stuckFor: 12, heldFor: 40, againRound: 45, againFalls: 4, railStill: 3, relock: 4, fling: 12 };

describe('a crack across the slope', () => {
  const g = makeGround({}), H = g.height;
  /** The canyon's at s 8356, l 80037: 13 m deep, 3 m wide. */
  const inside = (s: number, l: number): boolean => H(s - 5, l) - H(s, l) > 4 && H(s + 5, l) - H(s, l) > 4;

  it('is as deep as this is about', () => {
    expect(inside(8356, 80037)).toBe(true);
    expect(H(8353.5, 80037) - H(8356, 80037)).toBeGreaterThan(10);
  });

  it('shoots nobody up its walls, and lets them go on below it soon', () => {
    let fell = 0;
    for (let i = 0; i < 12; i++) {
      let was = NaN, wasS = NaN, wasL = NaN, lay = false, down = 0, up = 0;
      ride(g, {
        limits: LIMITS, who: (['careful', 'straight', 'keys', 'fast'] as Who[])[i % 4]!, seed: i * 31 + 7, line: 80037, from: { s: 8344, l: 80030 + i, v: 3 + (i % 4), yaw: 0 }, to: 8400, seconds: 25,
        each: (p, s, l) => {
          const st = p.state, y = st.position.y;
          // (put down elsewhere by the game, or getting up from a fall, is no shot)
          if (st.grounded && !st.crashed && !lay && Math.hypot(s - wasS, l - wasL) < 1) up = Math.max(up, y - was);
          was = y; wasS = s; wasL = l; lay = st.crashed;
          if (inside(s, l) && y < Math.min(H(s - 5, l), H(s + 5, l)) - 2) down += 1 / 120;
        },
      });
      if (down > 0.3) fell++;
      expect(up, `rider ${i}`).toBeLessThan(0.6);
      expect(down, `rider ${i}`).toBeLessThan(12);
    }
    expect(fell).toBeGreaterThan(3);
  }, 60000);
});

describe('the edge of a tunnel', () => {
  it('is no such wall: riders in it go on as they did', () => {
    // (this one was held at the floor's edge, at s 2126 and l 343, for 67 steps)
    const g = makeGround({}), t = tunnelsIn(g, 0, 2099, 2101, 900).find((q) => Math.abs(q.l - 332) < 5)!, l0 = g.features.tunnels.at(t, t.routes[0]!, t.sa + 5).c;
    let held = 0, spied = false;
    ride(g, {
      limits: LIMITS, who: RIDERS[2]!, seed: 540, line: l0, from: { s: t.sa - 15, l: l0 - 1, v: 11, yaw: 0 }, to: t.sb + 60, seconds: 40,
      each: (p) => {
        if (spied) return;
        const q = p as unknown as { snowWall(dt: number): void }, wall = q.snowWall;
        spied = true;
        q.snowWall = function (dt) { held++; wall.call(p, dt); };
      },
    });
    expect(spied).toBe(true); expect(held).toBe(0);
  }, 60000);
});

describe('whoever is down in a crack', () => {
  const crack = (s: number): number => (Math.abs(s - 100) < 1.5 ? -10 : 0), on = { grounded: true, crashed: false, rail: null };
  /** Seconds until it says so, up to 5. */
  const after = (height: (s: number) => number, state = on): number => { const w = new Sunk(); for (let t = 0; t < 5; t += 1 / 120) if (w.step(1 / 120, 100, 0, state, height)) return t; return Infinity; };
  it('is let out after 1.5 s, a fallen one once they are up again', () => {
    expect(after(crack)).toBeGreaterThan(1.4);
    expect(after(crack)).toBeLessThan(1.8);
    expect(after(crack, { ...on, crashed: true })).toBe(Infinity);
  });
  it('and nobody anywhere else: on a slope, under a cliff, over an edge', () => {
    for (const height of [(s: number) => -0.6 * s, (s: number) => (s < 98 ? 10 : 0), (s: number) => (s > 102 ? -10 : 0)]) expect(after(height)).toBe(Infinity);
  });
});
