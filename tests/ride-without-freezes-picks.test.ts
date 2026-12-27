import { describe, expect, it } from 'vitest';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { SPAWN_S } from '../src/terrain/FeaturePlacer';
import { ride } from './freezeRide';

describe('drawing never makes ground', () => {
  it.each(TRACKS.map((d, n) => [d.id, n] as const))('picking %s: its start is laid out and planted before the rider is there', (_, n) => {
    const t = trackNo(n)!;
    expect(ride(1337, () => t.centre, SPAWN_S, SPAWN_S, 15, 25, 60, 3, false, { s: t.start, l: t.centre })).toEqual([]);
  });
});
