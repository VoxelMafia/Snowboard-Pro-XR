import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { MountainClient } from '../terrain/MountainClient';

/**
 * Lays out the park and backcountry sections round the start while the riding thread only waits on the mountain: one a
 * call, nearest first, `side` metres to either side and down to `end` along the slope. Else the first frame does it all
 * for the rails, tunnels and kickers it draws: half a second and more frozen as the game appears. True once all are there.
 *
 * A section of the glacier takes seconds with its walls of ice, so the mountain thread makes those, and `follow` is what
 * asks it to. They do not hold the start picture up: the snow under the rider needs the nearest ones and is waited for.
 */
export function layOutStart(fp: FeaturePlacer, thread: Pick<MountainClient, 'failed' | 'follow'> | undefined, s: number, l: number, side: number, end: number): boolean {
  const L = fp.sectionLength, k0 = Math.max(1, Math.floor((s - 80) / L)), k1 = Math.floor(end / L);
  const b0 = fp.bandOf(l - side), b1 = fp.bandOf(l + side), bc = fp.bandOf(l), there = thread && !thread.failed ? thread : null;
  let ice = false, kn = 0, bn = 0;
  for (let d = 0; kn === 0 && d <= k1 - k0 + Math.max(bc - b0, b1 - bc); d++) for (let k = k0; kn === 0 && k <= Math.min(k1, k0 + d); k++) {
    const db = d - (k - k0);
    for (let i = 0; i < 2; i++) {
      const b = i === 0 ? bc - db : bc + db;
      if (b < b0 || b > b1 || (i === 1 && db === 0) || fp.sectionReady(k, b)) continue;
      if (there && fp.frozen(fp.bandCenter(b))) { ice = true; continue; }
      kn = k; bn = b;
      break;
    }
  }
  if (ice) there!.follow(s, l);
  if (kn === 0) return true;
  fp.section(kn, bn);
  fp.iceWalls(kn, bn); // (without its walls a section of the glacier never counts as laid out)
  return false;
}
