import type { FlagStore } from '../flow/DreamPolicy';
import { DAY, dayOf, lineOn } from './DayPlan';
import { shown, timed } from './ScoreBook';
import type { Today, TodaySource } from '../menu/TrackMenu';
import type { TrackDef } from './TrackBuilder';
import { LEVELS, trackIndex, TRACKS } from './Tracks';

const KEPT = 'sbx.today';

/** The line of the day as this device sees it: which one, how long still, and the best run on it today (DayPlan says what is ridden when). */
export class LineOfDay implements TodaySource {
  /** Today's finished runs on this device. */
  private kept = { day: -1, value: 0, runs: 0 };

  /** How far this device's clock is behind the world's list, ms (known once that has answered). */
  private behind = 0;

  constructor(private readonly store: FlagStore, private readonly clock: () => number = Date.now) {
    try {
      const o = JSON.parse(store.get(KEPT) ?? '{}') as Partial<typeof this.kept>;
      if ([o.day, o.value, o.runs].every((v) => Number.isInteger(v) && v! > 0)) this.kept = { day: o.day!, value: o.value!, runs: o.runs! };
    } catch { /* damaged: a new day */ }
  }

  /** What time it really is. A device's clock a little off is left alone, one that is far off would ride the wrong line. */
  setClock(now: number): void { const off = now - this.clock(); this.behind = Math.abs(off) > 120_000 ? off : 0; }
  private now(): number { return this.clock() + this.behind; }
  /** The day a run counts for that was finished just now after so many seconds: the one it was begun on. */
  dayOf(seconds: number): number { return dayOf(this.now() - seconds * 1000); }
  get day(): number { return dayOf(this.now()); }
  get track(): TrackDef { return TRACKS[trackIndex(lineOn(this.day))]!; }

  today(): Today {
    const { track: t, kept, day } = this, mine = kept.day === day, min = Math.ceil(((day + 1) * DAY - this.now()) / 60000);
    return {
      id: t.id, name: t.name, kind: LEVELS[t.level - 1]!, highlight: t.highlight, left: min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`,
      best: mine ? shown(t, kept.value) : '', runs: mine ? kept.runs : 0,
    };
  }

  /** The address that opens today's line, whatever day it is opened on. */
  address(url: string): string {
    const u = new URL(url);
    u.search = '?today';
    return u.toString();
  }

  /**
   * A track was finished, however it was picked. It counts for the day it was begun on (`seconds` ago). Returns what
   * the result card says about it, '' when it was not the line of the day.
   */
  finished(track: TrackDef, value: number, seconds: number): string {
    const day = this.dayOf(seconds);
    if (track.id !== lineOn(day) || day < this.kept.day || !(value > 0)) return '';
    const was = this.kept.day === day ? this.kept : null, better = !was || (timed(track) ? value < was.value : value > was.value);
    this.kept = { day, value: better ? value : was!.value, runs: (was?.runs ?? 0) + 1 };
    this.store.set(KEPT, JSON.stringify(this.kept));
    return !was ? 'Line of the day done' : better ? 'Your best today' : `Your best today: ${shown(track, was.value)}`;
  }
}
