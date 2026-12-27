/**
 * The beds of the canyon side's black volcanic rock, by absolute height: every wall and cliff there shows the same
 * beds at the same level, flow of lava over flow. The hard flows stand out as ledges, the slag and the thin ashy
 * soils between them (greyer) wear back; each has its colour.
 */
import { valueNoise2 } from '../core/Rng';

/** One bed: how thick, m, how hard (0..1), its colour (sRGB). */
type Bed = readonly [number, number, number];

/** From the bottom up; over the last the first begins again. */
export const BEDS: readonly Bed[] = [
  [3.6, 0.75, 0x2d3036], [2.2, 0.2, 0x454850], [5.0, 0.9, 0x23262c], [1.4, 0.1, 0x524c4d],
  [3.8, 0.55, 0x33363d], [2.6, 0.25, 0x484b54], [4.6, 1.0, 0x1f2228], [1.2, 0.15, 0x5c5f68],
  [3.0, 0.6, 0x30333a], [1.8, 0.2, 0x42454e], [5.4, 0.85, 0x272a30], [2.0, 0.3, 0x4b4748],
  [3.4, 0.6, 0x343740], [1.6, 0.1, 0x4e525b], [4.2, 0.95, 0x21242a], [2.2, 0.25, 0x40434b],
];
/** Where each bed ends, m over the lowest, and how high they are together. */
export const TOPS: readonly number[] = BEDS.map((_, i) => BEDS.slice(0, i + 1).reduce((h, b) => h + b[0], 0));
export const BEDS_HIGH = TOPS[TOPS.length - 1]!;
/** The softest bed stands back this far behind the hardest, m. */
const WORN = 1.5;

/** Which bed height y lies in. */
function bedAt(y: number): number {
  const h = y - Math.floor(y / BEDS_HIGH) * BEDS_HIGH;
  let i = 0;
  while (i < BEDS.length - 1 && h >= TOPS[i]!) i++;
  return i;
}

/** How far the stone at height y stands back behind the hardest bed, m. */
export const standsBack = (y: number): number => (1 - BEDS[bedAt(y)]![1]) * WORN;

/** How far the open face of a column stands back behind its plan at a place, m (below zero: out in front of it): back by its bed, bulging and hollowed by wind and water in broad upright flutes, and narrower toward its top (up 0..1). */
export function worn(x: number, y: number, z: number, up: number): number {
  const flute = valueNoise2(81, x / 2.7, z / 2.7), hollow = valueNoise2(82, (x + z) / 6, y / 5);
  return standsBack(y) * (0.85 + 0.6 * hollow) + 0.8 * flute + 0.45 * hollow + 0.3 * up * up - 0.3;
}

/** Writes the `most` clearest edges between beds that lie over y0 and under y1 into `out`, from the bottom up; how many there are. */
export function edgesBetween(y0: number, y1: number, most: number, out: Float64Array): number {
  let n = 0;
  const n0 = Math.floor(y0 / BEDS_HIGH);
  for (let turn = n0; turn * BEDS_HIGH < y1; turn++) for (let i = 0; i < BEDS.length; i++) {
    const y = turn * BEDS_HIGH + TOPS[i]!;
    if (y <= y0 || y >= y1) continue;
    if (n === most) {
      // (the faintest of those kept makes room, if it is fainter than this one)
      let faint = 0;
      for (let q = 1; q < n; q++) if (step(out[q]!) < step(out[faint]!)) faint = q;
      if (step(out[faint]!) >= step(y)) continue;
      out.copyWithin(faint, faint + 1, n--);
    }
    out[n++] = y;
  }
  return n;
}
const step = (y: number): number => Math.abs(standsBack(y + 0.1) - standsBack(y - 0.1));
