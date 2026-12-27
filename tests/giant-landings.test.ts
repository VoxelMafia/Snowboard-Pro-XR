import { describe, expect, it } from 'vitest';
import type { Feature } from '../src/terrain/FeaturePlacer';
import { hitsIn, makeGround, ride } from '../tools/proof/headless/ride';

/** The giant kickers, ridden off their wedge: they throw far, and their landings take whoever they throw. */
const g = makeGround({}), LIMITS = { stopFrom: 7, stopShare: 0.5, stopTime: 0.1, jump: 0.5, lift: 0.3, under: 1.5, stuckRound: 8, stuckFor: 12, heldFor: 40, againRound: 45, againFalls: 4, railStill: 3, relock: 4, fling: 12 };

describe('giant kickers', () => {
  // (lip s / l; the first six threw everybody past the landing onto level snow, 2026-12-27; the last two landed everybody and keep their shape)
  it.each([[4533, 386], [5573, 39807], [8693, 39805], [6613, 119837], [9733, -593], [9993, 39383], [1413, 222], [1673, -144]])('%i / %i: rolled in slowly or fast, the rider flies long and lands', (lip, l) => {
    const f = hitsIn(g, lip - 3, lip + 3, l, 3).find((x: Feature) => x.huge)!;
    expect(f, 'the giant stands where it always stood').toBeDefined();
    for (const v of [10, 16, 22]) {
      const run = ride(g, { limits: LIMITS, who: 'straight', seed: 3, line: f.lateral, from: { s: f.s + f.inRun - 25, l: f.lateral, v, yaw: 0 }, to: f.s + f.inRun + 170, seconds: 25, once: true });
      const air = Math.max(0, ...run.airs.map((a) => a.sec));
      expect(air, `in at ${v} m/s`).toBeGreaterThan(v < 15 ? 0.8 : 2);
      expect(run.falls.filter((x) => x.why === 'impact'), `in at ${v} m/s`).toEqual([]);
    }
  }, 60_000);
});
