import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BADGE_HOLD, BADGE_IN, BADGE_MAX_LAG, BADGE_OUT, BADGE_TIME, BadgeTrigger, badgePose, trailEye, type BadgePose } from '../src/avalanche/ZoneBadge';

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

  it('trails a fast turn of the eye, but never so far that it slides out of view', () => {
    const q = new THREE.Quaternion(), eye = new THREE.Quaternion(), e = new THREE.Euler();
    let worst = 0;
    // A hard carve: the eye pitches and swings 120 degrees a second for half a second, 72 frames a second.
    for (let i = 1; i <= 36; i++) {
      eye.setFromEuler(e.set(-i * (2 / 72) * 0.5, i * (2 / 72), 0));
      trailEye(q, eye, 1 / 72);
      worst = Math.max(worst, q.angleTo(eye));
    }
    expect(worst).toBeLessThanOrEqual(BADGE_MAX_LAG + 1e-6);
    // A slow look keeps its lag: it is still a little behind, not glued to the view.
    const q2 = new THREE.Quaternion(), eye2 = new THREE.Quaternion().setFromEuler(e.set(0, 0.05, 0));
    trailEye(q2, eye2, 1 / 72);
    expect(q2.angleTo(eye2)).toBeGreaterThan(0.02);
  });
});

