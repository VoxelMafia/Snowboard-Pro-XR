import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { trackOn } from '../src/campaign/Tracks';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FACES } from '../src/terrain/MountainShape';
import { WAYS } from '../src/terrain/waysOutData';
import { SHALLOW } from '../src/terrain/WaysOut';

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
    for (const way of [...WAYS, ...SHALLOW]) {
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

  // (seven that walls stood across once, on the glacier and the canyon side)
  it('stay open: no wall of ice or stone stands in one', () => {
    const { features, spline, shape } = campaignWorld(1337, true);
    features.attach(new ChunkGenerator(spline, { seed: 1337, seam: shape }));
    let n = 0;
    for (const way of [...WAYS.filter((w) => w[0] !== 3 && [7070, 4350, 8950, 5890, 5480, 12380, 12620].includes(w[1]!)), ...SHALLOW]) for (let i = 1; i + 5 < way.length; i += 3) for (let t = 0; t < 1; t += 0.125) {
      const s = way[i]! + (way[i + 3]! - way[i]!) * t, l = middle(way[0]!) + way[i + 1]! + (way[i + 4]! - way[i + 1]!) * t, k = Math.floor(s / features.sectionLength);
      for (let b = features.bandOf(l - 14) - 1; b <= features.bandOf(l + 14); b++) for (const w of features.iceWalls(k, b)) for (const x of w.blocks) {
        n++;
        if (Math.hypot(x.s - s, x.l - l) - x.r < 3) expect.fail(`the way from ${way[1]}, ${way[2]} on side ${way[0]} meets a wall at ${x.s | 0}, ${(x.l - middle(way[0]!)) | 0}`);
      }
    }
    expect(n).toBeGreaterThan(500);
  }, 60000);

  it('opened after the course was laid out move nothing that was laid out: only walls look at them', () => {
    for (const [face, s, u] of SHALLOW) {
      const l = middle(face!) + u!;
      expect(m.shape.wayOff(s!, l)).toBeLessThan(1);
      expect(m.shape.wayOff(s!, l, true)).toBeGreaterThan(20);
      expect(m.now(s! + 40, l) - m.laid(s! + 40, l)).toBeLessThan(-2);
    }
  });

  it('are cut only into the mountain they were worked out on', () => {
    const other = snow(42), [face, s, u] = WAYS[0]!;
    expect(other.shape.letOut(s!, middle(face!) + u!, 0)).toBe(0);
    expect(m.shape.letOut(s!, middle(face!) + u!, 1000)).toBeLessThan(900);
  });
});
