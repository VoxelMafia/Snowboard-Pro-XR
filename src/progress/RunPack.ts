import { STEP, type RunLine } from './BestRun';
import { Odds, RangeReader, RangeWriter } from './RangeCoder';

/**
 * One run as few bytes as it takes to look the same: about 10 a second, so that a minute's ride fits into a link.
 *
 * The ride is cut where something begins or ends (snow, air, rail, across a rail), so that lips and landings stay
 * sharp. Between the cuts only a point every few metres is kept, and a smooth curve goes through them again. Each
 * is stored as how far it lies from where one would expect it: on the snow the height is the ground's, in the air
 * the flight is a throw. Both sides ask the same ground for that (Below), so the same track must lie there.
 */
export interface Below {
  /** Height of the bare slope at s, and of the track's snow over it at (s, l), metres. */
  slope(s: number): number;
  over(s: number, l: number): number;
  /** Metres apart (in points) the kept ones stand; without it APART. */
  readonly apart?: number;
  /**
   * What lies over the slope is not known here (the open mountain, whose snow is made on other threads and only near the
   * rider): the height goes on as it went, and the line may lead further from where it began.
   */
  readonly open?: boolean;
}

/** Points of the line between two that are kept (of STEP metres each). */
const APART = 3, START = 5;
/** What each value is rounded to: metres, seconds, radians. */
const L = 0.08, T = 0.02, Y = 0.04, TURN = 0.05, EDGE = 0.08;
const G = 9.81;
/** Bounds for what comes from outside: metres off the line it starts on, over the slope, radians, seconds. */
const WIDE = 400, HIGH = 400, ROUND = 1000, LONG = 3600, OPEN_WIDE = 4000, OPEN_HIGH = 3000;
const SNOW = 0, AIR = 1, RAIL = 2;
/** Numbers for the grab held (BestRun's `grab`); whoever draws them knows fewer (Dare drops the rest). */
const GRABS = 32;

type Pass = (v: number, o: Odds) => number;
type Smooth = 'l' | 't' | 'y' | 'yaw' | 'flip' | 'edge';
const SMOOTH: readonly Smooth[] = ['l', 't', 'y', 'yaw', 'flip', 'edge'];

const modeOf = (r: RunLine, i: number): number => (r.rail[i]! > 0 ? 1 + Math.min(2, r.rail[i]!) : r.down[i]! > 0.5 ? SNOW : AIR);

const odds = (n: number): Odds[] => Array.from({ length: n }, () => new Odds());
const within = (v: number, n: number): number => ((v % n) + n) % n;
const bound = (v: number, by: number): number => Math.max(-by, Math.min(by, v));

/**
 * Writing and reading are the same walk down the run: `pass` stores the number it is given and returns it, or (reading)
 * returns the one stored. `r` is the run to write, or empty arrays of `n` points to fill; what is kept of it is left in it.
 */
function walk(r: RunLine, n: number, ground: Below, l0: number, pass: Pass): void {
  const kinds = new Odds(), lengths = odds(4), grabs = odds(2), o = { l: odds(4), t: odds(4), y: odds(4), yaw: odds(4), flip: odds(2), edge: odds(4) };
  const S = (i: number): number => r.s0 + i * STEP, apart = ground.apart ?? APART, wide = ground.open ? OPEN_WIDE : WIDE, high = ground.open ? OPEN_HIGH : HIGH;
  // The last two points kept: where the next one is expected follows from them.
  let i1 = -1, l1 = l0, t1 = 0, y1 = 0, yaw1 = 0, flip1 = 0, edge1 = 0, vl = 0, vt = 0.1, vw = 0, vyaw = 0, vflip = 0, over1 = 0, rise = 0;
  const point = (i: number, mode: number): void => {
    const m = Math.min(mode, 3), ds = i1 < 0 ? 0 : (i - i1) * STEP, s = S(i);
    const put = (was: number, guess: number, unit: number, of: Odds): number => guess + pass(Math.round((was - guess) / unit), of) * unit;
    const l = bound(put(r.l[i]!, l1 + vl * ds, L, o.l[m]!) - l0, wide) + l0;
    const t = Math.min(LONG, Math.max(t1, put(r.t[i]!, t1 + vt * ds, T, o.t[m]!))), dt = t - t1;
    const over = ground.over(s, l);
    let y: number;
    if (mode === SNOW) y = put(r.y[i]!, over + (i1 < 0 ? 0 : y1 - over1 + (ground.open ? rise * ds : 0)), Y, o.y[m]!);
    else {
      const w = i1 < 0 ? 0 : y1 + ground.slope(S(i1)) + vw * dt - (mode === AIR ? 0.5 * G * dt * dt : 0) - ground.slope(s);
      y = put(r.y[i]!, w, Y, o.y[m]!);
    }
    y = bound(y, high);
    const yaw = bound(put(r.yaw[i]!, yaw1 + (mode === AIR ? vyaw * dt : 0), TURN, o.yaw[m]!), ROUND);
    const flip = bound(put(r.flip[i]!, flip1 + (mode === AIR ? vflip * dt : 0), TURN, o.flip[mode === AIR ? 1 : 0]!), ROUND);
    const edge = bound(put(r.edge[i]!, edge1, EDGE, o.edge[m]!), 2);
    if (ds > 0 && dt > 1e-4) {
      // (the throw's speed at this end of the way, not its mean)
      vl = (l - l1) / ds; vt = dt / ds; rise = (y - y1) / ds;
      vw = (y + ground.slope(s) - y1 - ground.slope(S(i1))) / dt - (mode === AIR ? 0.5 * G * dt : 0);
      vyaw = (yaw - yaw1) / dt; vflip = (flip - flip1) / dt;
    }
    r.l[i] = l; r.t[i] = t; r.y[i] = y; r.yaw[i] = yaw; r.flip[i] = flip; r.edge[i] = edge;
    i1 = i; l1 = l; t1 = t; y1 = y; yaw1 = yaw; flip1 = flip; edge1 = edge; over1 = over;
  };
  const at: number[] = [];
  let mode = 0;
  for (let i = 0; i < n;) {
    // A stretch of one kind: which, how long.
    const next = i < n ? modeOf(r, i) : 0;
    mode = within(mode + pass(within(next - mode, 4), kinds), 4);
    let e = i + 1;
    while (e < n && modeOf(r, e) === next) e++;
    e = Math.max(i + 1, Math.min(n, i + 1 + pass(e - i - 1, lengths[mode]!)));
    for (let j = i; j < e; j++) { r.down[j] = mode === SNOW ? 1 : 0; r.rail[j] = mode >= RAIL ? mode - 1 : 0; }
    at.length = 0;
    // (every point of the first metres: nobody gathers speed as evenly as a curve would have it)
    for (let j = i; j < Math.min(e, START); j++) at.push(j);
    const b = at.length ? at[at.length - 1]! : i, legs = Math.max(1, Math.round((e - 1 - b) / apart));
    for (let q = 0; q <= legs; q++) { const j = b + Math.round(((e - 1 - b) * q) / legs); if (at[at.length - 1] !== j) at.push(j); }
    for (const j of at) point(j, mode);
    between(r, at, ground, mode === SNOW);
    i = e;
  }
  // The grabs, as they were taken and let go.
  for (let i = 0, was = 0; i < n;) {
    const next = r.grab[i]!;
    const g = within(was + pass(within(next - was, GRABS), grabs[0]!), GRABS);
    let e = i + 1;
    while (e < n && r.grab[e] === next) e++;
    e = Math.max(i + 1, Math.min(n, i + 1 + pass(e - i - 1, grabs[1]!)));
    r.grab.fill(g, i, e);
    was = g; i = e;
  }
}

/** The points between the ones kept, on a smooth curve through them; on the snow the height follows the ground. */
function between(r: RunLine, at: readonly number[], ground: Below, snow: boolean): void {
  if (snow) for (const j of at) r.y[j]! -= ground.over(r.s0 + j * STEP, r.l[j]!);
  for (let q = 0; q + 1 < at.length; q++) {
    const b = at[q]!, c = at[q + 1]!, w = c - b;
    if (w < 2) continue;
    const a = q > 0 ? at[q - 1]! : -1, d = q + 2 < at.length ? at[q + 2]! : -1;
    for (const k of SMOOTH) {
      const v = r[k], step = (v[c]! - v[b]!) / w;
      let m0 = a < 0 ? step : (v[c]! - v[a]!) / (c - a), m1 = d < 0 ? step : (v[d]! - v[b]!) / (d - b);
      if (k === 't') { m0 = Math.min(3 * step, m0); m1 = Math.min(3 * step, m1); } // (time never runs back)
      for (let j = b + 1; j < c; j++) {
        const f = (j - b) / w, g = 1 - f;
        v[j] = v[b]! * g * g * (1 + 2 * f) + v[c]! * f * f * (3 - 2 * f) + w * f * g * (m0 * g - m1 * f);
      }
    }
  }
  if (snow) for (let j = at[0]!; j <= at[at.length - 1]!; j++) r.y[j]! += ground.over(r.s0 + j * STEP, r.l[j]!);
}

const copy = (r: RunLine, n: number): RunLine => {
  const c = (v: Float32Array): Float32Array => v.slice(0, n);
  return { ...r, n, l: c(r.l), down: c(r.down), t: c(r.t), y: c(r.y), yaw: c(r.yaw), flip: c(r.flip), edge: c(r.edge), rail: c(r.rail), grab: c(r.grab) };
};

/** The first n points of a run, packed. `l0`: the lateral its start lies on. */
export function packRun(run: RunLine, n: number, ground: Below, l0: number): Uint8Array {
  const w = new RangeWriter();
  walk(copy(run, n), n, ground, l0, (v, o) => { w.write(v, o); return v; });
  return w.done();
}

/** A run of n points from packRun's bytes. Whatever the bytes are, it ends, and every number is finite and within bounds. */
export function unpackRun(bytes: Uint8Array, s0: number, n: number, ground: Below, l0: number): RunLine {
  const z = (): Float32Array => new Float32Array(n), r: RunLine = { score: 0, s0, n, timed: true, grabs: true, l: z(), down: z(), t: z(), y: z(), yaw: z(), flip: z(), edge: z(), rail: z(), grab: z() };
  const from = new RangeReader(bytes);
  walk(r, n, ground, l0, (_, o) => from.read(o));
  return r;
}
