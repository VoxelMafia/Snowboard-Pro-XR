import { expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import type { Feature } from '../src/terrain/FeaturePlacer';
import type { Tunnel } from '../src/terrain/Tunnels';

it('planting a section makes no section and no tunnels on the spot once plantReady says go (each one stalls the ride 60 to 120 ms)', () => {
  const made: string[] = [];
  let trees = 0;
  // The canyon face's edge and the face beside it, where the game rode into it (band 399, and the neighbour's 2 and -2):
  // a mountain of its own each time, with nothing laid out but what plantReady waits for.
  // (17/2, 23/2, 18/-2, 21/-2 and 22/-2 made the section two before their own while it waited only for the one before)
  for (const [k, b] of [[17, 2], [23, 2], [18, -2], [21, -2], [22, -2], [17, 399], [19, 399], [20, 2]] as const) {
    const { features } = campaignWorld(1337, true), there = campaignWorld(1337, true).features;
    // (what it waits for comes as the mountain thread sends it: laid out over there, adopted here)
    features.plantReady(k, b, (q, c) => features.adoptSection(q, c, structuredClone(there.section(q, c)) as Feature[], structuredClone(there.tunnels.tunnels(q, c)) as Tunnel[]));
    expect(features.plantReady(k, b)).toBe(true);
    const section = features.section.bind(features), tunnels = features.tunnels.tunnels.bind(features.tunnels);
    features.section = (q: number, c: number) => { if (q >= 1 && !features.sectionReady(q, c)) made.push(`planting ${k}/${b} made section ${q}/${c}`); return section(q, c); };
    features.tunnels.tunnels = (q: number, c: number) => { if (q >= 1 && !features.tunnels.ready(q, c)) made.push(`planting ${k}/${b} made tunnels ${q}/${c}`); return tunnels(q, c); };
    for (const _ of features.plant(k, b)) { /* row by row */ }
    trees += features.trees(k, b).length;
  }
  expect(trees).toBeGreaterThan(100);
  expect(made).toEqual([]);
}, 600_000);
