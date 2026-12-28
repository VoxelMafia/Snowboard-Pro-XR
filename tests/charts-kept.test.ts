import { expect, it } from 'vitest';
import { FACE_STRIP, FACES } from '../src/terrain/MountainShape';
import type { MountainSpline } from '../src/terrain/MountainSpline';
import { makeWorld } from '../src/terrain/MountainWorld';

it('a place asked for again gets the addresses on the other faces it got the first time, and no other place gets them', () => {
  const spline = makeWorld(1337, true).spline as MountainSpline, fresh = () => makeWorld(1337, true).spline as MountainSpline;
  const places: [number, number][] = [];
  for (let i = 0; i < FACES; i++) for (const s of [300, 2200, 4500]) for (const off of [-900, 14, 800]) places.push([s, i * FACE_STRIP + off]);
  const first = new Float64Array(2 * FACES), again = new Float64Array(2 * FACES), alone = new Float64Array(2 * FACES);
  for (let k = 0; k < places.length; k++) {
    const [s, l] = places[k]!;
    const n = spline.charts(s, l, first);
    expect(spline.charts(s, l, again)).toBe(n); // (as three rings of ground ask in one frame)
    expect(fresh().charts(s, l, alone)).toBe(n); // (a mountain that was never asked anything before)
    for (let i = 0; i < n * 2; i++) { expect(again[i]).toBe(first[i]); expect(first[i]).toBe(alone[i]); }
    // (the caller's list is its own: changing it changes nothing for the next one who asks)
    first.fill(-1);
    spline.charts(s, l, again);
    for (let i = 0; i < n * 2; i++) expect(again[i]).toBe(alone[i]);
  }
}, 120_000);
