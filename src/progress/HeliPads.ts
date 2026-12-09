import type { ChunkGenerator, TerrainChunk } from '../terrain/ChunkGenerator';
import type { HeliPeak } from './Progress';

/** Height of the summit raised under a heli drop, metres. */
const H = 120;
/** Its spread: short and steep behind (so it falls away there), long down the face, and across. */
const SIG_UP = 80;
const SIG_DOWN = 420;
const SIG_L = 130;
/** The drop stands this far uphill of the dome's centre: on its lip, about 27 degrees. */
const LIP = 4.5;

/**
 * The helicopter lands its rider on a summit: under every heli drop the mountain rises into a peak
 * tall enough to fall away behind and to both sides (not a ledge on a face), with the drop on its
 * lip and a long, steep face below, shaped like the home summit. Pure in (s, l), so chunk seams match.
 */
export class HeliPads {
  constructor(private readonly peaks: readonly HeliPeak[]) {}

  /** Height added at (s, l). */
  bump(s: number, l: number): number {
    let h = 0;
    for (const p of this.peaks) {
      if (p.level === 0) continue; // the home summit is the terrain's own
      const x = s - (p.s + LIP), dl = l - p.l;
      if (x < -3 * SIG_UP || x > 3 * SIG_DOWN || Math.abs(dl) > 3 * SIG_L) continue;
      const sig = x < 0 ? SIG_UP : SIG_DOWN;
      h += H * Math.exp(-((x / sig) ** 2) - (dl / SIG_L) ** 2);
    }
    return h;
  }

  readonly decorate = (chunk: TerrainChunk, gen: ChunkGenerator): void => {
    const s0 = chunk.s0, s1 = s0 + gen.chunkLength, l0 = chunk.l0, l1 = l0 + gen.width;
    const hit = this.peaks.some((p) => p.level > 0 && p.s + LIP + 3 * SIG_DOWN > s0 && p.s + LIP - 3 * SIG_UP < s1 && p.l + 3 * SIG_L > l0 && p.l - 3 * SIG_L < l1);
    if (!hit) return;
    for (let i = 0; i < chunk.ns; i++) {
      const s = s0 + i * gen.cell;
      for (let j = 0; j < chunk.nl; j++) {
        const b = this.bump(s, l0 + j * gen.cell);
        if (b > 1e-3) chunk.heights[i * chunk.nl + j] = chunk.heights[i * chunk.nl + j]! + b;
      }
    }
  };
}
