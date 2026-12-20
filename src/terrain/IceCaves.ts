import { hash2 } from '../core/Rng';
import type { Feature, FeaturePlacer, Tree } from './FeaturePlacer';
import { FREE_LINES } from './FreerideDesigner';

/**
 * Ice caves and windows: the glacier's own tunnels on the riding lines, and arches of ice or rock
 * standing over jumps so the air goes through a hole.
 *
 * Real glacier caves are meltwater channels: a stream carves a tube under the ice, and air moving
 * through it scallops the walls into dimples. Old, bubble-free ice swallows red light and lets
 * blue through, so the deeper the light travels the bluer the ice glows; where the roof is thin or
 * broken, daylight falls in as shafts, and the exit is a bright white mouth. Here a cave is a
 * vaulted shell laid over the snow of a line on open ground between its hits, so a rider simply
 * rides in at one mouth and out at the other on the same snow. A window is a free-standing arch
 * just past a kicker's lip, or over a crevasse slot, wide and high enough that a clean flight
 * passes through it.
 *
 * Nothing here kills: the walls, pillars and roofs push a rider back and take some speed, the way
 * a wall ride does. Nothing changes the ground either, so every other system rides as before.
 */

/** A cave: a vaulted shell from s0 to s1 along lateral l. */
export interface Cave {
  id: number;
  s0: number;
  s1: number;
  l: number;
  /** Half the inside width, m. */
  half: number;
  /** Inside height at the middle, over the snow, m. */
  height: number;
  /** Where daylight falls through the roof, s. */
  shafts: readonly number[];
}

/** A window: an arch across the flight at s, its opening `half` either side of l, its top at `top` (world y). */
export interface Arch {
  id: number;
  s: number;
  l: number;
  half: number;
  /** World height of the top of the opening. */
  top: number;
  /** Blue glacier ice (else wind-carved rock). */
  ice: boolean;
}

/** Straight wall at the foot of every vault before it curves over, m. */
export const LEG = 1.6;
/** Shell thickness of a cave, and of an arch's sides and top, m. */
export const CAVE_WALL = 1.4;
export const ARCH_WALL = 2.4;
/** An arch's depth along the run, m. */
export const ARCH_DEPTH = 2.6;
const CAVE_LEN = 36, CAVE_HALF = 6.5, CAVE_H = 7.5;
/** Clear ground kept round a cave's footprint from other hits, m. */
const CLEAR = 4;
/** Offsets from a line tried for a cave, m. */
const SHIFTS = [0, 8, -8, 16, -16, 24, -24, 32, -32, 40, -40];
/** Head height used for the roof, m. */
const HEAD = 1.8;

/** Ground the shells stand on: the same snow surface the board rides. */
export interface CaveGround { heightLocal(s: number, l: number): number }
export interface CaveSpline {
  project(x: number, z: number, hintS: number, out: Float64Array): Float64Array;
  heading(s: number): number;
}
/** The rider as the shells push it: world position and velocity. */
export interface CaveBody { position: { x: number; y: number; z: number }; velocity: { x: number; y: number; z: number } }

/** Height of a vault over its foot at dl across (inside surface), for a vault `half` wide and `rise` over its legs. */
export function vault(dl: number, half: number, rise: number): number {
  const t = Math.min(1, Math.abs(dl) / half);
  return LEG + rise * Math.sqrt(1 - t * t);
}

/** How far an arch's vault rises over its legs, to put the top of its opening at world height `top`. */
export function archRise(top: number, lo: number, hi: number): number {
  return Math.max(1, top - (lo + hi) / 2 - LEG);
}

export class IceCaves {
  private readonly caveCache = new Map<number, Cave[]>();
  private readonly archCache = new Map<number, Arch[]>();
  private readonly loc = new Float64Array(2);
  private hint = 0;
  /** Set when the last collide() pushed the rider (for a haptic tick or a sound). */
  bumped = false;

  constructor(private readonly fp: FeaturePlacer, private readonly ground: CaveGround, private readonly spline: CaveSpline, private readonly seed: number) {}

  private key(k: number, b: number): number { return k * 64 + (b + 32); }

  /** Caves of section k in band b: in glacier and bowl faces, on the riding lines. */
  caves(k: number, b: number): readonly Cave[] {
    const key = this.key(k, b);
    let list = this.caveCache.get(key);
    if (list) return list;
    list = [];
    const zone = this.fp.freeZone(k, b);
    if (zone === 'glacier' || zone === 'bowl') {
      const L = this.fp.sectionLength, s0 = k * L, bc = this.fp.bandCenter(b);
      const hits = this.fp.section(k, b), trees = this.fp.trees(k, b);
      // Up to two caves a face, on a line where one fits, else on the open ground beside it.
      const pick = hash2(this.seed ^ 0x1cec, key) & 3;
      for (const line of [pick, (pick + 2) & 3]) {
        for (const shift of SHIFTS) {
          const l = bc + FREE_LINES[line]! + shift;
          if (Math.abs(l - bc) > 80 || list.some((c) => Math.abs(c.l - l) < 30)) continue;
          const c = this.fit(k, line, s0 + 16, s0 + L - CAVE_LEN - 20, l, hits, trees);
          if (c) { list.push(c); break; }
        }
      }
    }
    if (this.caveCache.size > 48) this.caveCache.delete(this.caveCache.keys().next().value!);
    this.caveCache.set(key, list);
    return list;
  }

  /** The first stretch of a line from `from` on that no hit, tree or rough snow is in. */
  private fit(k: number, line: number, from: number, to: number, l: number, hits: readonly Feature[], trees: readonly Tree[]): Cave | null {
    const half = CAVE_HALF, reach = half + CAVE_WALL + CLEAR;
    for (let a = from; a <= to; a += 4) {
      const b = a + CAVE_LEN;
      let free = true;
      for (const f of hits) {
        const len = f.kind === 'rail' || f.kind === 'box' ? Math.max(f.length, 2) : f.length;
        if (f.s - 8 < b + CLEAR && f.s + len + 8 > a - CLEAR && Math.abs(f.lateral - l) < f.width / 2 + reach) { free = false; break; }
      }
      if (free) for (const t of trees) {
        if (t.s > a - 6 && t.s < b + 6 && Math.abs(t.l - l) < half + CAVE_WALL + 3) { free = false; break; }
      }
      if (!free) continue;
      if (!this.smooth(a, b, l, half)) continue;
      const id = 2 ** 44 + k * 8 + line;
      const n = 1 + (hash2(id, 7) & 1);
      const shafts = n === 1 ? [a + CAVE_LEN * 0.5] : [a + CAVE_LEN * 0.33, a + CAVE_LEN * 0.68];
      return { id, s0: a, s1: b, l, half, height: CAVE_H, shafts };
    }
    return null;
  }

  /** Snow that a shell can sit on: no step, bump or hard lean under it. */
  private smooth(a: number, b: number, l: number, half: number): boolean {
    const g = this.ground;
    let p2 = NaN, p1 = NaN;
    for (let s = a - 4; s <= b + 4; s += 4) {
      const c = g.heightLocal(s, l), lo = g.heightLocal(s, l - half), hi = g.heightLocal(s, l + half);
      if (Math.abs(hi - lo) > half * 2 * 0.4) return false; // leans too far across
      if (Math.abs(c - (lo + hi) / 2) > 1.2) return false; // a hump or trough across
      if (!Number.isNaN(p2) && Math.abs(p2 - 2 * p1 + c) > 1.2) return false; // a step down the line
      p2 = p1; p1 = c;
    }
    return true;
  }

  /** Windows of section k in band b: over some backcountry kickers and over the narrow crevasse slots. */
  arches(k: number, b: number): readonly Arch[] {
    const key = this.key(k, b);
    let list = this.archCache.get(key);
    if (list) return list;
    list = [];
    const zone = this.fp.freeZone(k, b);
    const ice = zone === 'glacier' || zone === 'bowl' || zone === 'ridge' || zone === 'couloirs';
    const g = this.ground;
    for (const f of this.fp.section(k, b)) {
      const h = hash2(f.id % 2 ** 31, 0xa7c4) & 255;
      if (f.kind === 'crevasse' && f.width <= 40 && h < 170) {
        const lip = f.s + f.inRun, slot = f.slot ?? 3;
        list.push({ id: f.id, s: lip + slot / 2, l: f.lateral, half: 8, top: g.heightLocal(lip, f.lateral) + 6, ice: true });
      } else if (f.runIn !== undefined && f.sculpt === undefined && h < 96) {
        // A shovelled booter: the window stands a few metres past the lip, the opening wide of its wedge.
        const lip = f.s + f.inRun;
        list.push({ id: f.id, s: lip + 3.5, l: f.lateral, half: Math.max(6, f.width / 2 + 2.5), top: g.heightLocal(lip, f.lateral) + 6.5, ice });
      }
    }
    if (this.archCache.size > 48) this.archCache.delete(this.archCache.keys().next().value!);
    this.archCache.set(key, list);
    return list;
  }

  /**
   * Keeps the rider out of the ice: walls and pillars push it back across and take the speed it
   * had into them, a roof or lintel turns a rising rider down. Call once per physics step.
   */
  collide(body: CaveBody): void {
    this.bumped = false;
    const p = body.position;
    const loc = this.spline.project(p.x, p.z, this.hint, this.loc);
    const s = loc[0]!, l = loc[1]!;
    this.hint = Math.max(0, s);
    const L = this.fp.sectionLength, k = Math.floor(s / L), b = this.fp.bandOf(l);
    const h = this.spline.heading(s), cx = Math.cos(h), cz = Math.sin(h);
    for (let bb = b - 1; bb <= b + 1; bb++) {
      const caves = this.caves(k, bb);
      for (let i = 0; i < caves.length; i++) {
        const c = caves[i]!;
        if (s < c.s0 || s > c.s1) continue;
        this.shell(body, s, l - c.l, c.l, c.half, c.height - LEG, CAVE_WALL, 0, cx, cz);
      }
      const arches = this.arches(k, bb);
      for (let i = 0; i < arches.length; i++) {
        const a = arches[i]!;
        if (Math.abs(s - a.s) > ARCH_DEPTH / 2) continue;
        this.shell(body, s, l - a.l, a.l, a.half, -1, ARCH_WALL, a.top, cx, cz);
      }
    }
  }

  /**
   * One vault cross-section at the rider: inside `half` wide, rising `rise` over its legs from the
   * snow at its two feet (or, given `top`, straight sides up to an opening top at that world height).
   */
  private shell(body: CaveBody, s: number, dl: number, l: number, half: number, rise: number, wall: number, top: number, cx: number, cz: number): void {
    const p = body.position, v = body.velocity, ad = Math.abs(dl);
    if (ad > half + wall) return;
    const g = this.ground;
    const lo = g.heightLocal(s, l - half), hi = g.heightLocal(s, l + half);
    const foot = lo + (hi - lo) * (Math.min(1, Math.max(-1, dl / half)) + 1) / 2;
    // (An arch is given the world height of its opening's top: its rise comes from the snow under it.)
    if (rise < 0) rise = archRise(top, lo, hi);
    // Inside surface over the rider, and the outer skin above it.
    const roof = foot + vault(dl, half, rise);
    const outer = foot + LEG + (rise + wall) * Math.sqrt(1 - Math.min(1, ad / (half + wall)) ** 2);
    if (p.y > outer) return; // flying over it
    const vl = v.x * cx + v.z * cz; // speed across
    if (ad < half - 0.5) {
      // Inside: only the roof can touch.
      if (p.y + HEAD > roof) {
        if (p.y + HEAD < roof + wall * 0.6) {
          p.y = roof - HEAD;
          if (v.y > 0) v.y *= -0.25;
        } else {
          p.y = outer;
          if (v.y < 0) v.y = 0;
        }
        this.bumped = true;
      }
      return;
    }
    // In the wall (or a pillar): out to the nearer face, the speed into it mostly gone.
    const side = dl >= 0 ? 1 : -1;
    const inward = ad - (half - 0.5) < half + wall - ad;
    const target = inward ? side * (half - 0.55) : side * (half + wall + 0.05);
    const push = target - dl;
    p.x += cx * push; p.z += cz * push;
    const into = inward ? vl * side : -vl * side;
    if (into > 0) { v.x -= cx * vl * 1.3; v.z -= cz * vl * 1.3; }
    this.bumped = true;
  }
}
