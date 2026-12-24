import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { behindGap, GapWatch } from '../src/campaign/DeepGaps';
import { faceLine } from '../src/campaign/Region';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';

describe('a free rider in the gorge of a track', () => {
  const { spline, features, finish } = campaignWorld(1337, true);
  const terrain = new ChunkGenerator(spline, { seed: 1337, decorate: (c, g) => { features.decorate(c, g); finish(c, g); } });
  const height = (s: number, l: number): number => terrain.heightLocal(s, l);

  it('is let out behind every deep gap, onto snow that goes on downhill', () => {
    let n = 0;
    TRACKS.forEach((d, i) => {
      const t = trackNo(i)!, l = faceLine(d.face, d.off);
      for (const z of t.zones) if (z.kind === 'gap') {
        const mid = Math.round((z.s0 + z.s1) / 2), at = l + t.mid[Math.round(mid - t.from)]!, on = behindGap(mid, at, height);
        if (height(z.s1 + 2, at) - height(mid, at) < 2.5) continue; // (open below: one rides out)
        n++;
        expect(on, `${d.name}: ${z.name}`).toBeGreaterThan(z.s1);
        expect(behindGap(on, at, height), `${d.name}: ${z.name}`).toBeNaN();
        expect(height(on + 12, at), `${d.name}: ${z.name}`).toBeLessThan(height(on, at) + 1);
      }
    });
    expect(n).toBeGreaterThan(3);
  });

  it('waits a moment, and lets nobody be moved who is in the air, past it or beside it', () => {
    const w = new GapWatch(), go = (s: number, l: number, onSnow: boolean, secs: number): number => { let n = 0; for (let k = 0; k < secs * 120; k++) if (w.step(1 / 120, s, l, onSnow, height)) n++; return n; };
    const s = 4774, l = 80214; // the gorge of Gorge Rail
    expect(go(s, l, true, 1.4)).toBe(0);
    expect(go(s, l, true, 0.2)).toBe(1);
    expect(go(s, l, false, 5)).toBe(0);
    expect(go(4800, l, true, 5)).toBe(0);
    expect(go(s, 79990, true, 5)).toBe(0);
    expect(go(s, -200, true, 5)).toBe(0);
  });
});
