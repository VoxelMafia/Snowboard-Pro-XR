import { describe, expect, it } from 'vitest';
import type { WayKind } from '../../src/dream/Line';
import { lineOf } from '../../src/dream/Lines';
import { lineRules } from './lineRules';
import { rideLine, rideWorld } from './lineRider';

describe('the forest line', () => {
  lineRules(3);

  // (its splits follow each other without a leg between: how a rider comes out of one way is how they go into the next)
  it.each<WayKind>(['big', 'wild'])('rides from top to bottom without a fall, always the %s way', (kind) => {
    const plan = lineOf(3)!, ways = plan.def.parts.map((_, i) => plan.ways.find((w) => w.part === i && w.def.kind === kind)!);
    const r = rideLine(rideWorld(), (s) => plan.centre + (ways.find((w) => s < w.to) ?? ways[ways.length - 1]!).off(s), plan.from, plan.to - 5, { v: 12 });
    expect(r.falls.map((f) => `${f.s.toFixed(0)} ${f.why}`)).toEqual([]);
    expect(r.hits.length).toBeGreaterThan(20);
  }, 60000);
});
