import { landingRise } from '../terrain/BackcountryKickers';
import { BAND, type Feature, type FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { type PassRoads, ROAD_HALF } from './Roads';

/** A road lies in a kicker's flight where its middle is this far below the lip, m of s: nearer it is under the flight, further off riders are down. */
const NEAREST = 25, FURTHEST = 125;
/** Half the width of the way through a road, m, and the metres to either side over which the road comes back. */
export const GAP_HALF = 7, GAP_EASE = 15;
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
const G = 9.81, DT = 0.03;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Where a pass road is left open below a kicker. A road is a flat shelf across the face, and the kickers above it
 * were laid as if it were not there: whoever a kicker threw onto one came down on level snow at 25 m/s. There the
 * slope runs on through the road, as wide as a landing (snow has slid over it), and everything else stays: the road
 * to either side, its guard rails and every kicker. Pure in (seed, s, l).
 */
export class RoadGaps {
  /** The middles of the ways through road n below the kickers of section k on band b. */
  private readonly cache = new Map<number, readonly number[]>();

  constructor(private readonly roads: PassRoads, private readonly spline: SlopeSpline, private readonly features: FeaturePlacer) {}

  /** How far road n is taken away at lateral l, 0..1. */
  at(n: number, l: number): number {
    const L = this.features.sectionLength, rs = this.roads.roadS(n, l), reach = GAP_HALF + GAP_EASE;
    const k0 = Math.max(1, Math.floor((rs - FURTHEST - 10) / L)), k1 = Math.floor((rs - NEAREST + 10) / L);
    const b0 = this.features.bandOf(l - reach), b1 = this.features.bandOf(l + reach);
    let open = 0;
    const lot = this.roads.lotWidth(n, l);
    if (lot >= 1) return 0;
    for (let k = k0; k <= k1; k++) for (let b = b0; b <= b1; b++) {
      const ways = this.ways(n, k, b);
      for (let i = 0; i < ways.length; i++) open = Math.max(open, smooth((reach - Math.abs(l - ways[i]!)) / GAP_EASE));
    }
    return open * (1 - smooth((lot - LOT_END) / (1 - LOT_END)));
  }

  private ways(n: number, k: number, b: number): readonly number[] {
    const key = (n * 8192 + k) * 8192 + b + 4096;
    let ways = this.cache.get(key);
    if (ways) return ways;
    ways = this.features.section(k, b).filter((f) => this.opens(n, f)).map((f) => f.lateral);
    if (this.cache.size > 1024) this.cache.clear();
    this.cache.set(key, ways);
    return ways;
  }

  /** Does road n lie where kicker f's riders come down, and would they come down softer without it? */
  private opens(n: number, f: Feature): boolean {
    // (a giant stands clear of the roads, and who flies into a tunnel does not come down on one)
    if (f.runIn === undefined || f.sculpt || f.flow === 'entry' || f.flow === 'needle') return false;
    const { roads, spline } = this, l = f.lateral, lip = f.s + f.inRun, rs = roads.roadS(n, l);
    if (rs < lip + NEAREST || rs > lip + FURTHEST) return false;
    // (a pull-out is where the car waits: it stays whole, only its tapered end gives way)
    if (roads.lotWidth(n, l) > LOT_END) return false;
    // (the snow down the kicker's middle once a metre from the lip on: every speed rides the same)
    const height = (s: number): number => spline.y(s) + this.features.groundOffset(s, l) + landingRise(f, s - lip);
    const middle = height(rs), last = Math.ceil(rs - lip + BEYOND) + 3;
    for (let i = 0; i <= last; i++) { face[i] = height(lip + i); road[i] = roads.shelf(n, lip + i, l, middle, face[i]!); }
    const cp = Math.cos(spline.pitch(lip)), top = face[0]! + f.height;
    const up = (face[0]! - height(lip - 1.5)) / (1.5 * cp) + ((f.rampPow ?? 2) * f.height) / ((f.inRun - f.runIn) * cp);
    const from = rs - lip - ROAD_HALF - 10, to = rs - lip + BEYOND;
    return SPEEDS.some((v) => {
      const hit = ride(road, cp, top, up, v, from, to);
      return hit > HARDEST && hit > ride(face, cp, top, up, v, from, to) + SOFTER;
    });
  }
}

/** The face and the road across it down the middle of a kicker, m, every metre from its lip on (scratch). */
const face = new Float64Array(FURTHEST + BEYOND + 5), road = new Float64Array(FURTHEST + BEYOND + 5);

/**
 * Sends a rider off a lip `top` high that points `up` (rise per metre) at v m/s, down the snow y (a height every metre
 * of s from the lip on, a metre of s being cp metres of map): through the air, on over the snow, and through the air
 * again wherever it falls away under them. Returns the hardest they come down between `from` and `to`, m/s into the snow.
 */
function ride(y: Float64Array, cp: number, top: number, up: number, v: number, from: number, to: number): number {
  const a = Math.atan(up);
  let vx = KEPT * v * Math.cos(a), vy = v * Math.sin(a) + JUMP, s = 0, h = top, hardest = 0;
  for (let t = 0; t < 12 && s < to && vx > 3; t += DT) {
    vy -= G * DT;
    // (SnowboardPhysics: the air brakes from 18 m/s on)
    const w = Math.hypot(vx, vy), keep = 1 - (Math.max(0, 0.012 * (w * w - 324)) * DT) / w;
    vx *= keep; vy *= keep; s += (vx * DT) / cp; h += vy * DT;
    if (s < 3) continue;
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
