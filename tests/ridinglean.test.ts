import { describe, expect, it } from 'vitest';
import { easeLean } from '../src/render/RidingLean';

describe('drawn lean', () => {
  it('leaves carves on gentle ground and turns into the hill alone', () => {
    expect(easeLean(0.6, 0.1)).toBe(0.6);
    expect(easeLean(-1, 0.7)).toBe(-1); // leaning into the hill
  });

  it('never hangs the rider flat over the drop, on either edge', () => {
    for (const side of [1, -1]) {
      const l = easeLean(1.02 * side, 0.75 * side);
      expect(Math.abs(l + 0.75 * side)).toBeLessThan(1.15); // under 66 degrees from upright
      expect(l * side).toBeGreaterThan(0.3); // still on its edge
    }
  });

  it('grows smoothly with the lean, without a kink or a change of edge', () => {
    for (const tilt of [-0.8, 0, 0.5, 0.9]) {
      let prev = easeLean(-1.05, tilt);
      for (let a = -1.04; a <= 1.05; a += 0.01) {
        const l = easeLean(a, tilt);
        expect(l).toBeGreaterThanOrEqual(prev - 1e-9);
        expect(l - prev).toBeLessThan(0.0101);
        expect(l * a).toBeGreaterThanOrEqual(0);
        prev = l;
      }
    }
  });
});
