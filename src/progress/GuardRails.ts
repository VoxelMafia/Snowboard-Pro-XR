import { Vector3 } from 'three';
import { hash2 } from '../core/Rng';
import { linkRails, makeRail, type Rail, type RailProvider } from '../physics/Rails';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { PassRoads, ROAD_HALF, ROAD_TILT } from './Roads';

/** Average spacing of guardrail stretches along a road, metres. */
export const GUARD_SPACING = 130;
/** A stretch is this long at most, and is cut short at a pull-out; shorter than GUARD_MIN it is left out. */
export const GUARD_MAX = 60;
export const GUARD_MIN = 24;
/** Each straight piece of a stretch, metres along the road (short enough to follow its bends). */
export const GUARD_PIECE = 4;
/** Top of the rail above the road shelf, metres. */
export const GUARD_HEIGHT = 0.75;
/** How far in from the shelf's outer edge the posts stand, metres. */
const GUARD_IN = 0.45;

/** A stretch of guardrail: where it runs along road `road` (lateral l0..l1) and its pieces, a line. */
export interface GuardStretch {
  road: number;
  index: number;
  l0: number;
  l1: number;
  rails: Rail[];
}

/**
 * Steel guardrails along the downhill edge of the pass roads, where the shelf drops onto the face
 * below: grind one along the road, then drop off it onto the fill, or take the road gap over it.
 * Each stretch is a rail line (Rail.line) of short pieces that follow the road's bends; none runs
 * past a pull-out, so the car always has a way in. Pure in (seed, road, index); built when first asked.
 */
export class GuardRails implements RailProvider {
  private readonly cache = new Map<number, GuardStretch | null>();
  private readonly list: Rail[] = [];
  private readonly loc = new Float64Array(2);
  private readonly w = new Float64Array(2);
  private hintS = 0;
  /** The snow under a stretch the view is waiting for, made a little each frame (see stretchesNear). */
  private job: Generator<void> | null = null;
  private jobKey = NaN;
  /** A stretch asked for by stretchesNear is still waiting for its snow: ask again next frame. */
  pending = false;
  /** Is all that is laid on the ground the road is levelled against at (s, l) known? (Asked for if not; null: all of it is laid out here.) */
  laidOut: ((s: number, l: number) => boolean) | null = null;

  constructor(private readonly seed: number, private readonly roads: PassRoads, private readonly spline: SlopeSpline) {}

  private rand(n: number, salt: number): number {
    return hash2((this.seed ^ 0x6a7d) + salt, n) / 4294967296;
  }

  /** Height of the road shelf at its downhill edge, absolute (the shape PassRoads gives the snow there). */
  shelfEdge(road: number, l: number): number {
    return this.roads.centerHeight(road, l) + PassRoads.raise - ROAD_TILT * (ROAD_HALF - GUARD_IN);
  }

  /**
   * Stretch `index` on road n, or null where there is none (cut away by pull-outs). With `wait`, a stretch
   * whose snow is not made yet is not built now: its snow is made a little at a time (about a millisecond
   * a call) and null comes back meanwhile, with `pending` set. (Made at once, it froze a ride for 60 ms
   * and more as a road came into view.)
   */
  stretch(n: number, index: number, wait = false): GuardStretch | null {
    const key = n * 65536 + index;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    let built: GuardStretch | null = null;
    if (this.roads.built(n) && this.rand(n * 4093 + index, 1) < 0.8) {
      const mid = (index + 0.5 + (this.rand(n * 4093 + index, 2) - 0.5) * 0.4) * GUARD_SPACING;
      const half = (GUARD_MIN + (GUARD_MAX - GUARD_MIN) * this.rand(n * 4093 + index, 3)) / 2;
      if (wait) {
        // (a stretch far to the side is in no section the ride has asked for: two of them laid out here froze it for a quarter of a second)
        if (this.jobKey !== key && !this.known(n, mid - half, mid + half)) { this.pending = true; return null; }
        if (this.jobKey !== key) { this.jobKey = key; this.job = this.roads.prepareCenter(n, mid - half, mid + half); }
        const until = performance.now() + 1;
        while (this.job && performance.now() < until) if (this.job.next().done) this.job = null;
        if (this.job) { this.pending = true; return null; }
      }
      // Cut at pull-outs: keep the longest clear run.
      const lo = mid - half, hi = mid + half;
      let best0 = 0, best1 = -1, start = NaN;
      for (let l = lo; ; l += 1) {
        const inside = l <= hi + 1e-6, clear = inside && this.roads.lotWidth(n, l) <= 0 && !(this.roads.clear && this.roads.clear(this.roads.roadS(n, l), l) > 0);
        if (clear) { if (Number.isNaN(start)) start = l; continue; }
        if (!Number.isNaN(start) && l - 1 - start > best1 - best0) { best0 = start; best1 = l - 1; }
        start = NaN;
        if (!inside) break;
      }
      if (best1 - best0 >= GUARD_MIN) {
        const pieces = Math.max(1, Math.round((best1 - best0) / GUARD_PIECE));
        const step = (best1 - best0) / pieces;
        const pts: Vector3[] = [];
        for (let j = 0; j <= pieces; j++) {
          const l = best0 + j * step, s = this.roads.roadS(n, l) + ROAD_HALF - GUARD_IN;
          this.spline.toWorldXZ(s, l, this.w);
          pts.push(new Vector3(this.w[0]!, this.shelfEdge(n, l) + GUARD_HEIGHT, this.w[1]!));
        }
        // Laid in riding order from the higher end, the way a rider meets it coming down the road.
        if (pts[0]!.y < pts[pieces]!.y) pts.reverse();
        // Ids of their own, negative, clear of every feature's (and of -1, "none").
        const base = -(2 ** 40) - key * 64;
        const rails: Rail[] = [];
        for (let j = 0; j < pieces; j++) {
          const r = makeRail(base - j, 'rail', pts[j]!, pts[j + 1]!);
          r.friction = 0.03; // galvanised steel runs fast
          rails.push(r);
        }
        linkRails(base, rails);
        built = { road: n, index, l0: best0, l1: best1, rails };
      }
    }
    if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, built);
    return built;
  }

  /** Is the ground road n is levelled against known from l0 to l1? */
  private known(n: number, l0: number, l1: number): boolean {
    if (!this.laidOut) return true;
    let all = true;
    for (let l = l0 - 8; l <= l1 + 16; l += 8) all = this.laidOut(this.roads.roadS(n, l), l) && all;
    return all;
  }

  /** The stretches within `range` m of lateral l on the road nearest s (into `out`). */
  stretchesNear(s: number, l: number, range: number, out: GuardStretch[]): GuardStretch[] {
    out.length = 0;
    this.pending = false;
    const n = this.roads.nearestRoad(s);
    if (!this.roads.built(n)) return out;
    const i0 = Math.floor((l - range - GUARD_MAX) / GUARD_SPACING), i1 = Math.floor((l + range + GUARD_MAX) / GUARD_SPACING);
    // (nearest first: the snow of the one beside the rider is made before that of one far along the road)
    for (let d = 0; d <= Math.max(Math.floor(l / GUARD_SPACING) - i0, i1 - Math.floor(l / GUARD_SPACING)); d++) for (let side = 0; side < 2; side++) {
      const i = Math.floor(l / GUARD_SPACING) + (side === 0 ? -d : d);
      if ((side === 1 && d === 0) || i < i0 || i > i1) continue;
      // (while one waits for its snow, the others not built yet wait their turn)
      const g = this.pending ? (this.cache.get(n * 65536 + i) ?? null) : this.stretch(n, i, true);
      if (g && g.l1 > l - range && g.l0 < l + range) out.push(g);
    }
    return out;
  }

  near(x: number, z: number): readonly Rail[] {
    const list = this.list;
    list.length = 0;
    this.spline.project(x, z, this.hintS, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!;
    this.hintS = Math.max(0, s);
    const n = this.roads.nearestRoad(s);
    if (!this.roads.built(n) || Math.abs(s - this.roads.roadS(n, l)) > 30) return list;
    const i0 = Math.floor((l - GUARD_MAX) / GUARD_SPACING), i1 = Math.floor((l + GUARD_MAX) / GUARD_SPACING);
    for (let i = i0; i <= i1; i++) {
      const g = this.stretch(n, i);
      if (!g || g.l1 < l - 8 || g.l0 > l + 8) continue;
      for (let j = 0; j < g.rails.length; j++) list.push(g.rails[j]!);
    }
    return list;
  }
}
