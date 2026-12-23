import type { TrackBuilder, TrackDef } from '../TrackBuilder';

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** 0 at both ends of a stretch of len metres, 1 in between, eased over a and b metres. */
const swell = (u: number, len: number, a: number, b = a): number => smooth(u / a) * smooth((len - u) / b);
/** The way a turn of the builder's goes over from one side to the other, 0..1. */
const bend = (x: number): number => { const q = Math.max(0, Math.min(1, x)); return q * q * q * (10 + q * (6 * q - 15)); };
/** Something between 0 and 1 that is always the same for k and j. */
const chance = (k: number, j: number): number => { const x = Math.sin(k * 127.1 + j * 311.7) * 43758.5453; return x - Math.floor(x); };

const clamp = (x: number, most: number): number => Math.max(-most, Math.min(most, x));

/** The middle line's swings, kept so that snow can be shaped that runs straight down the mountain while the line crosses it. */
class Way {
  private readonly bends: { s0: number; len: number; dl: number }[] = [];
  constructor(private readonly t: TrackBuilder) {}
  /** Metres right of the start, at s metres down the mountain. */
  at(s: number): number {
    let x = 0;
    for (const b of this.bends) x += b.dl * bend((s - b.s0) / b.len);
    return x;
  }
  /**
   * The line swings dl metres over len. The builder leans the whole floor into it, which on a wide face lifts its
   * far edge by ten metres and more: here only the middle leans, `most` metres either side.
   */
  swing(dl: number, len: number, deg?: number, most = 4): TrackBuilder {
    const { t } = this, v2: number[] = [], pad = 16;
    t.swing(dl, len);
    this.bends.push({ s0: t.s, len, dl });
    for (let u = 0; u < len; u++) { v2.push(t.speed ** 2); t.run(1, deg); }
    v2.push(t.speed ** 2);
    const mid = (u: number): number => dl * bend(u / len), half = this.half;
    const lean = Array.from({ length: len + 2 * pad + 2 }, (_, i) => {
      let sum = 0;
      for (let k = -12; k <= 12; k++) {
        const u = i - pad + k, c = (mid(u + 3) - 2 * mid(u) + mid(u - 3)) / 9;
        sum += (13 - Math.abs(k)) * clamp((-1.1 * v2[Math.max(0, Math.min(len, u))]! * c) / 9.81, 0.55);
      }
      return sum / 169;
    });
    return t.shape(len + 2 * pad, (q, d) => {
      const i = Math.floor(q), a = lean[i]! + (lean[i + 1]! - lean[i]!) * (q - i);
      return a * (clamp(d, most) - clamp(d, half));
    }, -len - pad);
  }
  private half = 17;
  /** From here on: half the floor, metres (TrackBuilder.floor). */
  floor(half: number): this { this.half = half; this.t.floor(half); return this; }
}

/** From crest to crest of the ribs, metres. */
const RIB = 28;
/** Spines over the last `back` metres: sharp ribs `h` metres over the deep flutes between them, straight down the mountain, none like the next. The line starts in a flute. */
function spines(t: TrackBuilder, way: Way, back: number, h: number, a = 40, b = 40, cornice = 1.1): void {
  const s0 = t.s - back;
  t.shape(back, (u, d) => {
    const s = s0 + u, x = d + way.at(s) + 2.5 * Math.sin(s / 61), q = x / RIB + 0.5, k = Math.round(q), f = Math.abs(Math.sin(Math.PI * q));
    // (round enough at the crest for a board to ride along it; where the line crosses, the wind has built a small cornice out over the lee side: one flies off it into the next flute)
    const lee = clamp((way.at(s + 4) - way.at(s - 4)) / 2.4, 1), e = (q - k) * RIB * Math.sign(lee);
    const lip = cornice * Math.abs(lee) * (e < 0 ? Math.max(0, 1 + e / 4) ** 2 : 1 - smooth(e / 1.2));
    const round = 0.03 * (1 - Math.abs(lee)), crest = 1 - (Math.sqrt(f * f + round) - Math.sqrt(round)) / (Math.sqrt(1 + round) - Math.sqrt(round));
    const own = 0.8 + 0.4 * chance(k, 1) + 0.18 * Math.sin(s / 27 + 6 * chance(k, 2));
    return (h * own * crest + lip) * swell(u, back, a, b) * (1 - smooth((Math.abs(d) - 70) / 50));
  }, -back);
}

/** On a slope this steep a landing piles up high: here the snow below the lip laid last gives way by up to `deep` metres, most of all `full` metres out. */
const sink = (t: TrackBuilder, deep: number, full: number, len: number): TrackBuilder =>
  t.shape(len, (u) => -deep * smooth(u / full) * smooth((len - u) / (len - full)), t.lip - t.s);

/** From one row of boulders to the next across the way, metres. */
const COL = 12, SIDE = 5;
/**
 * A staircase of snow-covered boulders, [metres long, metres high] each: the snow on each climbs out of the slope
 * and breaks off at its lower end. Beside this row, which follows the line, lie others, none like the next.
 */
function pillows(t: TrackBuilder, of: readonly (readonly [number, number])[], deg?: number): TrackBuilder {
  const len = of.reduce((n, p) => n + p[0], 0), rows: { at: number; n: number; h: number; dx: number; w: number }[][] = [];
  for (let j = -SIDE; j <= SIDE; j++) {
    const row: typeof rows[0] = [];
    // (each boulder whole: one cut off at its upper end is a wall that throws people down the whole field)
    let at = j === 0 ? 0 : 16 * chance(j, 3);
    for (let k = 0; at < len - (j ? 14 : 1); k++) {
      const n = j === 0 ? of[k]![0] : 22 + 20 * chance(k, j + 9), h = j === 0 ? of[k]![1] : n * (0.058 + 0.02 * chance(k, j + 21));
      row.push({ at: (at += n), n, h, dx: j ? 4 * (chance(k, j + 33) - 0.5) : 1.6 * (chance(k, 5) - 0.5), w: j ? 0.75 + 0.2 * chance(k, j + 45) : 1 });
    }
    rows.push(row);
  }
  t.shape(len + 30, (u, d) => {
    let top = 0;
    const j = Math.round(d / COL);
    for (let c = Math.max(-SIDE, j - 1); c <= Math.min(SIDE, j + 1); c++) for (const p of rows[c + SIDE]!) {
      if (u < p.at - p.n - 12 || u > p.at + 4) continue;
      const x = Math.abs(d - c * COL - p.dx) / p.w;
      if (x > 11) continue;
      // (its lower edge is round, like the boulder's)
      const e = u - p.at + 0.05 * x * x, up = Math.max(0, 1 + e / p.n);
      top = Math.max(top, p.h * up * (1 - smooth(e / 1.2)) * (1 - smooth((x - 3.5) / 7)));
    }
    return top * smooth(u / 8);
  });
  return t.run(len, deg);
}

/** Where the low way of The Last Line runs, metres right of the start. */
const LOW = 16;
/** A lip in the snow, h metres high, its ramp len metres long and ending at u = 0. */
const lip = (u: number, len: number, h: number): number => (u < 0 ? h * Math.max(0, 1 + u / len) ** 2 : h * (1 - smooth(u / 1.6)));
/** Level 7: the steepest lines, everything learned so far. */
export const FINALS: readonly TrackDef[] = [
  {
    id: 'spine-wall', level: 7, name: 'Spine Wall', highlight: 'A wall so steep its edge hides it', scoring: 'points',
    points: [5000, 18000, 38000], hue: 210, day: 0.12, face: 1, off: -400, at: 7960,
    build(t) {
      const way = new Way(t).floor(26);
      t.walls(3).run(14, 22, 40).run(36, 30);
      t.drop(2.5, 'Cornice').run(4);
      // Over one rib after the other, flute to flute.
      const a = t.s;
      t.run(20);
      way.swing(RIB, 116).run(6).hop(4, 1, 12);
      way.swing(-RIB, 116).run(4);
      t.drop(3, 'Rock band').run(10);
      way.swing(-RIB, 116).run(8).hop(12, 1.4, 12);
      // Along the crest of one, to where it breaks off.
      way.swing(RIB / 2, 80).run(50).hop(48, 1.4, 12);
      t.drop(4.5, 'End of the rib').run(6);
      way.swing(RIB / 2, 80).run(10).hop(10, 1.4, 12);
      spines(t, way, t.s - a, 3);
      // Quiet: the snow levels out, and there is nothing to be seen beyond it.
      t.run(115, 21);
      const from = t.s;
      t.drop(6, 'The edge');
      t.run(20, 49, 110);
      way.swing(RIB, 120, 49).run(10).hop(4, 1.4, 12);
      way.swing(-RIB, 120, 39).run(20, 36);
      spines(t, way, t.s - from + 10, 3.6, 30, 50, 1.35);
      t.highlight(t.s - from + 4);
      t.run(100, 24).hop(45, 1.4, 12).finish();
    },
  },
  {
    id: 'pillow-drop', level: 7, name: 'Pillow Drop', highlight: 'Seven pillows, then the cliff', scoring: 'points',
    points: [6000, 14000, 28000], hue: 150, day: 0.3, snow: 0.25, face: 2, off: -400, at: 7960,
    build(t) {
      const way = new Way(t).floor(17);
      t.walls(5).trees(1376, 0.95, 30, { ahead: -40, big: 1.35 });
      // (single old trees stand closer, where the forest thins out toward the line)
      for (let k = 0; k < 44; k++) t.tree(60 + k * 29 + 16 * chance(k, 1), (k & 1 ? 1 : -1) * (25 + 6 * chance(k, 2)), 1.3 + 0.7 * chance(k, 3));
      t.run(14, 22, 40).run(30, 30);
      pillows(t, [[26, 1.4], [30, 1.8], [32, 2]]).run(8);
      way.swing(26, 92).rail(48, { ahead: -20 }).rail(32, { dl: 9, ahead: -44 }).rail(32, { dl: -9, ahead: 4 }).run(30);
      way.swing(-26, 92).run(6);
      t.kick({ h: 2.2, up: 3, half: 14 }, 'Root');
      // (whoever comes over it slowly must not be left standing on the flat below)
      sink(t, 2.2, 28, 90).run(12);
      pillows(t, [[34, 2.2], [36, 2.4], [36, 2.6]]).run(12);
      way.swing(-26, 92).rail(48, { ahead: -20 }).rail(32, { dl: -9, ahead: -44 }).rail(32, { dl: 9, ahead: 4 }).run(30);
      way.swing(26, 92).run(6);
      t.drop(4, 'Boulder');
      // Quiet: the old trees stand close here.
      t.run(86, 32);
      const from = t.s;
      pillows(t, [[36, 2.4], [36, 2.6], [36, 2.6], [38, 2.8], [38, 2.8], [38, 3], [40, 3]]);
      t.run(44).drop(13, 'Out of the trees');
      // (snow has slid off the cliff and lies against its foot: a soft, steep landing for those who only roll over the edge)
      t.shape(30, (u) => 5.5 * smooth((u - 1) / 1.5) * (1 - smooth((u - 3) / 22)), t.lip - t.s);
      t.highlight(t.s - from);
      t.run(60).finish();
    },
  },
  {
    id: 'the-last-line', level: 7, name: 'The Last Line', highlight: 'The furthest jump of them all', scoring: 'both',
    points: [7000, 17000, 29000], times: [74, 66, 62], hue: 40, day: 0.44, face: 3, off: -400, at: 7960,
    build(t) {
      const way = new Way(t).floor(16);
      t.walls(5).trees(460, 0.5, 46, { ahead: -40, big: 1.3 });
      t.run(14, 22, 40).run(40, 30);
      t.kick({ h: 2.4, up: 4, half: 12 }, 'Opening');
      // A wall to ride: the way bends left and its whole right side stands up.
      way.floor(9);
      t.walls(5, 13).run(16);
      way.swing(-34, 92, undefined, 9).walls(5).run(24);
      way.swing(34, 92, undefined, 9);
      t.rail(56, { ahead: 6 }).run(34);
      way.floor(18);
      t.rail(40, { dl: -7 }).rail(40, { dl: 7 }).run(40);
      t.drop(5, 'Step');
      sink(t, 3, 18, 100);
      // Two ways round an island of rock: the high one jumps, the low one has the long log at the bottom of its gully.
      t.trees(420, 0.5, 84, { big: 1.3 });
      way.floor(56);
      t.run(18);
      const a = t.s;
      way.swing(-30, 106).run(88);
      const len = t.s - a;
      t.shape(len, (u, d) => {
        const x = d + way.at(a + u) - LOW;
        const island = 9 * swell(u, len - 14, 90, 60) * (1 - smooth(Math.abs(d - 21) / 12));
        const gully = -5 * swell(u, len, 70, 60) * (1 - smooth((Math.abs(x) - 5) / 14));
        const lips = lip(u - 104, 16, 1.8) * (1 - smooth((Math.abs(d) - 8) / 4)) + lip(u - 70, 14, 1.5) * (1 - smooth((Math.abs(x) - 6) / 4));
        // (left of the high way the mountain rises: it runs along a shelf)
        const bank = 9 * swell(u, len, 60, 50) * smooth((-d - 14) / 26);
        return island + gully + lips + bank;
      }, -len);
      t.rail(40, { ahead: -50 }).rail(72, { dl: LOW + 30, ahead: -84, gaps: 1 });
      t.drop(7, 'Where the ways meet');
      sink(t, 2.5, 14, 90);
      for (const half of [46, 36, 26, 18, 12]) { way.floor(half); t.run(11); }
      t.rail(40, { ahead: -46 }).rail(32, { dl: 7, ahead: -38 });
      // A race into the last run-in: two hard berms.
      t.trees(560, 0.3, 58, { ahead: 60, big: 1.3 });
      way.floor(10);
      t.packed(1).walls(7);
      way.swing(50, 104, undefined, 10).run(22);
      way.swing(-40, 94, undefined, 10);
      way.floor(18);
      t.walls(4).run(110, 43).run(22, 27);
      const from = t.s;
      // (the mountain itself bends up to the edge, all across: nobody can miss it. It bends right to the lip, or slow riders
      // get no auto jump and trip over the brink; and the gap is one that somebody dropping in just above it still clears)
      t.run(32, -4, 55).drop(4, 'The last jump', { len: 11, depth: 26 });
      t.shape(560, (u) => -66 * swell(u, 560, 240, 320), t.lip - t.s);
      t.highlight(t.s - from).packed(0);
      t.run(50).hops([190, 290, 870, 1010]).finish();
    },
  },
];
