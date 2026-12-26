import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { trackOn } from '../src/campaign/Tracks';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FACES } from '../src/terrain/MountainShape';
import { WAYS } from '../src/terrain/waysOutData';

/** The mountain's snow with no hit on it, as it is ridden and as the hits were laid out on it. */
function snow(seed: number) {
  const { spline, features, shape } = campaignWorld(seed, true), ground = new ChunkGenerator(spline, { seed, seam: shape });
  features.attach(ground);
  return {
    shape: shape!, now: (s: number, l: number): number => spline.y(s) + features.groundOffset(s, l), laid: (s: number, l: number): number => spline.y(s) + features.laidOffset(s, l),
  };
}

describe('the ways out of the closed hollows', () => {
  const m = snow(1337), middle = (face: number): number => m.shape.faces[face]!.centre;

  it('lead down all the way: whoever stands at the bottom of a hollow rides on', () => {
    expect(WAYS.length).toBeGreaterThan(200);
    let shut = 0;
    for (const way of WAYS) {
      const name = way.slice(0, 3).join(' ');
      for (let i = 1; i + 5 < way.length; i += 3) for (let k = 0; k <= 8; k++) {
        const t = k / 8, on = (n: number): number => way[i + n]! + (way[i + 3 + n]! - way[i + n]!) * t;
        expect(m.now(on(0), middle(way[0]!) + on(1)) - on(2), name).toBeLessThan(2); // (the snow's small waves lie on it; lower where another way crosses)
      }
      expect(way.at(-1)!, name).toBeLessThan(way[3]! - 5);
      // Before, the same way went up over the rim.
      let rim = -Infinity;
      const was = m.laid(way[1]!, middle(way[0]!) + way[2]!);
      for (let i = 1; i < way.length; i += 3) rim = Math.max(rim, m.laid(way[i]!, middle(way[0]!) + way[i + 1]!));
      if (rim - was > 5) shut++;
    }
    expect(shut).toBeGreaterThan(WAYS.length * 0.8);
  });

  it('touch neither today\'s side, nor the lines down the middle of the others, nor a track, nor a ridge', () => {
    for (let face = 0; face < FACES; face++) for (let s = 500; s < 14000; s += 90) for (let u = -3300; u <= 3300; u += 47) {
      const l = middle(face) + u;
      if (face !== 0 && Math.abs(u) > 720 && m.shape.inside(s, l) > 30 && !trackOn(s, l)) continue;
      expect(m.shape.letOut(s, l, 0) === 0 || m.shape.letOut(s, l, -400) === -400, `${face} ${s} ${u}`).toBe(true);
    }
    const y = [900, 3000, 7000].flatMap((s) => [-1500, -900, 0, 1000].map((u) => m.now(s, middle(0) + u) - m.laid(s, middle(0) + u)));
    expect(y.every((d) => d === 0)).toBe(true);
  });

  it('are cut only into the mountain they were worked out on', () => {
    const other = snow(42), [face, s, u] = WAYS[0]!;
    expect(other.shape.letOut(s!, middle(face!) + u!, 0)).toBe(0);
    expect(m.shape.letOut(s!, middle(face!) + u!, 1000)).toBeLessThan(900);
  });
});
