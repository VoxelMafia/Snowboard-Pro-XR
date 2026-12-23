import { wedgeHalf } from './BackcountryKickers';
import type { Feature, FeaturePlacer } from './FeaturePlacer';

/**
 * Where a take-off's edge stands in the snow the rider rides: on the last whole metre at or before its
 * lip (the ridden snow has a height every metre; a lip a hand's breadth short of the next one ends on that),
 * or the first one after it where a table's deck or a hip's landing carries on level from the lip.
 */
export function lipCrest(f: Feature): number {
  const lip = f.s + f.inRun;
  return f.kind === 'tabletop' || f.kind === 'hip' ? Math.ceil(lip - 0.1) : Math.floor(lip + 0.1);
}

/**
 * Lays a row of the drawn grid along every take-off's edge. A grid drawn every 1.6 or 2 m steps over a
 * lip: the last row stands up to a cell short of it and the next one is down in the gap already, so a 3 m
 * booter was drawn a metre too low and 20 degrees flatter than it rides. Here the row nearest the edge is
 * moved onto it, within half a cell, and the row after it to the foot of the face: the same number of
 * triangles, on the same snow. Both tiles at a seam move their shared row alike, so none opens.
 *
 * A kicker is laid finer than the grid (KickerPatch): there the fine rows move, never the grid's own round
 * them, or a row of each would come to lie on the same edge.
 */
export class LipRows {
  private readonly hits: Feature[] = [];

  constructor(private readonly features: FeaturePlacer) {}

  /** Reads the take-offs in the given stretch (`margin` metres past it too). */
  read(s0: number, s1: number, l0: number, l1: number, margin: number): void {
    const hits = this.hits;
    let n = 0;
    // (the list handed back, not `hits`: where nothing lies that keeps what it held)
    for (const f of this.features.featuresIn(s0 - margin, s1 + margin, hits, l0 - margin, l1 + margin)) if (f.kind === 'tabletop' || f.kind === 'stepDown' || f.kind === 'stepUp' || f.kind === 'hip') hits[n++] = f;
    hits.length = n;
  }

  /** The slope position a vertex at (s, l) of rows `step` metres apart is drawn at (`fine`: in a kicker's patch). */
  at(s: number, l: number, step: number, fine: boolean): number {
    for (const f of this.hits) {
      if ((f.runIn !== undefined) !== fine) continue;
      // (a hair off, so that of two rows equally near an edge rounding never moves both)
      const c = lipCrest(f), d = s - c - 1e-6;
      if (d <= -step / 2 || d > 1.5 * step + 1) continue;
      if (Math.abs(l - f.lateral) >= (f.runIn === undefined ? f.width / 2 + 3 : wedgeHalf(f))) continue;
      if (d <= step / 2) return c;
      // (a table's deck and a hip's landing carry on from the edge: only a step has a face)
      if (f.kind === 'tabletop' || f.kind === 'hip') continue;
      if (step >= 1 ? d <= 1.5 * step : d > 1 - step / 2 && d <= 1 + step / 2) return c + 1;
    }
    return s;
  }
}
