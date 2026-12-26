import type { FlagStore } from '../flow/DreamPolicy';
import type { TrackDef } from './TrackBuilder';
import { points as grouped } from '../score/Competition';

/** A finished run in a track's top list: points, or milliseconds on a track ridden for time. */
export interface Entry { readonly name: string; readonly value: number; readonly me: boolean }
export type Medal = 0 | 1 | 2 | 3;

/**
 * Where results are kept. Everything else asks through this, so a list shared by everybody can take
 * the place of the one on this device without the game noticing.
 */
export interface ScoreBook {
  /** Best first, KEEP at most. */
  top(track: TrackDef): readonly Entry[];
  /** Keep a result. Returns its place, 0 = the best, -1 = not good enough for the list. */
  add(track: TrackDef, entry: Entry): number;
  medal(id: string): Medal;
  /** Was a run on this track ever brought over the line, medal or not? */
  finished(id: string): boolean;
  /** Has the track's highlight ever been landed? */
  landed(id: string): boolean;
  /** Raise what is known of a track (a medal is never lost again). */
  award(id: string, medal: Medal, landed: boolean): void;
  /** Points of all finished runs together (the car pays too: progress/Level.ts). */
  readonly points: number;
  earn(points: number): void;
}

export const KEEP = 10;
const LISTS = 'sbx.track.top.', CAREER = 'sbx.track.career';

/** Is this track ridden for the clock (the lower the better)? */
export const timed = (t: TrackDef): boolean => t.scoring === 'time' || t.scoring === 'race';

/** A result as it is written: "12,400" or "1:02.35". */
export const shown = (d: TrackDef, value: number): string => (timed(d) ? clock(value / 1000, true) : grouped(value));

/** 83.456 -> "1:23.4" (tenths; hundredths with `fine`). */
export function clock(seconds: number, fine = false): string {
  const n = fine ? 100 : 10, x = Math.floor(seconds * n + 1e-6), m = Math.floor(x / (60 * n)), r = x - m * 60 * n;
  const whole = Math.floor(r / n), part = String(r % n).padStart(fine ? 2 : 1, '0');
  return `${m}:${String(whole).padStart(2, '0')}.${part}`;
}

/** Rider level from all points earned: each takes a little longer than the one before. */
export const levelOf = (points: number): number => 1 + Math.floor(Math.sqrt(points / 4000));

const number = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** The score book on this device. */
export class LocalBook implements ScoreBook {
  private readonly lists = new Map<string, Entry[]>();
  private tracks: Record<string, { m: Medal; h: boolean }> = {};
  points = 0;

  constructor(private readonly store: FlagStore) { this.load(); }

  /** Read what is stored (again: a save code was loaded). */
  load(): void {
    this.lists.clear();
    this.tracks = {};
    this.points = 0;
    try {
      const o = JSON.parse(this.store.get(CAREER) ?? '{}') as { points?: unknown; tracks?: Record<string, { m?: unknown; h?: unknown }> };
      this.points = number(o.points);
      for (const [id, t] of Object.entries(o.tracks ?? {})) this.tracks[id] = { m: Math.min(3, number(t.m)) as Medal, h: t.h === true };
    } catch { /* damaged: a new career */ }
  }

  top(track: TrackDef): readonly Entry[] {
    let list = this.lists.get(track.id);
    if (list) return list;
    list = [];
    try {
      const o = JSON.parse(this.store.get(LISTS + track.id) ?? '[]') as { name?: unknown; value?: unknown; me?: unknown }[];
      for (const e of o) if (number(e.value) > 0) list.push({ name: String(e.name ?? 'Rider').slice(0, 16), value: number(e.value), me: e.me === true });
    } catch { list = []; }
    this.lists.set(track.id, list);
    return list;
  }

  add(track: TrackDef, entry: Entry): number {
    const list = this.top(track) as Entry[], low = timed(track);
    if (!(entry.value > 0)) return -1;
    // (behind an equal result: who had it first stays ahead)
    let i = list.findIndex((e) => (low ? entry.value < e.value : entry.value > e.value));
    if (i < 0) i = list.length;
    if (i >= KEEP) return -1;
    list.splice(i, 0, entry);
    list.length = Math.min(list.length, KEEP);
    this.store.set(LISTS + track.id, JSON.stringify(list));
    return i;
  }

  medal(id: string): Medal { return this.tracks[id]?.m ?? 0; }
  finished(id: string): boolean { return this.tracks[id] !== undefined; }
  landed(id: string): boolean { return this.tracks[id]?.h ?? false; }
  award(id: string, medal: Medal, landed: boolean): void {
    this.tracks[id] = { m: Math.max(this.medal(id), medal) as Medal, h: this.landed(id) || landed };
    this.save();
  }
  earn(points: number): void { this.points += number(points); this.save(); }
  private save(): void { this.store.set(CAREER, JSON.stringify({ points: this.points, tracks: this.tracks })); }
}
