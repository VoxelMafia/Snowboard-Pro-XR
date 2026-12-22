import { describe, expect, it } from 'vitest';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { LINES, line, rideBench } from './rideBench';

// Cruising the real mountain has to flow: "way too bumpy, I always fly down".
describe('cruising', () => {
  it('stays on the snow, calm and fast, steered by pad and by gaze', () => {
    let air = 0, tilt = 0, speed = 0, hops = 0, n = 0;
    const lines: string[] = [];
    for (const steer of ['pad', 'gaze'] as const) for (const at of LINES) {
      const r = rideBench({ ...at, steer, amp: steer === 'pad' ? 0.6 : 0.9, period: 4.5, seconds: 40 });
      lines.push(`${steer} ${at.s}: ${line(r)}`);
      expect(r.bail, lines.at(-1)).toBe('');
      air += r.air; tilt += r.tilt; speed += r.mean; hops += r.hops; n++;
    }
    const all = lines.join('\n');
    // (0.15 before the backcountry kickers: the bench lines now ride straight over a few and fly,
    // which is the kickers doing their job; no bail, everything else is unchanged)
    // (and 0.2 before the open flow lines, whose poppers stand on about every line down the face)
    expect(air / n, all).toBeLessThan(0.22);
    expect(tilt / n, all).toBeLessThan(55);
    expect(speed / n, all).toBeGreaterThan(60);
    expect(hops, all).toBeLessThanOrEqual(4);
  }, 120_000);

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
