import { describe, expect, it } from 'vitest';
import { thinGrid } from '../src/render/TerrainRenderer';

describe('a far tile drawn over fewer points', () => {
  for (const step of [2, 4]) it(`covers the tile once, faces up and keeps every point of the outline (step ${step})`, () => {
    const ns = 17, nl = 25, idx = thinGrid(ns, nl, step), used = new Set(idx);
    let area = 0;
    for (let k = 0; k < idx.length; k += 3) {
      const [a, b, c] = [idx[k]!, idx[k + 1]!, idx[k + 2]!].map((v) => [Math.floor(v / nl), v % nl]) as [number[], number[], number[]];
      // (the full grid winds a, a + 1, a + nl: the same sign here)
      const t = (b[1]! - a[1]!) * (c[0]! - a[0]!) - (b[0]! - a[0]!) * (c[1]! - a[1]!);
      expect(t).toBeGreaterThan(0);
      area += t / 2;
    }
    expect(area).toBe((ns - 1) * (nl - 1));
    for (let i = 0; i < ns; i++) for (const j of [0, nl - 1]) expect(used.has(i * nl + j)).toBe(true);
    for (let j = 0; j < nl; j++) for (const i of [0, ns - 1]) expect(used.has(i * nl + j)).toBe(true);
    expect(idx.length / 3).toBeLessThan(((ns - 1) * (nl - 1) * 2) / 2);
  });
});
