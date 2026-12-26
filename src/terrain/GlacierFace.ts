import { hash2 } from '../core/Rng';
import { BAND, type Feature } from './FeaturePlacer';
import { between, FOOT, type Free, LEFT, OVER, type Own, type Point, RAMP, SIGHT, smooth, WalledFace } from './WalledFace';

/**
 * The glacier: what a face of ice has over the slope's own hits. A real one is calm where it lies
 * flat and breaks where the ground steepens, and it steps down like that again and again. So every
 * three sections of a face one breaks: into an icefall (ranks of ice walls with ramps between them)
 * or a blue canyon (two walls to ride between). The section above it opens in a pack of crevasses;
 * the rest is firn with a wall or a tower of ice here and there. At the top of the face lies the
 * bergschrund, the long crack where the ice tears away from the mountain.
 *
 * (How it is laid without moving a hit: WalledFace.)
 */

/** What a stretch of the glacier is. */
export type IceState = 'schrund' | 'firn' | 'roll' | 'icefall' | 'canyon';

/** Sections to one step of the glacier: one of them is broken ice. */
const STEP = 3;
/** Rider speeds a crevasse is flown at, m/s, and the hardest it may land at each (m/s into the slope: 5.4 is a drop of 1.5 m onto a flat). */
const SPEEDS: readonly number[] = [12, 16, 20, 24, 28], INTO: readonly number[] = [5.4, 5.4, 5.4, 6.4, 7.4];
/** The most snow that is moved to level a crevasse's ground, m. */
const LEVEL = 3;
/** Everybody has to come over a crevasse's far edge at least this high, m. */
const CLEAR = 0.35;
/** The hardest anybody may come down off a roll above or below one, m/s into the slope. */
const ROLL = 7.5;
/** Free ground above a crevasse's run-in, and from one of a pack to the next, m. */
const RUN_IN = 30, RUN_OUT = 20, APART = 6, PACK_FAR = 110;
/**
 * Crevasses, the biggest first: drop to the far edge, slot, run-in, landing, run-out, m. The slope's own have 2 m and
 * more of drop off 10 m of run-in, and throw most riders down harder than INTO; whoever rides off a lip without a jump
 * falls at twice their weight here (GlacierFace.flight), and that leaves about 1.2 m as the deepest drop that is soft for slow and fast.
 * The slot is as narrow as it may be: the board looks 2.5 m ahead for a lip, and over a shorter one sees only the far edge and follows the snow down.
 */
const CRACKS: readonly (readonly number[])[] = [[1.6, 3.9, 26, 16, 24], [1.3, 3.9, 26, 14, 24], [1.2, 3.9, 20, 14, 20], [1, 3.9, 20, 14, 16], [1, 3.9, 16, 16, 12]];
/** The ground is drawn a point a metre: with the lip this far past one a slot is as wide on the snow as it is here (and a tenth), not up to two metres more. */
const PAST_POINT = 0.05;
/** The bergschrund runs across the face about here, m down it, and is looked for this far to either side of that line. */
const SCHRUND_S = 470, SCHRUND_NEAR = 170;

export class GlacierFace extends WalledFace {
  protected override readonly minds = false;
  override forget(): void { super.forget(); this.steeps.clear(); }

  // --- What the ice does where ------------------------------------------------------------------------

  private rnd(k: number, b: number, i: number): number { return (hash2(hash2(this.seed ^ 0x91ac1e, k * 8192 + b), i) >>> 8) / 16777216; }

  /** How far a section falls, metres a metre, by the great shapes of its ground. */
  private steep(k: number, b: number): number {
    const key = WalledFace.key(k, b);
    let v = this.steeps.get(key);
    if (v === undefined) {
      const L = this.fp.sectionLength, s = k * L, l = this.fp.bandCenter(b), y = (at: number): number => {
        let sum = 0;
        for (let q = -1; q <= 1; q++) sum += this.fp.groundOffset(at, l + q * 50);
        return this.fp.runY(at) + sum / 3;
      };
      v = (y(s) - y(s + L)) / L;
      if (this.steeps.size > 1024) this.steeps.clear();
      this.steeps.set(key, v);
    }
    return v;
  }
  private readonly steeps = new Map<number, number>();

  /** Which section of a step breaks: the steepest, give or take. (Two faces side by side share their steps, so an icefall runs on across them.) */
  private breaks(step: number, b: number): number {
    const from = step * STEP - (hash2(this.seed ^ 0x57e9, b >> 1) % STEP);
    let at = from, most = -Infinity;
    for (let k = from; k < from + STEP; k++) {
      const v = k < 3 ? -1 : this.steep(k, b) + 0.12 * this.rnd(k, b >> 1, 3);
      if (v > most) { most = v; at = k; }
    }
    return at;
  }

  state(k: number, b: number): IceState {
    if (k * this.fp.sectionLength < SCHRUND_S + SCHRUND_NEAR && (k + 1) * this.fp.sectionLength > SCHRUND_S - SCHRUND_NEAR && k < 3) return 'schrund';
    const off = hash2(this.seed ^ 0x57e9, b >> 1) % STEP, step = Math.floor((k + off) / STEP);
    if (this.breaks(step, b) === k) {
      // (turn about down a face, and where one breaks its neighbour does the other)
      return ((step + b + (hash2(this.seed ^ 0x3f1d, step >> 2) & 1)) & 1) === 0 ? 'canyon' : 'icefall';
    }
    return this.breaks(Math.floor((k + 1 + off) / STEP), b) === k + 1 ? 'roll' : 'firn';
  }

  // --- Crevasses ---------------------------------------------------------------------------------------

  private crack(k: number, b: number, lip: number, l: number, width: number, [D, slot, inRun, landing, deck]: readonly number[]): Feature {
    return {
      kind: 'crevasse', id: 2 ** 48 + k * 64 * 65536 + (b + 32768), s: lip - inRun!, lateral: l, length: inRun! + slot! + landing! + deck!, width, height: D!, inRun: inRun!, deck: deck!, landing: landing!, slot: slot!,
      knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true, glacier: true,
    };
  }

  /** Levels f's ground: false where that would take more than shovels, the mountain's own shape being too uneven there. */
  private level(f: Feature, bare: Map<number, number>): boolean {
    // (places tried lie on a grid of 2.5 by 25 cm, and one is asked for again and again as the widths are gone through)
    const o = (s: number, l: number): number => {
      const key = Math.round(s * 40) * 4194304 + Math.round(l * 4);
      let v = bare.get(key);
      if (v === undefined) bare.set(key, (v = this.fp.groundOffset(s, l)));
      return v;
    }, g: number[] = [];
    for (const s of [f.s, f.s + f.length / 2, f.s + f.length]) for (let q = -1; q <= 1; q++) { const l = f.lateral + (q * f.width) / 2; g.push((o(s - 5, l) + o(s, l) + o(s + 5, l) + o(s, l - 3) + o(s, l + 3)) / 5); }
    f.grade = g;
    for (let i = 1; i < 6; i++) for (let q = -2; q <= 2; q++) if (Math.abs(this.fp.levelled(f, (i / 6) * f.length, f.lateral + q * (f.width / 4 + 1))) > LEVEL) return false;
    return true;
  }

  /** The snow down one line, worked out once a metre (straight between). */
  private down(hits: readonly Feature[], from: number, l: number): (s: number) => number {
    const near = hits.filter((f) => Math.abs(l - f.lateral) < f.width / 2 + 45), kept = new Float64Array(420).fill(NaN), at = (i: number): number => {
      const v = kept[i];
      return v === undefined ? this.snow(near, from + i, l) : v === v ? v : (kept[i] = this.snow(near, from + i, l));
    };
    return (s) => { const x = s - from, i = Math.floor(x), t = x - i; return at(i) * (1 - t) + at(i + 1) * t; };
  }

  /**
   * Does everybody who comes straight down onto it, slow or fast, land softly beyond it, wherever on its run-in their board
   * leaves the snow, and does nobody fly off a roll beside it? `ground`: the snow on the line, dl off its middle, without it.
   */
  private rides(f: Feature, ground: (s: number) => number, dl: number): boolean {
    const lip = f.s + f.inRun, slot = f.slot!, cp = Math.cos(this.fp.pitchAt(lip)), l = f.lateral + dl;
    // (the slot itself is no ground to land on, so none to measure a slope over either: straight from lip to lip)
    const y = (s: number): number => {
      const u = s - f.s, v = u - f.inRun;
      return ground(s) + (u <= 0 || u >= f.length ? 0 : v >= 0 && v < slot ? f.height * (1 - (0.9 * v) / slot) + this.fp.levelled(f, u, l) : this.fp.heightAt(f, u, l));
    };
    const off = (g: (s: number) => number, s: number): number => Math.atan((g(s) - g(s - 3)) / (3 * cp)), edge = lip + slot + 0.1;
    /** How hard whoever leaves the snow at s with v lands: Infinity if they do not come clear over the far edge. */
    const lands = (s: number, v: number): number => this.flight(y, cp, s, off(y, s), v, lip, edge);
    // Off every spot of its run-in, and off any roll above it: they come down on it steeper than the slope is.
    for (let s = f.s - RUN_IN; ; s += 4) {
      const at = Math.min(s, lip - PAST_POINT);
      for (let i = 0; i < SPEEDS.length; i++) {
        const hit = lands(at, SPEEDS[i]!);
        if (hit <= INTO[i]!) continue;
        // (many a roll of the mountain throws a fast rider that hard by itself: the crevasse must not make it worse)
        if (hit === Infinity || s >= f.s || hit > Math.max(ROLL, this.flight(ground, cp, at, off(ground, at), SPEEDS[i]!) + 0.6)) return false;
      }
      if (s >= lip) break;
    }
    // Nor may its run-out throw them again harder than that, or the ground below it harder than it did.
    for (let s = lip + slot + 4; s < f.s + f.length + RUN_OUT; s += 4) for (let i = 0; i < SPEEDS.length; i += 2) {
      const hit = this.flight(y, cp, s, off(y, s), SPEEDS[i]!);
      if (hit > INTO[i]! && (s < f.s + f.length - 4 || hit > this.flight(ground, cp, s, off(ground, s), SPEEDS[i]!) + 0.3)) return false;
    }
    return true;
  }

  /**
   * How hard whoever rides off the snow y at s0 comes down on it, m/s into the slope. landingHit, but falling as riders do
   * who did not jump (SnowboardPhysics airHold): near the snow at twice their weight, from 5 m over it (and over the open
   * slot from lip to edge) at their own. Infinity: in the slot, or not clear over its edge.
   */
  private flight(y: (s: number) => number, cp: number, s0: number, a: number, v: number, lip = Infinity, edge = Infinity): number {
    const vx = v * Math.cos(a), dt = 0.04;
    let h = y(s0), vy = v * Math.sin(a), s = s0, snow = h;
    for (let i = 0; i < 75; i++) {
      const open = s > lip && s < edge ? 10 : 0, over = h - snow + open, before = s;
      vy -= 9.81 * (1 + Math.max(0, Math.min(1, (5 - over) / 3))) * dt;
      h += vy * dt; s += (vx * dt) / cp;
      snow = y(s);
      if (before < edge && s >= edge && h + ((edge - s) / (s - before)) * vy * dt < y(edge) + CLEAR) return Infinity;
      if (i < 2 || h > snow || (s > lip && s < edge)) continue;
      const slope = (y(s + 3) - y(s - 3)) / (6 * cp);
      return Math.abs(slope * vx - vy) / Math.hypot(slope, 1);
    }
    return Infinity;
  }

  /** Section (k, b)'s crevasses, and the fins of ice that mark their ends from afar. */
  protected override own(k: number, b: number): Own {
    const out: Feature[] = [], fins: Point[][] = [], all = { hits: out, fins };
    if (k < 1 || !this.open(k, b)) return all;
    const state = this.state(k, b), schrund = state === 'schrund', most = state === 'roll' ? 3 : 2;
    const fp = this.fp, L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b), hits = this.around(k, b), free = this.ground(k, b, hits, false);
    let tall: Free | null = null; // (where walls may stand)
    type Laid = { f: Feature; fins: Point[][] };
    const bare = new Map<number, number>(), lines = new Map<number, (s: number) => number>(), line = (l: number): ((s: number) => number) => {
      let y = lines.get(l);
      if (!y) lines.set(l, (y = this.down(hits, s0 - 40, l)));
      return y;
    };
    /** One with its run-in starting at (s, l), as big and as wide as goes there. */
    const lay = (s: number, l: number): Laid | null => {
      for (const form of CRACKS) for (const width of schrund ? [90, 72, 56, 42, 30, 22, 17, 14] : [44, 36, 28, 22, 17, 14]) {
        const f = this.crack(k, b, s + form[2]!, l, width, form), lip = s + f.inRun, out = Math.round(width * 0.3), side = width / 2 + 6;
        if (Math.abs(l - bc) + side > 86 || f.s + f.length > s0 + L - 20 || !free.box(s, s + f.length, l - side, l + side) || fp.tunnels.overPullout(lip, l)) continue;
        // Its fins: at least one has to stand, and be in sight in time. (Asked before the ride, which costs far more.)
        const ends: Point[][] = [];
        for (const sd of [-1, 1]) for (const past of [8, 10, 13, 17, 22, 28]) {
          const c = l + sd * (width / 2 + past), fin = [-9, 1, 11].map((u, q): Point => ({ s: lip + u, l: c + (q - 1) * 1.5 * sd, h: 8, w: 6 }));
          if (fin.every((p) => free.at(p.s, p.l, 2.5)) && (tall ??= this.ground(k, b, hits, true)) && fin.every((p) => tall!.at(p.s, p.l, 1))) { ends.push(fin); break; }
        }
        if (!ends.length || !this.level(f, bare) || ![0, -out, out].every((dl) => this.rides(f, line(l + dl), dl))) continue;
        if (ends.some((fin) => [0, 10, 20].some((n) => this.seen(hits, lip - SIGHT + n, l, lip + 1, fin[1]!.l, 7)))) return { f, fins: ends };
      }
      return null;
    };
    // Down every line across the face, as many as fit one below the other; the line with the most is taken, then what is left beside it.
    const first = Math.floor(this.rnd(k, b, 11) * 41), shift = Math.floor(this.rnd(k, b, 12) * 4);
    const none = new Set<number>();
    for (let round = 0; round < 2 && out.length < most; round++) {
      let best: Laid[] = [], score = 0;
      for (let i = 0; i < 41; i++) {
        const l = bc + (((first + i * 11) % 41) - 20) * 4, got: Laid[] = [];
        for (let s = s0 + 14 + shift + PAST_POINT; s < s0 + L - 64 && got.length < most - out.length; ) {
          const last = got[got.length - 1]?.f;
          if (last && s > last.s + PACK_FAR) break;
          // (where none went in the first round none goes in the second: there is only less room)
          const c = none.has(s * 1024 + i) ? null : lay(s, l);
          if (!c) none.add(s * 1024 + i);
          if (c) { got.push(c); s += Math.ceil(c.f.length) + APART; } else s += 5;
        }
        const v = got.reduce((n, c) => n + 60 + c.f.width, 0);
        if (v > score) { score = v; best = got; }
      }
      if (!best.length) break;
      for (const c of best) {
        c.f.id += out.length * 65536; out.push(c.f); fins.push(...c.fins);
        free.take(c.f.s - 12, c.f.s + c.f.length + 12, c.f.lateral - c.f.width / 2 - 16, c.f.lateral + c.f.width / 2 + 16);
      }
    }
    return all;
  }

  // --- Walls -------------------------------------------------------------------------------------------

  /** The section's walls, into `lines` (which has its fins already). */
  protected override raise(k: number, b: number, hits: readonly Feature[], lines: Point[][]): void {
    const fp = this.fp, L = fp.sectionLength, s0 = k * L, free = this.ground(k, b, hits, true), state = this.state(k, b), rnd = (i: number): number => this.rnd(k, b, 100 + i);
    const big = 0.85 + 0.35 * fp.difficulty(k);
    const taken = (path: readonly Point[]): void => { for (const p of between(path)) free.round(p.s, p.l, p.w / 2 + RAMP); };
    const fits = (path: readonly Point[]): boolean => between(path).every((p) => free.at(p.s, p.l, p.w / 2 + FOOT));
    const add = (path: Point[]): void => {
      for (const p of path) p.h *= 0.5 + 0.5 * smooth((this.shape.own(p.s, p.l) - 0.75) / 0.25); // (lower toward a ridge)
      lines.push(path);
      taken(path);
    };
    /** Is a wall this high at its start in sight in time for whoever comes straight down at it? */
    const shown = (p: Point): boolean => this.seen(hits, p.s - SIGHT, p.l, p.s, p.l, p.h * 0.8);
    lines.forEach(taken);
    // (where the hits leave no room for a canyon the ice breaks into a fall instead)
    const fall = state === 'icefall' || (state === 'canyon' && !this.canyon(k, b, free, add, big));
    if (fall) {
      // Ranks across the face, their walls at a slant, so whoever comes at one is led along it into the ramp beside it.
      const high = Math.floor(rnd(1) * 3);
      for (let r = 0; r < 3; r++) {
        const at = s0 + 48 + r * 78 + (rnd(2 + r) - 0.5) * 16;
        let tall = r === high;
        for (let i = 0; i < 90; i++) {
          const small = Math.floor(i / 18), long = 42 - 6 * small, way = rnd(2000 + r * 100 + i) < 0.5 ? -1 : 1, slant = 0.5 + 0.45 * rnd(2400 + r * 100 + i);
          const l = free.l0 + LEFT + 5 + rnd(2800 + r * 100 + i) * (BAND + OVER - LEFT - 10), s = at + (rnd(3200 + r * 100 + i) - 0.5) * (30 + 8 * small), n = Math.max(1, Math.round(long / 13)), ds = long * slant / Math.hypot(1, slant), dl = long / Math.hypot(1, slant);
          const w = Math.max(6, 11 - small * 1.4 + 2 * rnd(3600 + r * 100 + i)), h = (10 + 6 * rnd(4000 + r * 100 + i)) * big, path: Point[] = [];
          for (let q = 0; q <= n; q++) path.push({ s: s + (ds * q) / n, l: l + way * (dl * q) / n + 1.6 * Math.sin(q * 2 + r), h, w });
          if (!fits(path) || !shown(path[0]!)) continue;
          if (tall) { tall = false; for (const p of path) { p.h *= 1.6; p.w = Math.min(14, p.w * 1.15); } }
          add(path);
        }
      }
    }
    // Walls down the fall line, winding between the hits, and single towers in what gaps are left.
    // (a fall is broken through and through: whatever its ranks left free has a tower on it)
    const along = fall ? 3 : state === 'canyon' ? 2 : 3, towers = fall ? 10 : 2, tries = fall ? 260 : 60;
    for (let i = 0; i < along; i++) {
      const wide = 7 + 2.5 * rnd(20 + i), w = i === 0 ? wide : 6, path = this.thread(free, w / 2 + FOOT, 28, 46 + 60 * rnd(30 + i), rnd(40 + i));
      if (path) { const h = (fall ? 12 + 5 * rnd(50 + i) : 8 + 5 * rnd(50 + i)) * big; add(path.map((p) => ({ ...p, h, w }))); }
    }
    for (let i = 0, n = 0; i < tries && n < towers; i++) {
      const w = Math.max(6, 11 - i * 0.12 + 2 * rnd(5000 + i)), h = (fall ? 12 + 7 * rnd(5300 + i) : 10 + 6 * rnd(5300 + i)) * big, s = s0 + 24 + rnd(5600 + i) * (L - 48), l = free.l0 + LEFT + 8 + rnd(5900 + i) * (BAND + OVER - LEFT - 16), t = (rnd(6200 + i) - 0.5) * 10;
      const path: Point[] = [-1, 0, 1].map((q) => ({ s: s + q * 8.5, l: l + q * t, h, w }));
      if (!fits(path) || !shown(path[0]!)) continue;
      add(path);
      n++;
    }
  }

  /** A blue canyon, 80 to 150 m down the hill. */
  private canyon(k: number, b: number, free: Free, add: (path: Point[]) => void, big: number): boolean {
    const rnd = (i: number): number => this.rnd(k, b, 60 + i);
    return this.gorge(k, b, free, add, { w: 7.5 + 2 * rnd(1), h: (10 + 5 * rnd(2)) * big, swing: 5 + 5 * rnd(3), phase: rnd(4) * 6.3, longs: [150, 120, 90] }) !== null;
  }
}
