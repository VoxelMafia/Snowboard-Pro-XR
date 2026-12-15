import { describe, expect, it } from 'vitest';
import { avalancheModes, levelOf, zoneTrigger, RISK_COLOURS } from '../src/avalanche/ZoneRisk';
import type { Line } from '../src/avalanche/LineChoice';

const line = (hazard: number): Line => ({
  name: 'x', lateral: 0,
  profile: { steepestDeg: 38, aspect: 1, convexity: 0.5, trap: 'none', escape: true },
  hazard: { likelihood: hazard, consequence: 0.5, hazard, go: hazard < 0.3, concept: 'danger scale' },
});

describe('avalanche risk in zones', () => {
  it('levels rise with hazard and never exceed the day\'s danger', () => {
    expect(levelOf(0.05, 4)).toBe(0);
    expect(levelOf(0.2, 4)).toBe(1);
    expect(levelOf(0.35, 4)).toBe(2);
    expect(levelOf(0.8, 4)).toBe(3);
    expect(levelOf(0.8, 2)).toBe(1);
    expect(RISK_COLOURS).toHaveLength(4);
  });

  it('the trigger roll is deterministic per seed, day and zone', () => {
    const a = zoneTrigger(line(0.6), 3, 1337, 2, 5, 0, 1300, () => 0.9);
    const b = zoneTrigger(line(0.6), 3, 1337, 2, 5, 0, 1300, () => 0.9);
    expect(a).toBe(b);
  });

  it('red zones slide far more often than green ones', () => {
    let red = 0, green = 0;
    for (let k = 0; k < 400; k++) {
      if (zoneTrigger(line(0.6), 3, 7, 0, k, 0, k * 260, () => 0.5) < Infinity) red++;
      if (zoneTrigger(line(0.6), 0, 7, 0, k, 0, k * 260, () => 0.5) < Infinity) green++;
    }
    expect(red).toBeGreaterThan(green * 5);
    expect(green).toBeLessThan(20);
  });

  it('a release is set a little way into the zone', () => {
    for (let k = 0; k < 200; k++) {
      const at = zoneTrigger(line(1), 3, 9, 0, k, 1, 100, () => 1);
      if (at < Infinity) { expect(at).toBeGreaterThanOrEqual(112); expect(at).toBeLessThanOrEqual(172); }
    }
  });

  it('default freeride play has no briefing, no partner and no rescue', () => {
    expect(avalancheModes(new URLSearchParams(''))).toEqual({ briefing: false, rescue: false, partner: false });
    expect(avalancheModes(new URLSearchParams('brief=1')).briefing).toBe(true);
    expect(avalancheModes(new URLSearchParams('rescue=1'))).toEqual({ briefing: false, rescue: true, partner: true });
  });
});
