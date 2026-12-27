import { describe, expect, it } from 'vitest';
import { LINES, lineOf } from '../src/dream/Lines';
import { RIDER, Solids } from '../src/physics/Solids';
import { RailMasts } from '../src/terrain/RailMasts';
import { rideWorld } from './dream/lineRider';

describe('the old ropeway on the mountain', () => {
  const { features, spline, ground } = rideWorld(), masts = new RailMasts(features), solids = new Solids(), at = new Float64Array(2);
  solids.sources = [masts];
  /** Is there steel within `r` of the snow at (s, l)? */
  const steel = (s: number, l: number, r: number): boolean => {
    spline.toWorldXZ(s, l, at);
    masts.look(at[0]!, at[1]!);
    return solids.hits(at[0]!, at[1]!, r, ground.sample(at[0]!, at[1]!, { height: 0, normal: { set() {} } as never, surface: 'powder', heightOnly: true }).height + 1);
  };

  it('the tower that carries the cable over the canyon gorge is solid, and no wider than its steel', () => {
    const c = lineOf(2)!.centre, on: { s: number; l: number }[] = [];
    for (let s = 1440; s <= 1470; s += 0.25) for (let l = c - 25; l <= c + 25; l += 0.25) if (steel(s, l, 0)) on.push({ s, l });
    expect(on.length).toBeGreaterThan(20);
    const ls = on.map((p) => p.l), ss = on.map((p) => p.s);
    expect(Math.max(...ls) - Math.min(...ls)).toBeLessThan(5);
    expect(Math.max(...ss) - Math.min(...ss)).toBeLessThan(5);
  });

  it('no way of a dream line leads into one', () => {
    const near: string[] = [];
    for (const def of LINES) {
      const plan = lineOf(def.face)!;
      for (const way of plan.ways) for (let s = way.from; s <= way.to; s += 1) if (steel(s, plan.centre + way.off(s), RIDER.r + 1)) near.push(`${def.name} ${way.def.kind} ${way.def.level ?? ''} at ${s}`);
    }
    expect(near).toEqual([]);
  });
});
