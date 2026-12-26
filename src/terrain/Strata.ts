/**
 * The beds of the canyon side's sandstone, by absolute height: every wall and cliff there shows the same
 * beds at the same level, as in Bryce or Moab. Hard ones stand out as ledges, the soft ones between them
 * wear back; each has its colour.
 */

/** One bed: how thick, m, how hard (0..1), its colour (sRGB). */
type Bed = readonly [number, number, number];

/** From the bottom up; over the last the first begins again. */
export const BEDS: readonly Bed[] = [
  [3.6, 0.75, 0xb7704f], [2.2, 0.2, 0x9a5a45], [5.0, 0.9, 0xc4835c], [1.4, 0.1, 0xdcbd9e],
  [3.8, 0.55, 0xb0664a], [2.6, 0.25, 0x895042], [4.6, 1.0, 0xcf9568], [1.2, 0.15, 0xe2caae],
  [3.0, 0.6, 0xb87150], [1.8, 0.2, 0x955644], [5.4, 0.85, 0xc78a62], [2.0, 0.3, 0xd6ae90],
  [3.4, 0.6, 0xa9624a], [1.6, 0.1, 0x824c40], [4.2, 0.95, 0xcd9a72], [2.2, 0.25, 0xa3604a],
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
