import { describe, expect, it } from 'vitest';
import { FACES } from '../src/terrain/MountainShape';
import { MountainSpline } from '../src/terrain/MountainSpline';

const m = new MountainSpline({ seed: 1337 }, true), plain = new MountainSpline({ seed: 1337 });
const a = new Float64Array(2), b = new Float64Array(2), c = new Float64Array(2), x = new Float64Array(4);

describe('the mountain that winds (?winds=1)', () => {
  it('has every address in one place, and finds it again, on every face out to its ridges', () => {
    let worst = 0;
    for (let i = 0; i < FACES; i++) for (let s = 230; s < 24000; s *= 1.07) for (let t = -0.98; t < 1; t += 0.14) {
      const l = m.shape.faces[i]!.centre + t * m.shape.halfWidth(i, s, t < 0 ? -1 : 1);
      m.toWorldXZ(s, l, a);
      m.project(a[0]!, a[1]!, s + 40, b);
      worst = Math.max(worst, Math.abs(b[0]! - s), Math.abs(b[1]! - l));
    }
    expect(worst).toBeLessThan(0.01);
  });

  it('never folds, and keeps what stands on it near its size', () => {
    let least = Infinity, most = 0, thin = Infinity, wide = 0;
    for (let i = 0; i < FACES; i++) for (let s = 230; s < 24000; s += 37) for (let t = -0.98; t < 1; t += 0.07) {
      const u = t * m.shape.halfWidth(i, s, t < 0 ? -1 : 1);
      m.axes(s, m.shape.faces[i]!.centre + u, x);
      const area = x[0]! * x[3]! - x[1]! * x[2]!;
      least = Math.min(least, area); most = Math.max(most, area);
      if (Math.abs(u) < 250) { const run = Math.hypot(x[0]!, x[1]!), across = Math.hypot(x[2]!, x[3]!); thin = Math.min(thin, run, across); wide = Math.max(wide, run, across); }
    }
    console.log({ least, most, thin, wide });
    expect(least).toBeGreaterThan(0.3);
    expect(thin).toBeGreaterThan(0.6);
    expect(wide).toBeLessThan(1.5);
  });

  it('is the mountain as it was round the summit and the start', () => {
    for (const s of [0, 120, 212, 330, 420]) for (const l of [-300, -200, -100]) {
      m.toWorldXZ(s, l, a); plain.toWorldXZ(s, l, c);
      expect(Math.hypot(a[0]! - c[0]!, a[1]! - c[1]!)).toBeLessThan(1e-6);
    }
  });

  it('swings the way down from side to side, square to its rows and at the pitch it had', () => {
    let left = 0, right = 0, sharpest = 0, was = 0, off = 0;
    for (let s = 300; s < 8000; s += 20) {
      const h = m.heading(s, -200), d = h; m.axes(s, -200, x);
      left = Math.min(left, d); right = Math.max(right, d);
      sharpest = Math.max(sharpest, Math.abs(h - was) / 20); was = h;
      expect(Math.hypot(x[0]!, x[1]!)).toBeCloseTo(1, 2);
      off = Math.max(off, Math.abs(x[0]! * x[2]! + x[1]! * x[3]!));
    }
    console.log({ left: left * 57.3, right: right * 57.3, radius: 1 / sharpest, off });
    expect(left).toBeLessThan(-0.4);
    expect(right).toBeGreaterThan(0.4);
    expect(off).toBeLessThan(0.1);
  });

  it('has its faces meet where they met', () => {
    for (let i = 0; i < FACES; i++) for (const s of [700, 2500, 9000]) {
      const l = m.shape.hold(s, m.shape.faces[i]!.centre + 19000);
      m.toWorldXZ(s, l, a);
      const n = m.charts(s, l, new Float64Array(8)), all = new Float64Array(8); m.charts(s, l, all);
      let near = Infinity;
      for (let q = 1; q < n; q++) near = Math.min(near, Math.abs(all[q * 2]! - s));
      expect(near).toBeLessThan(0.3);
    }
  });
});
