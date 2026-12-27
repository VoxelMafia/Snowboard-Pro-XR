import type { LineDef } from '../Line';

/**
 * The canyon's line: at every split one way runs over and one under. The middle of this side is full of hits, so
 * the line lays none of its own: its ways are the gorge's floor and its rims, a tunnel's tube and its roof, a
 * crevasse, the monster kicker. New is the snow arch at the gorge's end, by which the wild way crosses from the one
 * rim to the other over the riders on its floor.
 */
export const CANYON_LINE: LineDef = {
  id: 'canyon', name: 'Over and Under', face: 2,
  // (left of the tower that carries the old cable across the gorge at 1454: past it, straight into the mouth)
  arches: [{ s: 1476, off: -6, long: 66, hump: 10.5 }],
  parts: [
    { part: 'leg', way: { kind: 'calm', path: [[300, 41], [392, 43], [456, 55], [560, 67], [640, 48], [710, 40], [790, 20], [850, 26], [950, 24], [1094, -14], [1165, -14], [1288, 0]], cut: [[370, 420]] } },
    // Under: the floor, the gap over the crevasse, the chute below. Over: along the left rim, or up the right one and across the arch.
    { part: 'split', name: 'The Gorge', seen: 6.5, ways: [
      { kind: 'calm', level: 'under', path: [[1288, 0], [1400, -6], [1540, -6], [1600, -0.6], [1750, -0.6], [1836, -14]], firm: [[1305, 1400]] },
      { kind: 'big', level: 'over', path: [[1288, 0], [1370, -32], [1530, -29], [1590, -36], [1780, -36], [1836, -14]] },
      { kind: 'wild', level: 'over', path: [[1288, 0], [1350, 20], [1380, 24], [1450, 22], [1540, -10], [1600, -34], [1780, -34], [1836, -14]] },
    ] },
    { part: 'leg', way: { kind: 'calm', path: [[1836, -14], [1870, -21], [2010, -21], [2050, -13], [2085, -13]] } },
    // Between the two tunnels, up through the roof of the right one, or through the left one.
    { part: 'split', name: 'The Roof', ways: [
      { kind: 'calm', path: [[2085, -13], [2190, -14], [2250, -22], [2540, -22], [2604, 0]] },
      { kind: 'big', level: 'over', path: [[2085, -13], [2190, -13], [2300, 8], [2540, 8], [2604, 0]] },
      { kind: 'wild', level: 'under', path: [[2085, -13], [2190, -14], [2300, -25], [2362, -44], [2445, -44], [2520, -34], [2604, 0]] },
    ] },
    { part: 'leg', way: { kind: 'calm', path: [[2604, 0], [2710, 0]] } },
    // Along the ridge into the tunnel, or down its right flank and over the crevasse beside it.
    { part: 'split', name: 'The Crevasse', seen: 5.5, ways: [
      { kind: 'calm', level: 'under', path: [[2710, 0], [2840, 0], [2940, 1.5], [2956, 3], [2984, 8], [3014, 3], [3030, 1], [3080, -6], [3230, -8], [3372, 0]] },
      { kind: 'big', level: 'over', path: [[2710, 0], [2800, 36], [2880, 47], [2990, 48], [3060, 52], [3130, 52], [3180, 46], [3300, 8], [3372, 0]], firm: [[3040, 3200]] },
    ] },
    { part: 'leg', way: { kind: 'calm', path: [[3372, 0], [3450, 0]] } },
    // Do nothing and the slope takes you right, past the monster kicker. Over it, or left into the slim tunnel.
    { part: 'split', name: 'The Drop', ways: [
      { kind: 'calm', path: [[3450, 0], [3520, 10], [3600, 25], [3660, 48], [3700, 57], [3860, 61], [3912, 46], [3944, 42], [3985, 53], [4080, 53], [4150, 40]], cut: [[3460, 3660]] },
      { kind: 'big', level: 'over', path: [[3450, 0], [3525, 8], [3590, 6], [3660, -11], [3890, -11], [3950, -16], [4040, -18], [4150, -10]], cut: [[3460, 3650]], half: 16 },
      { kind: 'wild', level: 'under', path: [[3450, 0], [3528, -12], [3600, -43], [3645, -52], [3760, -52.5], [3860, -62], [3960, -64], [4030, -56], [4110, -55.5], [4150, -50]], cut: [[3460, 3680]], ease: [[3523, 3540], [4030, 4088]], half: 1 },
    ] },
  ],
};
