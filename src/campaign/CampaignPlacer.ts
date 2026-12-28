import { hash2, valueNoise2 } from '../core/Rng';
import { withLines } from '../dream/DreamPlacer';
import type { Trials } from '../dream/Trials';
import { baseOffsetOf } from '../terrain/ChunkGenerator';
import { hallsOn } from '../terrain/halls/Halls';
import { BAND, FeaturePlacer, type Feature, type Rock, type Tree } from '../terrain/FeaturePlacer';
import type { GroundSample } from '../terrain/Ground';
import type { MountainShape } from '../terrain/MountainShape';
import { makeWorld, MountainPlacer, type World } from '../terrain/MountainWorld';
import type { IceWall } from '../terrain/IceWalls';
import type { Tunnel, Tunnels } from '../terrain/Tunnels';
import { pipeLip, pipeWall } from './Pipe';
import { TRACK_SEED } from './Region';
import { SECTION, type Track } from './TrackBuilder';
import { trackOn } from './Tracks';

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const NONE: readonly never[] = [];
/** The tracks' own snow ends this far from the middle of the column and is all mountain again this much further out. */
const OWN = 170, FADE = 130;
/** Its start rises out of the mountain over START metres (it is whole 20 m before the gate), its flanks, from IN to OUT metres off the middle, over FLANK more: over 60 m they stood across the face as a wall up to 50 m high. */
const START = 100, FLANK = 260, FLANK_IN = 70, FLANK_OUT = 160;
/** A wall climbs over this many metres for each metre of its height. */
const WALL_RUN = 1.7;
/** The flank above a wall leans back to the mountain over this many metres. */
const LEAN = 30;
/** One tree at most stands on each square of this size. */
const FOREST_CELL = 6;

/**
 * Side of the valley e metres out from the floor: curls up to its height over `run`, then leans back
 * slowly like the flank of a gully. (With a crest on top it threw whoever ran wide out of the track.)
 */
function valleyWall(e: number, h: number, run: number): number {
  const x = Math.min(1, e / run), past = Math.max(0, e - run), ends = (1.5 * h) / run;
  return h * 0.5 * x * x * (3 - x) + (ends - 0.16) * LEAN * (1 - Math.exp(-past / LEAN)) * Math.min(1, h / 4);
}

/** The wind's pillows in the snow (FeaturePlacer.snowDepth). */
const pillow = (seed: number, s: number, l: number): number => valueNoise2(seed + 97, s * 0.07, l * 0.07) * 0.375 + valueNoise2(seed + 101, s * 0.15, l * 0.12) * 0.125;

/** The track section k of face b belongs to. */
const onTrack = (k: number, b: number): Track | null => trackOn((k + 0.5) * SECTION, b * BAND);
/** Metres of a terrain row (rocks are laid row by row). */
const ROW = 32;

const PACK = (t: Track): Float32Array => t.pack, ICE = (t: Track): Float32Array => t.ice, PIPE = (t: Track): Float32Array => t.pipe, ROCK = (t: Track): Float32Array => t.rock;

/**
 * The mountain with the campaign's tracks on it. Everywhere but in the campaign's region it is the
 * endless mountain unchanged; there every question about the snow is answered from the tracks' tables,
 * the same for every seed.
 */
const withTracks = <T extends new (...args: any[]) => FeaturePlacer>(Mountain: T) => class extends Mountain {
  /** The mountain's seed. */
  private readonly wild: number;
  private quiet: Tunnels | undefined;
  private readonly lists = new Map<number, readonly Feature[]>();
  private readonly kicks = new Map<number, readonly Feature[]>();
  private readonly stands = new Map<number, readonly Tree[]>();
  private readonly got = new Float64Array(2);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- (what a mixin's constructor has to take)
  constructor(...of: any[]) {
    super(...of);
    this.wild = of[0] as number;
  }

  /** The mountain's own tunnels, and the tracks' where the tracks are. */
  override get tunnels(): Tunnels {
    const own = super.tunnels;
    if (this.quiet !== own) {
      this.quiet = own;
      const lay = own.zoned.bind(own), fill = own.fill;
      if (fill) own.fill = { ...fill, here: (k, b) => fill.here(k, b) && !onTrack(k, b) };
      const laid = new Map<number, readonly Tunnel[]>();
      own.zoned = (k, b): readonly Tunnel[] => {
        const t = onTrack(k, b);
        if (!t) return lay(k, b);
        if (t.tunnels.length === 0 || this.bandOf(t.centre) !== b) return NONE;
        const key = t.n * 65536 + k;
        let list = laid.get(key);
        if (!list) laid.set(key, (list = t.tunnels.filter((q) => Math.floor(q.sa / SECTION) === k)));
        return list;
      };
      const ready = own.ready.bind(own);
      own.ready = (k, b): boolean => onTrack(k, b) !== null || ready(k, b); // (a track's are always there)
    }
    return own;
  }
  /** The lips shaped into a track's snow are there to be flown, like a kicker's. */
  override lipAt(s: number, l: number): boolean | 'track' {
    const t = trackOn(s, l);
    if (t) for (const p of t.lips) if (Math.abs(s - p.s) < 1.5 && Math.abs(l - t.centre - t.mid[Math.round(p.s - t.from)]!) < p.half) return 'track';
    return super.lipAt(s, l) && (t ? 'track' : true);
  }
  /** Roads and all else that keeps features off are the endless mountain's. */
  override setKeepOut(test: ((s: number, l: number, margin: number) => boolean) | null): void {
    super.setKeepOut(test && ((s, l, m) => !trackOn(s, l) && test(s, l, m)));
  }

  /** Height of the track's snow over the mountain's own slope at (s, l), and how much of the snow there is the track's. */
  private mould(t: Track, s: number, l: number, out: Float64Array): void {
    const u = s - t.from, i = Math.floor(u), f = u - i;
    out[0] = 0; out[1] = 0;
    if (i < 0 || i >= t.count - 1) return;
    const off = Math.abs(l - t.centre), lead = this.laying ? 60 : START + FLANK * smooth((off - FLANK_IN) / (FLANK_OUT - FLANK_IN));
    const own = smooth(u / lead) * smooth((t.count - 1 - u) / 120) * (1 - smooth((off - OWN) / FADE));
    if (own <= 0) return;
    const j = i + 1, d = l - t.centre - (t.mid[i]! + (t.mid[j]! - t.mid[i]!) * f), side = d < 0 ? -1 : 1, ad = Math.abs(d);
    const half = t.half[i]! + (t.half[j]! - t.half[i]!) * f, w = side < 0 ? t.left : t.right, wall = w[i]! + (w[j]! - w[i]!) * f;
    const e = ad - half;
    let h = t.off[i]! + (t.off[j]! - t.off[i]!) * f + (t.bank[i]! + (t.bank[j]! - t.bank[i]!) * f) * (e > 0 ? side * half : d);
    let rim = 0; // metres past the top of the wall
    if (e > 0) {
      const run = wall * WALL_RUN, up = run > 0 ? valleyWall(e, wall, run) : 0, p = t.pipe[i]! + (t.pipe[j]! - t.pipe[i]!) * f;
      h += p > 0 ? up + (pipeWall(e, wall) - up) * p : up;
      rim = e - run - (p > 0 ? (pipeLip(wall) + 5 - run) * p : 0);
    }
    if (rim > 0) {
      // Out here nobody shaped anything: wind-blown lumps and the flanks of the valley.
      const far = smooth(rim / 45);
      h += far * (0.16 * Math.min(120, rim) + 7 * valueNoise2(TRACK_SEED + 3, s / 62, l / 44) + 2.2 * valueNoise2(TRACK_SEED + 5, s / 19, l / 15));
    } else h += 0.12 * valueNoise2(TRACK_SEED + 7, s * 0.16, l * 0.16);
    h -= this.gapAt(t, u, l, ad);
    const run = s - t.start;
    for (let q = 0; q < t.shapes.length; q++) { const g = t.shapes[q]!; if (run > g.i0 && run < g.i1) h += g.fn(run - g.i0, d); }
    out[0] = h; out[1] = own;
  }

  /** Depth of the gap u m down track t, `ad` m from its middle. (It runs on through the walls, and out there no edge of it is straight.) */
  private gapAt(t: Track, u: number, l: number, ad: number): number {
    const cu = Math.max(0, Math.min(t.count - 1.001, u + 5 * valueNoise2(TRACK_SEED + 9, l / 21, 3.5) * smooth((ad - 12) / 22))), i = Math.floor(cu);
    const cut = t.cut[i]! + (t.cut[i + 1]! - t.cut[i]!) * (cu - i);
    return cut > 0 ? cut * (1 - smooth((ad - 80) / 70)) : 0;
  }

  /** Height of track t's snow over the mountain's own slope, without asking the terrain for it (gates, flags). */
  over(t: Track, s: number, l: number): number { this.mould(t, s, l, this.got); return this.got[0]!; }

  /** How much of the snow at (s, l) is a track's own, 0..1. */
  trackShare(s: number, l: number): number {
    const t = trackOn(s, l);
    if (!t) return 0;
    this.mould(t, s, l, this.got);
    return this.got[1]!;
  }

  override mountainRelief(s: number, l: number): number {
    const t = trackOn(s, l);
    if (!t) return super.mountainRelief(s, l);
    this.mould(t, s, l, this.got);
    const own = this.got[1]!;
    if (own <= 0) return this.wildRelief(s, l);
    // (the snowfield's own ripple is laid under everything by the seed: taken out, so the track is the same on every mountain)
    const h = this.got[0]! - baseOffsetOf(this.wild, s, l);
    return own >= 1 ? h : h * own + this.wildRelief(s, l) * (1 - own);
  }

  /**
   * The mountain a track lies in, on the track's own sections, with its real ridges and run. Read with the
   * even ridge and the middle line of the track itself (ridge, corridorCenter), the whole mountain stepped
   * up or down by up to 10 m from one metre to the next there, a wall of rock right across the face at the
   * first and the last section of every track. (And the relief reads what the real ridge() leaves behind.)
   */
  private wildRelief(s: number, l: number): number {
    // (the hits beside the tracks were laid out on those walls, see laidOffset)
    if (this.laying) return super.mountainRelief(s, l);
    this.inWild = true;
    const h = super.mountainRelief(s, l);
    this.inWild = false;
    return h;
  }
  private inWild = false;

  /** A table's value at s on the track at l, fading out behind its walls (0 on the flanks). */
  private inside(s: number, l: number, pick: (t: Track) => Float32Array): number {
    const t = trackOn(s, l);
    if (!t) return 0;
    const u = s - t.from, i = Math.floor(u);
    if (i < 0 || i >= t.count - 1) return 0;
    const a = pick(t), v = a[i]! + (a[i + 1]! - a[i]!) * (u - i);
    if (v <= 0) return 0;
    const e = Math.abs(l - t.centre - t.mid[i]!) - t.half[i]!;
    return v * (1 - smooth((e - Math.max(t.left[i]!, t.right[i]!) * WALL_RUN) / 5));
  }

  override ridge(s: number, l: number): number { return !this.inWild && trackOn(s, l) ? 0.4 : super.ridge(s, l); }
  override surfaceAt(s: number, l: number): GroundSample['surface'] {
    if (!trackOn(s, l)) return super.surfaceAt(s, l);
    return this.inside(s, l, ICE) > 0.6 ? 'ice' : this.inside(s, l, PACK) > 0.5 ? 'groomer' : 'powder';
  }
  /** The snow on a tunnel's floor: the track's where it is a track's, else what the wind blew in. */
  tubeSnow(s: number, l: number): GroundSample['surface'] { return trackOn(s, l) ? this.surfaceAt(s, l) : this.tunnels.caveSnow(s, l); }
  override snowDepth(s: number, l: number): number {
    let d = super.snowDepth(s, l);
    const own = this.trackShare(s, l);
    if (own <= 0) return d;
    // (the wind laid its pillows by the mountain's seed: here by the track's)
    d += 0.2 * own * (pillow(TRACK_SEED, s, l) - pillow(this.wild, s, l)) * (1 - super.kickerPacked(s, l));
    const k = Math.max(this.inside(s, l, PACK), this.inside(s, l, ICE));
    return k > 0 ? d + (Math.min(d, 0.05) - d) * k : d;
  }
  override kickerPacked(s: number, l: number): number {
    const k = super.kickerPacked(s, l);
    return trackOn(s, l) ? Math.max(k, this.inside(s, l, PACK)) : k;
  }
  override iceAt(s: number, l: number): number {
    const t = trackOn(s, l);
    if (!t) return super.iceAt(s, l);
    let ice = this.inside(s, l, ICE);
    if (t.def.glacier && ice < 1) {
      const u = s - t.from, i = Math.floor(u);
      // (the drawn mesh smears a wall over a cell or two)
      if (i > 0 && i < t.count - 1) { const ad = Math.abs(l - t.centre - t.mid[i]!); for (let q = -2; q <= 2; q += 2) ice = Math.max(ice, smooth((this.gapAt(t, u + q, l, ad) - 0.4) / 2)); }
    }
    return ice;
  }
  override rockFaceAt(s: number, l: number): number {
    if (!trackOn(s, l)) return super.rockFaceAt(s, l);
    return Math.min(1, this.inside(s, l, ROCK) * (0.85 + 0.3 * valueNoise2(TRACK_SEED + 11, s * 0.5, l * 0.22)));
  }
  override snowShapedAt(s: number, l: number): boolean {
    return super.snowShapedAt(s, l) || this.inside(s, l, PIPE) > 0.1;
  }
  /** Open, treeless ground in the endless mountain's terms: trees and all else are the track's own. */
  override freeZone(k: number, b: number): ReturnType<FeaturePlacer['freeZone']> { return onTrack(k, b) ? 'bowl' : super.freeZone(k, b); }
  override corridorCenter(s: number, b = 0): number {
    const t = this.inWild ? null : trackOn(s, b * BAND);
    return t ? t.centre + t.mid[Math.max(0, Math.min(t.count - 1, Math.round(s - t.from)))]! : super.corridorCenter(s, b);
  }

  // --- What stands on it -------------------------------------------------------------------------

  override section(k: number, b = 0): readonly Feature[] {
    if (!onTrack(k, b)) return super.section(k, b);
    const key = k * 65536 + b + 32768;
    let list = this.lists.get(key);
    if (!list) {
      const L = this.sectionLength;
      list = onTrack(k, b)?.features.filter((f) => Math.floor(f.s / L) === k && this.bandOf(f.lateral) === b) ?? NONE;
      this.lists.set(key, list);
    }
    return list;
  }
  override sectionReady(k: number, b: number): boolean { return onTrack(k, b) !== null || super.sectionReady(k, b); }
  /** (what the mountain's flow lines beside a track have to keep clear of is the track, not the hits it took the place of) */
  override laidOut(k: number, b = 0): readonly Feature[] { return onTrack(k, b) ? this.section(k, b) : super.laidOut(k, b); }
  override lined(k: number, b: number): readonly Feature[] { return onTrack(k, b) ? this.section(k, b) : super.lined(k, b); }
  override adoptSection(k: number, b: number, list: Feature[], tunnels?: Tunnel[], walls?: IceWall[]): void { if (!onTrack(k, b)) super.adoptSection(k, b, list, tunnels, walls); }
  /** (a track's snow ends at the edge of its bands: its corners tell for all of a small patch) */
  override wildGround(s: number, l: number, margin = 0): boolean {
    return !trackOn(s, l) && (margin <= 0 || !(trackOn(s - margin, l - margin) || trackOn(s - margin, l + margin) || trackOn(s + margin, l - margin) || trackOn(s + margin, l + margin)));
  }
  override kickers(k: number, b: number): readonly Feature[] {
    if (!onTrack(k, b)) return super.kickers(k, b);
    const key = k * 65536 + b + 32768;
    let list = this.kicks.get(key);
    if (!list) this.kicks.set(key, (list = this.section(k, b).filter((f) => f.runIn !== undefined)));
    return list;
  }
  override linePieces(f: Feature, out: Feature[]): readonly Feature[] {
    if (!trackOn(f.s, f.lateral)) return super.linePieces(f, out);
    const all = trackOn(f.s, f.lateral)?.features ?? NONE;
    let n = 0;
    for (let i = 0; i < all.length; i++) if (all[i]!.line === f.line) out[n++] = all[i]!;
    out.length = n;
    return out;
  }

  override trees(k: number, b = 0): readonly Tree[] {
    if (!onTrack(k, b)) return super.trees(k, b);
    const key = k * 65536 + b + 32768;
    let list = this.stands.get(key);
    if (!list) { for (const _ of this.plant(k, b)) void _; list = this.stands.get(key)!; }
    return list;
  }
  override sectionPlanted(k: number, b: number): boolean { return onTrack(k, b) ? this.stands.has(k * 65536 + b + 32768) : super.sectionPlanted(k, b); }
  override *plant(k: number, b = 0): Generator<void> {
    if (!onTrack(k, b)) { yield* super.plant(k, b); return; }
    const list = yield* this.forest(k, b);
    if (this.stands.size > 256) this.stands.delete(this.stands.keys().next().value!);
    this.stands.set(k * 65536 + b + 32768, list);
  }
  /** The track's trees in section k of face b: its stands of forest, and the ones set in it by hand. */
  private *forest(k: number, b: number): Generator<void, readonly Tree[]> {
    const t = onTrack(k, b), L = this.sectionLength;
    if (!t || k < 1) return NONE;
    const s0 = k * L, l0 = b * BAND - BAND / 2, out: Tree[] = [];
    for (const p of t.posts) {
      const l = this.corridorCenter(p.s, b) + p.dl;
      if (Math.floor(p.s / L) === k && this.bandOf(l) === b) out.push({ s: p.s, l, r: 0.35 * p.scale, scale: p.scale });
    }
    for (const f of t.trees) {
      if (f.s1 <= s0 || f.s0 >= s0 + L) continue;
      for (let s = Math.floor(s0 / FOREST_CELL) * FOREST_CELL; s < s0 + L; s += FOREST_CELL, yield) for (let l = l0; l < l0 + BAND; l += FOREST_CELL) {
        const h = hash2(TRACK_SEED ^ 0x7ee5, Math.round(s) * 4099 + Math.round(l + 100000)), rnd = (i: number): number => (hash2(h, i) >>> 8) / 16777216;
        if (rnd(3) > f.density * (0.55 + 0.9 * smooth(valueNoise2(TRACK_SEED + 13, s * 0.02, l * 0.02) + 0.5))) continue;
        const ts = s + rnd(1) * FOREST_CELL, tl = l + rnd(2) * FOREST_CELL;
        if (ts < s0 || ts >= s0 + L || tl >= l0 + BAND || ts < f.s0 || ts >= f.s1) continue;
        // (thin along the edge, so the forest frames the line without a hedge)
        const off = Math.abs(tl - this.corridorCenter(ts, b)) - f.clear;
        if (off < 0 || (off < 10 && rnd(5) > 0.25 + off / 14)) continue;
        const scale = (0.7 + rnd(4) * 0.9) * f.big, bare = 0.8 + rnd(4) * 0.6;
        out.push(f.birch && rnd(6) < 0.8 ? { s: ts, l: tl, r: 0.3 * bare, scale: bare, birch: true } : { s: ts, l: tl, r: 0.35 * scale, scale });
      }
    }
    return t.tunnels.length || this.tunnels.halls.length ? out.filter((q) => !(t.tunnels.length && this.tunnels.overTube(q.s, q.l, q.r + 1)) && !this.tunnels.inClearing(q.s, q.l, q.r)) : out;
  }
  override rocks(c: number, b = 0): readonly Rock[] { return trackOn((c + 0.5) * ROW, b * BAND) ? NONE : super.rocks(c, b); }
  override *layRocks(c: number, b: number): Generator<void> { if (!trackOn((c + 0.5) * ROW, b * BAND)) yield* super.layRocks(c, b); }
};

/** The slope without an end, with the campaign's tracks on it. */
export class CampaignPlacer extends withTracks(FeaturePlacer) {}
/** The giant mountain with the campaign's tracks on it. */
export class CampaignMountain extends withTracks(MountainPlacer) {}

/** The same with the dream lines (src/dream). */
class DreamMountain extends withLines(CampaignMountain) {}

/** The world the game rides in, tracks and all: the same on every thread. `mountain`: the giant mountain, else the slope without an end. `trials`: what is only there when the address asks for it (and the ice halls, unless `halls` is false). */
export function campaignWorld(seed: number, mountain: boolean, trials: Trials = {}): World<CampaignPlacer | CampaignMountain> {
  const world = makeWorld<CampaignPlacer | CampaignMountain>(seed, mountain, (sd) => new CampaignPlacer(sd), (sd, shape) => (trials.lines ? new DreamMountain(sd, shape) : new CampaignMountain(sd, shape)), trials.winds);
  if (mountain && trials.winds) world.features.tunnels.sweeping = true;
  if (mountain && (trials.halls !== false || trials.winds)) world.features.tunnels.open(hallsOn(seed, trials.winds));
  return world;
}
