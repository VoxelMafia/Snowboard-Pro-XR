import { LIP_FACE, wallFall, wedgeHalf } from './BackcountryKickers';
import type { Feature, FeaturePlacer } from './FeaturePlacer';

/**
 * Where a take-off's edge stands in the snow the rider rides: a crew's kicker ends exactly at its lip
 * (FeaturePlacer.kickerWedge), any other on the last whole metre at or before it (the heightfield has a height
 * every metre; a lip a hand's breadth short of the next one ends on that), or the first one after it where a
 * table's deck or a hip's landing carries on level from the lip.
 */
export function lipCrest(f: Feature): number {
  const lip = f.s + f.inRun;
  if (f.runIn !== undefined) return lip;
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
      // (a kicker's face is cut straight down; a monster's runs out into its landing)
      if (fine) { if (!f.sculpt && d <= 1.5 * step) return c + LIP_FACE; continue; }
      // (a table's deck and a hip's landing carry on from the edge: only a step has a face)
      if (f.kind === 'tabletop' || f.kind === 'hip') continue;
      if (step >= 1 ? d <= 1.5 * step : d > 1 - step / 2 && d <= 1 + step / 2) return c + 1;
    }
    return s;
  }

  /**
   * The lateral a vertex of a kicker's patch at (s, l), in columns `step` metres apart, is drawn at: the column nearest
   * the top edge of a side wall stands on it, the next one out at the wall's foot, so both walls are cut alike and straight.
   */
  across(s: number, l: number, step: number): number {
    for (const f of this.hits) {
      if (f.runIn === undefined || s < f.s + f.runIn - 0.5 || s > f.s + f.inRun + 1.5 * step + LIP_FACE) continue;
      const foot = wedgeHalf(f), edge = foot - wallFall(f), dl = l - f.lateral, d = Math.abs(dl) - edge - 1e-6, side = dl < 0 ? -1 : 1;
      if (d <= -step / 2 || d > Math.max(1.5 * step, foot - edge)) continue;
      // (a wall wider than a column: those in between lie on it where they are)
      if (d <= step / 2) return f.lateral + side * edge;
      if (d > foot - edge - step / 2 || foot - edge < step) return f.lateral + side * foot;
    }
    return l;
  }
}
