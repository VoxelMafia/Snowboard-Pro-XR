import { describe, expect, it } from 'vitest';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';

const ridgeId = (id: number): boolean => id >= 2 ** 47 && id < 2 ** 48;

describe('rails on ridges', () => {
  it('lays fence and tube lines along crests, adds only, deterministically', () => {
    const a = new FeaturePlacer(5), b = new FeaturePlacer(5);
    let lines = 0, crest = 0, pieces = 0;
    const looks = new Set<string>();
    for (let k = 1; k <= 60; k++) for (const band of [0, 1]) {
      const list = a.section(k, band);
      const mine = list.filter((f) => ridgeId(f.id));
      for (const f of mine) { pieces++; crest += a.ridge(f.s + f.length / 2, f.lateral); looks.add(f.look!); if (f.piece === 0) lines++; }
      // A line is whole: every piece of it present, joined end to end.
      for (const f of mine) if (f.piece! > 0) {
        const p = mine.find((g) => g.line === f.line && g.piece === f.piece! - 1)!;
        expect(p.s + p.length).toBeCloseTo(f.s, 6);
      }
    }
    console.log('ridge lines', lines, 'pieces', pieces, 'mean crest', (crest / pieces).toFixed(2), [...looks]);
    expect(lines).toBeGreaterThan(10);
    expect(crest / pieces).toBeGreaterThan(0.7);
    expect(looks.has('pasture')).toBe(true);
    expect(a.section(20, 0).map((f) => f.id)).toEqual(b.section(20, 0).map((f) => f.id));
  }, 30000);
});
