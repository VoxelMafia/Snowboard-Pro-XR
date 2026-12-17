import { hash2 } from '../core/Rng';
import type { RiderTracks } from './RiderTracks';

/** Who walked over the summit shelf: from (metres down the hill, across) over the middle to their spot on the edge. */
const WALKS: readonly (readonly [number, number, number, number, number, number])[] = [
  [-40, 14, -7, 0.4, -0.6, 2.7], [-38, 19, -8, 6, -0.4, 7], [-36, -20, -9, 1, -0.8, -3.4],
];
/** Who rode over it, one foot strapped in or pushing off: a long flat curve each, and over the edge down the face. */
const RIDES: readonly (readonly [number, number, number, number, number, number])[] = [
  [-34, 2, -5, -4, 26, -7], [-30, 24, -4, 8, 25, 11],
];
const STRIDE = 0.72;

/**
 * A few boot tracks and board marks in the powder of the summit shelf, around the start at (s, l).
 * Cut into the snow with everyone's tracks, so they cost nothing to draw.
 */
export function markSummit(tracks: Pick<RiderTracks, 'mark'>, toWorldXZ: (s: number, l: number, out: Float64Array) => unknown, s: number, l: number): void {
  const a = new Float64Array(2), b = new Float64Array(2);
  const along = (p: readonly number[], t: number, side: number, out: Float64Array): void => {
    const q = 1 - t, at = (i: number): number => q * q * p[i]! + 2 * q * t * p[i + 2]! + t * t * p[i + 4]!;
    const slope = (i: number): number => 2 * q * (p[i + 2]! - p[i]!) + 2 * t * (p[i + 4]! - p[i + 2]!);
    const du = slope(0), dv = slope(1), n = Math.hypot(du, dv) || 1;
    toWorldXZ(s + at(0) - (dv / n) * side, l + at(1) + (du / n) * side, out);
  };
  const length = (p: readonly number[]): number => Math.hypot(p[2]! - p[0]!, p[3]! - p[1]!) + Math.hypot(p[4]! - p[2]!, p[5]! - p[3]!);
  WALKS.forEach((p, w) => {
    const steps = Math.round(length(p) / STRIDE);
    for (let i = 0; i < steps; i++) {
      const wobble = (hash2(w, i) / 4294967296 - 0.5) * 0.1, side = (i % 2 ? 0.13 : -0.13) + wobble;
      along(p, i / steps, side, a);
      along(p, (i + 0.2) / steps, side, b);
      tracks.mark(a[0]!, a[1]!, b[0]!, b[1]!, 0.075, 0.75, 0.1);
    }
  });
  for (const p of RIDES) {
    const n = Math.round(length(p) / 1.5);
    for (let i = 0; i < n; i++) {
      along(p, i / n, 0, a);
      along(p, (i + 1) / n, 0, b);
      tracks.mark(a[0]!, a[1]!, b[0]!, b[1]!, 0.16, 0.5);
    }
  }
}
