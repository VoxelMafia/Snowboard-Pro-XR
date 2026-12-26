import type { FlagStore } from '../flow/DreamPolicy';
import { carPoints, levelOf } from './Level';

/**
 * The reward ladder (Darius, 2026-12-07): the car waits after 2 km first, then 4, 8, 12, 16, 21
 * (a half marathon) and 42 (a marathon). Every run has a car stop near each mark; pulling in to
 * it saves the run. The first save at a mark pays most of all (Level.ts: carPoints).
 */
export const MARKS_KM: readonly number[] = [2, 4, 8, 12, 16, 21, 42];

export interface HeliPeak {
  id: string;
  name: string;
  /** Fall-line position of the drop, metres. Deeper on the mountain = steeper and wilder. */
  s: number;
  /** Lateral of the drop: far across the range. */
  l: number;
  /** Which one in the row it is (0 = the home summit, always open): it opens one rider level above that. */
  level: number;
  /** One line about the terrain below, shown on the pick card. */
  blurb: string;
}

/**
 * Peaks the helicopter can drop on. The home summit is where every sitting starts. Each rider
 * level unlocks the next peak: further across the range and further down the endless mountain,
 * where the faces are bigger. Drops sit 500 m between two pass roads, so the car marks still fall
 * on roads (the first car stop is then at least 2 km away).
 * `faces`: on the mountain with every face. It is narrow at its top: Granite Tooth, 1.4 km beside a start that has
 * 440 m to its ridge there, would lie on another side. It stands a kilometre lower, where the face is wide enough.
 */
export function heliPeaks(spawnS: number, spawnL: number, faces = false): HeliPeak[] {
  return [
    { id: 'home', name: 'Home Summit', s: spawnS, l: spawnL, level: 0, blurb: 'Where it all starts. Open faces, first pillows.' },
    { id: 'tooth', name: 'Granite Tooth', s: spawnS + (faces ? 1500 : 500), l: spawnL - (faces ? 1050 : 1400), level: 1, blurb: 'Ice bands and a long open face.' },
    { id: 'spines', name: 'Spine Wall', s: spawnS + 1500, l: spawnL + 1200, level: 2, blurb: 'Fluted spines, sluff runnels, steep.' },
    { id: 'pillows', name: 'Pillow Kingdom', s: spawnS + 2500, l: spawnL - 2600, level: 3, blurb: 'Stacked pillows and tree drops.' },
    { id: 'couloir', name: 'Couloir Crown', s: spawnS + 4500, l: spawnL + 2400, level: 4, blurb: 'Tight couloirs into a wide bowl.' },
    { id: 'cornice', name: 'Cornice Ridge', s: spawnS + 6500, l: spawnL - 3800, level: 5, blurb: 'Cornice drops and wind lips.' },
    { id: 'alaska', name: 'Alaska Face', s: spawnS + 9500, l: spawnL + 3600, level: 6, blurb: 'The big one. Spines, cliffs, exposure.' },
    { id: 'lastlight', name: 'Last Light', s: spawnS + 14500, l: spawnL - 5000, level: 7, blurb: 'The far end of the range, deepest snow.' },
  ];
}

export interface ProgressData {
  /** How many marks have been saved at least once (0..7). */
  level: number;
  /** Runs saved at the car. */
  saves: number;
  /** Furthest saved run, metres. */
  bestSaved: number;
  /** Metres banked by saved runs, all time. */
  banked: number;
  /** Peak picked for the next run. */
  peak: string;
}

const KEY = 'sbx.progress.v1';

export interface SaveResult {
  /** Mark (km) of the stop that was reached. */
  markKm: number;
  /** Distance ridden this run, metres. */
  distance: number;
  /** True if no run was ever saved at this mark or a later one before. */
  levelUp: boolean;
  /** Marks reached after the save. */
  level: number;
  /** The rider's level before and after it, and the points it brought. */
  from: number;
  rank: number;
  earned: number;
  /** Peaks unlocked by this save (empty if none). */
  unlocked: HeliPeak[];
  /** True the first time the helicopter becomes available. */
  heliUnlocked: boolean;
}

/** The player's progress on this device: marks reached, saves, the rider's level and the peak picked for the next drop. */
export class Progress {
  data: ProgressData;
  /** What the tracks have paid (ScoreBook). */
  trackPoints: () => number = () => 0;

  constructor(private readonly store: FlagStore, readonly peaks: readonly HeliPeak[]) {
    this.data = Progress.parse(store.get(KEY));
  }

  /** Read what is stored again (a save code was loaded). */
  load(): void { this.data = Progress.parse(this.store.get(KEY)); }

  /** Progress from another device joins this one's: of each the better, nothing is counted twice. */
  join(o: Omit<ProgressData, 'peak'>): void {
    const d = this.data;
    for (const k of ['level', 'saves', 'bestSaved', 'banked'] as const) d[k] = Math.max(d[k], o[k]);
    d.level = Math.min(d.level, MARKS_KM.length);
    this.persist();
  }

  private static parse(raw: string | null): ProgressData {
    const d: ProgressData = { level: 0, saves: 0, bestSaved: 0, banked: 0, peak: 'home' };
    if (!raw) return d;
    try {
      const o = JSON.parse(raw) as Partial<ProgressData>;
      const num = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
      d.level = Math.round(num(o.level, 0, MARKS_KM.length));
      d.saves = Math.round(num(o.saves, 0, 1e9));
      d.bestSaved = num(o.bestSaved, 0, 1e7);
      d.banked = num(o.banked, 0, 1e12);
      if (typeof o.peak === 'string') d.peak = o.peak;
    } catch { /* unreadable: start fresh */ }
    return d;
  }

  private persist(): void {
    this.store.set(KEY, JSON.stringify(this.data));
  }

  get level(): number { return this.data.level; }
  /** Every point the rider has, from the tracks and from the car. */
  get points(): number { return this.trackPoints() + carPoints(this.data); }
  /** The rider's level. */
  get rank(): number { return levelOf(this.points); }
  /** The helicopter flies as soon as there is a peak to fly to: from the first saved run on at the latest. */
  get heliOpen(): boolean { return this.rank > 1; }

  unlocked(p: HeliPeak): boolean {
    return p.level < this.rank;
  }

  /** The peak the next run starts on (falls back to home if it is locked or unknown). */
  get peak(): HeliPeak {
    const p = this.peaks.find((q) => q.id === this.data.peak);
    return p && this.unlocked(p) ? p : this.peaks[0]!;
  }

  pickPeak(id: string): void {
    const p = this.peaks.find((q) => q.id === id);
    if (!p || !this.unlocked(p)) return;
    this.data.peak = id;
    this.persist();
  }

  /** Bank a run saved at the car stop of mark `markIndex` (index into MARKS_KM). */
  save(markIndex: number, distance: number): SaveResult {
    const d = this.data;
    const from = this.rank, had = this.points;
    const levelUp = markIndex + 1 > d.level;
    if (levelUp) d.level = markIndex + 1;
    d.saves++;
    d.banked += distance;
    d.bestSaved = Math.max(d.bestSaved, distance);
    this.persist();
    const rank = this.rank, unlocked = this.peaks.filter((p) => p.level >= from && p.level < rank);
    return { markKm: MARKS_KM[markIndex]!, distance, levelUp, level: d.level, from, rank, earned: this.points - had, unlocked, heliUnlocked: from === 1 && rank > 1 };
  }
}
