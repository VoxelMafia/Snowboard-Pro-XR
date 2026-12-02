import { Vector3 } from 'three';
import { hash2 } from '../core/Rng';
import { makeRail, type Rail, type RailProvider } from '../physics/Rails';
import type { ChunkGenerator, TerrainChunk } from './ChunkGenerator';

export type FeatureKind = 'roller' | 'whoops' | 'bank' | 'sideHit' | 'tabletop' | 'stepDown' | 'box' | 'rail';

/**
 * A park/terrain feature in spline-local space. `s` is where it starts, `length` its extent
 * along the run. Jumps carry their anatomy (in-run, lip, deck/gap, knuckle, landing) so the
 * trick system can tell a sweet-spot landing from a case or a flat-bottom.
 */
export interface Feature {
  kind: FeatureKind;
  id: number;
  s: number;
  length: number;
  /** Centre lateral offset (ignored by full-width features). */
  lateral: number;
  width: number;
  height: number;
  /** Jumps: in-run ramp length, deck (tabletop) or gap (step-down) length, landing length. */
  inRun: number;
  deck: number;
  landing: number;
  /** Step-down: landing knuckle height above the snow. */
  knuckleHeight: number;
  /** Whoops: bump count. */
  count: number;
  /** Bank: +1 banks up toward +lateral, -1 toward -lateral. Side-hits: which piste edge. */
  side: number;
  /** Rails/boxes: top height above the snow at start and end. */
  topStart: number;
  topEnd: number;
}

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** 0 -> 1 -> 0 window over [0, len] with soft shoulders of length `edge`. */
const window1 = (u: number, len: number, edge: number): number => smooth(u / edge) * smooth((len - u) / edge);

/**
 * Deterministic feature layout. Every section of the run has two slots; what goes in them and how
 * big it is escalates with distance (roguelike difficulty). Features are pure functions of
 * (seed, section, slot), so any chunk can be decorated independently and in any order.
 */
export class FeaturePlacer implements RailProvider {
  private readonly cache = new Map<number, Feature[]>();
  private spline: ChunkGenerator['spline'] | null = null;
  private terrain: ChunkGenerator | null = null;
  private readonly railCache = new Map<number, Rail>();
  private readonly nearList: Rail[] = [];
  private readonly loc = new Float64Array(2);
  private hintS = 0;
  private readonly w = new Float64Array(2);
  private readonly scratch: Feature[] = [];

  constructor(
    private readonly seed: number,
    readonly sectionLength = 260,
    /** Piste half-width used for full-width features and side-hits. */
    readonly pisteHalf = 36,
  ) {}

  /** Difficulty 0..1 for a section. */
  difficulty(k: number): number {
    return Math.min(1, k / 30);
  }

  /** Features in section k (two slots), cached. */
  section(k: number): readonly Feature[] {
    let list = this.cache.get(k);
    if (list) return list;
    list = [];
    if (k >= 1) {
      for (let slot = 0; slot < 2; slot++) {
        const f = this.makeFeature(k, slot);
        if (f) list.push(f);
      }
    }
    if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(k, list);
    return list;
  }

  private makeFeature(k: number, slot: number): Feature | null {
    const h = hash2(this.seed ^ 0x6b1c, k * 2 + slot);
    const r = (n: number): number => (hash2(h, n) >>> 8) / 16777216;
    const d = this.difficulty(k);
    const weights: [FeatureKind, number][] = [
      ['roller', 3 - 2 * d],
      ['whoops', k >= 3 ? 1 + 2 * d : 0],
      ['bank', 1.5],
      ['sideHit', 1.5],
      ['tabletop', 2 + d],
      ['stepDown', k >= 4 ? 0.5 + 2 * d : 0],
      ['box', 1.5 - 0.5 * d],
      ['rail', k >= 3 ? 0.5 + 1.5 * d : 0],
    ];
    let total = 0;
    for (const [, wt] of weights) total += wt;
    let pick = r(1) * total * 1.15; // ~13% of slots stay empty for breathing room
    let kind: FeatureKind | null = null;
    for (const [kk, wt] of weights) {
      if (pick < wt) { kind = kk; break; }
      pick -= wt;
    }
    if (!kind) return null;
    const scale = 1 + d * 1.2;
    const side = r(4) < 0.5 ? -1 : 1;
    const f: Feature = {
      kind, id: k * 2 + slot, s: k * this.sectionLength + 30 + slot * 120 + r(3) * 20, length: 0,
      lateral: 0, width: 0, height: 0, inRun: 0, deck: 0, landing: 0, knuckleHeight: 0, count: 0, side,
      topStart: 0, topEnd: 0,
    };
    switch (kind) {
      case 'roller':
        f.height = (1.0 + r(2) * 0.8) * scale;
        f.length = 26 + r(5) * 14;
        f.width = this.pisteHalf * 2;
        break;
      case 'whoops':
        f.count = 4 + Math.floor(r(5) * 4);
        f.height = (0.4 + r(2) * 0.35) * (1 + d * 0.6);
        f.length = f.count * (8 + r(6) * 3);
        f.width = this.pisteHalf * 2;
        break;
      case 'bank':
        f.height = Math.tan((14 + r(2) * 12 + d * 10) * (Math.PI / 180)); // bank slope (rise per metre)
        f.length = 50 + r(5) * 30;
        f.width = this.pisteHalf * 2;
        break;
      case 'sideHit':
        f.height = (1.2 + r(2) * 1.0) * scale;
        f.length = 14 + r(5) * 8;
        f.width = 7;
        f.lateral = side * (this.pisteHalf - 3);
        break;
      case 'tabletop':
        f.height = (2.4 + r(2) * 1.2) * scale;
        f.width = 12 + r(6) * 4;
        f.inRun = f.height * 4.2;
        f.deck = 8 + f.height * 2.5;
        f.landing = f.height * 6;
        f.length = f.inRun + f.deck + f.landing;
        f.lateral = side * (12 + r(5) * 8);
        break;
      case 'stepDown':
        f.height = (2.0 + r(2) * 1.0) * scale;
        f.width = 12 + r(6) * 3;
        f.inRun = f.height * 4;
        f.deck = 6 + f.height * 2; // the gap
        f.knuckleHeight = f.height * 0.55;
        f.landing = f.height * 6.5;
        f.length = f.inRun + f.deck + 2 + f.landing;
        f.lateral = side * (12 + r(5) * 8);
        break;
      case 'box':
      case 'rail':
        f.length = kind === 'box' ? 8 + r(5) * 6 : 7 + r(5) * 8 * (1 + d);
        f.width = 1.2;
        f.lateral = side * (6 + r(6) * 8);
        f.topStart = kind === 'box' ? 0.3 : 0.4;
        f.topEnd = kind === 'box' ? 0.3 : 0.4 + r(2) * 0.6 * d;
        break;
    }
    return f;
  }

  /** Height a feature adds at local (u along from its start, l absolute lateral). */
  heightAt(f: Feature, u: number, l: number): number {
    if (u <= 0 || u >= f.length) return 0;
    const half = this.pisteHalf;
    const fullWidth = smooth((half + 6 - Math.abs(l)) / 6);
    switch (f.kind) {
      case 'roller':
        return f.height * Math.sin((Math.PI * u) / f.length) ** 2 * fullWidth;
      case 'whoops':
        return f.height * Math.sin((Math.PI * u * f.count) / f.length) ** 2 * window1(u, f.length, 6) * fullWidth;
      case 'bank': {
        // Tilted plane rising toward the outside of the turn, faded in and out along the run.
        const across = Math.min(12, Math.max(0, l * f.side + 6)); // banks the outer part of the piste
        return f.height * across * window1(u, f.length, 12) * fullWidth;
      }
      case 'sideHit': {
        const dl = (l - f.lateral) * f.side + f.width / 2; // 0 at inside edge, width at outside
        if (dl <= 0) return 0;
        const prof = Math.min(1, dl / f.width) ** 2;
        return f.height * prof * window1(u, f.length, 4) * smooth((f.width + 4 - dl) / 4);
      }
      case 'tabletop':
      case 'stepDown': {
        const side = this.lateralFade(f, l);
        return side <= 0 ? 0 : this.jumpProfile(f, u) * side;
      }
      case 'box':
      case 'rail':
        return 0;
    }
  }

  private lateralFade(f: Feature, l: number): number {
    const ad = Math.abs(l - f.lateral);
    const half = f.width / 2;
    const shoulder = 3;
    return ad <= half ? 1 : ad >= half + shoulder ? 0 : smooth(1 - (ad - half) / shoulder);
  }

  /** Jump anatomy along the run. */
  jumpProfile(f: Feature, u: number): number {
    if (u < f.inRun) {
      const t = u / f.inRun;
      return f.height * t * t; // concave in-run curving up to the lip
    }
    u -= f.inRun;
    if (f.kind === 'tabletop') {
      if (u < f.deck) return f.height; // deck
      return f.height * (1 - smooth((u - f.deck) / f.landing)); // knuckle rolls into the landing
    }
    // Step-down: lip drops into a gap, then the landing hill (steep back, knuckle, landing).
    if (u < 0.6) return f.height * (1 - u / 0.6);
    if (u < f.deck) return 0;
    u -= f.deck;
    if (u < 2) return f.knuckleHeight * smooth(u / 2);
    return f.knuckleHeight * (1 - smooth((u - 2) / f.landing));
  }

  /**
   * Landing zone for a jump: 'sweet' on the landing slope past the knuckle, 'knuckle' on the
   * deck/knuckle (came up short), 'gap' in a step-down gap, 'flat' past the landing, or null.
   */
  landingZone(f: Feature, s: number): 'sweet' | 'knuckle' | 'flat' | 'gap' | null {
    if (f.kind !== 'tabletop' && f.kind !== 'stepDown') return null;
    const u = s - f.s - f.inRun;
    if (u < 0) return null;
    if (f.kind === 'tabletop') {
      if (u < f.deck + f.landing * 0.12) return 'knuckle';
      if (u < f.deck + f.landing * 0.75) return 'sweet';
      return 'flat';
    }
    if (u < f.deck) return 'gap';
    if (u < f.deck + 2 + f.landing * 0.1) return 'knuckle';
    if (u < f.deck + 2 + f.landing * 0.75) return 'sweet';
    return 'flat';
  }

  /** Features overlapping [s0, s1]. Writes into `out` (cleared first). */
  featuresIn(s0: number, s1: number, out: Feature[]): Feature[] {
    out.length = 0;
    const k0 = Math.floor(s0 / this.sectionLength) - 1;
    const k1 = Math.floor(s1 / this.sectionLength);
    for (let k = Math.max(1, k0); k <= k1; k++) {
      for (const f of this.section(k)) if (f.s < s1 && f.s + f.length > s0) out.push(f);
    }
    return out;
  }

  /** Decorate hook for ChunkGenerator. */
  readonly decorate = (chunk: TerrainChunk, gen: ChunkGenerator): void => {
    this.spline = gen.spline;
    this.terrain = gen;
    const s0 = chunk.s0, s1 = chunk.s0 + gen.chunkLength;
    for (const f of this.featuresIn(s0, s1, this.scratch)) {
      if (f.kind === 'box' || f.kind === 'rail') continue;
      for (let i = 0; i < chunk.ns; i++) {
        const u = s0 + i * gen.cell - f.s;
        if (u <= 0 || u >= f.length) continue;
        for (let j = 0; j < chunk.nl; j++) {
          const add = this.heightAt(f, u, -gen.width / 2 + j * gen.cell);
          if (add !== 0) chunk.heights[i * chunk.nl + j] = chunk.heights[i * chunk.nl + j]! + add;
        }
      }
    }
  };

  /** True if (s, l) is on or near a localized feature footprint (keeps trees/clutter clear). */
  nearFeature(s: number, l: number, margin: number): boolean {
    for (const f of this.featuresIn(s - margin, s + margin, this.scratch)) {
      if (f.width >= this.pisteHalf * 2) continue; // full-width shaping is fine under trees
      if (Math.abs(l - f.lateral) < f.width / 2 + margin) return true;
    }
    return false;
  }

  // --- RailProvider ------------------------------------------------------------------------

  /** World-space rail for a box/rail feature (cached; needs a terrain attached via decorate). */
  railFor(f: Feature): Rail | null {
    if (f.kind !== 'box' && f.kind !== 'rail') return null;
    const cached = this.railCache.get(f.id);
    if (cached) return cached;
    const t = this.terrain, sp = this.spline;
    if (!t || !sp) return null;
    sp.toWorldXZ(f.s, f.lateral, this.w);
    const a = new Vector3(this.w[0]!, t.heightLocal(f.s, f.lateral) + f.topStart, this.w[1]!);
    sp.toWorldXZ(f.s + f.length, f.lateral, this.w);
    const b = new Vector3(this.w[0]!, t.heightLocal(f.s + f.length, f.lateral) + f.topEnd, this.w[1]!);
    const rail = makeRail(f.id, f.kind, a, b);
    if (this.railCache.size > 32) this.railCache.delete(this.railCache.keys().next().value!);
    this.railCache.set(f.id, rail);
    return rail;
  }

  near(x: number, z: number): readonly Rail[] {
    const list = this.nearList;
    list.length = 0;
    if (!this.spline) return list;
    this.spline.project(x, z, this.hintS, this.loc);
    this.hintS = Math.max(0, this.loc[0]!);
    for (const f of this.featuresIn(this.hintS - 30, this.hintS + 5, this.scratch)) {
      const r = this.railFor(f);
      if (r) list.push(r);
    }
    return list;
  }
}
