import { describe, expect, it } from 'vitest';
import { SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { ride } from './freezeRide';

describe('drawing the first five kilometres never makes ground', () => {
  it('on the mountain everybody rides', () => {
    expect(ride(1337, SPAWN_L, SPAWN_S, 5000, 33, 25, 110)).toEqual([]);
  });

  it('where guardrails stand far along a road, in sections nobody has asked for', () => {
    expect(ride(42, 0, 3700, 5000, 33, 25, 110)).toEqual([]);
  });

  it('beside a mountain thread three times slower: rails wait for their snow', () => {
    expect(ride(1337, SPAWN_L, SPAWN_S, 900, 33, 75, 330, 10)).toEqual([]);
  });

  it('round the giant mountain, beside a slow mountain thread: trees wait for every tunnel they look at', () => {
    expect(ride(1337, -460, SPAWN_S, 900, 33, 75, 330, 10, true).filter((m) => m.startsWith('trees'))).toEqual([]);
  });
});
