import { trackOn } from './Tracks';

type Height = (s: number, l: number) => number;
/** Snow this much higher behind a gap, metres: nobody rides up there. */
const TOO_HIGH = 2.5;
/** Behind the gap by this much one stands up again, metres. */
const BEHIND = 2;
/** On the snow at the bottom for this long, seconds: nobody gets out of there by themselves. */
export const STUCK = 1.5;

/**
 * The deep gaps of the campaign's tracks lie open on the mountain, wider than the track itself. On a
 * track the run knows them; this is for whoever rides there freely. Returns how far down the mountain
 * the snow goes on behind the gap that holds a rider at (s, l), NaN if none does.
 */
export function behindGap(s: number, l: number, height: Height): number {
  const track = trackOn(s, l);
  if (track) for (const z of track.zones) {
    if (z.kind === 'gap' && s >= z.s0 - 2 && s <= z.s1 && height(z.s1 + BEHIND, l) - height(s, l) > TOO_HIGH) return z.s1 + BEHIND;
  }
  return NaN;
}

/** Watches a free rider: step() is true once they have been at the bottom of a gap for too long. */
export class GapWatch {
  private low = 0;
  step(dt: number, s: number, l: number, onSnow: boolean, height: Height): boolean {
    if (!onSnow || Number.isNaN(behindGap(s, l, height))) { this.low = 0; return false; }
    this.low += dt;
    if (this.low <= STUCK) return false;
    this.low = 0;
    return true;
  }
}
