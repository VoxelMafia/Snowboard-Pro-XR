import type { FlagStore } from '../flow/DreamPolicy';

/** Metres of fall line between two stored points. */
const STEP = 2;
/** Laterals are stored in whole units of this many metres. */
const UNIT = 0.05;
/** A sideways jump between two samples no board makes (put back on the snow elsewhere): the track breaks. */
const JUMP = 4;
const KEY = 'sbx.best.v1.';

/**
 * A ridden line in slope coordinates: where the board was across the slope every STEP metres down
 * it, and whether it was on the snow there. A run only ever goes down, so one lateral per point is
 * the whole line (about 1.5 kB stored per kilometre).
 */
export interface RunLine {
  score: number;
  /** Fall-line position of the first point, metres. */
  s0: number;
  /** Lateral of each point, metres. */
  l: number[];
  /** 1 on the snow, 0 in the air, on a rail or fallen. */
  down: number[];
}

/**
 * Records the run being ridden and keeps the highest-scoring one per start (peak and world seed).
 * One run is everything from a drop to the next drop, falls included: a fall loses the tricks not
 * yet banked but neither the score nor the line.
 */
export class BestRun {
  private key = '';
  private line: RunLine | null = null;
  private s = 0;
  private l = 0;
  /** The board has marked the snow without a break since the last stored point. */
  private marking = false;
  /** This run is already the stored best: it replaces itself as it goes on. */
  private mine = false;

  constructor(private readonly store: FlagStore) {}

  /** A new drop from `key`. Returns the line to beat there, or null. */
  begin(key: string): RunLine | null {
    this.key = KEY + key;
    this.line = null;
    this.mine = false;
    return decode(this.store.get(this.key));
  }

  /** The rider is at (s, l); `down` = the board is marking the snow. Call every frame of the run. */
  record(s: number, l: number, down: boolean): void {
    let line = this.line;
    if (!line) {
      line = this.line = { score: 0, s0: Math.ceil(s / STEP) * STEP, l: [], down: [] };
    } else if (s > this.s) {
      this.marking &&= down && Math.abs(l - this.l) < JUMP;
      for (let at = line.s0 + line.l.length * STEP; at <= s; at += STEP) {
        line.l.push(this.l + ((l - this.l) * (at - this.s)) / (s - this.s));
        line.down.push(this.marking ? 1 : 0);
        this.marking = down;
      }
    } else return; // across or back up the hill: the line goes on once the rider is below it again
    this.s = s;
    this.l = l;
  }

  /** Keep the run so far if it is the best from this start. Safe to call at any time, any number of times. */
  keep(score: number): boolean {
    const line = this.line;
    if (!line || line.l.length < 2 || score <= 0) return false;
    if (!this.mine && score <= (decode(this.store.get(this.key))?.score ?? 0)) return false;
    line.score = score;
    this.store.set(this.key, encode(line));
    this.mine = true;
    return true;
  }
}

/** Laterals as steps from point to point, the snow contact as alternating run lengths (on the snow first). */
export function encode(line: RunLine): string {
  const d: number[] = [], c: number[] = [];
  let was = 0, on = 1, n = 0;
  for (let i = 0; i < line.l.length; i++) {
    const q = Math.round(line.l[i]! / UNIT);
    d.push(q - was);
    was = q;
    if (line.down[i] !== on) { c.push(n); on = 1 - on; n = 0; }
    n++;
  }
  c.push(n);
  return JSON.stringify({ score: line.score, s0: line.s0, d, c });
}

export function decode(raw: string | null): RunLine | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { score: number; s0: number; d: number[]; c: number[] };
    if (!Number.isFinite(o.score) || !Number.isFinite(o.s0) || !o.d.every(Number.isFinite)) return null;
    const l: number[] = [], down: number[] = [];
    let q = 0;
    for (const x of o.d) l.push((q += x) * UNIT);
    o.c.forEach((n, i) => { for (let k = 0; k < n && down.length < l.length; k++) down.push(1 - (i % 2)); });
    return down.length === l.length ? { score: o.score, s0: o.s0, l, down } : null;
  } catch { return null; }
}

/** The line at fall-line position s: out[0] = lateral (a smooth curve through the points), out[1] = 1 on the snow, 0 not. */
export function lineAt(line: RunLine, s: number, out: Float32Array, o = 0): void {
  const f = (s - line.s0) / STEP, i = Math.floor(f), n = line.l.length, t = f - i;
  if (i < 0 || i + 1 >= n) { out[o] = line.l[i < 0 ? 0 : n - 1]!; out[o + 1] = 0; return; }
  const b = line.l[i]!, c = line.l[i + 1]!, a = line.l[i - 1] ?? b, d = line.l[i + 2] ?? c;
  out[o] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  out[o + 1] = line.down[i]! && line.down[i + 1]! ? 1 : 0;
}
