import type { FlagStore } from '../flow/DreamPolicy';
import { BestRun, decode, type RideSample, type RunLine } from './BestRun';

/** A place on the mountain: metres down it, and across. */
export interface Spot { readonly s: number; readonly l: number }

/** A ride as it was when its rider stopped. */
export interface KeptRide {
  /** The campaign track it is a run on; null: on the open mountain. */
  readonly track: string | null;
  readonly start: Spot;
  readonly run: RunLine;
  /** The points made by each of these points of the line, rising. */
  readonly marks: readonly { readonly i: number; readonly points: number }[];
  /** What lay there when it was ridden: another number now, and the ride no longer fits. */
  readonly ground: number;
  /** When it was kept, ms. */
  readonly when: number;
}

const KEY = 'sbx.last.v1';
/** A ride shorter than this is no run worth sending, points of the line (2 m each). */
const SHORTEST = 50;
/** Between two pictures nobody rides this far, metres: the rider was put down somewhere else. (Over a gap they fell into they are lifted: that is still their ride.) */
const LEAP = { up: 30, down: 120, across: 60 } as const;
/** Banks noted on one ride; after that the last one stands for all that follow. */
const MARKS = 2048;

/**
 * The ride just ridden, whatever it was worth: kept the moment its rider stops, so that it can be sent to a friend.
 * (BestRun keeps only the best from each start, and only what was ridden from there in one go. Here a ride begins
 * wherever the rider is put on the snow: at a start, off the helicopter's skid, at the top of a lift, beside a friend.)
 */
export class LastRun {
  /** The one kept last was ridden in this visit. */
  fresh = false;
  private last: KeptRide | null | undefined;
  /** Where the ride going on began; null: none is. */
  start: Spot | null = null;
  /** The points made on it. (A rest on the headset's stop card sets the tricks' own count back to zero.) */
  points = 0;

  private raw = '';
  private readonly line = new BestRun({ get: () => null, set: (_, v) => { this.raw = v; } });
  private track: string | null = null;
  private ground = 0;
  private marks = 0;
  private readonly markAt = new Int32Array(MARKS);
  private readonly markPoints = new Float64Array(MARKS);
  private score = 0;
  private s = 0;
  private l = 0;

  /** `fits`: is this still what lies there? */
  constructor(private readonly store: FlagStore, private readonly fits: (ride: KeptRide) => boolean) {}

  /** Kept last, by this visit or one before. */
  get kept(): KeptRide | null {
    if (this.last === undefined) { const r = read(this.store.get(KEY)); this.last = r && this.fits(r) ? r : null; }
    return this.last;
  }

  /** A ride begins at `start`, with `score` on the tricks' count. */
  begin(start: Spot, track: string | null, ground: number, score = 0): void {
    this.start = start;
    this.track = track;
    this.ground = ground;
    this.score = score;
    this.points = this.marks = 0;
    this.s = start.s; this.l = start.l;
    this.line.begin('');
  }

  /** Was the rider put down somewhere else since the last sample (or, before the first, not at the start: out of the helicopter)? */
  leapt(p: RideSample): boolean { return p.s < this.s - LEAP.up || p.s > this.s + LEAP.down || Math.abs(p.l - this.l) > LEAP.across; }

  /** Once a picture while the rider is on the board. Allocates nothing. */
  record(p: RideSample, score: number): void {
    if (!this.start) return;
    this.line.record(p);
    this.s = p.s; this.l = p.l;
    this.count(score);
  }

  /** `score` is on the tricks' count now. */
  count(score: number): void {
    if (score === this.score) return;
    this.points += score < this.score ? score : score - this.score;
    this.score = score;
    const k = this.marks < MARKS ? this.marks++ : MARKS - 1;
    this.markAt[k] = this.line.length;
    this.markPoints[k] = this.points;
  }

  /**
   * The rider stopped (or is about to be somewhere else): this is the last run now, if it is one. Safe at any time, any
   * number of times: the ride goes on. `worth`: what it counts as on a track, 0 while it is not over the line.
   */
  stop(worth = this.points): boolean {
    if (!this.start || this.line.length < SHORTEST || !(worth > 0) || !this.line.keep(worth)) return false;
    const { track, start, ground } = this, marks = Array.from({ length: this.marks }, (_, k) => ({ i: this.markAt[k]!, points: this.markPoints[k]! }));
    const kept: KeptRide = this.last = { track, start, ground, marks, run: this.line.kept('')[0]!, when: Date.now() };
    this.fresh = true;
    this.store.set(KEY, JSON.stringify({ track, start, ground, marks: marks.map((m) => [m.i, m.points]), when: kept.when, run: this.raw }));
    return true;
  }

  /** Settings > Reset ghosts. */
  forget(): void {
    this.last = null;
    this.fresh = false;
    this.store.set(KEY, '');
  }
}

/** Out of the storage; null where nothing (or nothing whole) is there. */
function read(raw: string | null): KeptRide | null {
  try {
    const o = JSON.parse(raw || 'null') as { track: string | null; start: Spot; ground: number; marks: [number, number][]; when: number; run: string } | null, run = o && decode(o.run)[0];
    if (!o || !run || !Number.isFinite(o.start.s + o.start.l + o.ground + o.when)) return null;
    return { track: o.track, start: o.start, ground: o.ground, when: o.when, run, marks: o.marks.map(([i, points]) => ({ i, points })) };
  } catch { return null; }
}
