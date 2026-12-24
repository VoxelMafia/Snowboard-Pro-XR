import { describe, expect, it } from 'vitest';
import { layOutStart } from '../src/app/StartLayout';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';

/** A start on the glacier, where laying out a section takes seconds. */
const S = 6105, ICE = 41250;
const make = () => {
  const world = campaignWorld(20251, true), { features, spline, shape } = world;
  features.attach(new ChunkGenerator(spline, { seed: 20251, decorate: (c, g) => { features.decorate(c, g); world.finish(c, g); }, depthAt: (s, l) => features.snowDepth(s, l), seam: shape }));
  return features;
};

describe('what is laid out behind the start picture', () => {
  it('leaves the glacier to the mountain thread, asks for it every time and does not wait for it', () => {
    const fp = make(), k = Math.floor(S / fp.sectionLength), b = fp.bandOf(ICE);
    let asked = 0;
    const thread = { failed: false, follow: () => { asked++; } };
    expect(fp.frozen(ICE)).toBe(true);
    for (let i = 1; i <= 3; i++) { expect(layOutStart(fp, thread, S, ICE, 100, S + 300)).toBe(true); expect(asked).toBe(i); }
    expect(fp.sectionReady(k, b)).toBe(false);
  });

  it('lays the glacier out itself, walls and all, when there is no such thread', () => {
    const fp = make(), k = Math.floor(S / fp.sectionLength), b = fp.bandOf(ICE);
    let calls = 1;
    while (!layOutStart(fp, undefined, S, ICE, 0, S + 1) && calls < 10) calls++;
    expect(fp.sectionReady(k, b)).toBe(true);
    expect(calls).toBeLessThan(10); // (without the walls it came back to the same section for ever)
  }, 60000);

  it('lays any other start out here, one section a call, and leaves the thread to the snow', () => {
    const fp = make(), l = fp.bandCenter(-1);
    let asked = 0, calls = 1;
    const thread = { failed: false, follow: () => { asked++; } };
    expect(fp.frozen(l)).toBe(false);
    while (!layOutStart(fp, thread, 3000, l, 200, 3300) && calls < 40) calls++;
    expect(calls).toBeLessThan(40);
    expect(calls).toBeGreaterThan(2);
    expect(asked).toBe(0);
    expect(fp.sectionReady(Math.floor(3000 / fp.sectionLength), -1)).toBe(true);
  }, 60000);
});
