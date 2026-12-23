import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import type { Tunnel } from '../src/terrain/Tunnels';

/** Snow that stood across the way and stopped riders dead (2026-12-23), on the slope everybody rides. */
const { features } = campaignWorld(1337, false), tunnels = features.tunnels, spurs: Tunnel[] = [];
for (let k = 1; k < 26; k++) for (let b = -2; b <= 1; b++) {
  for (const t of tunnels.tunnels(k, b)) if (t.hump > 0 && !t.bore && !spurs.includes(t)) spurs.push(t);
}

describe('no wall of snow across the way', () => {
  it('a tunnel banks into its curves over metres: no ledge across its floor', () => {
    expect(spurs.length).toBeGreaterThan(12);
    for (const t of spurs) {
      let was = NaN;
      for (let u = 1; u < t.sb - t.sa; u += 0.5) {
        const p = tunnels.at(t, t.routes[0]!, t.sa + u), side = p.bank * p.w * 0.6;
        // (it was 1.1 m from one half metre to the next)
        if (was === was) expect(Math.abs(side - was), `tunnel at ${t.sa}, ${u} m in`).toBeLessThan(0.35);
        was = side;
      }
    }
  });
});
