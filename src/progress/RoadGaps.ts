import { landingRise } from '../terrain/BackcountryKickers';
import { BAND, type Feature, type FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { type PassRoads, ROAD_HALF } from './Roads';

/** A road lies in a kicker's flight where its middle is this far below the lip, m of s: nearer it is under the flight, further off riders are down. */
const NEAREST = 25, FURTHEST = 125;
/** Half the width of the way through a road, m, and the metres to either side over which the road comes back. */
export const GAP_HALF = 7, GAP_EASE = 15;
/** Beside a small jump on the road's edge a natural drop's way comes back to the road over this many metres. */
const RAMP_EASE = 9;
/** The same below a natural drop: a little less, or no room is left between two ways for the road's guard rails. */
const DROP_EASE = 9;
/** Speeds riders bring to such a lip, m/s (of 632 test rides one in four came slower than the first, one in ten faster than the last). */
const SPEEDS: readonly number[] = [19, 21, 23, 26];
/** On those rides this jump at the lip, m/s, and this much speed kept over it found the spot they came down on: half of them within 5 m. */
const JUMP = 3, KEPT = 0.96;
/** The hardest a rider may come down on a road, m/s into it (they fall from 22.5 on), and how much softer the face without it has to be to open it. */
const HARDEST = 18, SOFTER = 3;
/** So far below the road its outer edge may throw them, m of s. */
const BEYOND = 80;
/** The taper at a pull-out's end is open to a landing up to this share of its width. */
const LOT_END = 0.5;
/** The natural hits that throw a rider, and where above their lips the ride down them starts, m. */
const DROPS: ReadonlySet<Feature['kind']> = new Set<Feature['kind']>(['cliff', 'crevasse', 'rockBand', 'windLip', 'roller']), RUN = 12;
const G = 9.81, DT = 0.03;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Where a pass road is left open below a kicker or a natural drop. A road is a flat shelf across the face, and the hits above it
 * were laid as if it were not there: whoever one threw onto one came down on level snow at 25 m/s. There the
 * slope runs on through the road, as wide as a landing (snow has slid over it), and everything else stays: the road
 * to either side, its guard rails and every kicker. Pure in (seed, s, l).
 */
export class RoadGaps {
  /** The middles of the ways through road n below the kickers, or the natural drops, of section k on band b. */
  private readonly cache = new Map<number, readonly number[]>();

  constructor(private readonly roads: PassRoads, private readonly spline: SlopeSpline, private readonly features: FeaturePlacer) {}

  /**
   * How far road n is taken away at lateral l, 0..1. The small jumps on its edge are placed by `below`, the ways wanted
   * below kickers alone or below every hit; without it, by where those jumps stand then: natural drops leave them whole.
   */
  at(n: number, l: number, below: 'kickers' | 'hits' | null = null): number {
    const lot = this.roads.lotWidth(n, l);
    if (lot >= 1) return 0;
    const L = this.features.sectionLength, rs = this.roads.roadS(n, l), reach = GAP_HALF + GAP_EASE;
    const k0 = Math.max(1, Math.floor((rs - FURTHEST - 10) / L)), k1 = Math.floor((rs - NEAREST + 10) / L);
    const b0 = this.features.bandOf(l - reach), b1 = this.features.bandOf(l + reach);
    let open = 0, drops = 0;
    for (let k = k0; k <= k1; k++) for (let b = b0; b <= b1; b++) {
      open = Math.max(open, across(this.ways(n, k, b, true), l, GAP_EASE));
      if (below !== 'kickers') drops = Math.max(drops, across(this.ways(n, k, b, false), l, DROP_EASE));
    }
    if (drops > open) open = Math.max(open, below ? drops : drops * smooth((this.roads.rampAway(n, l) - 1) / RAMP_EASE));
    return open * (1 - smooth((lot - LOT_END) / (1 - LOT_END)));
  }

  private ways(n: number, k: number, b: number, kickers: boolean): readonly number[] {
    const key = ((n * 8192 + k) * 8192 + b + 4096) * 2 + (kickers ? 1 : 0);
    let ways = this.cache.get(key);
    if (ways) return ways;
    ways = this.features.section(k, b)
      .filter((f) => (f.runIn !== undefined) === kickers && this.opens(n, f))
      .map((f) => f.lateral);
    if (this.cache.size > 1024) this.cache.clear();
    this.cache.set(key, ways);
    return ways;
  }

  /** Does road n lie where the riders of hit f, a kicker or a natural drop, come down, and would they come down softer without it? */
  private opens(n: number, f: Feature): boolean {
    const kicker = f.runIn !== undefined;
    // (a giant stands clear of the roads, and who flies into a tunnel does not come down on one)
    if (kicker ? f.sculpt || f.flow === 'entry' || f.flow === 'needle' : !DROPS.has(f.kind)) return false;
    const { roads, spline } = this, l = f.lateral, lip = f.s + f.inRun, rs = roads.roadS(n, l);
    if (rs < lip + NEAREST || rs > lip + FURTHEST) return false;
    // (a pull-out is where the car waits: it stays whole, only its tapered end gives way)
    if (roads.lotWidth(n, l) > LOT_END) return false;
    // (the snow down its middle once a metre from the lip on, off a natural drop from RUN metres above it: every speed rides the same)
    const s0 = kicker ? lip : lip - RUN;
    const height = (s: number): number => spline.y(s) + this.features.groundOffset(s, l) + (kicker ? landingRise(f, s - lip) : this.features.heightAt(f, s - f.s, l));
    const middle = height(rs), last = Math.ceil(rs - s0 + BEYOND) + 3;
    for (let i = 0; i <= last; i++) { face[i] = height(s0 + i); road[i] = roads.shelf(n, s0 + i, l, middle, face[i]!); }
    const cp = Math.cos(spline.pitch(lip)), top = face[0]! + (kicker ? f.height : 0);
    const up = kicker ? (face[0]! - height(lip - 1.5)) / (1.5 * cp) + ((f.rampPow ?? 2) * f.height) / ((f.inRun - f.runIn!) * cp) : (face[2]! - face[0]!) / (2 * cp);
    const from = rs - s0 - ROAD_HALF - 10, to = rs - s0 + BEYOND, jump = kicker ? 0 : RUN;
    return SPEEDS.some((v) => {
      const hit = ride(road, cp, top, up, v, jump, from, to);
      return hit > HARDEST && hit > ride(face, cp, top, up, v, jump, from, to) + SOFTER;
    });
  }
}

/** How open the ways with these middles leave the road at lateral l, 0..1. */
function across(ways: readonly number[], l: number, ease: number): number {
  let open = 0;
  for (let i = 0; i < ways.length; i++) open = Math.max(open, smooth((GAP_HALF + ease - Math.abs(l - ways[i]!)) / ease));
  return open;
}

/** The face and the road across it down the middle of a hit, m, every metre from its lip on (scratch). */
const face = new Float64Array(RUN + FURTHEST + BEYOND + 5), road = new Float64Array(RUN + FURTHEST + BEYOND + 5);

/**
 * Sends a rider off a lip `top` high that points `up` (rise per metre) at v m/s, down the snow y (a height every metre
 * of s from there on, a metre of s being cp metres of map): through the air, on over the snow, and through the air
 * again wherever it falls away under them. They jump `jump` metres on: at a kicker's lip at once, at a natural one as they
 * come to it. Returns the hardest they come down between `from` and `to`, m/s into the snow.
 */
function ride(y: Float64Array, cp: number, top: number, up: number, v: number, jump: number, from: number, to: number): number {
  const a = Math.atan(up);
  let vx = KEPT * v * Math.cos(a), vy = v * Math.sin(a) + (jump === 0 ? JUMP : 0), s = 0, h = top, hardest = 0, jumped = jump === 0;
  for (let t = 0; t < 12 && s < to && vx > 3; t += DT) {
    vy -= G * DT;
    // (SnowboardPhysics: the air brakes from 18 m/s on)
    const w = Math.hypot(vx, vy), keep = 1 - (Math.max(0, 0.012 * (w * w - 324)) * DT) / w;
    vx *= keep; vy *= keep; s += (vx * DT) / cp; h += vy * DT;
    if (!jumped && s >= jump) { jumped = true; vy += JUMP; }
    if (s < 3 && jump === 0) continue;
    const i = Math.floor(s), rise = y[i + 1]! - y[i]!, ground = y[i]! + rise * (s - i);
    if (h > ground) continue;
    const slope = rise / cp, long = Math.hypot(slope, 1), into = (slope * vx - vy) / long;
    if (s > from) hardest = Math.max(hardest, into);
    // (what went into the snow is gone, the rest goes on along it)
    const on = (vx + slope * vy) / long;
    vx = on / long; vy = (on * slope) / long; h = ground;
  }
  return hardest;
}
