import { hash2 } from '../core/Rng';
import { BAND, type Feature } from './FeaturePlacer';
import { type Free, type Own, smooth, WalledFace } from './WalledFace';

/**
 * The sunny forest side: old firs in deep powder. The timber stands in islands, long down the fall line and
 * pointed uphill as gladers leave them, with open lanes between that wind down side by side. Where the hill is
 * steep enough a pillow line drops between them: snow heaped on a staircase of buried rocks and
 * logs. It has no walls. (How it is laid without moving a hit: WalledFace.)
 */

/** From the middle of one row of islands to the next, across the hill, and from one island to the next in its row, m. */
const ROW = 27, NEXT = 58;
/** Trunks stand at least this far apart, m (closer, and there would be more of them than a tile of snow draws). */
const APART = 5.6;
/** Places tried for a tree on an island. */
const TRIES = 130;
/** Open snow round a trunk, m: what the hits need is kept free besides. */
const ROOT = 1;
/** No tree on snow steeper than this, m a metre. */
const TOO_STEEP = 1.15;
/** Half the open lane down the middle of a band, m. */
const LANE = 9;
/** The zones above the timber: flutes, couloirs and gorges stay as they are. */
const BARE: ReadonlySet<string> = new Set(['spines', 'couloirs', 'gorge']);
/** From pillow to pillow down a line, m; how many there are; open snow above and below it and to its sides, m. */
const TIER = 9, FEWEST = 3, MOST = 10, ABOVE = 10, BELOW = 18, BESIDE = 2;
/** Trees keep this far off its sides, and off the way of whoever comes off its last pillow, m. */
const TREES = 5, RUN_OUT = 34;
/** It stands on no crest: its middle is at most this much above the snow to both sides, m. */
const CREST = 1.2;
/** The snow under a pillow line falls at least this much, m a metre, at most that, and leans to a side no more. */
const FALL = 0.42, WALL = 1.05, LEAN = 0.35;
/** Most pillow lines in a section. */
const LINES = 2;

export class ForestFace extends WalledFace {
  private rnd(k: number, b: number, i: number): number { return (hash2(hash2(this.seed ^ 0xf02e57, k * 8192 + b), i) >>> 8) / 16777216; }

  protected override raise(): void {} // (no walls here)

  protected override own(k: number, b: number): Own {
    const hits: Feature[] = [];
    if (k < 1 || !this.open(k, b)) return { hits, fins: [] };
    const around = this.around(k, b);
    // (a pillow line may well drop down the middle: it is snow, whoever comes that way rides it)
    this.pillows(k, b, this.ground(k, b, around, false, 0), hits);
    const free = this.ground(k, b, around, false, LANE);
    for (const f of hits) free.take(f.s - ABOVE, f.s + f.length + RUN_OUT, f.lateral - f.width / 2 - TREES, f.lateral + f.width / 2 + TREES);
    if (!BARE.has(this.fp.freeZone(k, b) ?? '')) {
      const timber = this.timber(k, b, free, hits);
      if (timber.length) hits.push({ ...NOTHING, kind: 'glade', id: this.id(k, b, hits.length), s: k * this.fp.sectionLength, lateral: this.fp.bandCenter(b), length: this.fp.sectionLength, width: BAND, timber, forest: true });
    }
    return { hits, fins: [] };
  }

  private id(k: number, b: number, n: number): number { return 2 ** 49 + (k * 256 + n) * 65536 + (b + 32768); }

  private readonly y = (s: number, l: number): number => this.fp.runY(s) + this.fp.groundOffset(s, l);

  /** Pillow lines, each where the free ground is longest, on snow that is steep and even enough for one. */
  private pillows(k: number, b: number, free: Free, hits: Feature[]): void {
    const L = this.fp.sectionLength, s0 = k * L;
    for (let n = 0; n < LINES; n++) {
      const width = 12 + 5 * this.rnd(k, b, 10 + n), half = width / 2 + BESIDE;
      let best = 0, at = 0, l = 0, fall = 0;
      for (let i = 0; i < 40; i++) {
        const c = free.l0 + 6 + half + this.rnd(k, b, 100 * (n + 1) + i) * (BAND - 12 - 2 * half), from = s0 + ABOVE + 6 * this.rnd(k, b, 100 * (n + 1) + 50 + i);
        for (let s = from; s + FEWEST * TIER + RUN_OUT < s0 + L; s += 12) {
          if (!free.box(s - ABOVE, s, c - half, c + half)) continue;
          let m = 0, sum = 0;
          while (m < MOST && s + (m + 1) * TIER + RUN_OUT < s0 + L && free.box(s + m * TIER, s + (m + 1) * TIER + BELOW, c - half, c + half)) {
            const u = s + m * TIER, f = (this.y(u, c) - this.y(u + TIER, c)) / TIER, a = this.y(u + TIER / 2, c - width * 0.8), z = this.y(u + TIER / 2, c + width * 0.8);
            if (f < FALL || f > WALL || Math.abs(a - z) > 1.6 * width * LEAN || this.y(u + TIER / 2, c) - (a + z) / 2 > CREST) break;
            sum += f; m++;
          }
          if (m > best) { best = m; at = s; l = c; fall = sum / m; }
        }
      }
      if (best < FEWEST) return;
      // (the steeper the hill, the taller the pillows can be before their tops lean back up it)
      hits.push({ ...NOTHING, kind: 'pillows', id: this.id(k, b, hits.length), s: at, lateral: l, length: best * TIER, width, height: Math.min(2.9, Math.max(1.5, (fall - 0.05) * TIER * 0.5)), count: best * 2, tiers: best, forest: true });
      free.take(at - ABOVE - 20, at + best * TIER + BELOW + 20, l - half - 20, l + half + 20);
    }
  }

  /** The trees of the section's islands: s, l and scale of each. */
  private timber(k: number, b: number, free: Free, lines: readonly Feature[]): Float32Array {
    const L = this.fp.sectionLength, s0 = k * L, out: number[] = [], rows = Math.floor(BAND / ROW);
    /** Plants one there if there is room (`since`: the first of those it may stand too close to). */
    const plant = (s: number, l: number, scale: number, since: number): void => {
      if (s < s0 || s >= s0 + L || !free.at(s, l, ROOT)) return;
      for (let n = since; n < out.length; n += 3) if (Math.hypot(out[n]! - s, out[n + 1]! - l) < APART) return;
      if (Math.abs(this.y(s - 3, l) - this.y(s + 3, l)) <= 6 * TOO_STEEP) out.push(s, l, scale);
    };
    // Tall ones close along both sides of every pillow line.
    for (const f of lines) for (let i = 0; i * 5 < f.length + 10; i++) for (const sd of [-1, 1]) {
      const q = 20000 + (f.id % 65521) + i * 8 + sd, out2 = f.width / 2 + TREES + ROOT + 1 + 6 * this.rnd(k, b, q) ** 2;
      plant(f.s - 4 + i * 5 + 2 * this.rnd(k, b, q + 3), f.lateral + sd * out2, 1.2 + 0.8 * this.rnd(k, b, q + 5), 0);
    }
    const beside = out.length;
    for (let c = 0; c < rows; c++) for (let j = -1; j * NEXT < L; j++) {
      const q = 1000 + c * 512 + (j + 1) * 64, rnd = (i: number): number => this.rnd(k, b, q + i);
      const long = 40 + 14 * rnd(0), sa = s0 + (j + (c & 1) / 2) * NEXT + 8 * rnd(1), half = 6.6 + 2 * rnd(2);
      const mid = free.l0 + (c + 0.5) * (BAND / rows) + (rnd(3) - 0.5) * 4;
      const first = out.length;
      for (let i = 0; i < TRIES; i++) {
        // (from its point uphill, where one tree stands, to its round lower end)
        const t = (i + rnd(4 + i % 28)) / TRIES, s = sa + t * long;
        const wide = half * Math.min(1, 0.25 + 1.5 * t) * Math.sqrt(Math.min(1, (1 - t) * 6)), e = (hash2(this.seed ^ (q + i), k * 8192 + b) >>> 8) / 8388608 - 1;
        const l = mid + 5 * Math.sin(s / 41 + (b & 7)) + e * wide;
        // (the tall ones in its heart, slimmer ones along the lanes; beside a pillow line its own stand first)
        plant(s, l, (0.95 + 1.0 * (1 - Math.abs(e)) * smooth(t * 3)) * (0.88 + 0.3 * rnd(33 + i % 28)), beside > 0 ? 0 : first);
      }
    }
    return Float32Array.from(out);
  }
}

const NOTHING: Feature = {
  kind: 'glade', id: 0, s: 0, length: 0, lateral: 0, width: 0, height: 0, inRun: 0, deck: 0, landing: 0, knuckleHeight: 0, count: 0, side: 1,
  topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false,
};
