/**
 * Where a ropeway runs and where its towers stand, as on real mountains: from above two straight legs from
 * station to station, slantwise across the slope, that meet in one gentle turn. (Wheels set at a slant turn
 * a rope by up to about five degrees, over three towers; more needs a station at the corner.) Towers stand
 * where the ground helps: close before a station, up on a rise, with a long span over the hollow behind it.
 */

/** Most a line turns between its stations, radians. */
export const TURN = 0.09;
/** Half of the stretch the turn is spread over, as a part of the line. */
const EASE = 0.2;

export class Route {
  private ax = 0; private az = 0; private dx = 0; private dz = 0; private bow = 0; private bend = 0.5;
  /** Straight from station to station, m. */
  length = 0;

  /** From a to b (world), turning by `turn` radians (either way) at `bend` of the way. */
  lay(ax: number, az: number, bx: number, bz: number, turn: number, bend: number): void {
    this.ax = ax; this.az = az; this.dx = bx - ax; this.dz = bz - az; this.bend = bend;
    this.length = Math.hypot(this.dx, this.dz);
    this.bow = turn * bend * (1 - bend);
  }

  /** The place `t` of the way (0..1) down it, world x and z. */
  at(t: number, out: Float64Array): Float64Array {
    const m = this.bend, d = t - m, up = 1 / m, down = -1 / (1 - m);
    let f = 1 + d * (d < 0 ? up : down);
    if (Math.abs(d) < EASE) f = 1 - EASE * up + up * (d + EASE) + ((down - up) * (d + EASE) ** 2) / (4 * EASE);
    out[0] = this.ax + this.dx * t - this.dz * this.bow * f;
    out[1] = this.az + this.dz * t + this.dx * this.bow * f;
    return out;
  }
}

/** What the towers of a line have to do. */
export interface TowerPlan {
  /** How many, how high they carry the rope over the snow, how long a span may be. */
  towers: number; grip: number; longest: number;
  /** How deep a span this long hangs, and the least height of the rope this far from the nearer station's mouth. */
  sag(d: number): number;
  least(d: number): number;
  /** The rope's height at the two stations' mouths, and how far these are from the ends of the route. */
  y0: number; y1: number; mouth: number;
  /** The treetops the rope has to pass over: how far down the route, and how high it has to be there; pairs. */
  over: readonly number[];
  /** How long span k would like to be, for no two to be alike, m: the ground has the last word. */
  wish(k: number): number;
  /** What speaks against a tower this far down the route (trees). */
  against(u: number): number;
}

/** Between the places a tower may stand, m. */
const STEP = 8;
/** The span at a station: from, to; and the shortest between two towers. */
const FIRST = [22, 74] as const, SHORT = 34;

/**
 * The towers' places along a route `length` m long, into `out`. `ground` is the snow's height `u` metres
 * down it. Of all ways to set them out the one is taken that needs the fewest tall towers and
 * comes nearest to the spans' own wishes.
 */
export function setTowers(length: number, ground: (u: number) => number, plan: TowerPlan, out: Float64Array): void {
  const { towers, grip, longest, mouth, sag, least } = plan, n = Math.floor((length - 2 * mouth) / STEP), g = new Float64Array(n + 1), alone = new Float64Array(n + 1);
  const step = (length - 2 * mouth) / n;
  for (let i = 0; i <= n; i++) g[i] = ground(mouth + i * step);
  // The least height of the rope at each place.
  const need = g.map((y, i) => y + least(Math.min(i, n - i) * step));
  for (let k = 0; k < plan.over.length; k += 2) {
    const at = (plan.over[k]! - mouth) / step;
    for (const i of [Math.floor(at), Math.ceil(at)]) if (i > 0 && i < n) need[i] = Math.max(need[i]!, plan.over[k + 1]!);
  }
  const near = Math.round(24 / step);
  for (let i = 0; i <= n; i++) {
    const rise = g[i]! - (g[Math.max(0, i - near)]! + g[Math.min(n, i + near)]!) / 2;
    alone[i] = plan.against(mouth + i * step) - 1.5 * Math.max(-4, Math.min(4, rise));
  }
  const y = (i: number): number => (i === 0 ? plan.y0 : i === n ? plan.y1 : g[i]! + grip);
  const span = (a: number, b: number): number => {
    const d = (b - a) * step, ya = y(a), yb = y(b), deep = sag(d);
    let lack = 0;
    for (let i = a + 1; i < b; i++) {
      const t = (i - a) / (b - a);
      lack = Math.max(lack, need[i]! - (ya + (yb - ya) * t - deep * 4 * t * (1 - t)));
    }
    return (lack / 2) ** 2;
  };
  // Best way to have tower k at place i, one after the other.
  let was = new Float64Array(n + 1).fill(Infinity), now = new Float64Array(n + 1);
  const from: Int16Array[] = [];
  was[0] = 0;
  for (let k = 0; k <= towers; k++) {
    const last = k === towers, wish = plan.wish(k), back = new Int16Array(n + 1).fill(-1);
    now.fill(Infinity);
    for (let b = last ? n : 1; b <= (last ? n : n - 1); b++) for (let a = k === 0 ? 0 : 1; a < b; a++) {
      if (was[a] === Infinity || (k === 0 && a > 0)) continue;
      const d = (b - a) * step;
      if (k === 0 || last ? d < FIRST[0] || d > FIRST[1] : d < SHORT || d > longest) continue;
      const cost = was[a]! + span(a, b) + ((d - wish) / 14) ** 2 + (last ? 0 : alone[b]!);
      if (cost < now[b]!) { now[b] = cost; back[b] = a; }
    }
    from.push(back);
    [was, now] = [now, was];
  }
  let i = n;
  const found = was[n]! < Infinity;
  for (let k = towers; k > 0; k--) {
    if (found) i = from[k]![i]!;
    out[k - 1] = found ? mouth + i * step : (k / (towers + 1)) * length;
  }
}
