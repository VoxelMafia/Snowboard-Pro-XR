import { describe, expect, it } from 'vitest';
import { ZoneRisk, avalancheModes, levelFromScore, rateZone, smoothLevel, zoneScore, zoneTrigger, RISK_COLOURS } from '../src/avalanche/ZoneRisk';
import { makeSnowpack } from '../src/avalanche/Snowpack';
import type { SlopeWorld } from '../src/avalanche/SlopeHazard';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { freeZoneOf } from '../src/terrain/FreerideDesigner';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import type { Line } from '../src/avalanche/LineChoice';

const line = (hazard: number): Line => ({
  name: 'x', lateral: 0,
  profile: { steepestDeg: 38, aspect: 1, convexity: 0.5, trap: 'none', escape: true },
  hazard: { likelihood: hazard, consequence: 0.5, hazard, go: hazard < 0.3, concept: 'danger scale' },
});

describe('avalanche risk in zones', () => {
  it('the day sets the base, the terrain moves it', () => {
    // Same terrain share of the day's base: a higher danger day rates higher.
    expect(zoneScore(0.18 * 0.5, 1)).toBeLessThan(zoneScore(0.62 * 0.5, 3));
    // Same day: steeper, loaded terrain rates higher.
    expect(zoneScore(0.36 * 0.9, 2)).toBeGreaterThan(zoneScore(0.36 * 0.2, 2));
    expect(levelFromScore(-1)).toBe(0);
    expect(levelFromScore(9)).toBe(3);
    expect(smoothLevel(0, 3, 0)).toBe(2);
    expect(RISK_COLOURS).toHaveLength(4);
  });

  it('over the first 10 km: all four levels, moderate and considerable most common, high rare on low days, no wild flips', () => {
    const count = [0, 0, 0, 0];
    let lowDays = 0, lowDayHigh = 0, flips = 0, pairs = 0;
    for (const seed of [1337, 4242, 7]) {
      const spline = new SlopeSpline({ seed }), fp = new FeaturePlacer(seed);
      const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate, surfaceAt: (s, l) => fp.surfaceAt(s, l) });
      const world: SlopeWorld = { toWorldXZ: (s, l, o) => spline.toWorldXZ(s, l, o), ground: terrain, zoneAt: (s, l) => freeZoneOf(fp, Math.floor(s / fp.sectionLength), fp.bandOf(l)) };
      for (const day of [0, 3, 6]) {
        const sp = makeSnowpack(seed, day);
        for (const b of [-1, 0, 1]) {
          const raw = Array.from({ length: 40 }, (_, k) => rateZone(world, sp, k, b));
          let was = -1;
          for (let k = 1; k < 39; k++) {
            const lv = smoothLevel(raw[k - 1]!, raw[k]!, raw[k + 1]!);
            count[lv]!++;
            if (sp.danger === 1) { lowDays++; if (lv === 3) lowDayHigh++; }
            if (was >= 0) { pairs++; if (Math.abs(lv - was) >= 2) flips++; }
            was = lv;
          }
        }
      }
    }
    const n = count.reduce((a, c) => a + c, 0);
    console.log('zone spread low/moderate/considerable/high', count.map((c) => `${Math.round((100 * c) / n)}%`).join(' '), `flips ${flips}/${pairs}`, `high on danger-1 days ${lowDayHigh}/${lowDays}`);
    for (const c of count) expect(c).toBeGreaterThan(0);
    expect(count[1]! + count[2]!).toBeGreaterThan(n * 0.5);
    expect(lowDayHigh).toBeLessThanOrEqual(lowDays * 0.05);
    expect(flips).toBeLessThanOrEqual(pairs * 0.1);
  }, 300000);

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

  it('no flags in play: no mesh, nothing to draw; ?flags=1 builds them', () => {
    const world = { toWorldXZ: (_s: number, _l: number, o: Float64Array) => o, ground: null as never, zoneAt: () => null };
    expect(new ZoneRisk(world, () => true).mesh).toBeNull();
    expect(new ZoneRisk(world, () => true, true).mesh).not.toBeNull();
  });
});
