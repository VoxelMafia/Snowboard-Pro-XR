import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import type { GroundSample } from '../src/terrain/Ground';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

const DEG = Math.PI / 180;
const make = (seed: number) => {
  const spline = new SlopeSpline({ seed });
  return { spline, gen: new ChunkGenerator(spline, { seed }) };
};

describe('SlopeSpline', () => {
  it('starts near 20 deg and escalates past 30 deg', () => {
    const { spline } = make(1);
    expect(spline.pitch(0) / DEG).toBeCloseTo(20, 3);
    expect(spline.pitch(4000) / DEG).toBeGreaterThan(30);
    for (let s = 0; s < 4000; s += 50) expect(spline.y(s + 50)).toBeLessThan(spline.y(s));
  });

  it('project inverts toWorldXZ', () => {
    const { spline } = make(2);
    const w = new Float64Array(2);
    const loc = new Float64Array(2);
    for (const [s, l] of [[10, 0], [300, 12], [900, -20]] as const) {
      spline.toWorldXZ(s, l, w);
      spline.project(w[0]!, w[1]!, s - 5, loc);
      expect(loc[0]!).toBeCloseTo(s, 0);
      expect(loc[1]!).toBeCloseTo(l, 1);
    }
  });

  it('falls the same way for every seed (the fixed tracks are cut to it), the ground on it does not', () => {
    const a = make(42), b = make(42), c = make(43);
    expect(a.spline.y(2000)).toBe(c.spline.y(2000));
    expect(a.gen.heightLocal(2000, 40)).toBe(b.gen.heightLocal(2000, 40));
    expect(a.gen.heightLocal(2000, 40)).not.toBe(c.gen.heightLocal(2000, 40));
  });
});

describe('ChunkGenerator', () => {
  it('height is continuous across chunk boundaries', () => {
    const { gen } = make(3);
    const b = gen.chunkLength * 4;
    for (const l of [-20, 0, 15]) {
      expect(Math.abs(gen.heightLocal(b - 1e-4, l) - gen.heightLocal(b + 1e-4, l))).toBeLessThan(1e-2);
    }
  });

  it('raises the rideable and rendered surface by the snowpack depth', () => {
    const spline = new SlopeSpline({ seed: 33 });
    const gen = new ChunkGenerator(spline, { seed: 33, depthAt: () => 0.65 });
    const s = 140, l = -18;
    expect(gen.heightLocal(s, l) - spline.y(s) - gen.offsetAt(s, l)).toBeCloseTo(0.65, 6);
  });

  it('world samples give unit normals tilted downhill by roughly the slope pitch', () => {
    const { spline, gen } = make(4);
    const out: GroundSample = { height: 0, normal: new Vector3(), surface: 'groomer' };
    const w = new Float64Array(2);
    for (const s of [50, 1500, 3500]) {
      spline.toWorldXZ(s, 0, w);
      gen.sample(w[0]!, w[1]!, out);
      expect(out.normal.length()).toBeCloseTo(1, 6);
      const tilt = Math.acos(out.normal.y) / DEG;
      expect(Math.abs(tilt - spline.pitch(s) / DEG)).toBeLessThan(6);
      expect(out.height).toBeCloseTo(gen.heightLocal(s, 0), 1);
    }
  });

  it('features can edit the heightfield in (s, lateral)', () => {
    const { gen } = make(5);
    const before = gen.offsetAt(40, 0);
    const c = gen.getChunk(1);
    c.heights[(40 - c.s0) * c.nl + (c.nl - 1) / 2] = before + 1.5;
    expect(gen.offsetAt(40, 0)).toBeCloseTo(before + 1.5, 4);
  });
});
