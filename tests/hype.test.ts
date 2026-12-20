import { describe, expect, it } from 'vitest';
import { HYPE, Hype } from '../src/score/Hype';

describe('hype meter', () => {
  it('fills more for big, clean tricks than for small sketchy ones', () => {
    const big = new Hype(), small = new Hype();
    big.trick(2400, 'STOMP · SWEET SPOT');
    small.trick(200, 'SKETCHY');
    expect(big.value).toBeGreaterThan(small.value * 3);
    expect(big.value).toBeLessThanOrEqual(1);
  });

  it('catches fire at the top and keeps burning until it has cooled well down', () => {
    const h = new Hype();
    for (let i = 0; i < 4; i++) h.trick(3000, 'STOMP');
    expect(h.fire).toBe(true);
    expect(h.level).toBe(3);
    h.value = (HYPE.FIRE_ON + HYPE.FIRE_OFF) / 2;
    h.update(0.01, 0, false);
    expect(h.fire).toBe(true); // between the two marks it stays lit
    for (let t = 0; t < 30; t += 0.1) h.update(0.1, 0, false);
    expect(h.fire).toBe(false);
    expect(h.value).toBe(0);
  });

  it('cools when cruising slowly and stays warm when fast or flying', () => {
    const slow = new Hype(), fast = new Hype();
    slow.value = fast.value = 0.5;
    for (let t = 0; t < 2; t += 0.1) { slow.update(0.1, 8, false); fast.update(0.1, 30, true); }
    expect(slow.value).toBeLessThan(0.5);
    expect(fast.value).toBeGreaterThan(0.5);
  });

  it('a crash knocks most of it out and puts the fire out', () => {
    const h = new Hype();
    for (let i = 0; i < 4; i++) h.trick(3000, 'STOMP');
    h.crash();
    expect(h.value).toBeCloseTo(HYPE.crash, 5);
    expect(h.fire).toBe(false);
  });
});
