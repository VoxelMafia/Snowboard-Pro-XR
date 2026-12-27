import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import type { Feature } from '../src/terrain/FeaturePlacer';
import { fly, flown } from '../src/terrain/KickerLanding';

/** The small kickers of the flow lines, built up with a landing of their own (Darius, 2026-12-23: bigger, with steeper and longer landings), on the snow riders ride. */
const world = campaignWorld(1337, false), { spline, features } = world, LAST = 9;
const terrain = new ChunkGenerator(spline, { seed: 1337, seam: world.shape, decorate: (c, g) => { features.decorate(c, g); world.finish(c, g); }, depthAt: (s, l) => features.snowDepth(s, l) });
features.attach(terrain);
const grown: Feature[] = [], flow: Feature[] = [];
for (let k = 1; k <= LAST; k++) for (let b = -2; b <= 1; b++) for (const f of features.kickers(k, b)) { if (f.land) grown.push(f); if (f.flow) flow.push(f); }
const snow = (l: number) => (s: number): number => terrain.heightLocal(s, l);

describe('kickers with a built landing', () => {
  it('none is almost flat: each stands tall and throws the rider clearly out of the run-in (one into a tunnel stays under its roof)', () => {
    const open = flow.filter((f) => f.flow !== 'entry' && f.flow !== 'needle');
    expect(open.length).toBeGreaterThan(20);
    for (const f of open) {
      const ramp = f.inRun - f.runIn!;
      expect(f.height, `kicker at ${f.s + f.inRun}/${f.lateral}`).toBeGreaterThanOrEqual(1.6);
      if (f.height >= 2.2) expect((f.rampPow! * f.height) / ramp).toBeGreaterThan(0.3); // 17 degrees
    }
    // (here and there the snow below takes no longer flight)
    const low = open.filter((f) => f.height < 2.2);
    expect(low.length, low.map((f) => `${f.s + f.inRun}/${f.lateral}`).join(' ')).toBeLessThanOrEqual(Math.ceil(open.length * 0.05));
    expect(open.map((f) => f.height).sort((a, b) => a - b)[open.length >> 1]!).toBeGreaterThanOrEqual(2.5);
  });

  it('there are plenty, bigger than the small ones were, each with a long landing', () => {
    expect(grown.length).toBeGreaterThan(10);
    for (const f of grown) { expect(f.height).toBeGreaterThan(1.1); expect(f.land!.length).toBeGreaterThan(24); }
  });

  it('a jump off the lip comes down soft at every speed, in the middle and two metres aside', () => {
    const hits: number[] = [], airs: number[] = [];
    for (const f of grown) for (const dl of [0, -2, 2]) for (const v of [14, 18, 22, 26]) {
      const lip = f.s + f.inRun, y = snow(f.lateral + dl), cp = Math.cos(spline.pitch(lip)), top = y(lip - 0.02);
      fly(y, cp, lip, top, Math.atan((top - y(lip - 1.52)) / (1.5 * cp)) + 0.09, v);
      hits.push(flown.hit); airs.push(flown.far);
    }
    hits.sort((a, b) => a - b); airs.sort((a, b) => a - b);
    // (a fall ends in powder only from 22 m/s on)
    expect(hits[hits.length >> 1]!).toBeLessThan(10.5);
    expect(hits[Math.floor(hits.length * 0.95)]!).toBeLessThan(19);
    expect(airs[airs.length >> 1]!).toBeGreaterThan(25);
  });

  it('whoever rides by beside the lip meets no step', () => {
    for (const f of grown) for (const dl of [-7, -5.5, 5.5, 7]) {
      const lip = f.s + f.inRun, y = snow(f.lateral + dl);
      for (let v = 1; v < 40; v += 1) expect(y(lip + v + 1) - y(lip + v), `kicker at ${lip.toFixed(0)}/${f.lateral}, ${dl} m aside, ${v} m on`).toBeLessThan(0.6);
    }
  });

  it('its sides ease off into the hill: hardly one stands there as a wall, on a cross slope either', () => {
    // (the most the snow falls over one metre to the side, along the first 30 m of the landing)
    const steep = grown.map((f) => {
      let most = 0;
      for (let v = 2; v <= 30; v++) for (let d = 2; d <= 14; d += 0.5) for (const side of [-1, 1]) most = Math.max(most, terrain.heightLocal(f.s + f.inRun + v, f.lateral + side * d) - terrain.heightLocal(f.s + f.inRun + v, f.lateral + side * (d + 1)));
      return most;
    });
    console.info(`landing sides, m down in a metre: ${steep.map((x) => x.toFixed(1)).sort().join(' ')}`);
    expect(steep.filter((x) => x > 2).length).toBeLessThanOrEqual(Math.floor(grown.length * 0.35));
  });

  it('the landing ends in the hill, and a tree in its way stands beside it', () => {
    for (const f of grown) {
      expect(f.land![f.land!.length - 1]).toBe(0);
      const k = Math.floor((f.s + f.inRun) / features.sectionLength), b = features.bandOf(f.lateral);
      for (const t of features.trees(k, b)) if (t.s > f.s && t.s < f.s + f.length) expect(Math.abs(t.l - f.lateral), `tree at ${t.s}`).toBeGreaterThan(f.width / 2);
    }
  });
});
