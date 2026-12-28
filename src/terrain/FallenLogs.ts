import type { Feature, FeaturePlacer } from './FeaturePlacer';

/** A tree that lies down the slope is two trunks, each so long, m, to slide from one onto the other. */
const TRUNK = 12;
/** Between knee and head, m over the snow: at this height a trunk across the way holds whoever comes down on it. */
const LOW = 0.36, HIGH = 2.2;
/** Looked at every STEP m along it; HELD m of it at that height are a fence, not the few metres beside a gorge's walls. */
const STEP = 1.5, HELD = 9;
/** An end hanging higher than this over the snow lies on nothing, m. */
const LOOSE = 2;

/** A tree fallen from rim to rim of a gorge that was never dug: the mountain's crests take the gorge out of a section, and leave the tree. */
const across = (list: readonly Feature[], f: Feature): boolean =>
  f.look === 'trunk' && Math.abs(f.skew ?? 0) > f.length && !list.some((g) => g.kind === 'couloir' && g.deck > 0 && Math.abs(g.lateral - f.lateral) < 1);

/** Does it lie so that it bars the way, or with its ends in the air? */
function bars(fp: FeaturePlacer, f: Feature): boolean {
  const sk = f.skew!, n = Math.round(Math.abs(sk) / STEP);
  // (the slope's own even fall is the same for the tree and the snow under it: only the mountain's shapes count)
  const snow = (u: number): number => { const s = f.s + f.length * u, l = f.lateral + sk * (u - 0.5); return fp.summit(s, l) + fp.mountainRelief(s, l); };
  const a = snow(0), b = snow(1), over = Array.from({ length: n - 1 }, (_, i) => a + ((b - a) * (i + 1)) / n - snow((i + 1) / n)), up = Math.max(0, -Math.min(...over));
  return up > LOOSE || over.filter((h) => h + up > LOW && h + up < HIGH).length * STEP >= HELD;
}

/**
 * Section `k` of band `b` with the fallen trees that would bar the way turned: across open snow such a tree
 * is a fence at chest height, and whoever came down on it stood still. It lies down the slope instead, to
 * slide on, on the free ground nearest to where it lay (`taken`: what else stands there, from s0 to s1 beside l).
 * Nothing else in the section moves. Without such a tree the list comes back as it is.
 */
export function turnLogs(fp: FeaturePlacer, k: number, b: number, list: readonly Feature[], taken: (s0: number, s1: number, l: number) => boolean): readonly Feature[] {
  if (!list.some((f) => across(list, f) && bars(fp, f))) return list;
  return list.flatMap((f) => {
    if (!across(list, f) || !bars(fp, f)) return [f];
    const whole: Feature = { ...f, length: 2 * TRUNK, width: 1.2, skew: 0 }, reach = Math.abs(f.skew!) / 2;
    const free = (lateral: number): boolean => {
      const t = { ...whole, lateral };
      return !fp.blocked(t) && !taken(f.s, f.s + t.length, lateral) && !list.some((g) => g !== f && fp.overlaps(t, g, 3));
    };
    const lateral = f.lateral + ([0, -0.5, 0.5, -1, 1].map((x) => x * reach).find((dl) => free(f.lateral + dl)) ?? 0);
    // (the second one's id: the last of the section's, which no designer comes near)
    const id = 2 ** 41 + (k * 512 + 511) * 65536 + (b + 32768);
    return [
      { ...whole, length: TRUNK, lateral, topEnd: 0.5, pieces: 2 },
      { ...whole, length: TRUNK, lateral, id, s: f.s + TRUNK, topStart: 0.5, topEnd: 0.45, piece: 1, pieces: 2 },
    ];
  });
}
