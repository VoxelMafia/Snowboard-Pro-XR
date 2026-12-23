import { trackSpline } from '../Region';
import type { TrackBuilder, TrackDef } from '../TrackBuilder';

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** The way a turn of the builder's goes over from one side to the other, 0..1. */
const bend = (x: number): number => { const q = Math.max(0, Math.min(1, x)); return q * q * q * (10 + q * (6 * q - 15)); };

/** Half the canyon's floor at the fork, the wall the builder lays on its inner side (far out: this shape takes its place), and how wide that one runs. */
const HALF = 18, LAID = 60, RUN = LAID * 1.7;
/** The way through the inside: its middle and half its floor, metres across, and how high the rock between the two ways stands. */
const LANE = -4, NARROW = 8, ISLAND = 12;
/** The ways part this far into the turn and are one again this far before its end, metres. */
const PART = 40;
const LAP = 16;
const clamp = (x: number, most: number): number => Math.max(-most, Math.min(most, x));
/** Table a at x, between its entries. */
const at2 = (a: readonly number[], x: number): number => {
  const i = Math.max(0, Math.min(a.length - 2, Math.floor(x))), f = Math.max(0, Math.min(1, x - i));
  return a[i]! + (a[i + 1]! - a[i]!) * f;
};
/** The floor's lean into turns as the builder reckons it, from LAP metres before them to LAP behind: `mid` is their line over L metres, v2 the speed squared at each. */
function leaning(mid: (u: number) => number, v2: readonly number[], L: number): number[] {
  return Array.from({ length: L + 2 * LAP + 1 }, (_, i) => {
    let sum = 0;
    for (let k = -12; k <= 12; k++) {
      const u = i - LAP + k, c = (mid(u + 3) - 2 * mid(u) + mid(u - 3)) / 9;
      sum += (13 - Math.abs(k)) * clamp((-1.1 * v2[Math.max(0, Math.min(L, u))]! * c) / 9.81, 0.55);
    }
    return sum / 169;
  });
}

/** Only this much of the floor leans into a turn, metres either side of the middle. */
const LEAN = 4;
/**
 * Turns on a wide floor (`half`), [metres to the side, over metres]. Leaning all over, the low edge would come
 * up ten metres where a turn ends or changes sides, and throw whoever rides there; past LEAN the floor stays level.
 */
function turns(t: TrackBuilder, half: number, ...of: readonly (readonly [number, number])[]): TrackBuilder {
  for (const [dl, len] of of) {
    const v2: number[] = [];
    t.swing(dl, len);
    for (let u = 0; u < len; u++) { v2.push(t.speed ** 2); t.run(1); }
    v2.push(t.speed ** 2);
    const lean = leaning((u) => dl * bend(u / len), v2, len);
    t.shape(len + 2 * LAP, (q, d) => at2(lean, q) * (clamp(d, LEAN) - clamp(d, half)), -len - LAP);
  }
  return t;
}

/** Side of a canyon e metres out from its floor, h high. */
const side = (e: number, h: number): number => { const x = Math.max(0, Math.min(1, e / (1.7 * h))); return h * 0.5 * x * x * (3 - x); };

/**
 * A big turn: the floor swings `out` metres to the right and back over 2 * len metres, round an island of
 * rock. On its inner side a ledge goes straight on, breaks off, and lands beyond the gap. From where the ways
 * part the ledge has its own angles, [metres, degrees]; `beyond` is the snow behind its edge: [metres from the edge, metres
 * over the canyon's floor]. Returns how far down the edge is.
 */
function fork(t: TrackBuilder, out: number, len: number, ledge: readonly (readonly [number, number])[], beyond: readonly (readonly [number, number])[]): number {
  const sp = trackSpline(), at = t.s, L = 2 * len, edge = PART + ledge.reduce((n, l) => n + l[0], 0), over: number[] = [], v2: number[] = [], lane: number[] = [];
  const mid = (u: number): number => out * (bend(u / len) - bend((u - len) / len));
  t.swing(out, len);
  for (let u = 0; u < L; u++) {
    if (u === len) t.swing(-out, len);
    // (deep snow from the last metres of the ledge on: whoever comes down hard there lands soft, and the long way costs speed too)
    if (u === PART + 10) t.packed(0);
    over.push(t.over); v2.push(t.speed ** 2);
    t.run(1);
  }
  over.push(t.over); v2.push(t.speed ** 2);
  // The ledge, as metres over the canyon's floor.
  for (let i = 0; i <= PART; i++) lane.push(0);
  let u = PART, y = over[u]! + sp.y(at + u), g = (over[u - 4]! + sp.y(at + u - 4) - y) / (4 * Math.cos(sp.pitch(at + u)));
  for (const [m, deg] of ledge) for (let k = 0; k < m; k++) {
    const want = Math.tan((deg * Math.PI) / 180);
    g += Math.max(-0.02, Math.min(0.02, want - g));
    y -= g * Math.cos(sp.pitch(at + u));
    u++;
    lane.push(y - over[u]! - sp.y(at + u));
  }
  for (let q = 1; ++u <= L; ) {
    const x = u - edge;
    while (q < beyond.length - 1 && x > beyond[q]![0]) q++;
    const [a, ya] = beyond[q - 1]!, [b, yb] = beyond[q]!;
    lane.push(ya + (yb - ya) * smooth((x - a) / (b - a)));
  }
  // (the floor's lean has to be taken out of the ledge)
  const tilt = leaning(mid, v2, L);
  t.shape(L + 2 * LAP, (q, d) => {
    const w = q - LAP, e = -d - HALF, x = d + mid(w);
    // (level past LEAN as in turns(), and toward the ledge no lean at all)
    const level = at2(tilt, q) * (clamp(d, LEAN) * (1 - smooth((-d - 6) / 12)) - clamp(d, HALF));
    if (e <= 0) return level;
    const own = smooth(q / LAP) * smooth((L + 2 * LAP - q) / LAP);
    return level + own * (smooth(e / 8) * at2(lane, w) + side(LANE - NARROW - x, 26) + side(Math.min(x - LANE - NARROW, e), ISLAND) * smooth((w - edge) / 80) - side(Math.min(e, RUN), LAID));
  }, -L - LAP);
  // Two old trees: the way to jump is seen from far up the canyon. (both on its outer side: between the ways, whoever turned in late ran into one)
  for (const [u, x] of [[edge - 3, -11], [edge + 24, -15]] as const) t.tree(u - L, LANE + x - mid(u), 1.5);
  return at + edge;
}

/** Level 6: first over the line. Packed snow, room to pass everywhere. */
export const RACES: readonly TrackDef[] = [
  {
    id: 'boardercross', level: 6, name: 'Boardercross', highlight: 'The finish jump can turn it all', scoring: 'race',
    times: [52.5, 47.5, 44.5], hue: 205, day: 0.16, face: 3, off: -400, at: 1300,
    build(t) {
      t.floor(13).walls(4).packed(1).trees(1600, 0.4, 44, { ahead: -40 });
      t.run(14, 16).run(40, 24);
      // The holeshot: rollers to pump, whoever is smoothest leads into the first turn.
      t.rollers(4, 12, 0.9).run(20);
      turns(t.walls(7), 13, [40, 92], [-52, 100]);
      // (every lip points down the slope and runs from wall to wall: at this speed a higher flight costs time, and riding round it would win)
      t.run(20).kick({ h: 1.2, up: -6, half: 18 }, 'Step down').run(20);
      turns(t, 13, [42, 94]).rollers(2, 30, 1);
      turns(t, 13, [-46, 94]).run(16);
      t.kick({ h: 2, up: -6, half: 18 }, 'Table').run(16);
      turns(t, 13, [38, 94]).rollers(2, 30, 1.1);
      turns(t, 13, [-34, 94]).run(20);
      t.walls(4).floor(14).run(30);
      const from = t.s;
      // (deep snow: on hard snow the landing cost more speed than riding round the jump)
      t.packed(0).kick({ h: 3.4, up: -3, half: 18 }, 'Finish jump');
      t.highlight(t.s - from).run(40).finish();
    },
  },
  {
    id: 'canyon-race', level: 6, name: 'Canyon Race', highlight: 'Fly the gap or ride round it', scoring: 'race',
    times: [64, 56, 51], hue: 24, day: 0.46, face: 3, off: 400, at: 1300,
    build(t) {
      t.floor(16).walls(5).packed(1).trees(700, 0.4, 72, { ahead: -40 });
      t.run(14, 16).run(40, 24);
      t.rollers(3, 14, 0.9).run(16);
      turns(t.packed(0).walls(16).floor(13), 13, [38, 88], [-60, 108]);
      t.run(14).kick({ h: 1.2, up: 0, half: 15 }, 'Canyon step').run(24);
      turns(t.packed(1), 13, [56, 104]).rollers(2, 30, 1).packed(0);
      turns(t, 13, [-50, 100]).run(10);
      t.walls(LAID, 18).floor(HALF).packed(1).run(44);
      // (the ledge lies far inside the turn: no tree may stand on it)
      t.trees(290, 0.5, 120).trees(760, 0.4, 72, { ahead: 290 });
      const edge = fork(t, 76, 124, [[26, 25]], [[0, 0], [2, -2], [10, -2], [90, -10], [160, 0]]);
      t.highlight(t.s - edge + 20, -60);
      turns(t.run(36).walls(12).floor(15), 15, [-30, 84], [30, 84]);
      t.kick({ h: 1.4, up: 2, half: 16 }, 'Way out').run(30).hops([230, 480, 690, 1010], 1, 18).finish();
    },
  },
  {
    id: 'avalanche-race', level: 6, name: 'Avalanche Race', highlight: 'The last cliff, snow behind you', scoring: 'race',
    times: [63, 57, 52.5], hue: 210, day: 0.14, snow: 0.15, face: 3, off: -400, at: 3520,
    build(t) {
      t.floor(19).walls(4).packed(1).trees(1600, 0.25, 66, { ahead: -40 });
      t.run(14, 22, 40).run(30, 30).packed(0).run(14);
      t.kick({ h: 1.6, up: 2, half: 20 }, 'Wake-up').run(20);
      const loose = t.s;
      turns(t.walls(8), 19, [36, 92], [-36, 92]);
      t.kick({ h: 1.6, up: 0, half: 20 }, 'Snow bridge').run(20);
      t.rollers(2, 32, 1.2);
      turns(t.packed(1), 19, [-40, 110]);
      turns(t.packed(0), 19, [40, 100]).run(12);
      t.drop(3, 'Rock step').floor(21).run(22);
      turns(t, 21, [28, 92], [-28, 92]);
      t.kick({ h: 1.8, up: 2, half: 20 }, 'Last lip').run(24);
      t.walls(5).run(6).packed(1).run(42).run(16, 28);
      t.zone('slide', t.s - loose, 0, '');
      const from = t.s;
      t.packed(0).drop(12, 'Last cliff');
      t.highlight(t.s - from + 6);
      t.run(36).hops([190, 290, 520, 620, 730, 980, 1250], 1.2, 22).finish();
    },
  },
];
