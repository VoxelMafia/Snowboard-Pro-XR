import type { LineDef } from '../Line';

/**
 * The glacier's line: from the summit's edge past the Heart, its great ice hall, to the car stop at
 * 4 km. Its ways are strung over the hits that were here before; where a big or a wild way loses
 * time in the air or on steel, the wind has packed the snow of its runs (`firm`), so all three ways
 * of a split come out within two seconds of each other.
 */
export const GLACIER_LINE: LineDef = {
  id: 'glacier', name: 'The Heart', face: 1,
  parts: [
    // Off the summit's edge: right of the first kicker, through the pillows.
    { part: 'leg', way: { kind: 'calm', path: [[264, 0], [284, 8.4], [292, 9.9], [452, 9.9], [500, 0], [596, -2], [650, -4], [680, -11], [699, -20], [714, -26.5], [740, -29]] } },
    {
      // Left the long steel line, middle three step-downs one after another, right the open snow.
      part: 'split', name: 'First Steps', ways: [
        { kind: 'calm', path: [[740, -29], [765, -20.5], [803, -2.5], [820, 1], [970, -2], [1000, -14], [1020, -19], [1140, -22]] },
        { kind: 'big', path: [[740, -29], [760, -22], [790, -28], [1008, -28], [1050, -23], [1100, -20], [1140, -22]], firm: [[1015, 1140]] },
        { kind: 'wild', path: [[740, -29], [775, -31.5], [800, -41], [823, -51], [892, -51.5], [911, -49], [957, -42], [1020, -36], [1080, -24], [1140, -22]], firm: [[740, 830], [905, 955], [1000, 1140]] },
      ],
    },
    // Between the two tunnel mouths and down the left pipe.
    { part: 'leg', way: { kind: 'calm', path: [[1140, -22], [1216, -37], [1228, -38.9], [1500, -39], [1530, -34]] } },
    {
      // Three gullies side by side: left the wide one, between them the crest's own groove, right the narrow one.
      part: 'split', name: 'Three Gullies', last: 3, ways: [
        { kind: 'big', path: [[1530, -34], [1560, -42], [1600, -58], [1640, -62], [1754, -62], [1800, -62], [1840, -55], [1910, -50], [2000, -48], [2070, -23]], firm: [[1560, 1670], [2010, 2070]], hits: [{ kind: 'roll', s: 1676, length: 14, height: 1.8 }] },
        { kind: 'calm', path: [[1530, -34], [1612, -34], [1636, -32], [1744, -31.5], [1788, -20.9], [1820, -7.6], [1872, -6.5], [1896, -0.9], [1912, 5.4], [1944, 6.5], [1984, -2.5], [2032, -3.8], [2070, -18]] },
        { kind: 'wild', path: [[1530, -32], [1563, -18], [1604, -1], [1754, -1], [1804, -1], [1840, 0], [1910, -24], [2000, -24], [2070, -20]], firm: [[1610, 1750], [1810, 1910]], hits: [{ kind: 'tube', s: 1630, pieces: 4 }] },
      ],
    },
    { part: 'leg', way: { kind: 'calm', path: [[2070, -20], [2098, -14.1], [2158, -14.1], [2170, -17.1], [2202, -31.9], [2226, -36.9], [2542, -37], [2560, -40]] } },
    {
      // Over the Heart: left the giant's step, middle the open snow (and the way into the hall), right the gully with its two gaps.
      part: 'split', name: 'The Heart', hall: true, ways: [
        { kind: 'big', path: [[2560, -40], [2580, -46.9], [2600, -54], [2624, -64], [2800, -65], [2860, -47], [2953, -42], [3100, -42], [3240, -50], [3290, -51]], firm: [[2820, 2880]] },
        { kind: 'calm', path: [[2560, -40], [2608, -39.9], [2644, -32.5], [2692, -29], [3116, -29], [3180, -43], [3205, -40], [3235, -28], [3290, -48]] },
        { kind: 'wild', path: [[2560, -40], [2624, -14], [2660, -3], [2842, 0], [2881, 14], [2922, 8], [3033, 1], [3080, -3], [3196, -10], [3290, -48]], firm: [[2570, 2710], [2780, 2880]] },
      ],
    },
    { part: 'leg', way: { kind: 'calm', path: [[3290, -49], [3330, -54], [3370, -59]] } },
    {
      // Left the smooth lane under the ice, middle the steel without an end, right the staircase of jumps.
      part: 'split', name: 'Long Steel', last: 3, ways: [
        { kind: 'calm', path: [[3370, -62], [3393, -69], [3420, -71], [3600, -73], [3640, -86], [3720, -88], [3800, -86], [3818, -86], [3872, -67], [3920, -48]] },
        { kind: 'wild', path: [[3370, -60], [3393, -59.5], [3530, -59.5], [3560, -64.5], [3584, -63.9], [3628, -53], [3640, -51], [3760, -50.5], [3776, -46.5], [3840, -42], [3920, -48]], firm: [[3560, 3700], [3790, 3860]] },
        { kind: 'big', path: [[3370, -56], [3390, -49], [3452, -22], [3500, -18], [3545, -14], [3610, -14], [3660, -28], [3860, -29], [3920, -48]], firm: [[3500, 3550], [3865, 3920]] },
      ],
    },
    // Between the two spines to the car.
    { part: 'leg', way: { kind: 'calm', path: [[3920, -48], [4170, -46]] } },
  ],
};
