import * as THREE from 'three';
import { hash2 } from '../core/Rng';
import { rateSlope, surveyReady, surveySlope, type SlopeWorld } from './SlopeHazard';
import { lineAt, type Line } from './LineChoice';
import type { Snowpack } from './Snowpack';

/**
 * Avalanche risk per zone, no briefing, no text and no markers in play: every freeride zone (one
 * 260 m section of one 200 m band) gets a 4-level rating from the day's snowpack and the slope's
 * own shape (SlopeHazard). The rating is felt, not shown: it drives where slabs go. With ?flags=1
 * (debug) coloured flag poles mark each zone's entry in the European danger colours.
 *
 * Releases come from where the rider actually is: entering a zone rolls the chance from the zone's
 * level and the slope under the board (steep, loaded, convex), seeded so the same day and line ride
 * the same.
 */

export type RiskLevel = 0 | 1 | 2 | 3;
export const RISK_NAMES: readonly string[] = ['low', 'moderate', 'considerable', 'high'];
/** European danger-scale colours 1-4. */
export const RISK_COLOURS: readonly number[] = [0x5fd94a, 0xffe617, 0xff8c00, 0xe8221b];

export const SECTION = 260;
export const BAND_W = 200;

/** SlopeHazard's base likelihood per danger level (to split the day from the terrain). */
const DANGER_BASE = [0, 0.18, 0.36, 0.62, 0.85, 1];
/** Where each bulletin level puts a typical slope on the 0..3 zone scale (very high days read as high). */
const DAY_BASE = [0, 0.8, 1.2, 1.9, 2.4, 2.7];
/**
 * The typical slope's terrain share per danger level (median over the first 10 km, measured on
 * several worlds): a zone steeper / more loaded than that rates above the day's base, flatter below.
 */
const DAY_MEDIAN = [0, 0.55, 0.22, 0.6, 0.8, 0.69];

/**
 * A zone's score on the 0..3 scale: the day's danger sets the base, the terrain moves it (steep,
 * loaded, convex, trapped slopes up a level or two; low-angle, unloaded ones down), the way a
 * bulletin's level reads on real slopes. `hazard` is the zone's worst SlopeHazard score.
 */
export function zoneScore(hazard: number, danger: number): number {
  const terrain = hazard / DANGER_BASE[danger]!;
  return DAY_BASE[danger]! + 3 * (terrain - DAY_MEDIAN[danger]!);
}

export function levelFromScore(score: number): RiskLevel {
  return Math.max(0, Math.min(3, Math.round(score))) as RiskLevel;
}

/** A zone's raw score: the worst of three lines surveyed down it (left, middle, right of the band). */
export function rateZone(world: SlopeWorld, sp: Snowpack, k: number, b: number): number {
  let worst = 0;
  for (let i = 0; i < ZONE_LINES; i++) worst = Math.max(worst, rateZoneLine(world, sp, k, b, i));
  return zoneScore(worst, sp.danger);
}

const ZONE_LINES = 3;
/** Hazard of one of the zone's three lines, 60 m apart. */
function rateZoneLine(world: SlopeWorld, sp: Snowpack, k: number, b: number, i: number): number {
  return rateSlope(sp, surveySlope(world, k * SECTION + 20, zoneLineL(b, i), ZONE_LINE_LENGTH)).hazard;
}
const ZONE_LINE_LENGTH = 200;
function zoneLineL(b: number, i: number): number {
  return b * BAND_W + (i - 1) * 60;
}

/** Smoothed with the zones above and below, so the flags don't flip wildly from one zone to the next. */
export function smoothLevel(prev: number, own: number, next: number): RiskLevel {
  return levelFromScore(0.5 * own + 0.25 * (prev + next));
}

/** Share of the slope's trigger chance a zone of each level passes on per entry. */
const LEVEL_SHARE = [0.04, 0.2, 0.55, 1];

/**
 * Entering zone (k, b) at (s, l): does the slab go here, and where? Returns the trigger distance
 * down the line (Infinity: it holds). Same seed, day, zone and line, same answer.
 */
export function zoneTrigger(line: Line, level: RiskLevel, seed: number, day: number, k: number, b: number, s: number, chance: (l: Line) => number): number {
  const p = chance(line) * LEVEL_SHARE[level]!;
  const r = (hash2(seed ^ 0x2c0e ^ (day * 7919), k * 977 + b * 131) >>> 0) / 4294967296;
  if (r >= p) return Infinity;
  const r2 = (hash2(seed ^ 0x51de, k * 31 + b) >>> 0) / 4294967296;
  return s + 12 + r2 * 60;
}

/** Zones rated and drawn around the rider: sections behind .. ahead, bands either side. */
const AHEAD = 3, BEHIND = 1, SIDE = 1;
const POLES_PER_ZONE = 6;
const MAX_ZONES = (AHEAD + BEHIND + 1) * (2 * SIDE + 1);

export class ZoneRisk {
  /** The flag poles: only built with ?flags=1 (debug); in play the ratings stay invisible. */
  readonly mesh: THREE.InstancedMesh | null;
  private readonly cache = new Map<number, RiskLevel>();
  private readonly raw = new Map<number, number>();
  private sp: Snowpack | null = null;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly pos = new THREE.Vector3();
  private readonly scl = new THREE.Vector3(2, 2, 2);
  private readonly col = new THREE.Color();
  private readonly w = new Float64Array(2);
  private readonly w2 = new Float64Array(2);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly gs = { heightOnly: true, height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'powder' as const };

  constructor(private readonly world: SlopeWorld, private readonly freeride: (b: number) => boolean, flags = false) {
    this.mesh = flags ? new THREE.InstancedMesh(poleGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }), MAX_ZONES * POLES_PER_ZONE) : null;
    if (this.mesh) { this.mesh.count = 0; this.mesh.frustumCulled = false; }
  }

  /** The zone prefetch() is in the middle of rating. */
  private partKey = NaN;
  private partLine = 0;
  private partWorst = 0;

  /**
   * Without flags: rate the zone ahead a little at a time (one line survey per call at most) so
   * riding into it never stalls a frame. Nothing to do once it is rated.
   */
  prefetch(s: number, l: number): void {
    if (!this.sp) return;
    const k = Math.floor(s / SECTION) + 1, b = Math.round(l / BAND_W);
    if (!this.freeride(b) || this.cache.has(k * 4096 + (b + 2048))) return;
    for (let kk = k - 1; kk <= k + 1; kk++) {
      const key = kk * 4096 + (b + 2048);
      if (this.raw.has(key)) continue;
      if (this.partKey !== key) { this.partKey = key; this.partLine = 0; this.partWorst = 0; }
      if (!surveyReady(this.world, Math.max(0, kk) * SECTION + 20, zoneLineL(b, this.partLine), ZONE_LINE_LENGTH)) return;
      this.partWorst = Math.max(this.partWorst, rateZoneLine(this.world, this.sp, Math.max(0, kk), b, this.partLine++));
      if (this.partLine === ZONE_LINES) { this.raw.set(key, zoneScore(this.partWorst, this.sp.danger)); this.partKey = NaN; }
      return;
    }
    this.level(k, b);
  }

  /** The snow lineHere(s, l) reads is there (else it is asked for): read the line only then. */
  lineReady(s: number, l: number): boolean {
    return surveyReady(this.world, s, l);
  }

  /** Today's snowpack (a new day re-rates every zone). */
  setDay(sp: Snowpack): void {
    if (this.sp && this.sp.day === sp.day && this.sp.danger === sp.danger) return;
    this.sp = sp;
    this.cache.clear();
    this.raw.clear();
    this.partKey = NaN;
  }

  get snowpack(): Snowpack | null {
    return this.sp;
  }

  /** The zone's level if it is rated already (never rates: nothing heavy per frame). */
  peek(k: number, b: number): RiskLevel | undefined {
    return this.cache.get(k * 4096 + (b + 2048));
  }

  /** The zone's level (rated once, then cached). */
  level(k: number, b: number): RiskLevel {
    const key = k * 4096 + (b + 2048);
    let v = this.cache.get(key);
    if (v === undefined) {
      v = this.sp ? smoothLevel(this.rawScore(k - 1, b), this.rawScore(k, b), this.rawScore(k + 1, b)) : 0;
      this.cache.set(key, v);
      if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value!);
    }
    return v;
  }

  private rawScore(k: number, b: number): number {
    const key = k * 4096 + (b + 2048);
    let v = this.raw.get(key);
    if (v === undefined) {
      v = rateZone(this.world, this.sp!, Math.max(0, k), b);
      this.raw.set(key, v);
      if (this.raw.size > 600) this.raw.delete(this.raw.keys().next().value!);
    }
    return v;
  }

  /** The slope under the board, as a line, for the trigger roll. */
  lineHere(s: number, l: number): Line {
    return lineAt(this.world, this.sp!, s, l);
  }

  /**
   * Place the poles round the rider at (s, l); `origin` is the render origin. At most `budget` new
   * zones are rated this frame (each survey samples the ground a few hundred times).
   */
  update(s: number, l: number, origin: THREE.Vector3, budget = 2): void {
    if (!this.mesh) return;
    if (!this.sp) { this.mesh.count = 0; return; }
    const k0 = Math.floor(s / SECTION), b0 = Math.round(l / BAND_W);
    let n = 0;
    for (let k = k0 - BEHIND; k <= k0 + AHEAD; k++) {
      if (k < 0) continue;
      for (let b = b0 - SIDE; b <= b0 + SIDE; b++) {
        if (!this.freeride(b)) continue;
        const key = k * 4096 + (b + 2048);
        if (!this.cache.has(key)) { if (budget-- <= 0) continue; }
        const lv = this.level(k, b);
        this.col.setHex(RISK_COLOURS[lv]!);
        const ks = k * SECTION;
        for (let i = 0; i < POLES_PER_ZONE; i++) {
          // Across the band at its entry, in pairs either side of the likely lines, staggered a little.
          const lat = b * BAND_W + (i - (POLES_PER_ZONE - 1) / 2) * 34;
          const ps = ks + (i % 2) * 6;
          this.world.toWorldXZ(ps, lat, this.w);
          this.world.toWorldXZ(ps + 1, lat, this.w2);
          const h = this.world.ground.sample(this.w[0]!, this.w[1]!, this.gs).height;
          this.pos.set(this.w[0]! - origin.x, h - origin.y - 0.4, this.w[1]! - origin.z);
          // The flag faces uphill, toward the rider coming down.
          this.q.setFromAxisAngle(this.up, Math.atan2(this.w2[0]! - this.w[0]!, this.w2[1]! - this.w[1]!));
          this.m.compose(this.pos, this.q, this.scl);
          this.mesh.setMatrixAt(n, this.m);
          this.mesh.setColorAt(n, this.col);
          n++;
        }
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/** A 3.4 m marker pole (drawn at 2x: ~7 m, flag 2.2 x 1.5 m, readable at speed) with a big square flag at the top, both tinted per instance (pole darker). */
function poleGeometry(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.05, 0.05, 3.4, 6).toNonIndexed();
  pole.translate(0, 1.7, 0);
  const flag = new THREE.BoxGeometry(1.1, 0.75, 0.04).toNonIndexed();
  flag.translate(0.55, 2.95, 0);
  const n = pole.attributes.position!.count + flag.attributes.position!.count;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  pos.set(pole.attributes.position!.array as Float32Array, 0);
  pos.set(flag.attributes.position!.array as Float32Array, pole.attributes.position!.count * 3);
  for (let i = 0; i < n; i++) {
    const c = i < pole.attributes.position!.count ? 0.55 : 1;
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = c;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** What the avalanche side of freeride play shows, from the page's query: the briefing and the rescue are opt-in. */
export function avalancheModes(params: URLSearchParams): { briefing: boolean; rescue: boolean; partner: boolean } {
  const rescue = params.get('rescue') === '1';
  return { briefing: params.get('brief') === '1', rescue, partner: rescue || params.get('partner') === '1' };
}

/**
 * Darius's rule (2026-12-15): a fall means getting up and riding on; only being buried by an
 * avalanche ends the run, in every mode and on every input. Caught but swum to the top rides on.
 */
export function slideEndsRun(phase: string): boolean {
  return phase === 'buried';
}
