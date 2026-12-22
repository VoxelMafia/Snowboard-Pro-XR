import { describe, expect, it } from 'vitest';
import type { CampaignPlacer } from '../src/campaign/CampaignPlacer';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { SECTION } from '../src/campaign/TrackBuilder';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { BAND } from '../src/terrain/FeaturePlacer';

/** What the mountain lays by itself (hits, flow lines, tunnels) stays off the snow of the campaign's tracks. */
describe.each([[1337, true], [7, true], [1337, false]] as const)('seed %i, giant mountain %s', (seed, mountain) => {
  const { spline, features: fp, shape, finish } = campaignWorld(seed, mountain);
  fp.attach(new ChunkGenerator(spline, { seed, seam: shape, decorate: (c, g) => { fp.decorate(c, g); finish(c, g); }, surfaceAt: (s, l) => fp.surfaceAt(s, l), depthAt: (s, l) => fp.snowDepth(s, l), lipAt: (s, l) => fp.lipAt(s, l) }));

  it('lays no hit and no tunnel of its own on a track', () => {
    let beside = 0;
    for (let n = 0; n < TRACKS.length; n++) {
      const t = trackNo(n)!, b0 = Math.round(t.centre / BAND), own = new Set(t.features), share = (s: number, l: number): number => (fp as CampaignPlacer).trackShare(s, l);
      for (let k = Math.max(1, Math.floor(t.start / SECTION) - 2); k <= Math.floor(t.finish / SECTION) + 2; k++) for (let b = b0 - 2; b <= b0 + 2; b++) {
        for (const f of fp.section(k, b)) {
          if (own.has(f)) continue;
          beside++;
          for (const s of [f.s, f.s + f.length]) for (const l of [f.lateral - f.width / 2, f.lateral, f.lateral + f.width / 2]) expect(share(s, l), `${t.def.id}: ${f.flow ?? f.kind} at ${f.s | 0}, ${f.lateral | 0}`).toBeLessThan(0.05);
        }
        for (const q of fp.tunnels.tunnels(k, b)) if (!t.tunnels.includes(q)) for (let s = q.sa; s <= q.sb; s += 10) expect(share(s, q.l), `${t.def.id}: tunnel at ${q.sa | 0}, ${q.l | 0}`).toBeLessThan(0.05);
      }
    }
    expect(beside).toBeGreaterThan(50);
  }, 240_000);
});
