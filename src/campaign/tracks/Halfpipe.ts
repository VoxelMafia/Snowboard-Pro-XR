import { pipeLip, pipeWall } from '../Pipe';
import type { TrackBuilder, TrackDef } from '../TrackBuilder';

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** Straight lines through points [u, y]. */
const along = (pts: readonly (readonly [number, number])[]) => (u: number): number => {
  let i = 1;
  while (i < pts.length - 1 && u > pts[i]![0]) i++;
  const [a, x] = pts[i - 1]!, [b, y] = pts[i]!;
  return x + (y - x) * Math.max(0, Math.min(1, (u - a) / (b - a)));
};

/** Half the flat of a pipe, how far out its lips stand, and the height the builder's own pipe is laid at. */
const FLAT = 2, LIP = 11.2, LAID = 6.7;
/** The round from flat to lip, as a share of the wall's height: one arc that ends at about 72 degrees. */
const ROUND_X = LIP - FLAT, ROUND_R = ROUND_X / 0.951;
const round = (x: number): number => (x <= 0 ? 0 : x >= ROUND_X ? 1 : (ROUND_R - Math.sqrt(ROUND_R * ROUND_R - x * x)) / (0.692 * ROUND_R));
/** Half the flat of the pipe the builder lays under it, and that pipe's wall, which the round takes the place of. */
const HALF = LIP - pipeLip(LAID), laid = (e: number): number => (e <= 0 ? 0 : pipeWall(e, LAID));
/** Snow above the lips leans back in: whoever flies out over the edge rolls back into the pipe instead of standing on a shelf. */
const bank = (e: number): number => (e <= 0 ? 0 : 6 * (1 - Math.exp((-e * e) / (e + 2) / 20)));

/**
 * A pipe of several pitches [metres, degrees], its walls h(metres into it) high. Rounder than the
 * builder's: riders here come twice as fast as in a contest pipe, and off a tight round they fall
 * back onto the flat.
 */
function halfpipe(t: TrackBuilder, parts: readonly (readonly [number, number])[], h: (u: number) => number): number {
  const len = parts.reduce((s, p) => s + p[0], 0);
  t.shape(len, (u, d) => {
    const x = Math.abs(d), own = smooth(u / 30) * smooth((len - u) / 30);
    return own * (h(u) * round(x - FLAT) - laid(x - HALF) + bank(x - LIP));
  });
  for (const [m, deg] of parts) t.pipe(m, deg, 2 * HALF, LAID);
  return len;
}

/** Two of them side by side: how much the spine between rises and dips (its low places are the easy way over), half its flat top, how far out its side runs and the outer walls begin, and the builder's pipe under them. */
const SADDLE = 0.5, SPINE = 1.2, SPINE_X = 8, OUTER = 16.4, WIDE = OUTER + ROUND_X - pipeLip(LAID);
function barrels(t: TrackBuilder, parts: readonly (readonly [number, number])[], h: (u: number) => number, spine: (u: number) => number): number {
  const len = parts.reduce((s, p) => s + p[0], 0);
  t.shape(len, (u, d) => {
    const x = Math.abs(d), own = smooth(u / 30) * smooth((len - u) / 30);
    return own * (h(u) * round(x - OUTER) - laid(x - WIDE) + bank(x - OUTER - ROUND_X) + (spine(u) + SADDLE * Math.min(1, spine(u)) * Math.cos(u / 8)) * round((1 - (x - SPINE) / SPINE_X) * ROUND_X));
  });
  for (const [m, deg] of parts) t.pipe(m, deg, 2 * WIDE, LAID);
  return len;
}

/**
 * The end of a gully: a wall of snow across it, `right` and `left` metres high either side of a gap in
 * the middle. The wings stand aslant, so whoever does not make it over slides down them to the gap and out.
 */
const GAP = 8, SLANT = 0.6;
function wall(t: TrackBuilder, len: number, foot: number, right: number, left: number): void {
  t.shape(len, (u, d) => {
    const a = Math.abs(d) - GAP;
    if (a <= 0) return 0;
    const p = (u - foot) * Math.cos(SLANT) + Math.min(a, 26) * Math.sin(SLANT);
    // (behind the edge it falls away steeper than the hill, as those who fly over it come down)
    return (d > 0 ? right : left) * smooth(a / 9) * (p < ROUND_X + 1 ? round(p) : 1 - smooth((p - ROUND_X - 1) / 34));
  });
}

/**
 * A lip the wind has built down the middle, h high and `half` metres to either side of the line, its edge `ahead`
 * metres from here: something to fly for whoever stays off the walls. It runs out so gently to the sides
 * that those who cross from wall to wall roll over it.
 */
function drift(t: TrackBuilder, ahead: number, h: number, half: number, up = 16): void {
  t.shape(up + 2, (u, d) => h * (u < up ? (u / up) ** 2 : (up + 2 - u) / 2) * smooth((half - Math.abs(d)) / half), ahead - up);
}

/** Level 3: ice walls either side, natural or cut by wind and water. */
export const HALFPIPE: readonly TrackDef[] = [
  {
    id: 'glow-pipe', level: 3, name: 'Glow Pipe', highlight: 'The last wall, the highest of the pipe', scoring: 'points',
    points: [20000, 38000, 100000], hue: 172, day: 0.72, face: 2, off: -400, at: 1300,
    build(t) {
      t.floor(17).walls(5).trees(1600, 0.4, 52, { ahead: -40 });
      t.run(12, 14).run(36, 26).kick({ h: 2, up: 9, half: 8 }, 'Drop-in').run(8, 30);
      // Blue ice with a hand of blown snow on it: slow enough for a wall every few seconds.
      t.icy(0.56);
      const len = halfpipe(t, [[300, 27], [44, 36], [300, 27], [40, 36], [70, 27], [130, 27]], along([[0, 3], [60, 5], [344, 5.5], [600, 6.4], [684, 6], [715, 4], [750, 4], [800, 8.4], [860, 8.4], [884, 5]]));
      for (const u of [100, 240, 380, 520, 650]) drift(t, u - len, 1.9, 6);
      t.glow(len, { ahead: -150 }).glow(150, { hue: 322 });
      t.highlight(150, 10);
      t.icy(0).walls(4).run(50);
      t.kick({ h: 2.2, up: 8, half: 8 }, 'Out of the pipe').run(50).finish();
    },
  },
  {
    id: 'double-barrel', level: 3, name: 'Double Barrel', highlight: 'The transfer over the spine, from one pipe into the other', scoring: 'points',
    points: [10000, 21000, 85000], hue: 208, day: 0.2, face: 2, off: 400, at: 1300,
    build(t) {
      t.floor(17).walls(5).trees(1600, 0.4, 58, { ahead: -40 });
      t.run(12, 14).run(30, 26).rollers(2, 16, 0.8).run(10, 32);
      t.icy(0.25);
      const len = barrels(t, [[340, 27], [40, 36], [300, 27], [150, 27]], along([[0, 3], [60, 5], [500, 6], [830, 6]]), along([[0, 0], [30, 0], [110, 3], [640, 3.2], [700, 4.8], [780, 4.8], [830, 1]]));
      // Along the top of the spine, for those who dare neither pipe.
      for (const u of [150, 270, 390, 510, 620]) drift(t, u - len, 1.9, 5);
      t.highlight(170, 10);
      t.icy(0).walls(4).run(50);
      t.kick({ h: 2.2, up: 8, half: 9 }, 'Out').run(50).finish();
    },
  },
  {
    id: 'the-wall', level: 3, name: 'The Wall', highlight: 'The wall across the end of the gully: ride up it and fly', scoring: 'points',
    points: [2000, 3000, 5900], hue: 14, day: 0.44, face: 2, off: -400, at: 3520,
    build(t) {
      t.floor(17).walls(5).trees(1600, 0.55, 74, { ahead: -40 });
      t.run(14, 18, 40).run(34, 26).kick({ h: 1.6, up: 8, half: 7 }, 'Into the gully').run(16);
      t.floor(8).walls(8);
      t.turn(34, 90);
      drift(t, 4, 1.4, 6);
      t.turn(-58, 110);
      drift(t, 4, 1.4, 6);
      t.turn(52, 104);
      t.floor(10).run(14).kick({ h: 2.2, up: 8, half: 8 }, 'Lip').run(20);
      t.floor(8).walls(10, 7).turn(-56, 108).walls(7, 10);
      drift(t, 4, 1.4, 6);
      t.turn(56, 108);
      t.floor(10).run(10).drop(3, 'Step').run(14);
      t.walls(9).turn(-52, 104);
      drift(t, 4, 1.4, 6);
      t.turn(24, 90);
      t.floor(13).walls(8).run(50, 38).run(76, 14);
      wall(t, 110, 30, 8.5, 6);
      // The gap has a lip too, a low one: nobody just rolls through.
      drift(t, 38, 2.6, 12, 20);
      t.run(34, 14).run(76, 38);
      t.highlight(96, 10);
      t.run(54).finish();
    },
  },
];
