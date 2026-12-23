import type { Medal } from './ScoreBook';
import { timed } from './ScoreBook';
import type { Track, TrackDef } from './TrackBuilder';

/** What one physics step tells the run. */
export interface RunSample { s: number; l: number; holding: boolean; grounded: boolean; onRail: boolean; crashed: boolean; score: number }

/** Metres past the floor's edge that still count as on the track, and how long a rider may be further out, seconds. */
const WIDE = 60, OUT = 3;
/** A highlight counts as landed after this long in the air or on the rail in it, seconds, and no fall. */
const SHOWN = 0.8;
/** On the snow at the bottom of a gap for this long, seconds: nobody gets out of there by themselves. */
const STUCK = 1.5;
/** Part of the gold score a landed highlight adds. */
const BONUS = 0.1;

export type RunPhase = 'wait' | 'ride' | 'done' | 'void';

/** One ride down a track: the clock, the highlight, the finish line. Pure: no scene, no storage. */
export class TrackRun {
  phase: RunPhase = 'wait';
  /** Seconds since the drop, and the points with the highlight's bonus. */
  time = 0;
  points = 0;
  falls = 0;
  landed = false;
  /** Set for one step: what just happened. */
  news: 'start' | 'landed' | 'finish' | 'lost' | 'stuck' | null = null;
  private inside = false;
  private shown = 0;
  private fell = false;
  private was = false;
  private out = 0;
  private low = 0;
  private lastS = 0;

  constructor(readonly track: Track) {}

  begin(): void {
    this.phase = 'wait';
    this.time = this.points = this.falls = this.shown = this.out = this.low = 0;
    this.landed = this.inside = this.fell = this.was = false;
    this.news = null;
    this.lastS = this.track.start;
  }

  /** The rider was put somewhere else (to a friend): this ride no longer counts. */
  spoil(): void { if (this.phase !== 'done') this.phase = 'void'; }

  /** Middle of the track at s, metres across the mountain. */
  middle(s: number): number {
    const t = this.track;
    return t.centre + t.mid[Math.max(0, Math.min(t.count - 1, Math.round(s - t.from)))]!;
  }

  step(dt: number, p: RunSample): void {
    this.news = null;
    const t = this.track;
    if (this.phase === 'wait') {
      if (p.holding) return;
      this.phase = 'ride';
      this.news = 'start';
    }
    if (this.phase !== 'ride') return;
    if (p.crashed && !this.was) this.falls++;
    this.was = p.crashed;
    const h = t.zones.find(isHighlight);
    if (h) {
      const inside = p.s >= h.s0 && p.s <= h.s1;
      if (inside && !this.inside) { this.shown = 0; this.fell = false; }
      if (inside) { if (p.crashed) this.fell = true; else if (!p.grounded || p.onRail) this.shown += dt; }
      // (done with it once the rider is back on the snow below it)
      if (this.inside && !inside && !p.grounded && !p.crashed && p.s > h.s1) this.shown += dt;
      else {
        if (this.inside && !inside && p.s > h.s1 && !this.fell && !p.crashed && this.shown >= SHOWN && !this.landed) { this.landed = true; this.news = 'landed'; }
        this.inside = inside;
      }
    }
    this.points = p.score + (this.landed ? bonus(t.def) : 0);
    if (p.s >= t.finish) {
      // Over the line between two steps: the clock stops where it was crossed.
      const f = p.s > this.lastS ? Math.max(0, Math.min(1, (t.finish - this.lastS) / (p.s - this.lastS))) : 1;
      this.time += dt * f;
      this.phase = 'done';
      this.news = 'finish';
      return;
    }
    this.time += dt;
    this.lastS = p.s;
    const half = t.half[Math.max(0, Math.min(t.count - 1, Math.round(p.s - t.from)))]!;
    this.out = Math.abs(p.l - this.middle(p.s)) > half + WIDE ? this.out + dt : 0;
    let gap = false;
    for (const z of t.zones) if (z.kind === 'gap' && p.s > z.s0 && p.s < z.s1) gap = true;
    this.low = gap && p.grounded && !p.onRail && !p.crashed ? this.low + dt : 0;
    if (this.low > STUCK) { this.low = 0; this.fell = true; this.news = 'stuck'; }
    if (this.out > OUT) { this.phase = 'void'; this.news = 'lost'; }
  }
}

const isHighlight = (z: { kind: string }): boolean => z.kind === 'highlight';
const bonus = (d: TrackDef): number => Math.round(((d.points?.[2] ?? 10000) * BONUS) / 100) * 100;

export function medalFor(d: TrackDef, time: number, points: number): Medal {
  for (let m = 3; m > 0; m--) {
    const p = d.points?.[m - 1], t = d.times?.[m - 1];
    if ((d.scoring === 'points' || t === undefined || time <= t) && (timed(d) || p === undefined || points >= p)) return m as Medal;
  }
  return 0;
}

/** 83.456 -> "1:23.4" (tenths; hundredths with `fine`). */
export function clock(seconds: number, fine = false): string {
  const n = fine ? 100 : 10, x = Math.floor(seconds * n + 1e-6), m = Math.floor(x / (60 * n)), r = x - m * 60 * n;
  const whole = Math.floor(r / n), part = String(r % n).padStart(fine ? 2 : 1, '0');
  return `${m}:${String(whole).padStart(2, '0')}.${part}`;
}
