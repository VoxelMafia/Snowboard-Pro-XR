import { describe, expect, it } from 'vitest';
import { DAY, dayOf, lineOn, LINES } from '../src/campaign/DayPlan';
import { LineOfDay } from '../src/campaign/LineOfDay';
import { TRACKS, trackIndex } from '../src/campaign/Tracks';

const store = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } }; };
const kind = (day: number): number => TRACKS[trackIndex(lineOn(day))]!.level;
const D0 = dayOf(Date.UTC(2026, 11, 27));

describe('the line of the day', () => {
  it('only names tracks there are', () => { for (const id of LINES) expect(trackIndex(id), id).toBeGreaterThanOrEqual(0); });

  it('is written in stone: a change here changes what the world rides today', () => {
    expect(Array.from({ length: 14 }, (_, i) => lineOn(D0 + i))).toMatchInlineSnapshot(`
      [
        "avalanche-race",
        "the-long-one",
        "spine-wall",
        "gorge-rail",
        "hip-king",
        "boardercross",
        "three-mouths",
        "pillow-drop",
        "ropeway",
        "timber-line",
        "glow-pipe",
        "twin-lips",
        "double-barrel",
        "canyon-race",
      ]
    `);
  });

  it('has every kind once a week, never one twice running, and no line again within a fortnight', () => {
    const last = new Map<string, number>();
    for (let d = Math.ceil(D0 / 7) * 7; d < D0 + 3 * 365; d += 7) expect(new Set(Array.from({ length: 7 }, (_, i) => kind(d + i))).size).toBe(7);
    for (let d = D0; d < D0 + 3 * 365; d++) {
      const id = lineOn(d);
      expect(kind(d)).not.toBe(kind(d + 1));
      expect(d - (last.get(id) ?? -99)).toBeGreaterThan(14);
      last.set(id, d);
    }
    expect(last.size).toBe(LINES.length);
  });

  it('keeps the best of the day, counts a run for the day it began on, and starts anew after midnight', () => {
    let now = D0 * DAY + 20 * 3600_000;
    const s = store(), line = new LineOfDay(s, () => now), t = line.track, low = t.scoring === 'time' || t.scoring === 'race';
    const [bad, good] = low ? [90000, 60000] : [5000, 9000];
    expect(line.today()).toMatchObject({ id: lineOn(D0), left: '4 h 0 min', best: '', runs: 0 });
    expect(line.finished(TRACKS.find((o) => o !== t)!, 5000, 60)).toBe('');
    expect(line.finished(t, bad, 60)).toBe('Line of the day done');
    expect(line.finished(t, good, 60)).toBe('Your best today');
    expect(line.finished(t, bad, 60)).toMatch(/^Your best today: /);
    expect(new LineOfDay(s, () => now).today().runs).toBe(3);
    now = (D0 + 1) * DAY + 30_000;
    expect(line.today()).toMatchObject({ id: lineOn(D0 + 1), best: '', runs: 0 });
    expect(line.finished(t, good, 60)).not.toBe('');
    expect(line.finished(t, good, 10)).toBe('');
    expect(line.finished(line.track, good, 10)).toBe('Line of the day done');
  });

  it('lives with damaged storage', () => {
    const s = store(); s.set('sbx.today', '{"day":"x"');
    expect(new LineOfDay(s, () => D0 * DAY).today().runs).toBe(0);
  });
});
