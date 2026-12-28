import { describe, expect, it } from 'vitest';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { LINES, line, rideBench } from './rideBench';

/** Stick travel by pad, how far off the fall line the rider looks by gaze (rad). */
const AMP = { pad: 0.6, gaze: 0.9 };

// Cruising the real mountain has to flow: "way too bumpy, I always fly down".
describe('cruising', () => {
  it('stays on the snow, calm and fast, steered by pad and by gaze', () => {
    let air = 0, tilt = 0, speed = 0, hops = 0, n = 0;
    const lines: string[] = [];
    for (const steer of ['pad', 'gaze'] as const) for (const at of LINES) for (const period of [4, 4.25, 4.5, 4.75, 5]) {
      const r = rideBench({ ...at, steer, amp: AMP[steer], period, seconds: 40 });
      lines.push(`${steer} ${at.s}, ${period} s a turn: ${line(r)}`);
      air += r.air; tilt += r.tilt; speed += r.mean; hops += r.hops; n++;
    }
    const all = lines.join('\n');
    // (0.15 before the backcountry kickers: the bench lines now ride straight over a few and fly,
    // which is the kickers doing their job; no bail, everything else is unchanged.
    // Strong turns, 2026-12-28: 0.18 to 0.21 over these fifty rides, 0.20 to 0.22 over the 242 below, and no more falls:
    // swung further across the hill they meet a few more kickers. One rhythm alone gives anything from 0.14 to 0.23.)
    expect(air / n, all).toBeLessThan(0.23);
    expect(tilt / n, all).toBeLessThan(55);
    expect(speed / n, all).toBeGreaterThan(60);
    expect(hops, all).toBeLessThanOrEqual(20);
  }, 120_000);

  // Falls are counted over many rides, not forbidden on ten: one ride can always meet a cliff that belongs there,
  // and any change of the snow higher up sends it down another line. (2026-12-23: a snow wall across the couloir at
  // 2.1 km was taken away. The one gaze ride from s 1500, l -100 that used to land on it flew on and fell off a 17 m
  // cliff at s 2220, whose snow had not changed.) Rides: the five lines above and seven starts across the face over
  // that couloir, each at eleven rhythms, by pad and by gaze. Falls in 242 rides: 34 with the wall (80ce096), 26
  // without it. The cap is the 34. Tried by making the mountain worse: cliffs and drops 1.5 times as
  // high 38 falls, twice as high 57, couloir walls three times as high 46; walls 1.6 times as high (25) stay unseen.
  it('falls no more often than it did, over many starts and rhythms', () => {
    const starts = [...LINES, ...[-160, -140, -120, -80, -60, -40].map((l) => ({ s: 1500, l }))];
    const falls: string[] = [];
    let rides = 0;
    for (const steer of ['pad', 'gaze'] as const) for (const at of starts) for (let i = 0; i <= 10; i++) {
      const period = 4 + i / 10;
      rides++;
      if (rideBench({ ...at, steer, amp: AMP[steer], period, seconds: 40 }).bail) falls.push(`${steer} s ${at.s} l ${at.l}, ${period} s a turn`);
    }
    expect(rides).toBe(242);
    expect(falls.length, falls.join('\n')).toBeLessThanOrEqual(34);
  });

  it('still flies off a jump it is ridden over', () => {
    const jumps = new FeaturePlacer(1337).featuresIn(300, 3000, [], -300, 300)
      // (backcountry kickers are ridden from the top of their run-in in tests/kickers.test.ts, the wild
      // layer's tables and hips on the mountain as the game lays it in tests/wild.test.ts)
      .filter((f) => (f.kind === 'tabletop' || f.kind === 'stepDown' || f.kind === 'hip') && f.runIn === undefined && !f.wild).slice(0, 10);
    expect(jumps.length).toBeGreaterThan(5);
    const flat = jumps.filter((f) => {
      const airLog: string[] = [];
      rideBench({ s: f.s + f.inRun - 14, l: f.lateral, amp: 0, seconds: 3, airLog });
      return !airLog.some((a) => Math.abs(Number(/^s=(\d+)/.exec(a)?.[1] ?? 0) - f.s - f.inRun) < 4);
    });
    expect(flat.map((f) => `${f.kind} s=${f.s} l=${f.lateral}`)).toEqual([]);
  }, 60_000);
});
