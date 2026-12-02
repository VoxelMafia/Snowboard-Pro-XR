import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { SnowRibbon } from '../src/terrain/SnowRibbon';

describe('SnowRibbon', () => {
  it('is a fixed ring buffer: wraps without growing and breaks strips on airtime', () => {
    const r = new SnowRibbon(100);
    const pos = r.mesh.geometry.getAttribute('position');
    const len = pos.array.length;
    const p = new Vector3();
    const side = new Vector3(1, 0, 0);
    for (let i = 0; i < 1000; i++) {
      p.set(0, 0, -i * 0.3);
      r.push(p, side, 1, i / 120);
      if (i === 500) r.break();
    }
    // 999 segments minus one lifted pen = 998 written, wrapped into 100 slots.
    expect(r.cursor).toBe(998 % 100);
    expect(r.mesh.geometry.getAttribute('position').array).toBe(pos.array);
    expect(pos.array.length).toBe(len);
  });
});

describe('FeaturePlacer', () => {
  it('kickers are deterministic, escalate in size, and stay off the centre line', () => {
    const a = new FeaturePlacer(9), b = new FeaturePlacer(9);
    const ks = Array.from({ length: 40 }, (_, k) => a.kickerInSection(k + 1)).filter((k) => k !== null);
    expect(ks.length).toBeGreaterThan(20);
    expect(a.kickerInSection(5)).toEqual(b.kickerInSection(5));
    for (const k of ks) expect(Math.abs(k.lateral)).toBeGreaterThanOrEqual(12);
    const early = ks.slice(0, 5).reduce((s, k) => s + k.height, 0) / 5;
    const late = ks.slice(-5).reduce((s, k) => s + k.height, 0) / 5;
    expect(late).toBeGreaterThan(early * 1.4);
    // Profile: zero before the ramp, full height on the table, zero after the landing.
    const k = ks[0]!;
    expect(FeaturePlacer.kickerHeight(k, -1, 0)).toBe(0);
    expect(FeaturePlacer.kickerHeight(k, k.rampLength + 1, 0)).toBeCloseTo(k.height, 6);
    expect(FeaturePlacer.kickerHeight(k, k.rampLength + k.tableLength + k.landingLength + 1, 0)).toBe(0);
  });
});
