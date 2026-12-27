import type { FlagStore } from '../flow/DreamPolicy';

/** Metres of fall line between two stored points. */
export const STEP = 2;
/** Longest line kept: 15 km. Recording uses this one buffer, so riding never allocates. */
const MAX = 7500;
/** Runs kept per start: every one rides along as a ghost (GhostRiders draws the few nearest in sight). */
export const TOP = 24;
/** Characters kept per start at most (localStorage holds about five million in all): the lowest runs go first. */
export const BUDGET = 1_200_000;
/** A sideways jump between two samples no board makes (put back on the snow elsewhere): the track breaks. */
const JUMP = 4;
/**
 * A step in lateral this big is the line crossing a ridge of the mountain (MountainShape): the other
 * face counts its laterals from its own middle. Nothing lies between the two values: never blend them.
 */
const RIDGE = 5000;
export const overRidge = (from: number, to: number): boolean => Math.abs(to - from) > RIDGE;
/** Longest wait kept between two points, s: ghosts don't sit out a fall or a rest. */
const MAX_WAIT = 1;
/** Standing still this long is a stop worth noting, s; and how many falls and stops a run notes. */
const STOP = 2, NOTES = 256;
/**
 * Where runs are kept. The version is the terrain's: when the mountain changes under the lines
 * (new tunnels, gorges, kickers in the snow), raise it and the old runs, which would ride through
 * ground that is no longer there, are no longer shown. The version just before stays stored, so a
 * rider can still export those runs; older ones are dropped (see forgetOldRuns). TrackMemory's old
 * tracks go with them.
 */
export const KEY = 'sbx.best.v3.';
const BEFORE = 'sbx.best.v2.';

/** Remove every entry under `family` but those of the versions in `keep` (e.g. 'sbx.best.', 'sbx.best.v2.'): they free their space. */
export function forgetOlder(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>, family: string, ...keep: string[]): number {
  let gone = 0;
  for (let i = storage.length - 1; i >= 0; i--) {
    const k = storage.key(i);
    if (k && k.startsWith(family) && !keep.some((v) => k.startsWith(v))) { storage.removeItem(k); gone++; }
  }
  return gone;
}
/** Forget every kept run, this mountain's too (Settings > Reset ghosts). */
export const forgetAllRuns = (storage: Pick<Storage, 'length' | 'key' | 'removeItem'>): number => forgetOlder(storage, 'sbx.best.');
/** Drop the runs kept on a mountain older than the last one. */
export const forgetOldRuns = (storage: Pick<Storage, 'length' | 'key' | 'removeItem'>): number => forgetOlder(storage, 'sbx.best.', KEY, BEFORE);

/** What is stored at every point, and the unit it is rounded to. */
const CHANNELS = {
  /** Lateral, metres. */
  l: 0.05,
  /** 1 on the snow, 0 in the air, on a rail or fallen. */
  down: 1,
  /** Seconds since the drop. */
  t: 0.01,
  /** Height of the drawn board above the fall line's own profile, metres. */
  y: 0.02,
  /** Board heading, rad, running on through spins. */
  yaw: 0.02,
  /** Flip rotation, rad, running on from jump to jump. */
  flip: 0.02,
  /** Edge angle, rad, + toe side. */
  edge: 0.02,
  /** On a rail or box: 0 not, 1 board along it (50-50, presses), 2 across it (slides). */
  rail: 1,
  /** The grab held: 0 none, else 1 + its place in GRAB_KINDS (CrewModel). */
  grab: 1,
} as const;
type Channel = keyof typeof CHANNELS;
const NAMES = Object.keys(CHANNELS) as Channel[];

/**
 * A ridden line in slope coordinates: the rider at every STEP metres down the slope. A run only
 * ever goes down, so one value per point is the whole line (about 7 kB stored per kilometre).
 */
export interface RunLine extends Readonly<Record<Channel, Float32Array>> {
  score: number;
  /** Fall-line position of the first point, metres. */
  s0: number;
  /** Points. */
  n: number;
  /** False for a line from before timing was kept: it has a track but no ghost. */
  timed: boolean;
  /** False for a run kept before the grabs were: which grab its jumps held is not known. */
  grabs: boolean;
  /** Where the rider fell or stood still, in riding order (absent: a run kept before they were noted). Only for reading a run afterwards; ghosts skip them. */
  notes?: readonly RunNote[];
  /** On a track of the campaign: what lay there when it was ridden (trackPrint). Absent: kept before that was noted. */
  ground?: number;
}

/** At point `i` of the line: a fall (`stood` 0), or a stop of `stood` seconds. */
export interface RunNote { i: number; stood: number }

/** One moment of the ride (reused by the caller). */
export interface RideSample { s: number; l: number; down: boolean; time: number; y: number; yaw: number; flip: number; edge: number; rail: number; grab: number; crashed: boolean }

const blank = (n: number): RunLine => ({
  score: 0, s0: 0, n: 0, timed: true, l: new Float32Array(n), down: new Float32Array(n), t: new Float32Array(n),
  y: new Float32Array(n), yaw: new Float32Array(n), flip: new Float32Array(n), edge: new Float32Array(n), rail: new Float32Array(n), grab: new Float32Array(n), grabs: true,
});
const TAU = Math.PI * 2;
/** The shortest way round from one angle to another. */
export const turn = (from: number, to: number): number => { const d = (to - from) % TAU; return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d; };

/**
 * Records the run being ridden and keeps the TOP highest-scoring ones per start (peak and world
 * seed). One run is everything from a drop to the next drop, falls included: a fall loses the
 * tricks not yet banked but neither the score nor the line.
 */
export class BestRun {
  private key = '';
  /** Best first. */
  private top: RunLine[] = [];
  private readonly rec = blank(MAX);
  private started = false;
  private readonly at = { s: 0, l: 0, t: 0, y: 0, yaw: 0, flip: 0, edge: 0, time: 0, rail: 0, grab: 0 };
  /** The board has marked the snow without a break since the last stored point. */
  private marking = false;
  /** Falls and stops of this run: the point, and the seconds stood (0: a fall). */
  private notes = 0;
  private readonly noteAt = new Int32Array(NOTES);
  private readonly noteStood = new Float32Array(NOTES);
  private lying = false;
  private ground: number | undefined;
  /** This run's place among the kept ones: it replaces itself as it goes on. */
  private mine: RunLine | null = null;

  constructor(private readonly store: FlagStore) {}

  /**
   * A new drop from `key`. Returns the runs to beat there, best first. `earlier`: runs kept under another name
   * ride along too (copies: they stay where they are), those whose every point `fits` the ground of this one.
   * `ground`: what lies there now, noted with the run (RunLine.ground).
   */
  begin(key: string, earlier: Earlier | null = null, ground?: number): readonly RunLine[] {
    this.key = KEY + key;
    this.ground = ground;
    this.started = false;
    this.mine = null;
    this.top = decode(this.store.get(this.key));
    if (earlier) {
      const kept = this.store.get(KEY + earlier.key);
      if (kept !== this.earlierFrom) { this.earlierFrom = kept; this.earlier = decode(kept).filter((r) => fitting(r, STEP, earlier.fits)); }
      // (one ridden along before may have been saved with this start's own since)
      const mine = new Set(this.top.map(sameRun));
      this.top = [...this.top, ...this.earlier.filter((r) => !mine.has(sameRun(r)))].sort((a, b) => b.score - a.score).slice(0, TOP);
    }
    return this.top.slice();
  }
  /** The runs kept from `key`, best first. */
  kept(key: string): readonly RunLine[] {
    if (KEY + key === this.key) return this.top;
    const raw = this.store.get(KEY + key);
    if (raw !== this.asked) { this.asked = raw; this.found = decode(raw); }
    return this.found;
  }
  private asked: string | null = null;
  private found: readonly RunLine[] = [];

  private earlier: RunLine[] = [];
  private earlierFrom: string | null = null;

  /** Forget the kept runs of this start (their storage is cleared by the caller): the run being ridden starts the list again. */
  forget(): void {
    this.top = [];
    this.mine = null;
  }

  /** The kept runs changed in the storage (a save file was loaded): read them again. The run being ridden goes on. */
  refresh(): void {
    if (!this.key) return;
    const mine = this.mine && sameRun(this.mine);
    this.top = decode(this.store.get(this.key));
    this.mine = this.top.find((r) => sameRun(r) === mine) ?? null;
  }

  /** Where the rider is now. Call every frame of the run. */
  record(p: RideSample): void {
    const { rec, at } = this;
    if (p.crashed && !this.lying && this.started) this.note(rec.n, 0);
    this.lying = p.crashed;
    if (!this.started) {
      this.started = true;
      this.notes = 0;
      rec.s0 = Math.ceil(p.s / STEP) * STEP;
      rec.n = 0;
      at.t = 0;
      at.yaw = p.yaw;
      at.flip = p.flip;
      this.marking = p.down;
    } else if (p.s > at.s) {
      const t = at.t + Math.min(MAX_WAIT, Math.max(0, p.time - at.time));
      // (at the very start the rider stands and looks: that is no stop)
      if (rec.n > 0 && p.time - at.time > STOP) this.note(rec.n, p.time - at.time);
      const yaw = at.yaw + turn(at.yaw, p.yaw), flip = at.flip + turn(at.flip, p.flip);
      this.marking &&= p.down && (Math.abs(p.l - at.l) < JUMP || overRidge(at.l, p.l));
      for (let s = rec.s0 + rec.n * STEP; s <= p.s && rec.n < MAX; s += STEP) {
        const i = rec.n++, f = (s - at.s) / (p.s - at.s);
        rec.l[i] = blendL(at.l, p.l, f);
        rec.t[i] = at.t + (t - at.t) * f;
        rec.y[i] = at.y + (p.y - at.y) * f;
        rec.yaw[i] = at.yaw + (yaw - at.yaw) * f;
        rec.flip[i] = at.flip + (flip - at.flip) * f;
        rec.edge[i] = at.edge + (p.edge - at.edge) * f;
        rec.rail[i] = f < 0.5 ? at.rail : p.rail; // a style, not a number to blend
        rec.grab[i] = f < 0.5 ? at.grab : p.grab;
        rec.down[i] = this.marking ? 1 : 0;
        this.marking = p.down;
      }
      at.t = t;
      at.yaw = yaw;
      at.flip = flip;
    } else return; // across or back up the hill: the line goes on once the rider is below it again
    at.s = p.s;
    at.l = p.l;
    at.y = p.y;
    at.edge = p.edge;
    at.rail = p.rail;
    at.grab = p.grab;
    at.time = p.time;
  }

  private note(i: number, stood: number): void {
    if (this.notes >= NOTES) return;
    this.noteAt[this.notes] = i;
    this.noteStood[this.notes++] = stood;
  }

  /** A copy of the run so far. */
  private taken(score: number): RunLine {
    const { rec } = this;
    const n = rec.n, notes = Array.from({ length: this.notes }, (_, k): RunNote => ({ i: this.noteAt[k]!, stood: this.noteStood[k]! }));
    const run: RunLine = { ...rec, score, notes, ...(this.ground === undefined ? {} : { ground: this.ground }) };
    for (const c of NAMES) (run as Record<Channel, Float32Array>)[c] = rec[c].slice(0, n);
    return run;
  }
  /** The run so far, kept or not (null before it has begun). */
  now(score: number): RunLine | null { return this.started && this.rec.n > 1 ? this.taken(score) : null; }

  /** Keep the run so far if it is one of the best from this start. Safe to call at any time, any number of times. */
  keep(score: number): boolean {
    const { rec, top } = this;
    if (!this.started || rec.n < 2 || score <= 0) return false;
    if (!this.mine && top.length >= TOP && score <= top[TOP - 1]!.score) return false;
    const run = this.taken(score);
    if (this.mine) top.splice(top.indexOf(this.mine), 1);
    // Behind an equal score: the older run stays the one to beat.
    const i = top.findIndex((r) => r.score < score);
    top.splice(i < 0 ? top.length : i, 0, run);
    top.length = Math.min(top.length, TOP);
    this.mine = run;
    let saved = encode(top);
    while (saved.length > BUDGET && top.length > 1) { if (top.pop() === run) this.mine = null; saved = encode(top); }
    this.store.set(this.key, saved);
    return true;
  }
}

/** Runs of a start under another name, and where the ground is still the one they were ridden on. */
export interface Earlier { key: string; fits(s: number, l: number): boolean }
export const sameRun = (r: RunLine): string => `${r.score}/${r.s0}/${r.n}/${r.t[r.n - 1]!.toFixed(2)}`;
/** Does the whole line lie where it fits? (Looked at every 8 m or so.) */
export function fitting(line: { s0: number; n: number; l: Float32Array }, step: number, fits: Earlier['fits']): boolean {
  for (let i = 0; i < line.n; i += 4) if (!fits(line.s0 + i * step, line.l[i]!)) return false;
  return line.n > 0 && fits(line.s0 + (line.n - 1) * step, line.l[line.n - 1]!);
}

/** Lateral f (0..1) of the way from one sample to the next. */
export const blendL = (from: number, to: number, f: number): number => (overRidge(from, to) ? (f < 0.5 ? from : to) : from + (to - from) * f);

/** Stored lines: a step too big for one character is this one, then two that carry it. */
const LEAP = 0x7fff, LEAP_AT = 0x100, LEAP_MID = 1 << 25, LEAP_LOW = 14;
export const leap = (d: number): string => String.fromCharCode(LEAP, LEAP_AT + ((d + LEAP_MID) >> LEAP_LOW), LEAP_AT + ((d + LEAP_MID) & ((1 << LEAP_LOW) - 1)));
export const isLeap = (str: string, i: number): boolean => str.charCodeAt(i) === LEAP;
export const leapOf = (str: string, i: number): number => ((str.charCodeAt(i + 1) - LEAP_AT) << LEAP_LOW) + str.charCodeAt(i + 2) - LEAP_AT - LEAP_MID;
/** How many points a stored string holds. */
export function pointsOf(str: string): number {
  let n = str.length;
  for (let i = str.indexOf(String.fromCharCode(LEAP)); i >= 0; i = str.indexOf(String.fromCharCode(LEAP), i + 3)) n -= 2;
  return n;
}

/**
 * Each channel is a string with one character per point: the rounded step from the point before,
 * offset into a range of plain characters (localStorage counts characters, whatever they are).
 */
const ZERO = 0x4000, REACH = 0x3f00;
export function encode(runs: readonly RunLine[]): string {
  return JSON.stringify(runs.map((r) => {
    const o: Record<string, unknown> = { score: r.score, s0: r.s0, timed: r.timed };
    if (r.ground !== undefined) o['ground'] = r.ground;
    if (r.notes) o['notes'] = r.notes.map((a) => [a.i, Math.round(a.stood * 10) / 10]);
    for (const c of NAMES) {
      let was = 0, str = '';
      for (let i = 0; i < r.n; i++) {
        let d = Math.round(r[c][i]! / CHANNELS[c]) - was;
        const far = c === 'l' && Math.abs(d) > REACH;
        if (!far) d = Math.max(-REACH, Math.min(REACH, d));
        was += d;
        str += far ? leap(d) : String.fromCharCode(ZERO + d);
      }
      o[c] = str;
    }
    return o;
  }));
}

export function decode(raw: string | null): RunLine[] {
  if (!raw) return [];
  try {
    const o = JSON.parse(raw) as unknown;
    if (!Array.isArray(o)) return first(o as { score: number; s0: number; d: number[]; c: number[] });
    return (o as Record<string, unknown>[]).map((e) => {
      const n = pointsOf(e['l'] as string), r = blank(n);
      for (const c of NAMES) {
        const str = e[c] as string | undefined;
        if (str === undefined) { if (c === 'grab') r.grabs = false; continue; } // a channel added since the run was kept: zero all along
        if (pointsOf(str) !== n) throw new Error('length');
        for (let i = 0, k = 0, q = 0; i < n; i++, k++) {
          if (isLeap(str, k)) { q += leapOf(str, k); k += 2; } else q += str.charCodeAt(k) - ZERO;
          r[c][i] = q * CHANNELS[c];
        }
      }
      if (!Number.isFinite(e['score']) || !Number.isFinite(e['s0']) || n < 2) throw new Error('head');
      const notes = e['notes'] as [number, number][] | undefined;
      if (Number.isFinite(e['ground'])) r.ground = e['ground'] as number;
      if (notes) r.notes = notes.map(([i, stood]) => ({ i, stood }));
      return Object.assign(r, { score: e['score'] as number, s0: e['s0'] as number, n, timed: e['timed'] === true });
    });
  } catch { return []; }
}

/** The single best line as first stored: lateral steps of 5 cm and run lengths of snow contact, no timing. */
function first(o: { score: number; s0: number; d: number[]; c: number[] }): RunLine[] {
  const n = o.d.length;
  if (!Number.isFinite(o.score) || !Number.isFinite(o.s0) || n < 2 || !o.d.every(Number.isFinite)) return [];
  const r = Object.assign(blank(n), { score: o.score, s0: o.s0, n, timed: false, grabs: false });
  for (let i = 0, q = 0; i < n; i++) r.l[i] = (q += o.d[i]!) * 0.05;
  let i = 0;
  o.c.forEach((k, j) => { for (; k > 0 && i < n; k--) r.down[i++] = 1 - (j % 2); });
  return [r];
}

/** A channel at point i + t (0..1), as a smooth curve through the points. */
export function smoothAt(v: Float32Array, n: number, i: number, t: number): number {
  const b = v[i]!, c = v[i + 1]!;
  if (overRidge(b, c)) return t < 0.5 ? b : c;
  let a = i > 0 ? v[i - 1]! : b, d = i + 2 < n ? v[i + 2]! : c;
  if (overRidge(a, b)) a = b;
  if (overRidge(c, d)) d = c;
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

/** The line at fall-line position s: out[0] = lateral, out[1] = 1 on the snow, 0 not. */
export function lineAt(line: RunLine, s: number, out: Float32Array, o = 0): void {
  const f = (s - line.s0) / STEP, i = Math.floor(f), n = line.n;
  if (i < 0 || i + 1 >= n) { out[o] = line.l[i < 0 ? 0 : n - 1]!; out[o + 1] = 0; return; }
  out[o] = smoothAt(line.l, n, i, f - i);
  out[o + 1] = line.down[i]! > 0.5 && line.down[i + 1]! > 0.5 ? 1 : 0;
}
