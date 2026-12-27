import { describe, expect, it } from 'vitest';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import type { GroundSample } from '../src/terrain/Ground';
import { ProfileGround, run } from './helpers';

/** Deep snow on 33 degrees, shaped by `profile`. */
class Face extends ProfileGround {
  constructor(profile: (d: number) => number) { super(33, profile); }
  override sample(x: number, z: number, out: GroundSample): GroundSample {
    super.sample(x, z, out);
    out.surface = 'powder';
    return out;
  }
}

/** Seconds in the air of a rider who comes over the edge at d = 20 at `speed`, set down `back` m before it. */
function air(profile: (d: number) => number, speed: number, back: number): number {
  const p = new SnowboardPhysics(new Face(profile), ARCADE_PHYSICS);
  p.reset(0, -(20 - back), 0, -1, speed);
  let t = 0;
  run(p, createInput(), 300, () => { t = Math.max(t, p.state.airTime); });
  return t;
}

describe('a drop taken fast', () => {
  // The test loop's find of 2026-12-27 on the campaign's Spine Wall: from 27 m/s on more than half ran down the wall of a 3 m drop.
  const drop = (d: number): number => -3 * Math.max(0, Math.min(1, d - 20));
  const starts = Array.from({ length: 12 }, (_, i) => 6 + i * 0.09);

  it('is flown off at any speed, wherever a step of the ride happens to meet its edge', () => {
    const glued: string[] = [];
    for (const v of [12, 20, 26, 28, 30, 33, 36, 40]) for (const back of starts) if (air(drop, v, back) < 0.35) glued.push(`${v} m/s from ${back.toFixed(2)} m`);
    expect(glued).toEqual([]);
  });

  it('a roll at the same speed is still taken with the knees, not thrown off', () => {
    const roll = (d: number): number => -0.12 * Math.max(0, d - 20);
    for (const v of [28, 34]) for (const back of starts) expect(air(roll, v, back)).toBeLessThan(0.1);
  });
});
