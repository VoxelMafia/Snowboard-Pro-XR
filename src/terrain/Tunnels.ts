import { hash2, valueNoise2 } from '../core/Rng';
import type { TerrainChunk } from './ChunkGenerator';
import type { Feature, FeaturePlacer } from './FeaturePlacer';
import { heliPeaks } from '../progress/Progress';
import { SPAWN_L, SPAWN_S } from './FeaturePlacer';
import { FREE_LINES } from './FreerideDesigner';

/**
 * Tunnels through the mountain: one cave-and-mountain surface, not a prop on the slope and not a
 * hole cut in it.
 *
 * The mountain here is a density field: solid below the snow surface h(s, l), air above. A tunnel
 * is a tube of air (a vault with a flat floor) blended into that field with a smooth minimum, so
 * its mouths round off into the slope like wind-scoured snow. Where a tunnel runs, the terrain
 * first rises into a spur across the line (a hump of old snow and ice laid into the heightfield),
 * and the tube runs straight through it along the line's own snow, so the line rides in at one
 * mouth and out at the other without a step.
 *
 * The surface is extracted by TunnelMesher with Surface Nets in terrain-following coordinates
 * (y' = y - h): there the plain heightfield is the flat plane y' = 0, and Surface Nets reproduces
 * the terrain grid exactly, quad for quad and vertex for vertex. So the tunnel patch and the tiles
 * round it are one watertight mesh, and only where the tube reaches does the surface leave the
 * heightfield (the mouths, the vault inside).
 *
 * Everything here is laid from the seed alone, so the mountain threads and the game agree.
 */

/** One tunnel: a tube along lateral `l` from sa to sb, and the spur it runs through. */
export interface Tunnel {
  id: number;
  /** Where the spur starts and ends down the line; the tube runs the whole way. */
  sa: number;
  sb: number;
  l: number;
}

/** Half the vault's width and its height over the floor, m. */
export const TUBE_W = 6.5, TUBE_H = 6.8;
/** Smooth-minimum radius: how softly the tube's air blends into the snow at the mouths, m. */
export const BLEND = 1.6;
/** Radius over which the tube's floor curves up into its walls, m. */
const PIPE = 3.2;
/** The spur: peak height over the slope, rise, plateau, fall down the line, and its half-width. */
const HUMP = 16, RISE = 26, PLATEAU = 26, FALL = 26;
const HUMP_HALF = TUBE_W + 8, HUMP_SIDE = 16;
/** Down-the-line length of a tunnel's spur, m. */
export const TUNNEL_LEN = RISE + PLATEAU + FALL;
/** How far the field can differ from the plain heightfield to the side of a tube's line, m. */
export const REACH = TUBE_W + BLEND + 1;
const CLEAR = 4;
let peaks: { s: number; l: number }[] | null = null;
const PEAKS_OF = (): { s: number; l: number }[] => (peaks ??= heliPeaks(SPAWN_S, SPAWN_L));
/** Hits that are whole areas of the face (tree stands, lines, couloir floors), not shaped snow: a spur may stand in them. */
/**
 * Shaped snow and level things a spur's flank must not lift (built jumps, pipes, ponds, huts, roads).
 * Everything else is landform (cliffs, spines, pillows, rolls, lips, rails on them): it rides up the
 * flank with the snow, and only the tube itself must miss it.
 */
const SHAPED_KINDS = new Set<string>(['tabletop', 'hip', 'stepDown', 'stepUp', 'quarter', 'halfpipe', 'berm', 'jumps', 'pond', 'hut', 'obstacle', 'catTrack']);
const AREA_KINDS = new Set<string>(['glade', 'couloir', 'flow', 'sweet', 'flat']);
const SHIFTS = [0, 10, -10, 20, -20, 30, -30, 40, -40];

/** Ground heights: the ridden snow surface. */
export type HeightFn = (s: number, l: number) => number;

function smooth01(x: number): number { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); }

/** Smooth maximum: max(a, b), rounded over k. */
export function smax(a: number, b: number, k: number): number { return -smin(-a, -b, k); }

/** Polynomial smooth minimum (Inigo Quilez): min(a, b), rounded over k. */
export function smin(a: number, b: number, k: number): number {
  if (k <= 1e-6) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export class Tunnels {
  private readonly cache = new Map<number, Tunnel[]>();
  private readonly near: Tunnel[] = [];
  private readonly probe: Tunnel[] = [];

  constructor(private readonly fp: FeaturePlacer, private readonly seed: number) {}

  private key(k: number, b: number): number { return k * 64 + (b + 32); }

  /** The tunnel of section k on face b, if the ground there carries one. */
  tunnels(k: number, b: number): readonly Tunnel[] {
    const key = this.key(k, b);
    let list = this.cache.get(key);
    if (list) return list;
    list = [];
    const zone = this.fp.freeZone(k, b);
    if (zone !== null && zone !== 'glades' && zone !== 'japan' && zone !== 'pillows' && zone !== 'railyard' && zone !== 'course') {
      const L = this.fp.sectionLength, s0 = k * L, bc = this.fp.bandCenter(b);
      const hits = this.fp.section(k, b);
      const pick = hash2(this.seed ^ 0x7a11, key) & 3;
      search: for (const line of [pick, (pick + 1) & 3, (pick + 2) & 3, (pick + 3) & 3]) {
        for (const shift of SHIFTS) {
          const l = bc + FREE_LINES[line]! + shift;
          if (Math.abs(l - bc) > 70) continue;
          const t = this.fit(k, line, s0 + 20, s0 + L - TUNNEL_LEN - 16, l, hits);
          if (t) { list.push(t); break search; }
        }
      }
    }
    if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, list);
    return list;
  }

  private fit(k: number, line: number, from: number, to: number, l: number, hits: readonly Feature[]): Tunnel | null {
    // A rail may ride up the spur's flank with the snow; shaped snow (kickers, lips, pipes) must not be lifted.
    const jib = TUBE_W + 3, shaped = HUMP_HALF + HUMP_SIDE;
    for (let a = from; a <= to; a += 6) {
      const b = a + TUNNEL_LEN;
      let free = true;
      // (the heli drops and the summit stand on clean peaks)
      for (const p of PEAKS_OF()) if (p.s > a - 140 && p.s < b + 140 && Math.abs(p.l - l) < 160) { free = false; break; }
      if (free) for (const f of hits) {
        if (AREA_KINDS.has(f.kind)) continue;
        const isJib = !SHAPED_KINDS.has(f.kind);
        const len = isJib ? Math.max(f.length, 2) : f.length, side = isJib ? jib : shaped;
        if (f.s - 6 < b + CLEAR && f.s + len + 6 > a - CLEAR && Math.abs(f.lateral - l) < f.width / 2 + side + CLEAR) { free = false; break; }
      }
      // (trees may stand on the spur; the planter keeps them off the tube and its mouths: overTube)
      if (!free || !this.smooth(a, b, l)) continue;
      return { id: 2 ** 45 + k * 8 + line, sa: a, sb: b, l };
    }
    return null;
  }

  /** Ground a tube can run through: no step, bump or hard lean along it (seed-made ground). */
  private smooth(a: number, b: number, l: number): boolean {
    const g = this.fp;
    let p2 = NaN, p1 = NaN;
    for (let s = a - 6; s <= b + 6; s += 4) {
      const c = g.groundOffset(s, l), lo = g.groundOffset(s, l - TUBE_W), hi = g.groundOffset(s, l + TUBE_W);
      if (Math.abs(hi - lo) > TUBE_W * 2 * 0.45) return false;
      if (Math.abs(c - (lo + hi) / 2) > 2) return false;
      if (!Number.isNaN(p2) && Math.abs(p2 - 2 * p1 + c) > 3) return false;
      p2 = p1; p1 = c;
    }
    return true;
  }

  /** Tunnels whose field reaches s, l (the section's own and its neighbours'). */
  around(s: number, l: number, out: Tunnel[], pad = 0): Tunnel[] {
    out.length = 0;
    const L = this.fp.sectionLength, k = Math.floor(s / L), b = this.fp.bandOf(l);
    for (let q = k - 1; q <= k; q++) for (let bb = b - 1; bb <= b + 1; bb++) {
      for (const t of this.tunnels(q, bb)) {
        if (s >= t.sa - pad && s <= t.sb + pad && Math.abs(l - t.l) <= HUMP_HALF + HUMP_SIDE + pad) out.push(t);
      }
    }
    return out;
  }

  /** Tunnels whose field reaches into the box s0..s1, l0..l1 (each once). */
  within(s0: number, s1: number, l0: number, l1: number, out: Tunnel[]): Tunnel[] {
    out.length = 0;
    const L = this.fp.sectionLength;
    for (let k = Math.floor((s0 - TUNNEL_LEN) / L) - 1; k <= Math.floor(s1 / L); k++) {
      for (let b = this.fp.bandOf(l0) - 1; b <= this.fp.bandOf(l1) + 1; b++) {
        for (const t of this.tunnels(k, b)) {
          if (t.sb + REACH > s0 && t.sa - REACH < s1 && t.l + REACH > l0 && t.l - REACH < l1 && !out.includes(t)) out.push(t);
        }
      }
    }
    return out;
  }

  /** How far under the snow the tube's floor can lie: the spur's highest lift, m. */
  maxDepth(_t: Tunnel): number { return HUMP * 1.13; }

  /** The tunnel in `list` whose line is nearest (s, l) along its length, or null. */
  nearest(s: number, l: number, list: readonly Tunnel[]): Tunnel | null {
    let best: Tunnel | null = null, bd = Infinity;
    for (const t of list) {
      const ds = s < t.sa ? t.sa - s : s > t.sb ? s - t.sb : 0, d = ds + Math.abs(l - t.l);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  /** Is (s, l) over a tube or before its mouths (with a margin r)? Seed-only. */
  overTube(s: number, l: number, r = 0): boolean {
    const L = this.fp.sectionLength, k = Math.floor(s / L), b = this.fp.bandOf(l);
    for (let q = k - 1; q <= k; q++) for (let bb = b - 1; bb <= b + 1; bb++) {
      for (const t of this.tunnels(q, bb)) {
        if (s > t.sa - 8 - r && s < t.sb + 8 + r && Math.abs(l - t.l) < TUBE_W + 4 + r) return true;
      }
    }
    return false;
  }

  /** The spur's lift of the bare slope at (s, l), m. */
  humpOf(t: Tunnel, s: number, l: number): number {
    const u = s - t.sa, ad = Math.abs(l - t.l);
    if (u <= 0 || u >= TUNNEL_LEN || ad >= HUMP_HALF + HUMP_SIDE) return 0;
    const along = u < RISE ? smooth01(u / RISE) : u > RISE + PLATEAU ? smooth01((TUNNEL_LEN - u) / FALL) : 1;
    const across = ad < HUMP_HALF ? 1 : smooth01(1 - (ad - HUMP_HALF) / HUMP_SIDE);
    // (wind-built, so not a perfect loaf: a little lumpy on top)
    const lumps = 1 + 0.12 * valueNoise2(this.seed + 911, s * 0.06, l * 0.06);
    return HUMP * along * across * lumps;
  }

  /** Terrain hook: lay every spur into the chunk's heights (game and mountain threads alike). */
  readonly decorate = (chunk: TerrainChunk, gen: { cell: number; chunkLength: number; width: number }): void => {
    const s0 = chunk.s0, s1 = s0 + gen.chunkLength, cell = gen.cell, nl = chunk.nl, hs = chunk.heights;
    const near = this.near;
    near.length = 0;
    const L = this.fp.sectionLength;
    for (let k = Math.floor((s0 - TUNNEL_LEN) / L); k <= Math.floor(s1 / L); k++) {
      for (let b = this.fp.bandOf(chunk.l0) - 1; b <= this.fp.bandOf(chunk.l0 + gen.width) + 1; b++) {
        for (const t of this.tunnels(k, b)) if (t.sb > s0 && t.sa < s1) near.push(t);
      }
    }
    if (near.length === 0) return;
    for (const t of near) {
      const j0 = Math.max(0, Math.floor((t.l - HUMP_HALF - HUMP_SIDE - chunk.l0) / cell));
      const j1 = Math.min(nl - 1, Math.ceil((t.l + HUMP_HALF + HUMP_SIDE - chunk.l0) / cell));
      for (let i = 0; i < chunk.ns; i++) {
        const s = s0 + i * cell;
        if (s <= t.sa || s >= t.sb) continue;
        for (let j = j0; j <= j1; j++) {
          const h = this.humpOf(t, s, chunk.l0 + j * cell);
          if (h > 0) hs[i * nl + j] = hs[i * nl + j]! + h;
        }
      }
    }
  };

  /** The tube's floor at (s, l): the slope's own snow under the spur (h there, less the spur's lift). */
  floorAt(t: Tunnel, s: number, height: HeightFn, l = t.l): number {
    return height(s, l) - this.humpOf(t, s, l);
  }

  /**
   * The mountain with one tube in it at (s, l, y), ground h there: positive in snow and ice. The
   * vault's air is blended into the surface with a smooth minimum (rounded mouths), then cut off
   * at the tube's floor, so the floor never dips where it meets the slope at a mouth, and the floor
   * curves up into the walls like a pipe's transition (no corner to catch an edge in; flat where the
   * spur thins out at the mouths, so it never bulges there either).
   */
  tubeField(t: Tunnel, s: number, l: number, y: number, h: number): number {
    const hump = this.humpOf(t, s, l), floor = h - hump;
    const dl = (l - t.l) / TUBE_W, dy = Math.max(0, y - floor) / TUBE_H;
    const vault = Math.max((Math.sqrt(dl * dl + dy * dy) - 1) * TUBE_W, t.sa - s, s - t.sb);
    const carved = smin(h - y, vault, BLEND);
    return smax(carved, floor - y, PIPE * smooth01(hump / 4));
  }

  /** The field over real height y with the ground h there (G(s, l, y) = solid(y - h)). */
  private fieldAt(s: number, l: number, y: number, h: number, list: readonly Tunnel[], height: HeightFn): number {
    return this.solid(s, l, y - h, h, list, height);
  }

  /**
   * The ground under height y at (s, l) where a tube runs and y is down in it: the top of the snow
   * below y in the same field the mesh is drawn from. NaN where it is the plain surface h.
   */
  floorUnder(s: number, l: number, y: number, h: number, height: HeightFn): number {
    const list = this.around(s, l, this.probe, BLEND + 1);
    if (list.length === 0) return NaN;
    let t: Tunnel | null = null;
    for (const c of list) if (s > c.sa - BLEND && s < c.sb + BLEND && Math.abs(l - c.l) < TUBE_W + BLEND) { t = c; break; }
    if (!t) return NaN;
    const floor = this.floorAt(t, s, height, l);
    // Over the vault (on the spur, or past the mouth): the plain surface.
    const dl = Math.min(1, Math.abs(l - t.l) / TUBE_W), roof = floor + TUBE_H * Math.sqrt(1 - dl * dl);
    if (y > roof - 0.3 || h < floor + 0.05) return NaN;
    // From the rider (or, if the rider is in the snow of a wall, from just over the floor) down to snow.
    let top = Math.min(y, floor + TUBE_H * 0.8);
    if (this.fieldAt(s, l, top, h, list, height) > 0) top = floor + 1;
    if (this.fieldAt(s, l, top, h, list, height) > 0) return NaN;
    let lo = top - 0.75;
    while (this.fieldAt(s, l, lo, h, list, height) <= 0) {
      lo -= 0.75;
      if (lo < floor - 3) return NaN;
    }
    let hi = lo + 0.75;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (this.fieldAt(s, l, mid, h, list, height) > 0) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /**
   * Walls and vault: how far a point at y sits in their snow (0 in the air) and which way is out
   * (written to `out` as ds, dl, dy, a unit vector). Only inside a tube's corridor and under the surface.
   */
  wallPush(s: number, l: number, y: number, h: number, height: HeightFn, out: Float64Array): number {
    if (y > h - 0.25) return 0;
    const list = this.around(s, l, this.probe, BLEND + 1);
    if (list.length === 0) return 0;
    const f = this.fieldAt(s, l, y, h, list, height);
    if (f <= -0.05) return 0;
    const e = 0.3;
    const gs = this.fieldAt(s + e, l, y, height(s + e, l), list, height) - this.fieldAt(s - e, l, y, height(s - e, l), list, height);
    const gl = this.fieldAt(s, l + e, y, height(s, l + e), list, height) - this.fieldAt(s, l - e, y, height(s, l - e), list, height);
    const gy = this.fieldAt(s, l, y + e, h, list, height) - this.fieldAt(s, l, y - e, h, list, height);
    const n = Math.hypot(gs, gl, gy) || 1;
    out[0] = -gs / n; out[1] = -gl / n; out[2] = -gy / n;
    return f + 0.05;
  }

  /** How dark it is at (s, l, y) under ground h: 0 outside, toward 1 deep in a tube. */
  darkAt(s: number, l: number, y: number, h: number): number {
    if (y > h - 0.5) return 0;
    const t = this.nearest(s, l, this.around(s, l, this.probe, BLEND + 1));
    if (!t || Math.abs(l - t.l) > TUBE_W + BLEND) return 0;
    const fromMouth = Math.min(s - t.sa, t.sb - s);
    return smooth01((fromMouth - 3) / 12) * smooth01((h - y - 1) / 3);
  }

  /** The cave-and-mountain field at a point given its height over the snow y' (positive = solid). */
  solid(s: number, l: number, yRel: number, h: number, list: readonly Tunnel[], _height?: HeightFn): number {
    // (each tube's own field is never more solid than the plain snow: their air is the union)
    let d = -yRel;
    for (let i = 0; i < list.length; i++) d = Math.min(d, this.tubeField(list[i]!, s, l, yRel + h, h));
    return d;
  }

}
