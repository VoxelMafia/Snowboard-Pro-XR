import { describe, expect, it } from 'vitest';
import { cliffCrags, cragBlockVerts, type CragBuffers } from '../src/terrain/CliffCrags';
import type { Feature, FeaturePlacer } from '../src/terrain/FeaturePlacer';

/** A 6 m cliff across a 30 degree slope, face at s = 50, 40 m wide. */
const cliff = { kind: 'cliff', id: 7, s: 30, inRun: 20, lateral: 10, width: 40, height: 6 } as unknown as Feature;
const fp = { sectionLength: 260, bandOf: () => 0, section: (k: number) => (k === 0 ? [cliff] : []), iceCliff: () => false } as unknown as FeaturePlacer;
const height = (s: number, l: number): number => -0.55 * s - (Math.abs(l - 10) < 20 ? 6 * Math.min(1, Math.max(0, (s - 50) / 1.6)) : 0);
const toWorld = (s: number, l: number, out: Float64Array): void => { out[0] = l; out[1] = -s; };

function run(cell: number, cap: number, s0 = 32, l0 = -64) {
  const n = 100 + cap;
  const out: CragBuffers = {
    pos: new Float32Array(n * 3), normal: new Float32Array(n * 3), uv: new Float32Array(n * 2), piste: new Float32Array(n),
    rock: new Float32Array(n), relief: new Float32Array(n * 2), color: new Float32Array(n * 3),
  };
  const verts = cliffCrags(fp, height, toWorld, { seed: 3, cell, s0, l0, tileLength: 32, tileWidth: 128, ox: 0, oy: 0, oz: 0, yBias: 0, base: 100, cap }, out);
  return { verts, out };
}

describe('cliff rock blocks', () => {
  it('builds a wall along the face, in whole blocks, inside the spare vertices', () => {
    for (const cell of [1.6, 2]) {
      const { verts, out } = run(cell, 1512);
      const per = cragBlockVerts(cell < 1.9);
      expect(verts).toBeGreaterThan(per * 6);
      expect(verts % per).toBe(0);
      expect(verts).toBeLessThanOrEqual(1512);
      // Nothing written before the first spare vertex.
      for (let i = 0; i < 300; i++) expect(out.pos[i]).toBe(0);
      for (let k = 100; k < 100 + verts; k++) {
        expect(Math.hypot(out.normal[k * 3]!, out.normal[k * 3 + 1]!, out.normal[k * 3 + 2]!)).toBeCloseTo(1, 4);
      }
    }
  });
  it('never stands above the lip: a rider flying off it clears every block', () => {
    const { verts, out } = run(1.6, 1512);
    for (let k = 100; k < 100 + verts; k++) {
      const s = -out.pos[k * 3 + 2]!, y = out.pos[k * 3 + 1]!;
      // Under a line leaving the lip at the slope's own angle.
      expect(y).toBeLessThan(-0.55 * Math.min(s, 50) - 0.45 * Math.max(0, s - 50) + 1e-3);
    }
  });
  it('has sheer faces and stops at the budget', () => {
    const { verts, out } = run(1.6, 1512);
    let sheer = 0;
    for (let k = 100; k < 100 + verts; k += 3) if (Math.abs(out.normal[k * 3 + 1]!) < 0.45) sheer++;
    expect(sheer / (verts / 3)).toBeGreaterThan(0.6);
    expect(run(1.6, 80).verts).toBeLessThanOrEqual(80);
  });
  it('leaves a tile without a cliff face alone', () => {
    expect(run(1.6, 1512, 96).verts).toBe(0);
  });
});
