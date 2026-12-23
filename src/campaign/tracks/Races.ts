import { trackSpline } from '../Region';
import type { TrackBuilder, TrackDef } from '../TrackBuilder';

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** The way a turn of the builder's goes over from one side to the other, 0..1. */
const bend = (x: number): number => { const q = Math.max(0, Math.min(1, x)); return q * q * q * (10 + q * (6 * q - 15)); };

/** Half the canyon's floor at the fork, the wall the builder lays on its inner side (far out: this shape takes its place), and how wide that one runs. */
const HALF = 18, LAID = 60, RUN = LAID * 1.7;
/** The way through the inside: its middle and half its floor, metres across, and how high the rock between the two ways stands. */
const LANE = -12, NARROW = 8, ISLAND = 15;
/** The ways part this far into the turn and are one again this far before its end, metres. */
const PART = 40;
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
    // (the wind keeps the ledge hard; round the island lies deep snow, so the long way costs speed too)
    if (u === edge) t.packed(0);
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
  // The floor's lean into the turn, as the builder reckons it: it has to be taken out of the ledge.
  const lean = (i: number): number => {
    let sum = 0;
    for (let k = -12; k <= 12; k++) {
      const c = (mid(i + k + 3) - 2 * mid(i + k) + mid(i + k - 3)) / 9;
      sum += (13 - Math.abs(k)) * Math.max(-0.55, Math.min(0.55, (-1.1 * v2[Math.max(0, Math.min(L, i + k))]! * c) / 9.81));
    }
    return sum / 169;
  };
  const M = 16, tilt = Array.from({ length: L + 2 * M + 1 }, (_, i) => lean(i - M));
  const at2 = (a: readonly number[], x: number): number => {
    const i = Math.max(0, Math.min(a.length - 2, Math.floor(x))), f = Math.max(0, Math.min(1, x - i));
    return a[i]! + (a[i + 1]! - a[i]!) * f;
  };
  t.shape(L + 2 * M, (q, d) => {
    if (d >= -6) return 0;
    const w = q - M, e = -d - HALF, x = d + mid(w), own = smooth(q / M) * smooth((L + 2 * M - q) / M);
    const flat = at2(tilt, q) * Math.min(-d, HALF) * smooth((-d - 6) / 7);
    if (e <= 0) return own * flat;
    return own * (flat + smooth(e / 8) * at2(lane, w) + side(LANE - NARROW - x, 26) + side(Math.min(x - LANE - NARROW, e), ISLAND) - side(Math.min(e, RUN), LAID));
  }, -L - M);
  // Two old trees at the edge: the way to jump is seen from far up the canyon.
  for (const x of [-11, 11]) t.tree(edge - 3 - L, LANE + x - mid(edge - 3), 1.5);
  return at + edge;
}

/** Level 6: first over the line. Packed snow, room to pass everywhere. */
export const RACES: readonly TrackDef[] = [
  {
    id: 'boardercross', level: 6, name: 'Boardercross', highlight: 'The finish jump, where the lead can still change', scoring: 'race',
    times: [58, 49, 45], hue: 205, day: 0.16, face: 3, off: -400, at: 1300,
    build(t) {
      t.floor(13).walls(4).packed(1).trees(1600, 0.4, 44, { ahead: -40 });
      t.run(14, 16).run(40, 24);
      // The holeshot: rollers to pump, whoever is smoothest leads into the first turn.
      t.rollers(4, 12, 0.9).run(20);
      t.walls(7).turn(42, 88).turn(-56, 96);
      t.run(14).kick({ h: 1.2, up: 0, half: 9 }, 'Step down').run(24);
      t.turn(48, 92).rollers(2, 30, 1);
      t.turn(-52, 92).run(12);
      t.kick({ h: 1.5, up: 2, half: 9 }, 'Table').run(20);
      t.turn(40, 84).turn(-24, 74).run(20);
      t.walls(4).floor(14).run(60, 26);
      const from = t.s;
      t.kick({ h: 2.6, up: 6, half: 11 }, 'Finish jump');
      t.highlight(t.s - from).run(14).finish();
    },
  },
  {
    id: 'canyon-race', level: 6, name: 'Canyon Race', highlight: 'The gap across the inside of the great turn: fly it or ride round', scoring: 'race',
    times: [69, 59.5, 55], hue: 24, day: 0.46, face: 3, off: 400, at: 1300,
    build(t) {
      t.floor(16).walls(5).packed(1).trees(700, 0.4, 72, { ahead: -40 });
      t.run(14, 16).run(40, 24);
      t.rollers(3, 14, 0.9).run(16);
      t.packed(0).walls(16).floor(13).turn(38, 88).turn(-60, 108);
      t.run(14).kick({ h: 1.2, up: 0, half: 10 }, 'Canyon step').run(24);
      t.packed(1).turn(56, 104).rollers(2, 30, 1).packed(0);
      t.turn(-50, 100).run(10);
      t.walls(LAID, 18).floor(HALF).packed(1).run(44);
      // (the ledge lies far inside the turn: no tree may stand on it)
      t.trees(290, 0.5, 112).trees(760, 0.4, 72, { ahead: 290 });
      const edge = fork(t, 66, 124, [[12, 22], [14, 17]], [[0, 0], [2, -3.5], [14, -3.5], [46, 0], [96, -5], [140, 0]]);
      t.highlight(t.s - edge + 20, -60);
      t.run(36).walls(12).floor(15).turn(-30, 84).turn(30, 84);
      t.kick({ h: 1.4, up: 2, half: 11 }, 'Way out').run(30).finish();
    },
  },
  {
    id: 'avalanche-race', level: 6, name: 'Avalanche Race', highlight: 'The last cliff, over the edge and out of the avalanche', scoring: 'race',
    times: [69, 59.5, 55], hue: 210, day: 0.14, snow: 0.15, face: 3, off: -400, at: 3520,
    build(t) {
      t.floor(19).walls(4).packed(1).trees(1600, 0.25, 66, { ahead: -40 });
      t.run(14, 22, 40).run(30, 30).packed(0).run(14);
      t.kick({ h: 1.6, up: 2, half: 11 }, 'Wake-up').run(20);
      const loose = t.s;
      t.walls(8).turn(36, 92).turn(-36, 92);
      t.kick({ h: 1.6, up: 0, half: 11 }, 'Snow bridge').run(20);
      t.rollers(2, 32, 1.2);
      t.packed(1).turn(-40, 110).packed(0).turn(40, 100).run(12);
      t.drop(3, 'Rock step').floor(21).run(22);
      t.turn(28, 92).turn(-28, 92);
      t.kick({ h: 1.8, up: 2, half: 11 }, 'Last lip').run(24);
      t.walls(5).run(6).packed(1).run(42).run(16, 28);
      t.zone('slide', t.s - loose, 0, '');
      const from = t.s;
      t.drop(12, 'Last cliff');
      t.highlight(t.s - from + 6).packed(0);
      t.run(36).finish();
    },
  },
];
