import { describe, expect, it } from 'vitest';
import { lineAt } from '../src/heli/HeliBoard';
import { AHEAD, HeliStop, REACH } from '../src/heli/HeliStop';
import { LOT_SPACING, ROAD_SPACING, type Lot } from '../src/progress/Roads';

/** Straight roads every kilometre with a pull-out every 190 m. */
const roads = {
  origin: 0,
  roadS: (n: number) => n * ROAD_SPACING,
  lotNear: (n: number, l: number): Lot => { const index = Math.round(l / LOT_SPACING) + 0; return { road: n, index, l: index * LOT_SPACING, roadS: n * ROAD_SPACING, carS: n * ROAD_SPACING + 12 }; },
};
const at = (s: number, l = 0, speed = 15, grounded = true, crashed = false) => ({ s, l, speed, grounded, crashed });

describe('the helicopter waiting on the mountain', () => {
  it('waits well ahead, never on the road the car is on', () => {
    const h = new HeliStop(roads);
    h.update(0.1, at(0), null);
    expect(h.lot!.road).toBe(1);
    h.begin();
    h.update(0.1, at(0), 1);
    expect(h.lot!.road).toBe(2);
    h.begin();
    h.update(0.1, at(500), null);
    expect(HeliStop.padS(h.lot!) - 500).toBeGreaterThan(AHEAD);
  });

  it('opens only for a rider who stops beside it, once', () => {
    const h = new HeliStop(roads);
    h.update(0.1, at(0), null);
    const s = HeliStop.padS(h.lot!);
    expect(h.update(2, at(s - 5, 3, 12), null)).toBe(false); // rides past close by
    expect(h.update(2, at(s - REACH - 5, 0, 0), null)).toBe(false); // stops too far off
    expect(h.update(2, at(s - 5, 3, 0, false), null)).toBe(false); // in the air
    expect(h.update(2, at(s - 5, 3, 0, true, true), null)).toBe(false); // lies there after a fall
    expect(h.update(0.4, at(s - 5, 3, 1), null)).toBe(false);
    expect(h.update(0.4, at(s - 5, 3, 1), null)).toBe(true);
    h.next();
    expect(h.update(1, at(s - 5, 3, 0), null)).toBe(false);
    expect(h.lot!.road).toBeGreaterThan(2);
  });

  it('ridden past, it waits two roads on', () => {
    const h = new HeliStop(roads);
    h.update(0.1, at(0), null);
    const first = h.lot!.road;
    h.update(0.1, at(HeliStop.padS(h.lot!) + 61), null);
    h.update(0.1, at(HeliStop.padS(roads.lotNear(first, 0)) + 62), null);
    expect(h.lot!.road).toBe(first + 2);
  });

  it('moves over while the rider is far, stays put once they are near', () => {
    const h = new HeliStop(roads);
    h.update(0.1, at(0), null);
    h.update(0.1, at(200, 400), null);
    expect(h.lot!.l).toBe(380);
    h.update(0.1, at(700, 0), null);
    expect(h.lot!.l).toBe(380);
  });

  it('friends on the same line find it in the same place', () => {
    const a = new HeliStop(roads), b = new HeliStop(roads);
    a.update(0.1, at(0, -6), null);
    b.update(0.1, at(40, 9), null);
    expect(a.lot).toEqual(b.lot);
  });
});

describe('landing only where it is flat', () => {
  const settle = (h: HeliStop, s = 0): void => { for (let i = 0; i < 6; i++) h.update(0.25, at(s), null); };

  it('takes the nearest flat pull-out, once the snow there is known', () => {
    let known = false;
    const h = new HeliStop(roads, undefined, (_s, l) => (!known ? NaN : l === LOT_SPACING ? 1 : l === -LOT_SPACING ? 0.2 : 6));
    settle(h);
    expect(h.lot!.l).toBe(0); // on its way to the nearest meanwhile
    known = true;
    settle(h);
    expect(h.lot!.l).toBe(LOT_SPACING);
  });

  it('takes a less steep one further off, and another road when all are steep', () => {
    const h = new HeliStop(roads, undefined, (s, l) => (s < 1500 ? 5 : s < 2500 ? 3 : l === -2 * LOT_SPACING ? 1.1 : 2.4));
    settle(h);
    expect(h.lot!.road).toBe(3);
    expect(h.lot!.l).toBe(-2 * LOT_SPACING);
  });
});

describe('on a mountain with several faces', () => {
  it('never waits on a ridge: the nearest pull-out out on the face', () => {
    const h = new HeliStop(roads, (_s, l) => l < 300);
    h.update(0.1, at(0, 600), null);
    expect(h.lot!.l).toBeLessThan(300);
    expect(h.lot!.l).toBeGreaterThan(0);
    // The rider's line leads on toward the ridge: it stays on the face.
    h.update(0.1, at(10, 900), null);
    expect(h.lot!.l).toBeLessThan(300);
  });

  it('waits nowhere while the face is too narrow, and further down once it is wide', () => {
    const h = new HeliStop(roads, (s) => s > 3000);
    expect(h.update(0.1, at(0), null)).toBe(false);
    expect(h.lot).toBeNull();
    h.update(0.1, at(2400), null);
    expect(h.lot!.road).toBe(4);
  });

  it('goes over the ridge with the rider, onto the other face', () => {
    const h = new HeliStop(roads);
    h.update(0.1, at(700, 5000 - 200), null);
    h.update(0.1, at(710, 40000 - 5200), null);
    expect(Math.abs(h.lot!.l - 34800)).toBeLessThan(LOT_SPACING);
    expect(HeliStop.padS(h.lot!) - 710).toBeGreaterThan(AHEAD);
  });
});

describe('the board in the headset', () => {
  it('finds the line looked at, in one column or two', () => {
    // 4 lines: head 118, rows of 84, foot 64
    const v = (row: number) => (118 + 84 * (row + 0.5)) / (118 + 4 * 84 + 64);
    expect([0, 1, 2, 3].map((r) => lineAt(0.5, v(r), 4))).toEqual([0, 1, 2, 3]);
    expect(lineAt(0.5, 0.05, 4)).toBe(-1); // the title
    expect(lineAt(1.2, v(1), 4)).toBe(-1); // beside it
    // 17 lines stand in two columns of nine; the last place is empty
    const w = (row: number) => (118 + 84 * (row + 0.5)) / (118 + 9 * 84 + 64);
    expect(lineAt(0.25, w(8), 17)).toBe(8);
    expect(lineAt(0.75, w(0), 17)).toBe(9);
    expect(lineAt(0.75, w(8), 17)).toBe(-1);
  });
});
