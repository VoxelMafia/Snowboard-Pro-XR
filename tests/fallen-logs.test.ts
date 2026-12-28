import { describe, expect, it } from 'vitest';
import { makeGround, ride } from '../tools/proof/headless/ride';

const g = makeGround({}), F = g.features, L = F.sectionLength;
const LIMITS = { stopFrom: 7, stopShare: 0.5, stopTime: 0.1, jump: 0.5, lift: 0.3, under: 1.5, stuckRound: 8, stuckFor: 12, heldFor: 40, againRound: 45, againFalls: 4, railStill: 3, relock: 4, fling: 12 };
/** The trunks lying at lateral l in the section at s. */
const trunks = (s: number, l: number) => F.section(Math.floor(s / L), F.bandOf(l)).filter((f) => f.look === 'trunk' && f.s >= s && f.s < s + 30 && Math.abs(f.lateral - l) < 19);

describe('the tree that fell across a gorge', () => {
  it('lies from rim to rim where the gorge is', () => {
    const [f, ...more] = trunks(1884, -800);
    expect(more).toEqual([]);
    expect(f!.skew).toBe(36);
  });

  it('lies down the slope where there is no gorge, and nobody is stopped by it', () => {
    // (straight below the forest's middle, on its own ground, and 600 m beside it)
    for (const l of [119800, 120400]) {
      const [a, b, ...more] = trunks(8124, l);
      expect(more).toEqual([]);
      expect([a!.skew, b!.skew, b!.line, b!.piece]).toEqual([0, 0, a!.line, 1]);
      expect(b!.lateral).toBe(a!.lateral);
      expect(F.railFor(a!)!.next).toBe(F.railFor(b!));
      for (let i = 0; i < 8; i++) {
        const r = ride(g, { limits: LIMITS, who: 'straight', seed: i * 31 + 7, from: { s: 8084, l: l - 14 + i * 4, v: 9, yaw: 0 }, to: 8184, seconds: 25 });
        expect(r.faults.filter((f) => f.kind === 'lifted-out' || f.kind === 'stuck')).toEqual([]);
      }
    }
  });

  it('gives no two hits of a section the same id', () => {
    for (const l of [119800, 120400]) { const ids = F.section(Math.floor(8124 / L), F.bandOf(l)).map((f) => f.id); expect(new Set(ids).size).toBe(ids.length); }
  });
});
