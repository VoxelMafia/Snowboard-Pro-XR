import { describe, expect, it } from 'vitest';
import type { Feature } from '../src/terrain/FeaturePlacer';
import { fly, flown } from '../src/terrain/KickerLanding';
import { makeGround } from '../tools/proof/headless/ride';

/** Kickers of the flow lines that stood 0.8 m high, because the hill is steep a little beside their middle (Darius, 2026-12-27: "some are almost flat they should be way bigger"). */
describe('a kicker beside steep snow is no flat one', () => {
  const { features, terrain, spline } = makeGround({});

  it.each([[2308, 169, 1.6], [5921, 792, 1.6], [4369, 41017, 2.2], [11803, 119986, 1.9]])('at %s / %s it stands %s m high, and whoever jumps down its middle lands well', (lip, l, height) => {
    const k = Math.floor(lip / features.sectionLength), f = [k - 1, k].flatMap((q) => [...features.kickers(q, features.bandOf(l))]).find((x: Feature) => Math.abs(x.s + x.inRun - lip) < 1.5 && Math.abs(x.lateral - l) < 1.5)!;
    expect(f, 'it stands where it always stood').toBeDefined();
    expect(f.height).toBeGreaterThanOrEqual(height);
    // (what keeps the ghosts of older runs on its snow: RunsKept)
    expect(f.grown).toBe(true);
    const at = f.s + f.inRun, y = (s: number): number => terrain.heightLocal(s, f.lateral), cp = Math.cos(spline.pitch(at)), top = y(at - 0.02);
    for (const v of [10, 14, 18, 22]) {
      fly(y, cp, at, top, Math.atan((top - y(at - 1.52)) / (1.5 * cp)) + 0.09, v);
      expect(flown.hit, `${v} m/s`).toBeLessThan(18);
    }
  });
});
