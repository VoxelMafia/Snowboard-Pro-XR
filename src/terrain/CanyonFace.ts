import { hash2 } from '../core/Rng';
import { lineOf } from '../dream/Lines';
import { BAND, type Feature } from './FeaturePlacer';
import { gather, type IceWall } from './IceWalls';
import { read } from './halls/Cave';
import { closing, type Joint, joints, PASS, rimKey, rims } from './CanyonRims';
import { between, CELL, FOOT, type Free, type Gorge, LEFT, type Own, type Point, smooth, WalledFace } from './WalledFace';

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
/** Walls keep this far off the middle of the dream line's ways, m. */
const BY_WAY = 6;
/** How far down a flight carries a rider past where the way over a gap began to bend, m. */
const FLIES = 30;
/** ...and the wall beside that is at least so thick, m. */
const THIN = 5;
/** And so far off the line before a hall's way in and after its way out, m: how far to either side, up and down. */
const BY_MOUTH = 18, BEFORE = 70, AFTER = 100;
/** A wall is open where it would hold a rider in a dip deeper than this, m; beyond its ends so far on nothing may stand in the way out. */
const DAM = 1.6, ROUND_END = 10;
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
    const around = this.around(k, b), rnd = (i: number): number => this.rnd(k, b, i), big = this.big(k);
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

  /** Its long walls, in what ground the hits, the rails and the gorge leave. */
  protected override raise(k: number, b: number, hits: readonly Feature[], lines: Point[][]): void {
    const L = this.fp.sectionLength, s0 = k * L, free = this.rock(k, b, hits, [0, L]), gorge = lines.length;
    for (let i = 0; i < gorge; i++) {
      const path = lines[i] = lines[i]!.map((p) => this.besideFlight(p));
      // (it begins and ends where there is room for it)
      while (path.length > 2 && path[0]!.w < THIN / 2) path.shift();
      while (path.length > 2 && path[path.length - 1]!.w < THIN / 2) path.pop();
    }
    for (const p of lines.flatMap(between)) free.round(p.s, p.l, p.w / 2 + PASS);
    for (const path of rims(free, s0, L, this.over(k, b), this.over(k + 1, b), rimKey(this.seed, b), this.big(k))) lines.push(this.eased(path));
    closing(lines.slice(gorge));
    for (const path of lines) this.level(path);
  }

  /** A gorge's wall gives way where riders come down: over a gap they fly straight on while the dream line's way bends. */
  private besideFlight(p: Point): Point {
    const line = lineOf(2);
    if (line) for (const way of line.ways) {
      if (way.def.level !== 'over' || p.s < way.from || p.s > way.to) continue;
      const l = line.centre + way.off(p.s), was = line.centre + way.off(Math.max(way.from, p.s - FLIES));
      if (Math.abs(was - l) < 2) continue;
      const lo = Math.min(l, was) - BY_WAY, hi = Math.max(l, was) + BY_WAY, a = p.l - p.w / 2, b = p.l + p.w / 2;
      if (b <= lo || a >= hi) continue;
      // Thinner, or over to the other side as far as the next way there lets it: between the two it is as low as it is thin.
      const side = p.l < (lo + hi) / 2 ? -1 : 1, edge = side < 0 ? lo : hi;
      let far = Math.max(side < 0 ? edge - a : b - edge, THIN);
      for (const o of line.ways) if (o !== way && p.s >= o.from && p.s <= o.to) { const room = (line.centre + o.off(p.s) - edge) * side; if (room > 0) far = Math.min(far, room - BY_WAY - 1); }
      far = Math.max(1.2, far);
      p = { ...p, l: edge + (side * far) / 2, w: far, h: Math.min(p.h, 3 * far) };
    }
    return p;
  }

  /** Its crest falls with the slope in one long line: over a dip in the ground the wall is taller, over a hump lower. */
  private level(path: Point[]): void {
    const snow = (s: number, l: number): number => this.fp.runY(s) + this.fp.groundOffset(s, l);
    for (const p of path) p.g = snow(p.s, p.l);
    const even = path.map((p, i) => { let sum = 0, n = 0; for (let q = -2; q <= 2; q++) { const a = path[Math.max(0, i - Math.abs(q))]!, b = path[Math.min(path.length - 1, i + Math.abs(q))]!, whole = i - Math.abs(q) >= 0 && i + Math.abs(q) < path.length; if (whole) { sum += (a.g! + b.g!) / 2; n++; } } return sum / n - p.g!; });
    path.forEach((p, i) => { if (!p.on) p.h = Math.max(0.65 * p.h, Math.min(1.5 * p.h, p.h + even[i]!)); });
  }

  /**
   * Where a wall stands across the lowest way down: the snow along its foot dips there, rises again to both hands before it comes
   * to an end of the wall, and does not run off away from it. Whoever came down into that would not come out.
   */
  protected override dams(path: readonly Point[]): readonly Point[] {
    const out: Point[] = [], n = path.length, past = Math.ceil(ROUND_END / 4), snow = (s: number, l: number): number => this.fp.runY(s) + this.fp.groundOffset(s, l);
    if (n < 3) return out;
    // (the middle line, and straight on past both ends: that is where riders go round it, or where the next section has it)
    const at = (i: number, off: number): number => {
      const c = Math.max(0, Math.min(n - 1, i)), a = path[Math.max(0, c - 1)]!, b = path[Math.min(n - 1, c + 1)]!, p = path[c]!, d = Math.hypot(b.s - a.s, b.l - a.l) || 1, us = (b.s - a.s) / d, ul = (b.l - a.l) / d;
      return snow(p.s + us * 4 * (i - c) - ul * off, p.l + ul * 4 * (i - c) + us * off);
    };
    for (const side of [-1, 1]) {
      const foot: number[] = [];
      for (let i = -past; i < n + past; i++) foot.push(at(i, side * (path[Math.max(0, Math.min(n - 1, i))]!.w / 2 + FOOT)));
      for (let q = past; q < n + past; q++) {
        const y = foot[q]!, i = q - past, w = path[i]!.w / 2 + FOOT;
        if (foot[q - 1]! < y || foot[q + 1]! <= y) continue;
        // How far up it is to either hand before it goes down again below this.
        const rise = (step: number): number => { let top = 0; for (let e = q + step; e >= 0 && e < foot.length && foot[e]! >= y; e += step) top = Math.max(top, foot[e]! - y); return top; };
        if (Math.min(rise(-1), rise(1)) < DAM || at(i, side * (w + 6)) < y || at(i, side * (w + 14)) < y) continue;
        out.push(path[i]!);
      }
    }
    return out;
  }

  /** How high its rock stands so far down. */
  private big(k: number): number { return 0.85 + 0.35 * this.fp.difficulty(k); }

  /** Where walls go on over the seam above section k: the same whichever of the two sections asks. */
  private over(k: number, b: number): readonly Joint[] {
    if (k < 2 || !this.open(k - 1, b) || !this.open(k, b)) return [];
    const s = k * this.fp.sectionLength, up = this.laid(k - 1, b), down = this.laid(k, b), reach = 32;
    const free = this.rock(k, b, [...this.around(k - 1, b), ...this.around(k, b), ...up.hits, ...down.hits], [-reach, reach]);
    for (const p of [...up.fins, ...down.fins].flatMap(between)) free.round(p.s, p.l, p.w / 2 + PASS);
    const all = joints(free, s, rimKey(this.seed, b), this.big(k));
    for (const j of all) this.eased([{ s, l: j.l, w: j.w, h: j.h }]).forEach((p) => { j.h = p.h; });
    return all;
  }

  /** The ground for rock, from and to so far past the section's start: clear of the dream line's ways too, whether they are laid or not. */
  private rock(k: number, b: number, hits: readonly Feature[], reach: readonly [number, number]): Free {
    const free = this.ground(k, b, hits, true, undefined, reach, 2), sb = free.s0 + free.ns * CELL;
    free.take(free.s0, sb, free.l0, free.l0 + LEFT);
    const line = lineOf(2);
    if (line) for (const way of line.ways) for (let s = Math.max(way.from, free.s0); s < Math.min(way.to, sb); s += CELL) {
      const l = line.centre + way.off(s);
      free.take(s, s + CELL, l - BY_WAY, l + BY_WAY);
    }
    // (over a hall's roof a wall may stand, not where riders come up to its way in, nor where they come out)
    for (const h of this.fp.tunnels.halls) for (let u = -BEFORE; u < h.len + AFTER; u += CELL) {
      const s = h.sa + u, l = h.l + read(h.ways[0]!.lane.c, u);
      if ((u < h.roofed[0] || u > h.roofed[1]) && s + CELL > free.s0 && s < sb) free.take(s, s + CELL, l - BY_MOUTH, l + BY_MOUTH);
    }
    return free;
  }
}

/** How many lines of rail there are. */
const lines = (hits: readonly Feature[]): number => hits.reduce((n, f) => n + (f.piece === 0 ? 1 : 0), 0);
