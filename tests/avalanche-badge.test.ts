import { describe, expect, it } from 'vitest';
import { BADGE_HOLD, BADGE_IN, BADGE_OUT, BADGE_TIME, BadgeTrigger, badgePose, type BadgePose } from '../src/avalanche/ZoneBadge';

const pose = (): BadgePose => ({ phase: 'idle', x: 0, y: 0, scale: 1, opacity: 0 });

describe('zone risk badge', () => {
  it('timeline: fast in (~0.15 s), slow-mo hold (~1.35 s), fast out (~0.15 s), then idle', () => {
    expect(BADGE_IN).toBeCloseTo(0.15);
    expect(BADGE_OUT).toBeCloseTo(0.15);
    expect(BADGE_HOLD).toBeGreaterThanOrEqual(1.2);
    expect(BADGE_HOLD).toBeLessThanOrEqual(1.5);
    const p = pose();
    expect(badgePose(0.05, p).phase).toBe('in');
    expect(badgePose(0.8, p).phase).toBe('hold');
    expect(p.opacity).toBe(1);
    expect(badgePose(BADGE_TIME - 0.05, p).phase).toBe('out');
    expect(badgePose(BADGE_TIME + 0.01, p).phase).toBe('idle');
    expect(p.opacity).toBe(0);
  });

  it('flies in with an overshoot and drifts slowly in the hold', () => {
    const p = pose();
    let peak = 0;
    for (let t = 0; t < BADGE_IN; t += 0.005) peak = Math.max(peak, badgePose(t, p).scale);
    expect(peak).toBeGreaterThan(1);
    const a = badgePose(BADGE_IN + 0.01, pose()), b = badgePose(BADGE_IN + BADGE_HOLD - 0.01, pose());
    expect(Math.abs(b.y - a.y)).toBeLessThan(0.15);
    expect(b.scale - a.scale).toBeLessThan(0.1);
  });

  it('shows on a change of level, not on a repeat', () => {
    const t = new BadgeTrigger();
    t.update(0.016, 1, true);
    expect(t.active).toBe(true);
    for (let i = 0; i < 200; i++) t.update(0.016, 1, true);
    expect(t.active).toBe(false);
    t.update(0.016, 1, true);
    expect(t.active).toBe(false);
    t.update(0.016, 3, true);
    expect(t.active).toBe(true);
    expect(t.level).toBe(3);
  });

  it('waits for the landing while airborne', () => {
    const t = new BadgeTrigger();
    for (let i = 0; i < 30; i++) t.update(0.016, 2, false);
    expect(t.active).toBe(false);
    t.update(0.016, 2, true);
    expect(t.active).toBe(true);
  });

  it('nothing to draw when idle or before a zone is rated', () => {
    const t = new BadgeTrigger();
    for (let i = 0; i < 30; i++) t.update(0.016, null, true);
    expect(t.active).toBe(false);
  });
});
