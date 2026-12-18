import { describe, expect, it } from 'vitest';
import { buildCrags, type CragField } from '../src/render/RockCrags';

const field: CragField = {
  height: (x, z) => -900 + 1400 * Math.abs(Math.sin(x / 700) * Math.cos(z / 900)),
  vis: () => 0.8,
  r0: 1500, r1: 5800, floor: -900,
};

describe('far rock crags', () => {
  it('stays inside the triangle budget and writes whole triangles', () => {
    for (const [budget, detail] of [[9000, false], [48000, true]] as const) {
      const m = buildCrags(5, field, budget, detail);
      expect(m.crags).toBeGreaterThan(10);
      expect(m.verts % 3).toBe(0);
      expect(m.verts / 3).toBeLessThanOrEqual(budget);
      expect(m.verts / 3).toBeGreaterThan(budget * 0.5);
    }
  });
  it('is deterministic for a seed, with unit normals and finite positions', () => {
    const a = buildCrags(11, field, 9000, false), b = buildCrags(11, field, 9000, false);
    expect(a.verts).toBe(b.verts);
    for (let i = 0; i < a.verts * 3; i += 3) {
      expect(a.pos[i]).toBe(b.pos[i]);
      expect(Number.isFinite(a.pos[i]! + a.pos[i + 1]! + a.pos[i + 2]!)).toBe(true);
      expect(Math.hypot(a.nrm[i]!, a.nrm[i + 1]!, a.nrm[i + 2]!)).toBeCloseTo(1, 4);
    }
  });
  it('has sheer faces: most rock area is steeper than a heightfield can hold', () => {
    const m = buildCrags(3, field, 9000, false);
    let steep = 0;
    for (let i = 0; i < m.verts * 3; i += 9) if (Math.abs(m.nrm[i + 1]!) < 0.5) steep++;
    expect(steep / (m.verts / 3)).toBeGreaterThan(0.6);
  });
});
