import { describe, expect, it } from 'vitest';
import { inTheWay } from '../src/render/FriendRiders';

const at = (x: number, y: number, z: number): { x: number; y: number; z: number } => ({ x, y, z });

describe('a friend near the lens', () => {
  const rider = at(0, 0, 0), chase = at(0, 1.8, 4.5);

  it('is there beside you and beside the lens, however long they stand', () => {
    for (const x of [-3, -2.4, 2.4, 3]) expect(inTheWay(at(x, 0, 0), chase, rider, false)).toBe(false);
    expect(inTheWay(at(1.6, 0, 3.5), chase, rider, false)).toBe(false);
    expect(inTheWay(at(0, 0, -3), chase, rider, false)).toBe(false); // (ahead of you)
  });

  it('is left out where the lens would go through them, or they hide you', () => {
    expect(inTheWay(at(0.4, 0, 4.4), chase, rider, false)).toBe(true);
    expect(inTheWay(at(0.2, 0, 2), chase, rider, false)).toBe(true);
  });

  it('does not flicker at the edge of it', () => {
    const edge = at(1.05, 0, 4.5);
    expect([inTheWay(edge, chase, rider, false), inTheWay(edge, chase, rider, true)]).toEqual([false, true]);
  });

  it('is there through your own eyes too, but for one you run into', () => {
    const eyes = at(0, 1.6, 0);
    expect(inTheWay(at(1.2, 0, 0), eyes, rider, false)).toBe(false);
    expect(inTheWay(at(0.5, 0, 0), eyes, rider, false)).toBe(true);
  });
});
