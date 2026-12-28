import { hash2 } from '../core/Rng';
import type { ChunkGenerator, TerrainChunk } from '../terrain/ChunkGenerator';

/**
 * Snowed-in pass roads. A mountain road crosses the whole face about every kilometre: a flat
 * shelf cut into the 33-36 degree slope, tilted a little outward like a real road, a steep bank
 * above it and a fill slope below whose edge rolls over like a natural lip. On a big powder day
 * the road is buried: only the shelf, the orange-tipped marker poles and the pull-outs give it away.
 *
 * Along the uphill edge, every so often, a snow kicker lines up a road gap: a curved ramp whose
 * lip sits several metres above the road, so a rider with speed flies over the whole shelf and
 * lands on the fill below. Every couple of hundred metres the shelf widens downhill into a
 * pull-out, where the car may be parked.
 *
 * Everything is a pure function of (seed, s, lateral), so any chunk can be shaped on its own and
 * in any order, the same way the rest of the terrain is.
 */

/** Distance between roads down the fall line, metres. */
export const ROAD_SPACING = 1000;
/** Half the width of the road shelf, measured down the fall line, metres. */
export const ROAD_HALF = 4.5;
/** Length of the bank above the shelf and of the fill below it, metres. */
export const BANK = 20;
export const FILL = 14;
/** Outward (downhill) tilt of the shelf: a stopped board slowly drifts to the edge, never strands. */
export const ROAD_TILT = 0.05;
/** A pull-out: the shelf widens this much further downhill... */
export const LOT_DEPTH = 15;
/** ...over this half-length along the road, with soft tapers at both ends. */
export const LOT_HALF = 18;
const LOT_TAPER = 12;
/** Average spacing of pull-outs along a road, metres. */
export const LOT_SPACING = 190;
/** Average spacing of gap kickers along a road, metres. */
export const KICK_SPACING = 80;
/** Kicker footprint: from the lip, this far up the bank; half its width across. */
const KICK_LEN = 12;
const KICK_HALF = 4;
const KICK_EDGE = 2.5;
/** The furthest one moves along the road to make way for a landing, metres. */
const KICK_ASIDE = 50;
/** Lip height above the shelf, metres. */
const KICK_H = 2.1;
/** The lip kicks up about 17 degrees... */
const KICK_LIP = 0.3;
/** ...out of a transition that curves from the bank's steepness (0.75) at the ramp's foot. */
const KICK_CURVE = (0.75 + KICK_LIP) / (2 * 12);

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** What the roads need from the rest of the terrain. */
export interface RoadTerrain {
  /** Work still to do before natural(s, l) is cheap, in small steps; null when there is none. */
  prepare?: (s: number, l: number) => Iterable<void> | null;
  /** Absolute height of the mountain without any road (relief, features, peaks; no loose snow). */
  natural(s: number, l: number): number;
  /** Centreline height of the slope at s: SlopeSpline.y. */
  centerY(s: number): number;
}

export interface Lot {
  road: number;
  /** Index along the road (lateral order, any integer). */
  index: number;
  /** Lateral of the pull-out's centre. */
  l: number;
  /** Fall-line position of the road's centre at that lateral. */
  roadS: number;
  /** Where the car stands: in the middle of the widened shelf. */
  carS: number;
}

export class PassRoads {
  /** Shelf lift above the natural centre line, metres. */
  static raise = 3.2;
  /** How much of the snow at (s, l) belongs to something no road may cross, 0..1 (the campaign's tracks). */
  clear: ((s: number, l: number) => number) | null = null;
  /** How far road n is left out at lateral l, 0..1: where riders come down off a kicker above it (RoadGaps). */
  gap: ((n: number, l: number, below?: 'kickers' | 'hits') => number) | null = null;
  /** Smoothed road height, cached per (road, integer lateral). */
  private readonly heightCache = new Map<number, number>();

  constructor(
    readonly seed: number,
    private readonly terrain: RoadTerrain,
    /** Fall-line position of road 0 (roads run at origin + n * ROAD_SPACING; road 0 itself is not built). */
    readonly origin: number,
  ) {}

  private rand(n: number, salt: number): number {
    return hash2((this.seed ^ 0x70ad) + salt, n) / 4294967296;
  }

  /** Road index whose crossing lies nearest s (road 0 and below are not built). */
  nearestRoad(s: number): number {
    return Math.round((s - this.origin) / ROAD_SPACING);
  }

  /** True if road n exists. */
  built(n: number): boolean {
    return n >= 1;
  }

  /** Fall-line position of road n's centre at lateral l: it meanders gently across the face. */
  roadS(n: number, l: number): number {
    const p1 = this.rand(n, 1) * 6.283, p2 = this.rand(n, 2) * 6.283;
    return this.origin + n * ROAD_SPACING + (this.rand(n, 3) - 0.5) * 60 + 22 * Math.sin(l / 240 + p1) + 8 * Math.sin(l / 95 + p2);
  }

  /**
   * Absolute height of road n's centre line at integer lateral li: the mountain itself there,
   * lightly smoothed. The road hugs the terrain like a real one, dipping into gullies and over
   * spines; levelled over a wide stretch it stood out over gullies like a dam.
   */
  private centerHeightAt(n: number, li: number): number {
    const key = n * 1048576 + (li + 524288);
    let h = this.heightCache.get(key);
    if (h !== undefined) return h;
    let sum = 0, wsum = 0;
    for (let k = -2; k <= 2; k++) {
      const l = li + k * 2, w = 3 - Math.abs(k);
      sum += w * this.terrain.natural(this.roadS(n, l), l);
      wsum += w;
    }
    h = sum / wsum;
    if (this.heightCache.size > 200000) this.heightCache.clear();
    this.heightCache.set(key, h);
    return h;
  }

  /** Work still to do before centerHeight(n, l) is cheap for l in l0..l1, in small steps (the snow it reads, made a few rows at a time). */
  *prepareCenter(n: number, l0: number, l1: number): Generator<void> {
    for (let l = Math.floor(l0) - 4; l <= Math.ceil(l1) + 6; l += 2) {
      const steps = this.terrain.prepare?.(this.roadS(n, l), l);
      if (steps) yield* steps;
    }
  }

  /** Absolute height of road n's centre line at lateral l (smooth along the road). */
  centerHeight(n: number, l: number): number {
    const i = Math.floor(l), t = l - i;
    const a = this.centerHeightAt(n, i), b = this.centerHeightAt(n, i + 1);
    return a + (b - a) * t;
  }

  // --- Pull-outs and kickers ----------------------------------------------------------------

  /** Lateral of pull-out `index` on road n (spaced ~LOT_SPACING, jittered). */
  lotL(n: number, index: number): number {
    return (index + 0.5 + (this.rand(n * 4099 + index, 11) - 0.5) * 0.5) * LOT_SPACING;
  }

  /** The pull-out on road n nearest lateral l. */
  lotNear(n: number, l: number): Lot {
    const base = Math.floor(l / LOT_SPACING);
    let best = base, bd = Infinity;
    for (let i = base - 1; i <= base + 1; i++) {
      const d = Math.abs(this.lotL(n, i) - l);
      if (d < bd) { bd = d; best = i; }
    }
    return this.lot(n, best);
  }

  lot(n: number, index: number): Lot {
    const l = this.lotL(n, index);
    const roadS = this.roadS(n, l);
    return { road: n, index, l, roadS, carS: roadS + ROAD_HALF + LOT_DEPTH * 0.55 };
  }

  /** 0..1 how far the shelf is widened into a pull-out at lateral l on road n. */
  lotWidth(n: number, l: number): number {
    const base = Math.floor(l / LOT_SPACING);
    let w = 0;
    for (let i = base - 1; i <= base + 1; i++) {
      const d = Math.abs(l - this.lotL(n, i));
      w = Math.max(w, 1 - smooth((d - LOT_HALF) / LOT_TAPER));
    }
    return w;
  }

  /** Lateral of gap kicker `index` on road n; kickers keep clear of the pull-outs. */
  kickerL(n: number, index: number): number | null {
    const l = (index + 0.5 + (this.rand(n * 7919 + index, 21) - 0.5) * 0.6) * KICK_SPACING;
    return this.lotWidth(n, l) > 0.01 ? null : l;
  }

  /**
   * Where gap kicker `index` of road n is built: its own place, or, where a landing leaves the road open there (gap), the
   * nearest spot beside it on whole road. (Its own place alone stays clear of trees and hits: those are laid before the landings are known.)
   */
  rampL(n: number, index: number): number | null {
    const l = this.kickerL(n, index), key = n * 65536 + index + 32768, gap = this.gap;
    if (l === null || !gap) return l;
    let at = this.ramps.get(key);
    if (at !== undefined) return at;
    const wide = KICK_HALF + KICK_EDGE, last = this.kickerL(n, index - 1) ?? -Infinity, next = this.kickerL(n, index + 1) ?? Infinity;
    const whole = (x: number, below: 'kickers' | 'hits'): boolean => x > last + 2 * wide && x < next - 2 * wide && [-wide, 0, wide].every((d) => gap(n, x + d, below) <= 0 && this.lotWidth(n, x + d) <= 0.01);
    at = null;
    // (first where no way through the road is wanted at all; where there is no such spot a natural drop's way gives way)
    for (const below of ['hits', 'kickers'] as const) {
      for (let d = 0; d <= KICK_ASIDE && at === null; d += 2) at = whole(l - d, below) ? l - d : whole(l + d, below) ? l + d : null;
    }
    if (this.ramps.size > 4096) this.ramps.clear();
    this.ramps.set(key, at);
    return at;
  }
  private readonly ramps = new Map<number, number | null>();

  /** How far lateral l lies beside the nearest gap kicker built on road n, m (0 on it, KICK_SPACING or more where none is near). */
  rampAway(n: number, l: number): number {
    const base = Math.floor(l / KICK_SPACING);
    let away = KICK_SPACING;
    for (let i = base - 2; i <= base + 2; i++) {
      const at = this.rampL(n, i);
      if (at !== null) away = Math.min(away, Math.max(0, Math.abs(l - at) - KICK_HALF - KICK_EDGE));
    }
    return away;
  }

  /** 0..1 across a kicker's width at lateral l (0 = no kicker here); `built`: where it is built, not where it was laid. */
  kickerAcross(n: number, l: number, built = false): number {
    const base = Math.floor(l / KICK_SPACING);
    let w = 0;
    for (let i = base - 1; i <= base + 1; i++) {
      const kl = built ? this.rampL(n, i) : this.kickerL(n, i);
      if (kl === null) continue;
      w = Math.max(w, 1 - smooth((Math.abs(l - kl) - KICK_HALF) / KICK_EDGE));
    }
    return w;
  }

  // --- Shape ----------------------------------------------------------------------------------

  /**
   * Edit one heightfield sample. `natural` is the offset already there (relief and features);
   * returns the new offset. Pure in (s, l) apart from `natural` itself, so chunk seams match.
   */
  shape(s: number, l: number, natural: number): number {
    const n = this.nearestRoad(s);
    if (!this.built(n)) return natural;
    const rs = this.roadS(n, l);
    const u = s - rs; // + downhill of the road centre
    const outer = ROAD_HALF + LOT_DEPTH * this.lotWidth(n, l);
    if (u < -ROAD_HALF - KICK_LEN - BANK - 2 || u > outer + FILL + 2) return natural;
    const ends = Math.max(this.clear ? this.clear(s, l) : 0, this.gap ? this.gap(n, l) : 0);
    if (ends >= 1) return natural;
    const y0 = this.terrain.centerY(s);
    let h = this.shelf(n, s, l, this.centerHeight(n, l), natural + y0) - y0;
    // A gap kicker on the bank: snow built up into a ramp that curves out of the bank and kicks up
    // over the road's uphill edge, its lip KICK_H above the shelf (a wall to the road if you come up short).
    if (u < -ROAD_HALF && u > -ROAD_HALF - KICK_LEN) {
      const k = this.kickerAcross(n, l, true);
      if (k > 0) {
        const x = -ROAD_HALF - u; // 0 at the lip .. KICK_LEN at the ramp's foot
        const edge = this.centerHeight(n, l) + PassRoads.raise + ROAD_TILT * ROAD_HALF - y0;
        const ramp = edge + KICK_H - KICK_LIP * x + KICK_CURVE * x * x;
        // Built up out of a gentle bank; carved down into a steep one near the lip, so it always kicks.
        const w = ramp > h ? 1 - smooth((x - (KICK_LEN - 5)) / 5) : 1 - smooth((x - 4) / 4);
        h += (ramp - h) * k * w;
      }
    }
    return ends > 0 ? h + (natural - h) * ends : h;
  }

  /**
   * Height of road n's shelf, bank and fill at (s, l) without its gap kickers, absolute: `middle` is the mountain's
   * height at the road's centre there, `ground` its height at (s, l).
   */
  shelf(n: number, s: number, l: number, middle: number, ground: number): number {
    const u = s - this.roadS(n, l), outer = ROAD_HALF + LOT_DEPTH * this.lotWidth(n, l);
    // The shelf is built up rather than dug in: its uphill edge meets the slope, so the way onto it
    // is a smooth compression (no bank to fly off onto a flat), and its outer edge is a drop onto the face below.
    // It is blended into the bank above and the fill below.
    const w = u < -ROAD_HALF ? smooth(1 - (-ROAD_HALF - u) / BANK) : u > outer ? smooth(1 - (u - outer) / FILL) : 1;
    return ground + (middle + PassRoads.raise - ROAD_TILT * u - ground) * w;
  }

  /** Decorate hook: runs after the terrain's own decorate on every freshly generated chunk. */
  readonly decorate = (chunk: TerrainChunk, gen: ChunkGenerator): void => {
    for (const _ of this.decorateSteps(chunk, gen)) void _;
  };

  /** The same work in small steps (ChunkGenerator.prepare): first the mountain under the road, then the road. */
  *decorateSteps(chunk: TerrainChunk, gen: ChunkGenerator): Generator<void> {
    const s0 = chunk.s0, s1 = s0 + gen.chunkLength;
    // Quick reject: no road band touches this chunk's rows.
    const n0 = this.nearestRoad(s0), n1 = this.nearestRoad(s1);
    let near = false;
    for (let n = n0; n <= n1; n++) {
      if (!this.built(n)) continue;
      const c = this.origin + n * ROAD_SPACING;
      if (s1 > c - 30 - 60 - KICK_LEN - BANK && s0 < c + 30 + 60 + LOT_DEPTH + FILL) near = true;
    }
    if (!near) return;
    for (let n = n0; n <= n1; n++) {
      if (!this.built(n)) continue;
      for (let l = Math.floor(chunk.l0); l <= chunk.l0 + gen.width + 1; l++) {
        const rs = this.roadS(n, l);
        if (s1 < rs - ROAD_HALF - KICK_LEN - BANK - 3 || s0 > rs + ROAD_HALF + LOT_DEPTH + FILL + 3) continue;
        for (let k = -2; k <= 2; k++) {
          const steps = this.terrain.prepare?.(this.roadS(n, l + k * 2), l + k * 2);
          if (steps) yield* steps;
        }
        this.centerHeightAt(n, l);
        if ((l & 15) === 0) yield;
      }
    }
    for (let i = 0; i < chunk.ns; i++) {
      const s = s0 + i * gen.cell;
      for (let j = 0; j < chunk.nl; j++) {
        const idx = i * chunk.nl + j;
        chunk.heights[idx] = this.shape(s, chunk.l0 + j * gen.cell, chunk.heights[idx]!);
      }
      yield;
    }
  }

  /** Is the snow at (s, l) another than before landings left the road open (gap): the slope runs on through it, or a small jump made way? */
  changed(s: number, l: number): boolean {
    const n = this.nearestRoad(s);
    if (!this.gap || !this.built(n)) return false;
    const u = s - this.roadS(n, l);
    return u >= -ROAD_HALF - KICK_LEN - BANK - 2 && u <= ROAD_HALF + LOT_DEPTH * this.lotWidth(n, l) + FILL + 2 && (this.gap(n, l) > 0 || this.kickerAcross(n, l) !== this.kickerAcross(n, l, true));
  }

  /** True if (s, l) is on a road shelf, bank, fill or kicker (for keeping trees and rocks off it). */
  onRoad(s: number, l: number, margin = 0): boolean {
    const n = this.nearestRoad(s);
    if (!this.built(n)) return false;
    const u = s - this.roadS(n, l);
    return u > -ROAD_HALF - KICK_LEN * this.kickerAcross(n, l) - 4 - margin && u < ROAD_HALF + LOT_DEPTH * this.lotWidth(n, l) + 4 + margin;
  }
}
