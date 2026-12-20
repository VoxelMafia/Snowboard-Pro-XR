import { hash2 } from '../core/Rng';
import type { TerrainChunk } from './ChunkGenerator';
import type { Feature, FeaturePlacer, Tree } from './FeaturePlacer';
import { FREE_LINES } from './FreerideDesigner';

/**
 * Ice caves: the glacier's own tunnels on the riding lines.
 *
 * Real glacier caves are meltwater channels: a stream carves a tube under the ice, and air moving
 * through it scallops the walls into dimples. Old, bubble-free ice swallows red light and lets
 * blue through, so the deeper the light travels the bluer the ice glows; where the roof is thin or
 * broken, daylight falls in as shafts, and the exit is a bright white mouth. Here a cave runs
 * through a bank of glacier: the terrain itself rises either side of a line into a ridge of old
 * snow and ice as high as the cave's crown, and the line runs straight in at one mouth and out at
 * the other on its own snow. Only the vault over the line is a mesh (its scalloped blue inside and
 * a snow lid flush with the bank); everything round it is the mountain's heightfield, laid by
 * decorate() in the game and on the mountain threads alike, from the seed alone.
 *
 * Nothing here kills: the walls and roof push a rider back and take some speed, the way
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

/** Straight wall at the foot of every vault before it curves over, m. */
export const LEG = 1.6;
/** Shell thickness of a cave, m. */
export const CAVE_WALL = 1.4;
const CAVE_LEN = 36, CAVE_HALF = 6.5, CAVE_H = 7.5;
/** The bank's top (and the cave's snow lid) over the snow at the cave's middle, m. */
export const CAVE_TOP = CAVE_H + 1.4;
/** How far the bank falls away to the side of the cave, and before and after its mouths, m. */
const BANK_SIDE = 12, BANK_END = 14;
/** How far the bank stands full past each mouth, m. */
const NOTCH = 4;
/** Clear ground kept round a cave's bank from other hits, m. */
const CLEAR = 4;
/** Offsets from a line tried for a cave, m. */
const SHIFTS = [0, 8, -8, 16, -16, 24, -24, 32, -32, 40, -40, 48, -48];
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

function smooth01(x: number): number { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); }

export class IceCaves {
  private readonly caveCache = new Map<number, Cave[]>();
  private readonly loc = new Float64Array(2);
  private hint = 0;
  /** Set when the last collide() pushed the rider (for a haptic tick or a sound). */
  bumped = false;

  /** `ground` and `spline` are needed only to collide (the mountain threads only decorate). */
  constructor(private readonly fp: FeaturePlacer, private readonly seed: number, private readonly ground: CaveGround | null = null, private readonly spline: CaveSpline | null = null) {}

  private key(k: number, b: number): number { return k * 64 + (b + 32); }

  /** Caves of section k in band b: in glacier and bowl faces, on the riding lines. */
  caves(k: number, b: number): readonly Cave[] {
    const key = this.key(k, b);
    let list = this.caveCache.get(key);
    if (list) return list;
    list = [];
    const zone = this.fp.freeZone(k, b);
    if (zone !== null && zone !== 'glades' && zone !== 'japan' && zone !== 'pillows' && zone !== 'railyard') {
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
    // (the whole bank stays clear: nothing gets buried or lifted by it)
    const half = CAVE_HALF, reach = half + CAVE_WALL + BANK_SIDE + CLEAR, end = BANK_END + CLEAR;
    for (let a = from; a <= to; a += 4) {
      const b = a + CAVE_LEN;
      let free = true;
      for (const f of hits) {
        // (a fence or rail may stand on the bank's outer flank, which only lifts it a little)
        const rail = f.kind === 'rail' || f.kind === 'box', len = rail ? Math.max(f.length, 2) : f.length;
        const r = rail ? half + CAVE_WALL + BANK_SIDE / 2 : reach;
        if (f.s - 8 < b + end && f.s + len + 8 > a - end && Math.abs(f.lateral - l) < f.width / 2 + r) { free = false; break; }
      }
      if (free) for (const t of trees) {
        if (t.s > a - BANK_END && t.s < b + BANK_END && Math.abs(t.l - l) < half + CAVE_WALL + BANK_SIDE) { free = false; break; }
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

  /** Snow a cave can run through: no step, bump or hard lean under it (seed-made ground only). */
  private smooth(a: number, b: number, l: number, half: number): boolean {
    const g = this.fp;
    let p2 = NaN, p1 = NaN;
    for (let s = a - 4; s <= b + 4; s += 4) {
      const c = g.groundOffset(s, l), lo = g.groundOffset(s, l - half), hi = g.groundOffset(s, l + half);
      if (Math.abs(hi - lo) > half * 2 * 0.4) return false; // leans too far across
      if (Math.abs(c - (lo + hi) / 2) > 1.2) return false; // a hump or trough across
      if (!Number.isNaN(p2) && Math.abs(p2 - 2 * p1 + c) > 1.2) return false; // a step down the line
      p2 = p1; p1 = c;
    }
    return true;
  }

  /**
   * How much of a cave's bank stands at (s, l), 0..1: full beside the vault and over its mouths,
   * falling away smoothly to the side and before and after it; nothing in the line itself.
   */
  bankShape(c: Cave, s: number, l: number): number {
    const ad = Math.abs(l - c.l), edge = c.half + 0.2, wall = c.half + CAVE_WALL;
    if (ad < edge || ad > wall + BANK_SIDE || s < c.s0 - BANK_END || s > c.s1 + BANK_END) return 0;
    // (full a little past each mouth, so the portal sits back in a notch of the bank's face)
    const a0 = c.s0 - NOTCH, a1 = c.s1 + NOTCH, fade = BANK_END - NOTCH;
    const along = s < a0 ? smooth01(1 - (a0 - s) / fade) : s > a1 ? smooth01(1 - (s - a1) / fade) : 1;
    const across = ad < wall ? (ad - edge) / (wall - edge) : 1 - smooth01((ad - wall - 5) / (BANK_SIDE - 5));
    return along * Math.min(1, across);
  }

  /** Whether any cave's bank reaches (s, l). */
  bankAt(s: number, l: number): number {
    const k = Math.floor(s / this.fp.sectionLength), b = this.fp.bandOf(l);
    let m = 0;
    for (let bb = b - 1; bb <= b + 1; bb++) for (const c of this.caves(k, bb)) m = Math.max(m, this.bankShape(c, s, l));
    return m;
  }

  /**
   * Terrain hook: the bank rises out of the chunk's own snow to the height of the cave's lid (the
   * snow at the line's two edges plus CAVE_TOP), so the lid sits flush with it.
   */
  readonly decorate = (chunk: TerrainChunk, gen: { cell: number; chunkLength: number; width: number }): void => {
    const L = this.fp.sectionLength, s0 = chunk.s0, s1 = s0 + gen.chunkLength, cell = gen.cell, nl = chunk.nl, hs = chunk.heights;
    const near: Cave[] = this.near;
    near.length = 0;
    for (let k = Math.floor((s0 - BANK_END) / L); k <= Math.floor((s1 + BANK_END) / L); k++) {
      for (let b = this.fp.bandOf(chunk.l0) - 1; b <= this.fp.bandOf(chunk.l0 + gen.width) + 1; b++) {
        for (const c of this.caves(k, b)) if (c.s1 + BANK_END > s0 && c.s0 - BANK_END < s1) near.push(c);
      }
    }
    if (near.length === 0) return;
    const at = (i: number, l: number): number => {
      const x = Math.min(nl - 1.001, Math.max(0, (l - chunk.l0) / cell)), j = Math.floor(x), t = x - j;
      return hs[i * nl + j]! * (1 - t) + hs[i * nl + j + 1]! * t;
    };
    for (const c of near) {
      const j0 = Math.max(0, Math.floor((c.l - c.half - CAVE_WALL - BANK_SIDE - chunk.l0) / cell));
      const j1 = Math.min(nl - 1, Math.ceil((c.l + c.half + CAVE_WALL + BANK_SIDE - chunk.l0) / cell));
      for (let i = 0; i < chunk.ns; i++) {
        const s = s0 + i * cell;
        if (s < c.s0 - BANK_END || s > c.s1 + BANK_END) continue;
        const top = (at(i, c.l - c.half) + at(i, c.l + c.half)) / 2 + CAVE_TOP;
        for (let j = j0; j <= j1; j++) {
          const w = this.bankShape(c, s, chunk.l0 + j * cell);
          if (w <= 0) continue;
          const h = hs[i * nl + j]!;
          if (top > h) hs[i * nl + j] = h + (top - h) * w;
        }
      }
    }
  };
  private readonly near: Cave[] = [];

  /**
   * Keeps the rider out of the ice: walls push it back across and take the speed it
   * had into them, the roof turns a rising rider down. Call once per physics step.
   */
  collide(body: CaveBody): void {
    this.bumped = false;
    const sp = this.spline;
    if (!sp || !this.ground) return;
    const p = body.position;
    const loc = sp.project(p.x, p.z, this.hint, this.loc);
    const s = loc[0]!, l = loc[1]!;
    this.hint = Math.max(0, s);
    const L = this.fp.sectionLength, k = Math.floor(s / L), b = this.fp.bandOf(l);
    const h = sp.heading(s), cx = Math.cos(h), cz = Math.sin(h);
    for (let bb = b - 1; bb <= b + 1; bb++) {
      const caves = this.caves(k, bb);
      for (let i = 0; i < caves.length; i++) {
        const c = caves[i]!;
        if (s < c.s0 || s > c.s1) continue;
        this.shell(body, s, l - c.l, c, cx, cz);
      }
    }
  }

  /** World height of a cave's snow lid at s (flush with the bank's top). */
  lidAt(c: Cave, s: number): number {
    const g = this.ground!;
    return (g.heightLocal(s, c.l - c.half) + g.heightLocal(s, c.l + c.half)) / 2 + CAVE_TOP;
  }

  /** The cave's cross-section at the rider: the vault inside, the walls, the lid on top. */
  private shell(body: CaveBody, s: number, dl: number, c: Cave, cx: number, cz: number): void {
    const p = body.position, v = body.velocity, ad = Math.abs(dl), half = c.half;
    if (ad > half + CAVE_WALL) return;
    const g = this.ground!;
    const lo = g.heightLocal(s, c.l - half), hi = g.heightLocal(s, c.l + half);
    const foot = lo + (hi - lo) * (Math.min(1, Math.max(-1, dl / half)) + 1) / 2;
    const lid = (lo + hi) / 2 + CAVE_TOP;
    if (p.y > lid - 0.6) {
      // On the lid: it carries a rider over the cave like the bank round it.
      if (p.y < lid) { p.y = lid; if (v.y < 0) v.y = 0; }
      return;
    }
    const roof = foot + vault(dl, half, c.height - LEG);
    if (ad < half - 0.5) {
      // Inside: only the roof can touch.
      if (p.y + HEAD > roof) {
        p.y = roof - HEAD;
        if (v.y > 0) v.y *= -0.25;
        this.bumped = true;
      }
      return;
    }
    // Against the wall: back inside, the speed into it mostly gone.
    const side = dl >= 0 ? 1 : -1;
    const push = side * (half - 0.55) - dl;
    p.x += cx * push; p.z += cz * push;
    const vl = v.x * cx + v.z * cz;
    if (vl * side > 0) { v.x -= cx * vl * 1.3; v.z -= cz * vl * 1.3; }
    this.bumped = true;
  }
}
