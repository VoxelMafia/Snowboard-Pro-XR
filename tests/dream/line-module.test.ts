import { describe, expect, it } from 'vitest';
import type { LineDef } from '../../src/dream/Line';
import { LinePlan } from '../../src/dream/LinePlan';
import { meetAddress, trackAddress, trialsFrom, trialName } from '../../src/dream/Trials';
import { curve } from '../../src/dream/WayPlan';
import { campaignWorld } from '../../src/campaign/CampaignPlacer';

const LINE: LineDef = {
  id: 'test', name: 'Test', face: 1, parts: [
    { part: 'leg', way: { kind: 'calm', path: [[300, 0], [400, 10]] } },
    { part: 'split', name: 'One', ways: [
      { kind: 'calm', level: 'under', path: [[400, 10], [500, 10], [600, 0]], ease: [[420, 560]], firm: [[420, 560]], cut: [[420, 560]] },
      { kind: 'big', level: 'over', path: [[400, 10], [500, 10], [600, 0]] },
      { kind: 'wild', path: [[400, 10], [500, 50], [600, 0]] },
    ], snow: [{ kind: 'bowl', s: 600, off: 0, long: 80, wide: 60, deep: 3 }, { kind: 'bank', path: [[430, 70], [470, 74]], height: 1.5, wide: 8 }] },
  ],
};

describe('a dream line as data', () => {
  const plan = new LinePlan(LINE), c = plan.centre;

  it('runs through its points and never swings out past them', () => {
    const y = curve([[0, 0], [100, 40], [160, 40], [200, 10]]);
    expect([y[0], y[100], y[160], y[200]]).toEqual([0, 40, 40, 10]);
    expect(Math.max(...y)).toBeLessThanOrEqual(40.001);
    expect(Math.min(...y)).toBeGreaterThanOrEqual(0);
  });

  it('knows which way a rider is on, one over another too', () => {
    expect(plan.wayAt(350, c)!.part).toBe(0);
    expect(plan.wayAt(500, c + 11, 0)!.def.kind).toBe('big');
    expect(plan.wayAt(500, c + 11, 9)!.def.kind).toBe('calm');
    expect(plan.wayAt(500, c + 45, 0)!.def.kind).toBe('wild');
    expect(plan.wayAt(200, c)).toBe(null);
    expect(plan.wayAt(700, c)).toBe(null);
  });

  it('digs its bowls, heaps its banks and evens out what a way asks for, and nothing else', () => {
    const rough = (s: number, l: number): number => 0.5 * (l - c) + 2 * Math.sin(s / 3);
    const over = (s: number, off: number): number => plan.over(s, c + off, rough(s, c + off), rough);
    expect(over(600, 0)).toBeCloseTo(-3, 5);
    expect(over(450, 72)).toBeGreaterThan(1.4);
    expect(over(500, 80)).toBe(0);
    expect(over(380, 10)).toBe(0);
    // (the lane is nearly level across and its bumps are gone)
    const at = (s: number, off: number): number => rough(s, c + off) + over(s, off);
    expect(Math.abs(at(490, 15) - at(490, 5))).toBeLessThan(1.05);
    for (let s = 470; s < 510; s++) expect(Math.abs(at(s + 1, 10) - at(s, 10))).toBeLessThan(0.12);
    expect(plan.firm(490, c + 10)).toBe(1);
    expect(plan.firm(490, c + 40)).toBe(0);
    expect(plan.cut(490, c + 12)).toBe(true);
  });

  it('never rides a track or meets friends on the bent mountain', () => {
    const winds = (q: string | null): boolean | undefined => trialsFrom(new URLSearchParams(q!)).winds;
    expect(winds('?winds=1')).toBe(true);
    for (const to of [trackAddress('?winds=1', 'boardercross'), meetAddress('?winds=1', 'KRTB'), meetAddress('?winds=1', '')]) expect(winds(to)).toBe(false);
    // (the free ride picked on a track's page goes back to it; nobody is sent anywhere twice, nor without ?winds=1)
    expect(winds(trackAddress('?winds=1&track=boardercross', null))).toBe(true);
    for (const [now, id] of [['?winds=1&track=a', 'b'], ['?winds=1', null], ['', 'a'], ['?track=a', null], ['?winds=1&room=KRTB', 'a']] as const) expect(trackAddress(now, id)).toBeNull();
    for (const now of ['', '?winds=1&room=KRTB', '?winds=1&host=1']) expect(meetAddress(now, 'KRTB')).toBeNull();
  });

  it('is there only when the address asks for it', () => {
    expect(trialsFrom(new URLSearchParams(''))).toEqual({ lines: false, halls: true, winds: false });
    expect(trialsFrom(new URLSearchParams('halls=0'))).toEqual({ lines: false, halls: false, winds: false });
    expect(trialsFrom(new URLSearchParams('lines=1'))).toEqual({ lines: true, halls: true, winds: false });
    expect(trialsFrom(new URLSearchParams('halls=1'))).toEqual({ lines: false, halls: true, winds: false });
    expect(trialName(trialsFrom(new URLSearchParams('')))).toBe(''); // (the runs everybody has kept stay theirs)
    expect(trialName(trialsFrom(new URLSearchParams('halls=0')))).toBe('nohalls');
    expect(trialName(trialsFrom(new URLSearchParams('lines=1')))).toBe('lineshalls');
    expect(trialName(trialsFrom(new URLSearchParams('winds=1')))).toBe('winds');
    expect('lineSnow' in campaignWorld(1337, true).features).toBe(false);
    expect('lineSnow' in campaignWorld(1337, true, { lines: true }).features).toBe(true);
    expect('lineSnow' in campaignWorld(1337, false, { lines: true }).features).toBe(false);
  });
});
