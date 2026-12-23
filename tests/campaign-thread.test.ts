import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { trackNo, TRACKS } from '../src/campaign/Tracks';

// The mountain's own thread lays sections out ahead of the rider. It never sends a track's (they are the same on
// every thread), so the game has to count those as there, or it waits for them for good: no trees, no signs, no buzz.
describe('tracks and the mountain thread', () => {
  const { features } = campaignWorld(20260827, true), t = trackNo(0)!, k = Math.floor((t.start + 300) / features.sectionLength), b = features.bandOf(t.centre);
  it('a track\'s sections and tunnels are always laid out', () => {
    expect(TRACKS.length).toBeGreaterThan(0);
    expect(features.sectionReady(k, b)).toBe(true);
    expect(features.tunnels.ready(k, b)).toBe(true);
  });
  it('and its trees are planted once', () => {
    for (const _ of features.plant(k, b)) { /* a few rows at a time */ }
    expect(features.sectionPlanted(k, b)).toBe(true);
  });
});
