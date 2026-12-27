import { type Cave, type Lane, through } from './Cave';

/**
 * The Heart: the ice hall under the glacier, 2.4 km down. The way in opens left of the gully at
 * s 2618, which stays whole above it. The room lies under the gully, its crevasse and the big
 * kicker beside them; the three ways come out in the gaps between the rails and ice walls at s 3115.
 *
 * Left to right: calm, big, wild. The way in points at the calm mouth, so doing nothing rides it.
 * The big lane has a kicker whose flight ends in its own mouth; short of that the floor falls off to
 * the calm lane. The wild lane climbs the right wall and drops away behind its mouth.
 */
const LEN = 511;
/** Tube half-width and height, m. */
const W = 6.5, H = 8.5;

const table = (r: number, ...at: readonly (readonly [number, number])[]): Float64Array => through(LEN, r, ...at);

const calm: Lane = {
  from: 0, to: LEN,
  c: table(12, [0, -40], [36, -41], [100, -50.5], [250, -63.5], [300, -65], [400, -74], [LEN, -74]),
  f: table(10, [0, -13.5], [20, -19], [46, -30.5], [116, -49], [196, -58.5], [286, -64.5], [305, -64.5], [380, -57.5], [396, -55], [462, -44.5], [LEN, -30.5]),
  w: table(6, [0, 14], [26, 13], [56, 10], [100, W], [160, W], [250, 9.5], [290, 9.5], [325, W], [LEN, W]),
  ht: table(6, [0, 13], [44, 13], [74, H], [160, H], [250, 11], [290, 10], [330, H], [LEN, H]),
};
/** The big lane's kicker: its run-up, lip and height, and where the floor of its mouth begins, how high over the calm lane. */
const RUN_UP = 198, LIP = 218, LIP_H = 2.2, SILL = 233, SILL_H = 1.6;
/** The big lane lies this much over the calm one before its kicker: whoever lets the board run drifts to the calm side, m. */
const LEAN = 3;
const big: Lane = {
  from: 236, to: LEN,
  c: table(12, [0, -41], [300, -41], [340, -42], [LEN, -42]),
  f: table(10, [0, -13.5], [46, -30.5], [116, -49], [196, -58.5], [286, -64.5], [320, -64.3], [356, -65.5], [396, -70.5], [456, -60.5], [LEN, -40]),
  w: table(6, [0, 9.5], [288, 9.5], [322, W], [LEN, W]),
  ht: table(6, [0, 12], [285, 12], [330, H], [LEN, H]),
};
const hill = (x: number): number => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x) ** 2);
for (let u = 0; u <= LEN; u++) {
  if (u >= 286) continue;
  // (the lane itself is the calm one's floor; on it the kicker, then nothing until the sill, whose far side falls away as the landing)
  const up = u < RUN_UP ? 0 : u <= LIP ? LIP_H * ((u - RUN_UP) / (LIP - RUN_UP)) ** 2 : 0, t = Math.max(0, Math.min(1, (u - SILL) / 8)), d = Math.max(0, Math.min(1, (u - SILL - 8) / 45));
  big.f[u] = calm.f[u]! + LEAN * hill((u - 100) / 105) + up + SILL_H * (t * t * (3 - 2 * t) - d * d * (3 - 2 * d));
}
const wild: Lane = {
  from: 236, to: LEN,
  c: table(12, [0, -27], [110, -27], [200, -19], [286, -17.5], [400, -12], [LEN, -12]),
  f: table(10, [0, -13.5], [46, -30.5], [112, -48.5], [150, -51], [186, -53], [246, -51.5], [286, -52.5], [312, -55], [332, -60], [350, -67.5], [376, -73], [396, -72], [416, -70], [440, -69], [458, -66.5], [474, -60.5], [LEN, -47]),
  w: table(6, [0, 9.5], [288, 9.5], [322, W], [LEN, W]),
  ht: table(6, [0, 9], [285, 9], [330, H], [LEN, H]),
};
const room: Lane = {
  from: 84, to: 268,
  c: table(12, [0, -48], [84, -48], [130, -42], [LEN, -42]),
  f: calm.f,
  w: table(8, [0, W], [84, W], [130, 27], [LEN, 27]),
  ht: table(8, [0, H], [84, H], [116, 16], [170, 26], [225, 26], [268, 22], [LEN, 22]),
};

export const HEART: Cave = {
  sa: 2604, l: 39800, len: LEN, left: -88, right: 2,
  ways: [{ name: 'calm', lane: calm }, { name: 'big', lane: big }, { name: 'wild', lane: wild }],
  room, flat: 5,
  part: [170, 250],
  soft: [100, 285],
  roofed: [72, 462],
};
