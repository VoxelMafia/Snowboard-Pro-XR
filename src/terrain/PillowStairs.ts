import { hash2 } from '../core/Rng';
import type { Feature } from './FeaturePlacer';

/** Where along a pillow its brow is, 0..1. */
const BROW = 0.74;

/**
 * The snow of a pillow line `u` metres down it and `dl` off its middle, m: tier under tier, each two or three pillows
 * side by side set over the gaps of those above. A pillow swells out of the hill to a round brow and drops off it.
 */
export function pillowStairs(f: Feature, u: number, dl: number): number {
  const step = f.length / f.tiers!, i0 = Math.floor(u / step);
  let h = 0;
  for (let i = Math.max(0, i0 - 1); i <= Math.min(f.tiers! - 1, i0 + 1); i++) {
    const n = 2 + ((i + f.id) & 1), wide = f.width / n;
    for (let j = 0; j < n; j++) {
      const r = hash2(f.id % 2147483647, i * 8 + j), x = (dl - (-f.width / 2 + (j + 0.5) * wide)) / (wide * 0.56);
      if (x <= -1 || x >= 1) continue;
      const t = (u - i * step + (i === 0 ? 0 : ((r & 255) / 255 - 0.5) * 2)) / step;
      if (t <= 0 || t >= 1) continue;
      const tall = f.height * (0.75 + 0.35 * (((r >>> 8) & 255) / 255));
      h = Math.max(h, tall * (t < BROW ? Math.sin((Math.PI / 2) * (t / BROW)) : Math.cos((Math.PI / 2) * ((t - BROW) / (1 - BROW)))) * Math.sqrt(1 - x * x * x * x));
    }
  }
  return h;
}
