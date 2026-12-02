import { hash2 } from '../core/Rng';
import type { ChunkGenerator, TerrainChunk } from './ChunkGenerator';

export interface Kicker {
  /** Start of the take-off ramp along s. */
  s: number;
  lateral: number;
  height: number;
  width: number;
  rampLength: number;
  tableLength: number;
  landingLength: number;
}

/**
 * Deterministic feature layout in spline-local space. Features are pure functions of
 * (seed, section index), so any chunk can be decorated independently and in any order.
 */
export class FeaturePlacer {
  constructor(
    private readonly seed: number,
    readonly sectionLength = 260,
  ) {}

  /** Kicker for a section, or null. Size escalates with distance (roguelike difficulty). */
  kickerInSection(k: number): Kicker | null {
    if (k < 1) return null;
    const h = hash2(this.seed ^ 0x6b1c, k);
    const r = (n: number) => ((hash2(h, n) >>> 8) / 16777216);
    if (r(1) > 0.85) return null;
    const scale = Math.min(2.2, 1 + k * 0.08);
    const height = (2.4 + r(2) * 1.2) * scale;
    return {
      s: k * this.sectionLength + 40 + r(3) * 120,
      lateral: (r(4) < 0.5 ? -1 : 1) * (12 + r(5) * 8),
      height,
      width: 12 + r(6) * 4,
      rampLength: height * 4.2,
      tableLength: 8 + height * 2.5,
      landingLength: height * 6,
    };
  }

  /** Height added by a kicker at local (u along feature from ramp start, lateral offset d). */
  static kickerHeight(k: Kicker, u: number, d: number): number {
    const total = k.rampLength + k.tableLength + k.landingLength;
    if (u <= 0 || u >= total) return 0;
    let prof: number;
    if (u < k.rampLength) {
      const t = u / k.rampLength;
      prof = t * t; // concave transition into the lip
    } else if (u < k.rampLength + k.tableLength) {
      prof = 1;
    } else {
      const t = (u - k.rampLength - k.tableLength) / k.landingLength;
      prof = 1 - t * t * (3 - 2 * t); // rounded knuckle into the landing
    }
    const half = k.width / 2;
    const ad = Math.abs(d);
    const shoulder = 3;
    const side = ad <= half ? 1 : ad >= half + shoulder ? 0 : 1 - (ad - half) / shoulder;
    return prof * k.height * side * side * (3 - 2 * side);
  }

  /** Decorate hook for ChunkGenerator. */
  readonly decorate = (chunk: TerrainChunk, gen: ChunkGenerator): void => {
    const sEnd = chunk.s0 + gen.chunkLength;
    const k0 = Math.floor((chunk.s0 - 400) / this.sectionLength);
    const k1 = Math.floor(sEnd / this.sectionLength);
    for (let k = k0; k <= k1; k++) {
      const kick = this.kickerInSection(k);
      if (!kick) continue;
      for (let i = 0; i < chunk.ns; i++) {
        const u = chunk.s0 + i * gen.cell - kick.s;
        for (let j = 0; j < chunk.nl; j++) {
          const l = -gen.width / 2 + j * gen.cell;
          const add = FeaturePlacer.kickerHeight(kick, u, l - kick.lateral);
          if (add > 0) chunk.heights[i * chunk.nl + j] = chunk.heights[i * chunk.nl + j]! + add;
        }
      }
    }
  };

  /** True if (s, l) is on or near any feature (used to keep trees/clutter clear). */
  nearFeature(s: number, l: number, margin: number): boolean {
    const k = Math.floor(s / this.sectionLength);
    for (let q = k - 1; q <= k; q++) {
      const kick = this.kickerInSection(q);
      if (!kick) continue;
      const total = kick.rampLength + kick.tableLength + kick.landingLength;
      if (s > kick.s - margin && s < kick.s + total + margin && Math.abs(l - kick.lateral) < kick.width / 2 + margin) {
        return true;
      }
    }
    return false;
  }
}
