import type { Feature } from './FeaturePlacer';
import { rideDown } from './RideDown';

/** The part of its depth a landing keeps where its end is softened. */
const SHALLOW = 0.6;
/** The speeds of riders who come down such a face from a hit above, m/s, and from where above the lip they are followed, m. */
const SPEEDS: readonly number[] = [24, 28], RUN = 12;
/** The hardest they may come down on the end of the landing, m/s into it (they fall from 22.5 on), and how much softer the shallow one has to be. */
const HARDEST = 18, SOFTER = 3;
/** So much gentler than the landing the bare hill has to get under its end before a rider is sent down it at all, m a metre. */
const FLATTER = 0.12;
/** This far past its end they are followed, m. */
const PAST = 12;

const deep = new Float64Array(256), shallow = new Float64Array(256);

/**
 * The landing below a cliff, a crevasse or a rock band is dug into the hill, and at its end the snow comes back up to it. Where the
 * hill itself flattens out just there, that end rises against whoever comes down: seven of 22 test riders got past the one below
 * 951/248. There the landing is dug less deep (Feature.dig), and nothing else changes: the same lip, the same drop, the same place.
 * `bare` is the hill without its hits. Without such a landing the list comes back as it is.
 */
export function softenRunouts(list: readonly Feature[], bare: (s: number, l: number) => number, heightAt: (f: Feature, u: number, l: number) => number): readonly Feature[] {
  let out: Feature[] | null = null;
  for (let i = 0; i < list.length; i++) {
    const f = list[i]!;
    if ((f.kind !== 'cliff' && f.kind !== 'crevasse' && f.kind !== 'rockBand') || f.dig !== undefined) continue;
    const soft = { ...f, dig: SHALLOW };
    if (hard(f, soft, bare, heightAt)) (out ??= [...list])[i] = soft;
    // (looked at once: the game's own thread gets the list from the one that lays it out)
    else f.dig = 1;
  }
  return out ?? list;
}

function hard(f: Feature, soft: Feature, bare: (s: number, l: number) => number, heightAt: (f: Feature, u: number, l: number) => number): boolean {
  const l = f.lateral, end = f.s + f.length, down = f.inRun + (f.slot ?? 0.8) + f.landing;
  const fall = (a: number, b: number): number => (bare(a, l) - bare(b, l)) / (b - a);
  if (fall(f.s + down - f.landing, f.s + down) < fall(f.s + down, end) + FLATTER) return false;
  const s0 = f.s + f.inRun - RUN, last = Math.min(deep.length - 1, Math.ceil(end - s0 + PAST) + 3);
  for (let i = 0; i <= last; i++) {
    const s = s0 + i, y = bare(s, l), on = s > f.s && s < end;
    deep[i] = y + (on ? heightAt(f, s - f.s, l) : 0);
    shallow[i] = y + (on ? heightAt(soft, s - f.s, l) : 0);
  }
  const up = (deep[2]! - deep[0]!) / 2, from = f.s + down - f.landing / 2 - s0, to = last - 3;
  return SPEEDS.some((v) => {
    const hit = rideDown(deep, 1, deep[0]!, up, v, RUN, from, to);
    return hit > HARDEST && hit > rideDown(shallow, 1, shallow[0]!, up, v, RUN, from, to) + SOFTER;
  });
}
