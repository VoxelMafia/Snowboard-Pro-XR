import { describe, expect, it } from 'vitest';
import { FeaturePlacer, type Feature } from '../src/terrain/FeaturePlacer';

describe('features at a point', () => {
  it('gives the same features in the same order as a fresh walk of the sections, wherever and however often it is asked', () => {
    for (const resort of [false, true]) {
      const p = new FeaturePlacer(1337, 260, 90, resort);
      const at = (p as unknown as { featuresAt(s: number, l: number): readonly Feature[] }).featuresAt.bind(p);
      let r = 7, hits = 0;
      const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
      // Two askers far apart, taking turns (the rider and a snowcat), each creeping down the hill,
      // with now and then a jump to anywhere.
      const s = [300, 1500], l = [0, -260];
      for (let i = 0; i < 3000; i++) {
        const k = i & 1;
        s[k]! += rnd() * 3; l[k]! += (rnd() - 0.5) * 8;
        if (rnd() < 0.01) { s[k] = 260 + rnd() * 4000; l[k] = (rnd() - 0.5) * 900; }
        const want = p.featuresIn(s[k]! - 1, s[k]! + 1, [], l[k]!, l[k]!);
        const got = at(s[k]!, l[k]!);
        expect([...got].map((f) => f.id)).toEqual([...want].map((f) => f.id));
        hits += got.length;
      }
      expect(hits).toBeGreaterThan(100);
    }
  }, 30000);
});
