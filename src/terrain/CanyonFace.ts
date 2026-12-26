import { hash2 } from '../core/Rng';
import { BAND, type Feature } from './FeaturePlacer';
import { gather, type IceWall } from './IceWalls';
import { between, CELL, ENDS, FOOT, type Free, type Gorge, LEFT, OVER, type Own, type Point, SIGHT, smooth, WalledFace } from './WalledFace';

/**
 * The canyon side: black volcanic rock in deep snow, laid as fins and columns stand in Bryce or Moab. Wherever the hits leave room
 * for it a gorge is cut, two walls to ride between with steel rails down its floor; round it and between stand fins of
 * rock along the fall line and lone columns (hoodoos) to weave through. (How it is laid without moving
 * a hit: WalledFace.)
 */

/** A rail needs this much open snow before it and behind it, and to either side, m. */
const RUN_IN = 14, RUN_OUT = 10, BESIDE = 2.6;
/** Its pieces are this long, m, the fewest and the most of them in a line. */
const PIECE = 9, LEAST = 3, MOST = 9;
/** Under a rail the snow leans to a side no more than this, m a metre, changes its fall over a piece no more, and is no steeper. */
const LEAN = 0.4, BREAK = 0.35, STEEP = 1.1;
/** Beside the lane down a gorge's middle a rail keeps this far off it, m: whoever does not want it rides past. */
const OFF_LANE = 5.5;
/** Between two walls there is this much room to ride through, m, and between the columns of a group. */
const PASS = 12, GAP = 6.5;
/** Most lines of rail in a section. */
const LINES = 3;

export class CanyonFace extends WalledFace {
  protected override readonly stone = true;
  /** (between two tracks the open snow is one face wide: its walls line it on both sides) */
  protected override readonly trackClear = 14;

  private rnd(k: number, b: number, i: number): number { return (hash2(hash2(this.seed ^ 0xca2707, k * 8192 + b), i) >>> 8) / 16777216; }

  /** (many of its walls are single columns: a dozen or two of them close together are drawn as one) */
  protected override built(pieces: IceWall[]): readonly IceWall[] { return gather(pieces, 18, 75); }

  /** The rails, and the gorge they run through. */
  protected override own(k: number, b: number): Own {
    const hits: Feature[] = [], fins: Point[][] = [];
    if (k < 1 || !this.open(k, b)) return { hits, fins };
    const around = this.around(k, b), rnd = (i: number): number => this.rnd(k, b, i), big = 0.85 + 0.35 * this.fp.difficulty(k);
    let gorge: Gorge | null = null;
    // (as broad as the walls go there)
    const rock = this.ground(k, b, around, true);
    for (const w of [11 + 2 * rnd(1), 8.5, 6.5]) {
      gorge ??= this.gorge(k, b, rock, (p) => fins.push(this.eased(p)), { w, h: (18 + 9 * rnd(2)) * big, swing: 6 + 6 * rnd(3), phase: rnd(4) * 6.3, longs: [190, 140, 100, 70], gaps: 9, least: 38, every: 20 });
    }
    const free = this.ground(k, b, around, false, 3), lane = (s: number): number => this.fp.corridorCenter(s, b);
    for (const p of fins.flatMap(between)) free.round(p.s, p.l, p.w / 2 + 3);
    // Down the gorge: on its middle where the lane runs elsewhere, else to both sides of it.
    if (gorge) {
      const { sa, long, mid } = gorge, side = rnd(5) < 0.5 ? -1 : 1;
      [side, -side].forEach((sd, i) => {
        if (i === 0 || rnd(6) < 0.6) this.rail(k, b, free, hits, sa - 6, sa + long + 20, (s) => mid(s) + sd * OFF_LANE * smooth((14 - Math.abs(mid(s) - lane(s))) / 6), rnd(7 + i));
      });
    }
    // And on the open snow, down the fall line with a slow bend in it.
    for (let i = 0; i < 24 && lines(hits) < LINES; i++) {
      const s0 = k * this.fp.sectionLength, sa = s0 + 20 + 130 * rnd(20 + i), l = this.fp.bandCenter(b) + (rnd(50 + i) - 0.5) * 160, turn = rnd(80 + i) * 6.3;
      this.rail(k, b, free, hits, sa, sa + 110, (s) => l + 3 * Math.sin((s - sa) / 26 + turn), rnd(110 + i));
    }
    return { hits, fins };
  }

  /** Lays the longest line of rail that fits along `at` between s = from and to. */
  private rail(k: number, b: number, free: Free, hits: Feature[], from: number, to: number, at: (s: number) => number, r: number): void {
    const s0 = k * this.fp.sectionLength, ok = (sa: number, sb: number): boolean => { for (let s = sa; s < sb; s += CELL) { const l = at(s); if (!free.box(s, s + CELL, l - BESIDE, l + BESIDE)) return false; } return true; };
    let best = 0, start = 0;
    for (let s = Math.max(from, s0 + RUN_IN + 2); s < to; s += 6) {
      if (!ok(s - RUN_IN, s)) continue;
      let n = 0;
      // (nor where the mountain leans or breaks away under it)
      while (n < MOST && this.even(s + n * PIECE, at) && s + (n + 1) * PIECE + RUN_OUT < Math.min(to + RUN_OUT, s0 + this.fp.sectionLength) && ok(s + n * PIECE, s + (n + 1) * PIECE + RUN_OUT)) n++;
      if (n > best) { best = n; start = s; }
    }
    if (best < LEAST) return;
    let top = 0.15, line = 0;
    for (let j = 0; j < best; j++) {
      const s = start + j * PIECE, l = at(s), skew = at(s + PIECE) - l, id = 2 ** 48 + (k * 256 + hits.length) * 65536 + (b + 32768);
      if (j === 0) line = id;
      // (up onto it from the snow, over rises and dips, and down low at its end)
      const topEnd = j === best - 1 ? 0.45 : j % 3 === 1 ? 1 : 0.7;
      hits.push({
        kind: 'rail', id, s, lateral: l + skew / 2, length: PIECE, width: 1.2 + Math.abs(skew), height: 0, inRun: 0, deck: 0, landing: 0, knuckleHeight: 0, count: 0, side: 1,
        topStart: top, topEnd, gapA: 0, gapB: 0, huge: false, natural: true, skew, line, piece: j, pieces: best, look: r < 0.6 ? 'tubeOrange' : 'tubePurple', canyon: true,
      });
      top = topEnd;
    }
    for (let s = start - RUN_IN; s < start + best * PIECE + RUN_OUT; s += CELL) { const l = at(s); free.take(s, s + CELL, l - 8, l + 8); }
  }

  /** Is the snow under a piece of rail from s on fit for one: hardly leaning to a side, no sudden drop below it, and no wall of a slope? */
  private even(s: number, at: (s: number) => number): boolean {
    const y = (u: number, dl: number): number => this.fp.runY(s + u) + this.fp.groundOffset(s + u, at(s + u) + dl), up = y(-4, 0) - y(PIECE / 2, 0), down = y(PIECE / 2, 0) - y(PIECE + 4, 0), long = PIECE / 2 + 4;
    return Math.abs(y(PIECE / 2, 4) - y(PIECE / 2, -4)) < 8 * LEAN && Math.abs(down - up) < long * BREAK && Math.max(up, down) < long * STEEP;
  }

  /** Lower toward a ridge. */
  private eased(path: Point[]): Point[] {
    for (const p of path) p.h *= 0.5 + 0.5 * smooth((this.shape.own(p.s, p.l) - 0.75) / 0.25);
    return path;
  }

  /** Fins along the fall line, and hoodoos in what room is left. */
  protected override raise(k: number, b: number, hits: readonly Feature[], lines: Point[][]): void {
    const fp = this.fp, L = fp.sectionLength, s0 = k * L, free = this.ground(k, b, hits, true), rnd = (i: number): number => this.rnd(k, b, 200 + i), big = 0.85 + 0.35 * fp.difficulty(k);
    const taken = (path: readonly Point[], ramp = PASS): void => { for (const p of between(path)) free.round(p.s, p.l, p.w / 2 + ramp); };
    const add = (path: Point[]): void => { lines.push(this.eased(path)); taken(path); };
    const shown = (p: Point): boolean => this.seen(hits, p.s - SIGHT, p.l, p.s, p.l, p.h * 0.8);
    lines.forEach(taken);
    // (the broadest first; then slimmer ones in what those leave)
    [11 + 2 * rnd(20), 9.5, 8, 7, 6.5, 6.5].forEach((w, i) => {
      const h = (17 + 9 * rnd(50 + i)) * big, path = this.thread(free, w / 2 + FOOT, 22, 40 + 60 * rnd(30 + i), rnd(40 + i));
      if (path) add(path.map((p) => ({ ...p, h, w })));
    });
    for (let i = 0, n = 0; i < 120 && n < 4; i++) {
      const w = 5.5 + 3 * rnd(1000 + i), h = (12 + 10 * rnd(1300 + i)) * big, half = 5 + 3 * rnd(1500 + i), t = (rnd(2200 + i) - 0.5) * 6;
      const s = s0 + ENDS + 12 + rnd(1600 + i) * (L - 2 * ENDS - 24), l = free.l0 + LEFT + 8 + rnd(1900 + i) * (BAND + OVER - LEFT - 16);
      const path: Point[] = [-1, 0, 1].map((q) => ({ s: s + q * half, l: l + q * t, h, w }));
      if (!between(path).every((p) => free.at(p.s, p.l, p.w / 2 + FOOT)) || !shown(path[0]!)) continue;
      add(path);
      n++;
    }
    // Hoodoos: slender columns in loose groups, room between them for whoever weaves through.
    for (let g = 0, n = 0; g < 240 && n < 16; g++) {
      const sm = s0 + ENDS + 8 + rnd(9000 + g) * (L - 2 * ENDS - 16), lm = free.l0 + LEFT + 6 + rnd(9300 + g) * (BAND + OVER - LEFT - 12);
      if (free.room(sm, lm) < 4) continue;
      for (let i = 0; i < 9 && n < 16; i++) {
        const q = 10000 + g * 16 + i, far = i === 0 ? 0 : 6 + 22 * rnd(q), turn = rnd(q + 4000) * 6.3, w = 3.6 + 1.8 * rnd(q + 8000), h = (9 + 11 * rnd(q + 12000)) * big, s = sm + far * Math.cos(turn), l = lm + far * Math.sin(turn);
        const path: Point[] = [-1, 1].map((e) => ({ s: s + e * 2.4, l, h, w }));
        if (!path.every((p) => free.at(p.s, p.l, w / 2 + 1.5)) || !shown(path[0]!)) continue;
        lines.push(this.eased(path)); taken(path, GAP);
        n++;
      }
    }
  }
}

/** How many lines of rail there are. */
const lines = (hits: readonly Feature[]): number => hits.reduce((n, f) => n + (f.piece === 0 ? 1 : 0), 0);
