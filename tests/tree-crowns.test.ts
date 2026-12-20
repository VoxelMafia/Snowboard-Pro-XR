import { describe, expect, it } from 'vitest';
import { TreeCrowns } from '../src/terrain/TreeCrowns';

type Tree = { s: number; l: number; r: number; scale: number; birch?: boolean };

/** Flat snow at y = 0, slope coordinates = world (s = z, l = x), 40 m sections, 20 m bands. */
function world(trees: Tree[]) {
  return new TreeCrowns({
    project: (x, z, _h, out) => { out[0] = z; out[1] = x; return out; },
    heightAt: () => 0,
    features: {
      sectionLength: 40,
      bandOf: (l: number) => Math.floor(l / 20),
      trees: (k: number, b: number) => trees.filter((t) => Math.floor(t.s / 40) === k && Math.floor(t.l / 20) === b),
    } as never,
  });
}

describe('tree crowns for the camera', () => {
  it("an old-growth fir's broad skirt counts all the way out, past 4 m from the stem", () => {
    const c = world([{ s: 50, l: 10, r: 0.7, scale: 2 }]);
    expect(c.inside(10 + 5.5, 1.5, 50)).toBe(true); // 5.5 m out, low in the skirt
    expect(c.inside(10, 1.5, 50 - 6)).toBe(true);
    expect(c.inside(10 + 9, 1.5, 50)).toBe(false);
    expect(c.inside(10 + 5.5, 20, 50)).toBe(false); // over the top
  });

  it('a bare birch: its limbs reach out mid-crown, the bare stems below are slim', () => {
    const c = world([{ s: 100, l: 10, r: 0.3, scale: 1 }].map((t) => ({ ...t, birch: true })));
    expect(c.inside(10 + 2.8, 7, 100)).toBe(true); // among the limbs
    expect(c.inside(10 + 2.8, 1, 100)).toBe(false); // beside the bare stems
    expect(c.inside(10, 1, 100)).toBe(true);
    expect(c.inside(10 + 6, 7, 100)).toBe(false);
  });
});
