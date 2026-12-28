import { hash2, valueNoise2 } from '../core/Rng';
import { landingHit, thrownOver } from './Flight';
import { BANK, FILL, LOT_DEPTH, PassRoads, ROAD_HALF } from '../progress/Roads';
import type { TerrainChunk } from './ChunkGenerator';
import type { GroundSample } from './Ground';
import type { Feature, FeaturePlacer } from './FeaturePlacer';
import { SPAWN_L, SPAWN_S } from './FeaturePlacer';
import { FREE_LINES } from './FreerideDesigner';
import { type Cave, caveField, caveFloor, caveRim, caveSnow, onClearing, overCut, read, wayAt } from './halls/Cave';
import { fromCuts } from './halls/HallCuts';

/**
 * Laid-out sections kept, the oldest dropped first. Beside a ridge of the mountain about 270 are wanted at once (two
 * and three faces, 800 m to either side and to the end of the far ring), and the oldest are those under the rider:
 * with 256 they were dropped there and laid out again on the riding thread, a tenth of a second each time.
 */
export const SECTIONS_KEPT = 1024;

/**
 * Tunnel systems through the mountain: one cave-and-mountain surface, not a prop on the slope and
 * not a hole cut in it.
 *
 * The mountain is a density field: solid below the snow surface h(s, l), air above. Where a system
 * runs, the terrain first rises into a long spur of old snow and glacier ice (laid into the
 * heightfield by `decorate`), and tubes of air run through it, each blended into the field with a
 * smooth minimum so their mouths round off into the slope like wind-scoured snow.
 *
 * A system is one or two routes. Like the meltwater channels in a glacier (which meander sideways
 * and up and down, and cut steps where they drop), two routes split from one mouth and weave across
 * each other: where they cross one climbs through the ice over the other and the other dives under
 * it, so the two braid without ever meeting, and they join again at one exit. The long systems
 * open into an ice hall on one route with a kicker and a step down into the landing.
 *
 * Short systems lift a spur of old snow and ice and run through it; long ones are dug under the
 * slope (a face is full of hits, and a spur would lift them all: under the snow they stay where they
 * are, on the roof).
 *
 * The surface is extracted by TunnelMesher with Surface Nets in terrain-following coordinates
 * (y' = y - h), where the plain heightfield is the flat plane y' = 0, so the tunnel patch and the
 * tiles round it are one watertight mesh. The ground the board rides is the same field
 * (floorUnder), read at the rider's own height, so a rider in a tube rides its floor and one
 * on the spur rides its top.
 *
 * Everything is laid from the seed alone, so the mountain threads and the game agree. A system lies
 * inside its band and its own section (a long one in the next one too), so a question about one
 * point only ever looks at three sections.
 */

/** One route through a system. */
export interface Route {
  /** +1 / -1: which side of the system's line it starts on (the routes swap sides where they cross). */
  side: number;
  /** Climbs over the other route where they cross. */
  lifted: boolean;
  /** Down-the-line distance from the system's start to its hall's kicker lip, or NaN for none. */
  kick: number;
  /** The route's own stretch of the system, m from its start (absent: the whole of it). */
  from?: number;
  to?: number;
  /** A sky hole's way down (see Tunnel.gorge): its lateral place on the rim, the rim's height over the gorge floor's level where it opens, and where its ramp is down (m from the start). */
  sky?: { l: number; top: number; down: number };
  /** A laid track's (Tunnel.bore): how far its centre lies off the system's line, m, one entry a metre from its start. */
  path?: Float64Array;
}

/** A tunnel system: a spur from sa to sb round line `l`, with its routes. */
export interface Tunnel {
  id: number;
  sa: number;
  sb: number;
  l: number;
  /** How far the routes swing to each side of `l`, m (0: one straight tube). */
  amp: number;
  /** Times the routes cross (half-waves of their weave). */
  waves: number;
  /** The spur's height over the slope, m (0: the system is dug under the slope instead). */
  hump: number;
  /** How deep a dug system's floors lie under the bare ground, m (0 for a spur's). */
  dig: number;
  routes: Route[];
  /** A spur's floor down its centre line every PROF_STEP m from sa (null until first asked). */
  prof: Float64Array | null;
  /**
   * A gallery: no spur of its own, it runs through the wall of this gorge (a couloir feature), from
   * the slope outside, slanting under the rim, out of the rock onto the gorge floor. Routes[0] is
   * the gallery; a second one is the sky hole: a chute from the rim down through its roof into it.
   */
  gorge?: Feature;
  /** One of those put where the zones left a section without any (see Tunnels.fill). */
  more?: boolean;
  /** An arch of a dream line (src/dream/arches.ts), there after everything else is laid out. */
  dream?: boolean;
  /** One that sweeps wide (Tunnels.sweeping): which way it swings first, and how far its floor dips on the way, m. */
  sweep?: { turn: 1 | -1; dips: number };
  /** A short straight tunnel through a slim spur of its own (the needle's eye below another's exit, or a roof kicker). */
  slim?: boolean;
  /**
   * A roof kicker: the floor climbs through the spur to a lip in a hole in its roof this many
   * metres in, and the rider flies out of the mountain and lands on the spur's own long back.
   */
  end?: number;
  /**
   * Laid by a track of the campaign, not by the seed: the snow under the spur is the track's own (its
   * banks and rolls are the tube's floor), the routes follow their paths and the spur follows them.
   * The tube's half-width and height, how far its floor curves up the walls, and the spur's rise and fall, m.
   */
  bore?: { w: number; ht: number; cup: number; rise: number; fall: number };
  /** A hall under the snow with several ways out (halls/Cave): it answers for its own air, floor and walls. */
  cave?: Cave;
  /** Its landing: the spur's lift down its centre line from the lip, every BACK_STEP m: one straight slope to the ground at its foot. */
  back?: Float64Array;
}

/** A gallery: it swings from this far off the gorge's middle to this far, over this long. */
const GAL_OUT = 46, GAL_IN = 6, GAL_LENS = [124, 112, 100, 90];
/** Its thinnest roof, and the steepest ground and the hardest lean across it is laid on (rise per metre). */
const GAL_ROOF = 1.2, GAL_GRADE = 1.12, GAL_LEAN = 0.6, GAL_LEAN_IN = 0.95;
/** A sky hole: off the gorge's middle, half-width and height of its chute, its ramp's length, and where that is down in the gallery (m past the gallery's mouth). */
const SKY_AT = 22, SKY_W = 4.5, SKY_H = 4.6, SKY_RAMP = 52, SKY_DOWN = 34;
/** A roof kicker: where its floor starts to climb, where the lip is, the landings below it to try (length, and the most snow that fills them up), the climb's curve, and the hole's half-width and height. */
const BACK_STEP = 2;
const ROOF_FROM = 8, ROOF_LIP = 50, ROOF_BACKS = [42, 50, 58, 34], ROOF_FILL = 12, ROOF_POW = 1.1, ROOF_W = 5, ROOF_H = 4.4;
/** Slim tunnels' spurs: height, flat top past the tube, width of the flanks, rise and fall, m; and the length of a plain one. */
const SLIM_HUMP = 8.6, SLIM_MARGIN = 3, SLIM_SIDE = 10, SLIM_RISE = 20, EYE_LENS = [66];
/** Half a tube's width and its height over the floor, m. */
export const TUBE_W = 6.5, TUBE_H = 6.8;
/** Smooth-minimum radius: how softly a tube's air blends into the snow at the mouths, m. */
export const BLEND = 2.2;
/** How round a tube's rim is where it opens at a mouth, m. */
const MOUTH_ROUND = 2.4;
/** A track's tunnel stands this much wider open on either side where it lets riders in, over this many metres. */
export const FLARE = 4;
const FLARE_LEN = 26;
/** Radius over which a tube's floor curves up into its walls, m. */
const PIPE = 3.2;
/**
 * A spur runs like a bobsleigh track through the mountain: it winds (curves that ease in and out,
 * as a track's clothoids do, never a kink), each curve banked so the outside wall stands up the
 * higher the tighter it turns (tan of the bank = v^2 / (g R) for a rider at BANK_V m/s, at most
 * BANK_MAX), and its floor is a powder U: flat for CUP_FLAT of the half-width, then curving up the
 * walls by CUP_H, so a rider carves up and down them. The weave eases in over WEAVE_IN from each
 * mouth (the mouths stay straight and level).
 */
const BANK_V = 18, BANK_MAX = 0.55, BANK_EASE = 16, CUP_FLAT = 0.3, CUP_H = 2.4, WEAVE_IN = 24;
/**
 * Where two routes cross, the lifted one climbs and the other dives, so a whole tube and over two
 * metres of ice lie between them (in a spur the lifted one climbs all of it).
 */
const LIFT = TUBE_H + 2, UP = 3.6, DIVE = LIFT - UP;
/** A dug system: how far its floors run under the bare ground, and the ramps down at the entrance and up to the exit. */
const DIG = 14;
/**
 * The dug systems are laid only with dug on. Their mesh now fits the game's own tiles (closed, no
 * folds), but ridden they still need work (a straight line leaves the weaving routes), so they are
 * off in the game; tests switch them on (set before the first query, as layouts are cached).
 */
export const TUNNEL_OPTS = { dug: false };
export const DIG_IN = 45, DIG_OUT = 60;
/**
 * A dug system's exit kicker: its lip this far before the exit, this high over the floor, with
 * this long a curved run-up (in the open cut, under the sky: the rider flies out of the mountain).
 */
export const EXIT_AT = 16;
const EXIT_H = 1.4, EXIT_RUN = 8;
/** How much further down a hall's floor sinks (so its high vault keeps a roof). */
const HALL_DIVE = 2;
/** Routes this far apart (centre to centre) or more run on the slope's own snow; closer, the lifted one climbs. */
const SEP_FREE = 2 * TUBE_W + 20;
/** An ice hall: half-width, height, half-length. */
const HALL_W = 10, HALL_H = 11, HALL_HALF = 30;
/** A hall's kicker: lip height, run-up, the step down after it, its landing's length and how long the floor takes to come back. */
const KICK_H = 1.5, KICK_RUN = 9, KICK_DROP = 2, KICK_LAND = 16, KICK_BACK = 30;
/** The spur: rise and fall down the line, and how far it reaches past the outermost tube. */
const RISE = 30, FALL = 30, HUMP_MARGIN = 8, HUMP_SIDE = 16;
/** A spur's smoothed floor: eased in over CHORD_IN m from each mouth, at most CHORD_DIG m under the old snow. */
const CHORD_IN = 12, CHORD_DIG = 6;
/** The floor profile's sample step and smoothing half-width, m. */
const PROF_STEP = 2, PROF_SMOOTH = 10, PROF_PAD = 12;
/** The steepest ground a spur is laid over, rad. */
const MAX_GRADE = 0.8;
/**
 * The kinds of system, longest first: shortest and longest length, weave amplitude, crossings
 * (dug: one every ~110 m), spur height or dug depth, routes. The long ones are dug under the slope: a face is full of hits, and a spur would lift them
 * all; under the snow they stay where they are, on the roof.
 */
const KINDS = [
  { len: 220, max: 440, amp: 18, waves: 0, hump: 0, dig: DIG, routes: 2, hall: true, long: true },
  { len: 150, max: 220, amp: 16, waves: 0, hump: 0, dig: DIG, routes: 2, hall: false, long: false },
  // Spurs, longest first: a long one starts in an even section and runs on into the next (a long
  // ice tunnel is 300-500 m; Langjökull's is 500).
  // (a spur winds like a bobsleigh track: `waves` banked curves, `amp` m off its line)
  { len: 340, max: 340, amp: 8, waves: 5, hump: 16, dig: 0, routes: 1, hall: false, long: true },
  { len: 210, max: 210, amp: 8, waves: 3, hump: 16, dig: 0, routes: 1, hall: false, long: false },
  { len: 140, max: 140, amp: 8, waves: 2, hump: 16, dig: 0, routes: 1, hall: false, long: false },
  { len: 78, max: 78, amp: 6, waves: 1, hump: 16, dig: 0, routes: 1, hall: false, long: false },
] as const;
/**
 * Tunnels.sweeping: a spur of this length swings so far off its line (the first of these there is room for), in
 * so many curves. As laid out (KINDS) it swings 8 m in a tube 13 m wide, and a rider looks straight through it. No
 * curve is tighter than 60 m: BANK_MAX holds 18 m/s there.
 */
const SWEEPS: Readonly<Record<number, { waves: number; amps: readonly number[] }>> = {
  340: { waves: 3, amps: [21, 17, 13] }, 210: { waves: 2, amps: [18, 15, 12] }, 140: { waves: 1, amps: [26, 20, 15, 11] }, 78: { waves: 1, amps: [10, 8] },
};
/** And its floor dips so far, m, about this often, m. */
const DIPS = 1.8, DIP_LONG = 62;
/** Systems a section's band may hold side by side (on free lines far enough apart). */
const PER_BAND = 3;
/**
 * A system stands this far from its section's end, and its spur inside its band. The long ones
 * start in an even section and run on into the next; an odd section only holds a system of its own
 * where the long one before it leaves room.
 */
const EDGE = 16, BAND_HALF = 100;
/** The lines across the face a filled-in tunnel is tried on lie this far apart, m. */
const MORE_STEP = 7, SLIM_STEP = 4;
/** And the lengths of a slim one, m. */
const MORE_LENS = [90, 66, 50];
/** One's mouth lies at least this far below a drop or a kicker above it, m. */
const DROP_CLEAR = 25;
const TUNNEL_ZONE = (z: string | null): boolean => z !== null && z !== 'japan' && z !== 'pillows' && z !== 'railyard' && z !== 'course';
const CLEAR = 4;
/** The deepest floor in a hall's open cuts (what lies under its whole roof is meshed for itself, halls/HallMesh), m. */
const CAVE_CUT_DEEP = 22;
/** Riders this fast, m/s, should be no more than MOUTH_OVER metres off the snow at a slim tunnel's mouth. */
const MOUTH_SPEEDS: readonly number[] = [24, 29], MOUTH_OVER = 1;
/** Rider speeds a roof kicker's flight is tried at (its climb brakes the fastest to about 26 m/s), and the hardest it may land, m/s into the slope. */
const ROOF_SPEEDS: readonly number[] = [18, 21, 24, 27], ROOF_HIT: readonly number[] = [6, 6.4, 7.5, 8.6];
/** Where across the face a roof kicker may stand (m off its middle). */
const ROOF_AT: readonly number[] = Array.from({ length: 23 }, (_, i) => -77 + 7 * i);
/** The longest flight off a small hit with its landing, and how far to keep from the middle of a waiting helicopter (8.5 m of hull, tail and rotor, and room to pass), m. */
const FLIGHT = 155, HELI = 12;
/** Hits that are whole areas of the face (tree stands, lines, couloir floors), not shaped snow: a spur may stand in them. */
const AREA_KINDS = new Set<string>(['glade', 'couloir', 'flow', 'sweet', 'flat']);
/**
 * Shaped snow and level things a spur's flank must not lift (built jumps, pipes, ponds, huts, roads).
 * Everything else is landform (cliffs, spines, pillows, rolls, lips, rails on them): it rides up the
 * flank with the snow, and only the tubes themselves must miss it.
 */
const SHAPED_KINDS = new Set<string>(['tabletop', 'hip', 'stepDown', 'stepUp', 'quarter', 'halfpipe', 'berm', 'jumps', 'pond', 'hut', 'obstacle', 'catTrack']);
/**
 * Over a dug system: landforms a mouth may cut through (its walls are then that landform's own
 * snow); everything else must stand clear of the mouths. Hits that sink below the bare ground
 * (the runouts under drops, crevasse slots, levelled ponds) must stand clear of the tubes all
 * along, or they would open the roof. (Pipes, couloirs and roads are built up from the bare ground.)
 */
const CUTTABLE_KINDS = new Set<string>(['spine', 'pillows', 'windLip', 'roller', 'whoops', 'bank', 'sideHit']);
const SINKING_KINDS = new Set<string>(['cliff', 'rockBand', 'crevasse', 'pond']);
const SHIFTS = [0, 10, -10, 20, -20, 30, -30, 40, -40];
const DUG_OFFSETS = [-60, -50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50, 60];

/** Ground heights: the ridden snow surface. */
export type HeightFn = (s: number, l: number) => number;

/** A spur that sweeps wide, as it was laid out. */
function asLaid(t: Tunnel): Tunnel {
  if (!t.sweep) return t;
  const kind = KINDS.find((q) => q.dig === 0 && q.len === t.sb - t.sa)!, w = { ...t, amp: kind.amp, waves: kind.waves, prof: null };
  delete w.sweep;
  return w;
}
const NONE: readonly Tunnel[] = [];

function smooth01(x: number): number { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); }
/** 0..1 with no kink in its curve either (a gallery's sweep). */
function sweep01(x: number): number { const t = Math.min(1, Math.max(0, x)); return t * t * t * (t * (6 * t - 15) + 10); }
/** 0..1 at an even slope but for its rounded ends (a sky hole's ramp). */
function ramp01(x: number): number {
  const t = Math.min(1, Math.max(0, x)), a = 0.2;
  return t < a ? (t * t) / (2 * a * (1 - a)) : t > 1 - a ? 1 - ((1 - t) * (1 - t)) / (2 * a * (1 - a)) : (t - a / 2) / (1 - a);
}

/** A path's place u metres in. */
function pathAt(p: Float64Array, u: number): number {
  const i = Math.max(0, Math.min(p.length - 2, Math.floor(u))), f = Math.max(0, Math.min(1, u - i));
  return p[i]! + (p[i + 1]! - p[i]!) * f;
}

/** Smooth maximum: max(a, b), rounded over k. */
export function smax(a: number, b: number, k: number): number { return -smin(-a, -b, k); }

/** Polynomial smooth minimum (Inigo Quilez): min(a, b), rounded over k. */
export function smin(a: number, b: number, k: number): number {
  if (k <= 1e-6) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Where a route is at one point down the line (filled by Tunnels.at; reused, never kept). */
export interface RouteAt {
  /** Centre line, m lateral. */
  c: number;
  /** cos of the route's heading off the line (lateral distances are scaled by it to be square to the tube). */
  cosA: number;
  /** Floor over the slope's own snow (lift, kicker, step), m. */
  rise: number;
  /** Half-width and height of the tube here (wider and taller in a hall). */
  w: number;
  ht: number;
  /** 0..1: how much of a hall this is. */
  hall: number;
  /** A spur's bank across: the floor's rise per metre toward -l (outside of a curve to +l), and how much of its powder U it has (0..1). */
  bank: number;
  cup: number;
}

export class Tunnels {
  private readonly cache = new Map<number, readonly Tunnel[]>();
  private readonly zones = new Map<number, Tunnel[]>();
  private readonly spurs = new Map<number, Tunnel[]>();
  private readonly near: Tunnel[] = [];
  private readonly probe: Tunnel[] = [];
  private readonly ra: RouteAt = { c: 0, cosA: 1, rise: 0, w: TUBE_W, ht: TUBE_H, hall: 0, bank: 0, cup: 0 };
  /**
   * The last bare-ground heights asked for, one per route (the mesher and the floor search ask the
   * same column, and so the same route centres, many times over).
   */
  private readonly bareS = [NaN, NaN];
  private readonly bareL = [NaN, NaN];
  private readonly bareY = [0, 0];

  private readonly openS = [NaN, NaN, NaN, NaN];
  private readonly openL = [NaN, NaN, NaN, NaN];
  private readonly openY = [0, 0, 0, 0];

  private roads: PassRoads | null = null;

  constructor(private readonly fp: FeaturePlacer, private readonly seed: number) {}

  /** The halls (halls/Cave). No section holds them: whatever is laid out on the snow does not know of them, and stays where it is. */
  private caves: readonly Tunnel[] = [];
  open(caves: readonly Cave[]): void {
    this.caves = caves.map((c, i) => ({
      id: 2 ** 46 + i, sa: c.sa, sb: c.sa + c.len, l: c.l + (c.left + c.right) / 2, amp: 0, waves: 0, hump: 0, dig: 0, prof: null, cave: c,
      routes: c.lanes.map((a, q) => ({ side: q === 0 ? -1 : 1, lifted: false, kick: NaN, from: a.from, to: a.to })),
    }));
  }
  /** The halls on this mountain. */
  get halls(): readonly Cave[] { return this.caves.map((t) => t.cave!); }
  /** The floor of the way everybody comes into hall t by, at s, m. */
  hallFloor(t: Tunnel, s: number): number { return this.fp.runY(s) + read(t.cave!.ways[0]!.lane.f, s - t.sa); }
  /** The snow on a tunnel's floor at (s, l): blown in and soft, or as a hall has it. */
  caveSnow(s: number, l: number): GroundSample['surface'] { const t = this.caveAt(s, l); return t ? caveSnow(t.cave!, s) : 'powder'; }
  /** The hall whose air reaches (s, l), if any. */
  caveAt(s: number, l: number, pad = 0): Tunnel | null {
    for (let i = 0; i < this.caves.length; i++) { const t = this.caves[i]!; if (s > t.sa - pad && s < t.sb + pad && Math.abs(l - t.l) < this.halfWidth(t) + pad) return t; }
    return null;
  }

  private key(k: number, b: number): number { return k * 64 + (b + 32); }

  /** How far the system's tubes reach to either side of its line, m. */
  halfWidth(t: Tunnel): number { return t.cave ? (t.cave.right - t.cave.left) / 2 : t.bore ? t.amp + t.bore.w + FLARE : t.amp + (t.routes.some((r) => !Number.isNaN(r.kick)) ? HALL_W : TUBE_W); }

  /** How far the field can differ from the plain heightfield to either side of the line (and past the mouths), m. */
  reachOf(t: Tunnel): number { return this.halfWidth(t) + 2 * PIPE + BLEND + 1; }

  /** Half-width of the spur's flat top, and of the spur to the foot of its flanks. */
  // (a spur's weave stays inside the margin it would leave beside a straight tube, all but 3 m of it)
  private humpHalf(t: Tunnel): number { return t.bore ? t.bore.w + HUMP_MARGIN : t.slim ? TUBE_W + SLIM_MARGIN : t.hump > 0 ? TUBE_W + Math.max(HUMP_MARGIN, t.amp + 3) : this.halfWidth(t) + HUMP_MARGIN; }
  private spurHalf(t: Tunnel): number { return this.humpHalf(t) + (t.bore ? t.amp : 0) + (t.slim ? SLIM_SIDE : HUMP_SIDE); }
  /** How far a system changes anything to either side of its line (its spur, or its tubes' reach). */
  sideOf(t: Tunnel): number { return t.hump > 0 ? this.spurHalf(t) : this.reachOf(t); }

  /** The tunnel system of section k on face b, if the ground there carries one. */
  /**
   * Lays out at most one not yet laid section-band ahead of (s, l) per call: called every frame, the
   * placement (fit, smooth: tens of ms for a section) is done before anything asks for it, a little
   * each frame, never all at once when the rider reaches it.
   */
  warmAhead(s: number, l: number): void {
    const L = this.fp.sectionLength, k0 = Math.floor(s / L), b0 = this.fp.bandOf(l);
    for (let k = k0 - 1; k <= k0 + 3; k++) {
      for (let b = b0 - 1; b <= b0 + 1; b++) {
        // (sent over with their section by the mountain thread, where there is one: only what is needed now is laid out here)
        if (this.sent && k > k0 + 1) continue;
        if (!this.cache.has(this.key(k, b))) { this.tunnels(k, b); return; }
      }
    }
  }

  /** Section (k, b)'s tunnels as laid out on the mountain thread (the same seed, so the same list). */
  adopt(k: number, b: number, list: Tunnel[]): void {
    this.sent = true;
    const key = this.key(k, b);
    if (this.cache.has(key)) return;
    this.keep(this.cache, key, list);
    if (!this.zones.has(key)) this.keep(this.zones, key, list.some((t) => t.more || t.sweep) ? list.filter((t) => !t.more).map(asLaid) : list);
  }
  private sent = false;

  /** Are section (k, b)'s tunnels laid out already? */
  ready(k: number, b: number): boolean { return this.cache.has(this.key(k, b)); }

  private keep<T>(to: Map<number, T>, key: number, list: T): void {
    if (to.size > SECTIONS_KEPT) to.delete(to.keys().next().value!);
    to.set(key, list);
  }

  /**
   * Where every section shall have a tunnel if its ground leaves room for one, whatever its zone (the sides of the
   * mountain the campaign's tracks take a third of): is this section one of them, and does a tunnel lie on open ground?
   */
  fill: {
    here(k: number, b: number): boolean;
    open(t: Tunnel): boolean;
    /** Does this section get one more wherever there is room, whether it has a tunnel already or not (a glacier)? */
    again?(k: number, b: number): boolean;
  } | null = null;
  /** Over 0 while a section's hits are being laid out: they go round the zones' tunnels, and the filled-in ones after all of them. */
  designing = 0;

  tunnels(k: number, b: number): readonly Tunnel[] {
    const key = this.key(k, b);
    let list = this.cache.get(key);
    if (list) return this.designing > 0 && list.length > 0 && list[list.length - 1]!.more ? this.zoned(k, b) : list;
    list = this.zoned(k, b);
    const fill = k > 0 && this.fill?.here(k, b) ? this.fill : null, again = fill?.again?.(k, b) ?? false;
    if (fill && (list.length === 0 || again)) {
      if (this.designing > 0) return list;
      const t = list.length === 0 ? this.fitMore(k, b, fill.open, 0) : null;
      if (t) list = [t];
      // (and after it, round all that is there, one more)
      const u = again ? this.fitMore(k, b, fill.open, 2, list) : null;
      if (u) list = [...list, u];
    }
    if (this.sweeping && this.designing === 0 && list.length > 0) { const all = list; list = all.map((t) => this.swept(k, b, t, all)); }
    this.keep(this.cache, key, list);
    return list;
  }

  /** Do the spurs wind in wide sweeps (?winds=1)? Set before anything is laid out. */
  sweeping = false;

  /** A spur in as wide a sweep as the hits, roads and tunnels beside it leave room for. (A copy: hits are laid out round it as it was.) */
  private swept(k: number, b: number, t: Tunnel, all: readonly Tunnel[]): Tunnel {
    const to = SWEEPS[t.sb - t.sa];
    if (!to || t.slim || t.gorge || t.bore || t.dig > 0 || t.hump <= 0) return t;
    const hits = t.more ? this.fp.lined(k, b) : [...this.fp.laidOut(k, b), ...this.fp.laidOut(k + 1, b)], others = [...(k > 0 ? this.zoned(k - 1, b) : NONE), ...all, ...this.zoned(k + 1, b)];
    const first = hash2(this.seed ^ 0x5e3d, this.key(k, b)) & 1 ? 1 : -1, was = this.spurHalf(t);
    for (const amp of to.amps) {
      const w: Tunnel = { ...t, amp, waves: to.waves, prof: null }, wide = this.spurHalf(w);
      if (Math.abs(t.l - this.fp.bandCenter(b)) + wide > BAND_HALF) continue;
      if (hits.some((f) => {
        if (AREA_KINDS.has(f.kind) || f.s - 6 > t.sb + CLEAR || f.s + Math.max(2, f.length) + 6 < t.sa - CLEAR) return false;
        const off = Math.abs(f.lateral - t.l) - f.width / 2;
        return SHAPED_KINDS.has(f.kind) && off < wide + CLEAR && off >= was;
      })) continue;
      if (others.some((q) => q.id !== t.id && q.sa < t.sb + 12 && q.sb > t.sa - 12 && Math.abs(q.l - t.l) < this.sideOf(q) + wide + 4)) continue;
      if (!this.roadClear(t.sa, t.sb, t.l, wide)) continue;
      for (const turn of [first, -first] as (1 | -1)[]) {
        w.sweep = { turn, dips: DIPS };
        if (!this.sinksBy(w, hits) && this.smoothAlong(w)) return w;
      }
    }
    return t;
  }

  /** Does a sweep's own line come so near a hit that sinks below the bare ground that its roof would open there? */
  private sinksBy(t: Tunnel, hits: readonly Feature[]): boolean {
    for (const f of hits) {
      if (!SINKING_KINDS.has(f.kind)) continue;
      const to = Math.min(t.sb, f.s + Math.max(2, f.length) + 6 + CLEAR);
      for (let s = Math.max(t.sa, f.s - 6 - CLEAR); s <= to; s += 4) if (Math.abs(f.lateral - this.lineOf(t, s)) - f.width / 2 < TUBE_W + 3 + CLEAR) return true;
    }
    return false;
  }

  /** Is the ground along a sweep's own line fit for a tube: no hard lean across it, no step in it? */
  private smoothAlong(t: Tunnel): boolean {
    let was = NaN;
    for (let u = 0; u <= t.sb - t.sa; u += 6) {
      const s = t.sa + u, c = this.lineOf(t, s), y = this.laidAt(s, c);
      if (Math.abs(this.laidAt(s, c + TUBE_W) - this.laidAt(s, c - TUBE_W)) > 2 * TUBE_W * 0.45) return false;
      if (!Number.isNaN(was) && (was - y) / (6 * Math.cos(this.fp.pitchAt(s))) > Math.tan(MAX_GRADE)) return false;
      was = y;
    }
    return true;
  }

  /** Where a spur's floor is measured at s: down its line, or along the curves of one that sweeps wide of it. */
  private lineOf(t: Tunnel, s: number): number { return t.sweep ? t.l + this.weave(t, Math.max(0, Math.min(t.sb - t.sa, s - t.sa))) : t.l; }

  /** The tunnels section (k, b) has from its zone: what its hits are laid out round. */
  zoned(k: number, b: number): readonly Tunnel[] {
    const key = this.key(k, b), got = this.zones.get(key);
    if (got) return got;
    // (galleries and slim tunnels after all the spurs, on ground those left: no spur moves for them)
    const list = [...this.laid(k, b)];
    if (this.fp.freeZone(k, b) === 'gorge') { const g = this.fitGallery(k, b); if (g) list.push(g); } else list.push(...this.fitSlim(k, b));
    this.keep(this.zones, key, list);
    return list;
  }

  /** The spurs and dug systems of section k on face b. */
  private laid(k: number, b: number): readonly Tunnel[] {
    const key = this.key(k, b);
    let list = this.spurs.get(key);
    if (list) return list;
    list = [];
    if (TUNNEL_ZONE(this.fp.freeZone(k, b))) {
      const L = this.fp.sectionLength, s0 = k * L, bc = this.fp.bandCenter(b);
      const even = (k & 1) === 0, both = even && TUNNEL_ZONE(this.fp.freeZone(k + 1, b));
      const before = even ? [] : this.laid(k - 1, b);
      const hits = both ? [...this.fp.laidOut(k, b), ...this.fp.laidOut(k + 1, b)] : this.fp.laidOut(k, b);
      const pick = hash2(this.seed ^ 0x7a11, key) & 3;
      // (another system already there across line l: this one keeps clear of it, side by side or after it)
      const clear = (l: number, side: number): number => {
        let from = s0 + 20;
        // (an odd section starts after a long system that ran into it from the one before, on its line)
        for (const p of before) if (Math.abs(p.l - l) < this.sideOf(p) + side + 10) from = Math.max(from, p.sb + 30);
        // (or after one already in this section, on its line: tunnels follow each other down the face)
        for (const p of list!) if (Math.abs(p.l - l) < this.sideOf(p) + side + 10) from = Math.max(from, p.sb + 30);
        return from;
      };
      for (let n = 0; n < PER_BAND; n++) {
        let found: Tunnel | null = null;
        search: for (const kind of KINDS) {
          if (kind.long && !both) continue;
          if (kind.dig > 0 && !TUNNEL_OPTS.dug) continue;
          const to = s0 + (kind.long ? 2 * L : L) - kind.len - EDGE;
          // (how far it reaches to either side of its line: a probe of its kind, as fit lays it)
          const side = this.sideOf({ id: 0, sa: 0, sb: 0, l: 0, amp: kind.amp, waves: kind.waves, hump: kind.hump, dig: kind.dig, routes: kind.routes === 2 ? [{ side: -1, lifted: false, kick: NaN }, { side: 1, lifted: true, kick: NaN }] : [{ side: -1, lifted: false, kick: NaN }], prof: null });
          if (kind.dig > 0) {
            // (dug: anywhere across the face, the free lines' hits stand on its roof)
            for (let q = 0; q < DUG_OFFSETS.length; q++) {
              const line = (q + pick * 3) % DUG_OFFSETS.length, l = bc + DUG_OFFSETS[line]!;
              const from = clear(l, side);
              const tn = from < to ? this.fit(k, b, n, line, kind, from, to, l, hits) : null;
              if (tn) { found = tn; break search; }
            }
            continue;
          }
          for (const line of [pick, (pick + 1) & 3, (pick + 2) & 3, (pick + 3) & 3]) {
            for (const shift of SHIFTS) {
              const l = bc + FREE_LINES[line]! + shift, from = clear(l, side);
              const tn = from <= to ? this.fit(k, b, n, line, kind, from, to, l, hits) : null;
              if (tn) { found = tn; break search; }
            }
          }
        }
        if (!found) break;
        list.push(found);
      }
    }
    if (this.spurs.size > SECTIONS_KEPT) this.spurs.delete(this.spurs.keys().next().value!);
    this.spurs.set(key, list);
    return list;
  }

  /**
   * One more tunnel, anywhere across the face where hits, roads and the tunnels already there leave room for it:
   * the longest spur that fits, else a slim one (at the top, where the hits lie close, only that has room).
   * `n` tells its number from any other's of the section; `laid` are the section's own.
   */
  private fitMore(k: number, b: number, open: (t: Tunnel) => boolean, n0: number, laid: readonly Tunnel[] = []): Tunnel | null {
    const L = this.fp.sectionLength, s0 = k * L, bc = this.fp.bandCenter(b);
    // (all that is laid there, lines and all; one of the section above may reach in, and so may the flight off its last drop)
    const hits = [...this.fp.lined(k - 1, b).filter((f) => f.s + f.length > s0 - DROP_CLEAR), ...this.fp.lined(k, b)];
    const drops = hits.filter((f) => f.kind === 'cliff' || f.kind === 'rockBand' || f.kind === 'crevasse' || f.runIn !== undefined);
    const landed = (t: Tunnel): boolean => drops.some((f) => f.s < t.sa && f.s + f.length + DROP_CLEAR > t.sa && Math.abs(f.lateral - t.l) < f.width / 2 + this.sideOf(t));
    // (a second one keeps out of the gullies too: its hump would stand against their walls)
    const gullied = (t: Tunnel): boolean => n0 > 0 && hits.some((f) => f.kind === 'couloir' && f.s < t.sb + 6 && f.s + f.length > t.sa - 6 && Math.abs(f.lateral - t.l) < f.width / 2 + this.sideOf(t));
    const others = laid.length ? [...this.zoned(k - 1, b), ...laid] : this.zoned(k - 1, b);
    for (const kind of KINDS) {
      if (kind.dig > 0 || kind.long) continue;
      const to = s0 + L - EDGE - kind.len, room = BAND_HALF - (TUBE_W + Math.max(HUMP_MARGIN, kind.amp + 3) + HUMP_SIDE), n = Math.floor(room / MORE_STEP);
      const first = hash2(this.seed ^ 0x51d7, this.key(k, b)) % (2 * n + 1);
      for (let i = 0; i <= 2 * n; i++) {
        const l = bc + (((first + i * 4) % (2 * n + 1)) - n) * MORE_STEP;
        for (let from = s0 + 20; from <= to; ) {
          const t = this.fit(k, b, n0, 7, kind, from, to, l, hits);
          if (!t) break;
          const side = this.sideOf(t);
          if (open(t) && !gullied(t) && !others.some((q) => q.sa < t.sb + 30 && q.sb + 30 > t.sa && Math.abs(q.l - l) < this.sideOf(q) + side + 10) && !landed(t) && !this.flownOver(t, hits)) { t.more = true; return t; }
          from = t.sa + 12;
        }
      }
    }
    const end = s0 + L - EDGE, n = Math.floor((BAND_HALF - TUBE_W - SLIM_MARGIN - SLIM_SIDE) / SLIM_STEP), first = hash2(this.seed ^ 0x2b91, this.key(k, b)) % (2 * n + 1);
    for (const len of MORE_LENS) for (let i = 0; i <= 2 * n; i++) for (let a = s0 + 20; a + len <= end; a += 4) {
      const t = this.slimAt(k, b, 0, a, bc + (((first + i * 9) % (2 * n + 1)) - n) * SLIM_STEP, false, len, end, hits, others);
      if (t && open(t) && !gullied(t) && !landed(t) && !this.flownOver(t, hits)) { t.id = 2 ** 45 + (this.key(k, b) * 8 + 7) * 4 + 1 + n0; t.more = true; return t; }
    }
    return null;
  }

  /** Near a heli drop or the summit (they stand on clean peaks)? */
  private atPeak(a: number, e: number, l: number): boolean {
    for (const p of this.fp.peaks) if (p.s > a - 140 && p.s < e + 140 && Math.abs(p.l - l) < 160) return true;
    return false;
  }

  /** The gallery through a wall of section k's gorge (the first place it fits), with its sky hole where the rim has room for one. */
  private fitGallery(k: number, b: number): Tunnel | null {
    const hits = this.fp.laidOut(k, b), g = hits.find((f) => f.kind === 'couloir' && f.deck > 0);
    if (!g || k < 1) return null;
    const spurs = [...((k & 1) === 0 ? this.laid(k - 1, b) : this.zoned(k - 1, b)), ...this.laid(k, b)];
    const mid = (GAL_OUT + GAL_IN) / 2, amp = (GAL_OUT - GAL_IN) / 2, first = hash2(this.seed ^ 0x6a11, this.key(k, b)) & 1 ? 1 : -1;
    for (const sd of [first, -first]) for (const len of GAL_LENS) for (let a = g.s + 22; a + len <= g.s + g.length - 28; a += 6) {
      const sky0 = SKY_RAMP - SKY_DOWN;
      const main: Route = { side: sd, lifted: false, kick: NaN, from: sky0, to: sky0 + len };
      const t: Tunnel = { id: 2 ** 45 + (this.key(k, b) * 8 + 5) * 4, sa: a - sky0, sb: a + len, l: g.lateral + sd * mid, amp, waves: 0, hump: 0, dig: 0, routes: [main], prof: null, gorge: g };
      if (this.atPeak(t.sa, t.sb, t.l) || !this.roadClear(t.sa, t.sb, t.l, this.reachOf(t))) continue;
      if (!this.galleryFits(t, g, hits, spurs)) continue;
      const top = this.fp.heightAt(g, t.sa - g.s, g.lateral + sd * SKY_AT);
      const sky: Route = { side: sd, lifted: true, kick: NaN, from: 0, to: SKY_RAMP + 36, sky: { l: g.lateral + sd * SKY_AT, top, down: SKY_RAMP } };
      t.routes.push(sky);
      if (top < SKY_H + 2 || !this.skyFits(t, sky, g, hits)) t.routes.pop();
      return t;
    }
    return null;
  }

  private galleryFits(t: Tunnel, g: Feature, hits: readonly Feature[], spurs: readonly Tunnel[]): boolean {
    const fp = this.fp, r = t.routes[0]!, from = r.from!, to = r.to!;
    let y0 = NaN;
    for (let u = from - 16; u <= to + 24; u += 4) {
      const s = t.sa + u, p = this.at(t, r, Math.min(t.sb, Math.max(t.sa + from, s))), c = p.c, off = Math.abs(c - g.lateral);
      const y = this.laidAt(s, c);
      if (!Number.isNaN(y0) && ((y0 - y) / (4 * Math.cos(fp.pitchAt(s))) > GAL_GRADE || y > y0 - 0.4)) return false;
      y0 = y;
      const inside = u > from + 14 && u < to - 14;
      if (Math.abs(this.laidAt(s, c + TUBE_W) - this.laidAt(s, c - TUBE_W)) > 2 * TUBE_W * (inside ? GAL_LEAN_IN : GAL_LEAN)) return false;
      // A whole roof under the rim, side to side.
      const roofed = off > g.width / 2 + 5 + TUBE_W && off < g.width / 2 + g.deck - 16;
      if (roofed && u > from && u < to && fp.heightAt(g, s - g.s, c) < TUBE_H + GAL_ROOF) return false;
      // (a spur may stand on the same face: its flank off the gallery's open ends, its tube off all of it)
      for (const q of spurs) {
        if (s > q.sa - 12 && s < q.sb + 12 && Math.abs(c - q.l) < (roofed ? this.halfWidth(q) + TUBE_W + 5 : this.spurHalf(q) + TUBE_W + 1)) return false;
      }
      for (const f of hits) {
        if (f === g || f.kind === 'glade') continue;
        // (a log across the gorge from rim to rim lies high over its floor)
        if (f.look === undefined && f.line !== undefined && f.width > g.width && g.height > 9) continue;
        if (s < f.s - 5 || s > f.s + Math.max(2, f.length) + 5 || Math.abs(f.lateral - c) > f.width / 2 + TUBE_W + 3) continue;
        // (on the whole roof a hit that only builds snow up, or a rail, stands as before)
        if (!roofed || SINKING_KINDS.has(f.kind) || SHAPED_KINDS.has(f.kind)) return false;
      }
    }
    return true;
  }

  private skyFits(t: Tunnel, r: Route, g: Feature, hits: readonly Feature[]): boolean {
    for (let u = -14; u <= r.sky!.down; u += 4) {
      const s = t.sa + u, p = this.at(t, r, Math.max(t.sa, s)), c = p.c, lift = this.fp.heightAt(g, s - g.s, c);
      // (no gorge wall opened from inside: the rim is whole on either side of it)
      if (u > 0 && Math.abs(this.fp.heightAt(g, s - g.s, c + SKY_W + 1) - this.fp.heightAt(g, s - g.s, c - SKY_W - 1)) > 2.5) return false;
      if (lift - p.rise > SKY_H + 1.5 && u > 0) continue; // (under the rim: what stands on it stays)
      for (const f of hits) {
        if (f === g || f.kind === 'glade') continue;
        if (s > f.s - 5 && s < f.s + Math.max(2, f.length) + 5 && Math.abs(f.lateral - c) < f.width / 2 + SKY_W + 3) return false;
      }
    }
    return true;
  }

  /**
   * Slim tunnels on ground the hits and spurs of section k left free: first straight below an exit
   * there (the needle's eye: the rider flies out of one tunnel into the next), as a roof kicker where
   * its longer back fits; then one more roof kicker anywhere on the face.
   */
  private fitSlim(k: number, b: number): Tunnel[] {
    const out: Tunnel[] = [];
    if (k < 2 || !TUNNEL_ZONE(this.fp.freeZone(k, b))) return out;
    // (one of an even section may run on into the next; an odd section's keeps clear of it)
    const even = (k & 1) === 0, L = this.fp.sectionLength, s0 = k * L, bc = this.fp.bandCenter(b), end = s0 + (even ? 2 * L - 30 : L - 8);
    const hits = even ? [...this.fp.laidOut(k, b), ...this.fp.laidOut(k + 1, b)] : this.fp.laidOut(k, b);
    const others = even ? [...this.laid(k - 1, b), ...this.laid(k, b), ...this.laid(k + 1, b)] : [...this.zoned(k - 1, b), ...this.laid(k, b)];
    // The first place that fits and whose run-in keeps fast riders on the snow; where there is none, the first that fits.
    let rough: Tunnel | null = null;
    const calm = (a: number, l: number, roof: boolean): Tunnel | null => {
      if (a < s0 + 8 || a >= s0 + L) return null;
      for (const len of roof ? ROOF_BACKS : EYE_LENS) {
        const t = this.slimAt(k, b, out.length, a, l, roof, len, end, hits, others);
        if (t && !this.flownOver(t, hits)) return t;
        rough ??= t;
      }
      return null;
    };
    const lay = (t: Tunnel | null): void => {
      if ((t ??= rough)) { out.push(t); others.push(t); }
      rough = null;
    };
    for (const q of others.slice()) {
      let t: Tunnel | null = null;
      for (const roof of [true, false]) for (let gap = 36; gap <= 60 && !t; gap += 6) t = calm(q.sb + gap, q.l, roof);
      lay(t);
    }
    const pick = hash2(this.seed ^ 0x3c5d, this.key(k, b)) % ROOF_AT.length;
    if (!out.some((t) => t.end !== undefined)) {
      let t: Tunnel | null = null;
      for (let i = 0; i < ROOF_AT.length && !t; i++) for (let a = s0 + 14; a < s0 + L && !t; a += 4) t = calm(a, bc + ROOF_AT[(pick + i * 5) % ROOF_AT.length]!, true);
      lay(t);
    }
    return out;
  }

  /** A slim tunnel from (a, l), or null if its ground is taken or too rough. */
  private slimAt(k: number, b: number, n: number, a: number, l: number, roof: boolean, last: number, end: number, hits: readonly Feature[], others: readonly Tunnel[]): Tunnel | null {
    const len = roof ? ROOF_LIP + last : last, e = a + len;
    if (e > end) return null;
    const side = TUBE_W + SLIM_MARGIN + SLIM_SIDE; // (spurHalf of a slim one)
    if (Math.abs(l - this.fp.bandCenter(b)) + side > BAND_HALF) return null;
    for (const q of others) if (q.sa < e + 24 && q.sb > a - 24 && Math.abs(q.l - l) < this.sideOf(q) + side + 2) return null;
    for (const f of hits) {
      if (f.s >= e + 8 || f.s + Math.max(2, f.length) + 4 <= a - 6) continue;
      const far = Math.abs(f.lateral - l) - f.width / 2;
      if (far >= side + CLEAR || f.kind === 'glade') continue;
      // (clear of the tube, its mouths and the landing; built snow clear of the whole spur)
      if (far < TUBE_W + 6 || SHAPED_KINDS.has(f.kind) || AREA_KINDS.has(f.kind)) return null;
    }
    // Steep enough that the climbing floor still falls, its back never a wall.
    for (let u = 0; roof && u < len; u += 16) {
      const fall = (this.columnAt(a + u, l) - this.columnAt(a + u + 16, l)) / (16 * Math.cos(this.fp.pitchAt(a + u)));
      if (u < ROOF_LIP && fall < 0.28) return null;
    }
    if (this.atPeak(a, e, l) || !this.smooth(a, e, l, TUBE_W, hits) || !this.roadClear(a, e, l, side)) return null;
    const route: Route = { side: -1, lifted: false, kick: NaN, from: 0, to: roof ? ROOF_LIP + 3 : len };
    const t: Tunnel = { id: 2 ** 45 + (this.key(k, b) * 8 + 6) * 4 + n, sa: a, sb: e, l, amp: 0, waves: 0, hump: SLIM_HUMP, dig: 0, routes: [route], prof: null, slim: true };
    if (roof) t.end = ROOF_LIP;
    if (roof && !(this.layBack(t) && this.roofLands(t, hits))) return null;
    return t;
  }

  /** Builds a roof kicker's landing: false where its foot lies too deep to fill up. */
  private layBack(t: Tunnel): boolean {
    const lip = t.sa + t.end!, n = Math.round((t.sb - lip) / BACK_STEP), y0 = this.columnAt(lip, t.l) + t.hump, y1 = this.columnAt(t.sb, t.l);
    t.back = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) {
      t.back[i] = Math.max(0, y0 + ((y1 - y0) * i) / n - this.columnAt(lip + i * BACK_STEP, t.l));
      if (t.back[i]! > ROOF_FILL) return false;
    }
    return true;
  }

  /** Would a fast rider leave the snow above a slim tunnel's mouth at (a, l) and come down on its spur instead of riding in? */
  private flownOver(t: Tunnel, hits: readonly Feature[]): boolean {
    return thrownOver((s) => this.openGround(s, t.l, hits), Math.cos(this.fp.pitchAt(t.sa)), t.sa, MOUTH_SPEEDS, MOUTH_OVER);
  }

  /** The ground at (s, l) with the hits on it, m (without snow or spurs). */
  private openGround(s: number, l: number, hits: readonly Feature[]): number {
    let h = this.columnAt(s, l);
    for (const f of hits) if (s > f.s && s < f.s + f.length && Math.abs(l - f.lateral) < f.width / 2 + 45) h += this.fp.laidHeight(f, s - f.s, l);
    return h;
  }

  /** Does the snow below a roof kicker's hole take its flight softly, slow or fast? */
  private roofLands(t: Tunnel, hits: readonly Feature[]): boolean {
    const lip = t.sa + t.end!, l = t.l, cp = Math.cos(this.fp.pitchAt(lip));
    const y = (s: number): number => this.openGround(s, l, hits) + this.humpOf(t, s, l);
    const a = Math.atan((this.columnAt(lip, l) - this.columnAt(lip - 6, l)) / (6 * cp) + (t.hump * ROOF_POW) / ((t.end! - ROOF_FROM) * cp));
    return ROOF_SPEEDS.every((v, i) => landingHit(y, cp, lip, y(lip), a, v) < ROOF_HIT[i]!);
  }

  private fit(k: number, b: number, n: number, line: number, kind: (typeof KINDS)[number], from: number, to: number, l: number, hits: readonly Feature[]): Tunnel | null {
    const routes: Route[] = [];
    for (let r = 0; r < kind.routes; r++) {
      routes.push({ side: r === 0 ? -1 : 1, lifted: r === 1, kick: r === 0 && kind.hall ? 0 : NaN });
    }
    // (unique over section, band, line and place in the band: rails and props are kept by it)
    const t: Tunnel = { id: 2 ** 45 + (this.key(k, b) * 8 + line) * 4 + n, sa: 0, sb: 0, l, amp: kind.amp, waves: kind.waves, hump: kind.hump, dig: kind.dig, routes, prof: null };
    // (the whole system inside the band: nothing outside it ever has to ask about it)
    if (Math.abs(l - this.fp.bandCenter(b)) + this.sideOf(t) > BAND_HALF) return null;
    if (t.dig > 0) return this.fitDug(t, kind.len, kind.max, from, to, hits);
    // A rail may ride up the spur's flank with the snow; shaped snow must not be lifted.
    // (a jib over a winding tube stands on its roof, as over a straight one)
    const jib = TUBE_W + 3, shaped = this.spurHalf(t);
    for (let a = from; a <= to; a += 6) {
      const e = a + kind.len;
      let free = true;
      // (the heli drops and the summit stand on clean peaks)
      for (const p of this.fp.peaks) if (p.s > a - 140 && p.s < e + 140 && Math.abs(p.l - l) < 160) { free = false; break; }
      if (free) for (const f of hits) {
        if (AREA_KINDS.has(f.kind)) continue;
        const isJib = !SHAPED_KINDS.has(f.kind);
        const len = isJib ? Math.max(f.length, 2) : f.length, side = isJib ? jib : shaped;
        if (!(f.s - 6 < e + CLEAR && f.s + len + 6 > a - CLEAR && Math.abs(f.lateral - l) < f.width / 2 + side + CLEAR)) continue;
        // (a landform that only builds snow up rides on the roof, the spur lifting it whole: only
        // the mouths, cut out of the spur's ends, must miss it; one that sinks must miss the tube)
        if (isJib && !SINKING_KINDS.has(f.kind) && (f.s - 6 > a + RISE || f.s + len + 6 < a - CLEAR) && (f.s - 6 > e + CLEAR || f.s + len + 6 < e - FALL)) continue;
        free = false;
        break;
      }
      // (trees may stand on the spur; the planter keeps them off the tubes and their mouths: overTube)
      if (!free) continue;
      if (!this.smooth(a, e, l, TUBE_W, hits)) continue;
      if (!this.roadClear(a, e, l, this.spurHalf(t))) continue;
      t.sa = a; t.sb = e;
      return t;
    }
    return null;
  }

  /**
   * A dug system: its mouths need open ground (or landform they may cut through), and the drops
   * and cuts must stand clear of its tubes all along. The entrance is the first open spot, the exit
   * the furthest open one in reach, so the system runs as long as the face lets it; the routes weave
   * once every ~110 m.
   */
  private fitDug(t: Tunnel, minLen: number, maxLen: number, from: number, to: number, hits: readonly Feature[]): Tunnel | null {
    const l = t.l, mouthIn = DIG_IN * 0.6, mouthOut = DIG_OUT * 0.6;
    for (let a = from; a <= to - minLen; a += 6) {
      if (!this.mouthClear(a - 8, a + mouthIn + 8, l, hits)) continue;
      if (!this.roadClear(a, a + minLen, l, this.reachOf(t))) continue;
      let peak = false;
      for (const p of this.fp.peaks) if (p.s > a - 140 && p.s < a + maxLen + 140 && Math.abs(p.l - l) < 160) { peak = true; break; }
      if (peak) continue;
      for (let e = Math.min(to, a + maxLen); e >= a + minLen; e -= 6) {
        if (!this.mouthClear(e - mouthOut - 8, e + 8, l, hits)) continue;
        if (!this.roadClear(a, e, l, this.reachOf(t))) continue;
        t.sa = a; t.sb = e; t.waves = Math.max(1, Math.round((e - a) / 110));
        let free = true;
        for (const f of hits) {
          if (!SINKING_KINDS.has(f.kind)) continue;
          // (a drop sinks from its face on: the snow built up above it only thickens the roof)
          const f0 = (f.kind === 'pond' ? f.s : f.s + f.inRun) - 10 - a, f1 = f.s + f.length + 6 - a;
          if (f1 > -8 && f0 < e - a + 8 && this.nearRoute(t, f0, f1, f.lateral, f.width / 2 + CLEAR + 4)) { free = false; break; }
        }
        if (free && this.smoothDug(t)) {
          // (the hall where the two routes swing furthest apart, so the other never comes near it:
          // the middle such place, or the first of the middle two)
          const half = (e - a) / (2 * t.waves);
          for (const r of t.routes) if (!Number.isNaN(r.kick)) r.kick = half * (2 * Math.floor((t.waves - 1) / 2) + 1) - 8;
          return t;
        }
      }
    }
    return null;
  }

  /** No hit a mouth's open cut would break (landform it may cut through aside) between s0 and s1 near line l. */
  private mouthClear(s0: number, s1: number, l: number, hits: readonly Feature[]): boolean {
    for (const f of hits) {
      if (AREA_KINDS.has(f.kind) || CUTTABLE_KINDS.has(f.kind)) continue;
      if (f.s - 6 < s1 && f.s + Math.max(f.length, 2) + 6 > s0 && Math.abs(f.lateral - l) < f.width / 2 + CLEAR + TUBE_W + 10) return false;
    }
    return true;
  }

  /** Does a route of t come within `side` of lateral fl anywhere from u0 to u1 down its length? */
  private nearRoute(t: Tunnel, u0: number, u1: number, fl: number, side: number): boolean {
    const len = t.sb - t.sa;
    for (let u = Math.min(len, Math.max(0, u0)); u <= Math.min(len, Math.max(0, u1)); u += 4) {
      for (const r of t.routes) {
        const p = this.at(t, r, t.sa + u);
        if (Math.abs(fl - p.c) < p.w + side) return true;
      }
    }
    return false;
  }

  /**
   * Bare ground a dug system's routes can run under: along each route's centre no hard lean across
   * its tube, no big bump, and never uphill (a floor laid under it would stall a rider).
   */
  private smoothDug(t: Tunnel): boolean {
    for (const r of t.routes) {
      let p2 = NaN, p1 = NaN;
      for (let s = t.sa; s <= t.sb; s += 4) {
        const c = this.at(t, r, s).c, y = this.laidAt(s, c);
        if (Math.abs(this.laidAt(s, c + TUBE_W) - this.laidAt(s, c - TUBE_W)) > TUBE_W * 2 * 0.8) return false;
        if (!Number.isNaN(p2) && Math.abs(p2 - 2 * p1 + y) > 2) return false;
        if (!Number.isNaN(p1) && y > p1 + 0.2) return false;
        p2 = p1; p1 = y;
      }
    }
    return true;
  }

  /** This mountain's pass roads, for where they lie (not their heights). */
  private get passRoads(): PassRoads { return (this.roads ??= new PassRoads(this.seed, { natural: () => 0, centerY: () => 0 }, SPAWN_S)); }

  /**
   * Could a rider who leaves the snow at (s, l) come down on a pull-out, where a helicopter may wait
   * (HeliStop)? Down the hill and up to ten degrees aside, as far as a fast flight and its landing take.
   */
  overPullout(s: number, l: number): boolean {
    const r = this.passRoads;
    for (let n = r.nearestRoad(s) - 1; n <= r.nearestRoad(s + FLIGHT) + 1; n++) {
      if (!r.built(n)) continue;
      const lot = r.lotNear(n, l), ds = lot.roadS + LOT_DEPTH / 2 - s;
      if (ds > 0 && ds < FLIGHT && Math.abs(lot.l - l) < HELI + 0.18 * ds) return true;
    }
    return false;
  }

  /**
   * Is the stretch a..e at lateral l (give or take `side`) clear of the pass roads (their shelf, bank,
   * fill and pull-outs)? A road crossing a spur's mouth left a flat shelf and then a cut dropping into it.
   */
  private roadClear(a: number, e: number, l: number, side: number): boolean {
    const r = this.passRoads;
    for (let n = r.nearestRoad(a) - 1; n <= r.nearestRoad(e) + 1; n++) {
      if (!r.built(n)) continue;
      for (let x = l - side; x <= l + side + 0.01; x += Math.max(1, side / 4)) {
        const rs = r.roadS(n, x);
        if (rs + ROAD_HALF + FILL + LOT_DEPTH + 10 > a - 12 && rs - ROAD_HALF - BANK - 10 < e + 12) return false;
      }
    }
    return true;
  }

  /** How much the hits lift or sink the snow at (s, l): FeaturePlacer.decorateSteps' shaping, seed-only. */
  private shapedBy(hits: readonly Feature[], s: number, l: number): number {
    let add = 0;
    for (const f of hits) {
      if (f.kind === 'box' || f.kind === 'rail' || f.kind === 'glade') continue;
      const u = s - f.s;
      if (u > 0 && u < f.length && Math.abs(l - f.lateral) < f.width / 2 + 40) add += this.fp.laidHeight(f, u, l);
    }
    return add;
  }

  /** Ground a system can run through: no hard lean across it, no big step or bump along it (seed-made ground). */
  private smooth(a: number, b: number, l: number, half: number, hits: readonly Feature[]): boolean {
    const g = this.fp;
    let p2 = NaN, p1 = NaN;
    // The bare ground first (cheap: most spots fail here).
    for (let s = a - 6; s <= b + 6; s += 4) {
      const c = this.offsetAt(s, l), lo = this.offsetAt(s, l - half), hi = this.offsetAt(s, l + half);
      if (Math.abs(hi - lo) > half * 2 * 0.45) return false;
      if (Math.abs(c - (lo + hi) / 2) > 2 + half * 0.05) return false;
      if (!Number.isNaN(p2) && Math.abs(p2 - 2 * p1 + c) > 3) return false;
      p2 = p1; p1 = c;
    }
    // Then the snow the hits beside it shape: no cliff in it or at its mouths (its floor is that
    // snow, smoothed, and rides no steeper than MAX_GRADE), nor a gully or crest across it (the
    // floor is laid flat across, under a whole roof).
    const near = this.nearHits;
    near.length = 0;
    for (const f of hits) {
      if (f.kind === 'box' || f.kind === 'rail' || f.kind === 'glade') continue;
      if (f.s < b + 6 && f.s + f.length > a - 6 && Math.abs(f.lateral - l) < f.width / 2 + half + 40) near.push(f);
    }
    let q1 = NaN;
    for (let s = a - 6; s <= b + 6; s += 4) {
      const c = this.offsetAt(s, l), q = c + this.shapedBy(near, s, l);
      if (near.length > 0) {
        const qlo = this.offsetAt(s, l - half) + this.shapedBy(near, s, l - half), qhi = this.offsetAt(s, l + half) + this.shapedBy(near, s, l + half);
        if (Math.abs(qhi - qlo) > half * 2 * 0.45 || Math.abs(q - (qlo + qhi) / 2) > 2 + half * 0.05) return false;
      }
      if (!Number.isNaN(q1) && g.runY(s - 4) + q1 - g.runY(s) - q > 4 * Math.cos(g.pitchAt(s)) * Math.tan(MAX_GRADE)) return false;
      q1 = q;
    }
    return true;
  }
  private readonly nearHits: Feature[] = [];

  /** The mountain's own relief at exactly (s, l), kept: the searches try one line down a face every few metres and ask about the same spots each time. */
  private offsetAt(s: number, l: number): number {
    let line = this.offsets.get(l);
    if (!line) {
      if (this.offsets.size > 400) this.offsets.clear();
      this.offsets.set(l, (line = new Map()));
    }
    let y = line.get(s);
    if (y === undefined) line.set(s, (y = this.fp.laidOffset(s, l)));
    return y;
  }
  private readonly offsets = new Map<number, Map<number, number>>();

  /** The system whose spur reaches (s, l), if any: the one with the nearest tube, where a spur's flank and a gallery's reach share ground. */
  private systemAt(s: number, l: number, pad: number): Tunnel | null {
    const L = this.fp.sectionLength, k = Math.floor(s / L), b = this.fp.bandOf(l);
    let best: Tunnel | null = null, near = Infinity;
    for (let q = k - 1; q <= k + 1; q++) {
      const list = this.tunnels(q, b);
      for (let i = 0; i < list.length; i++) {
        const t = list[i]!;
        if (s < t.sa - pad || s > t.sb + pad || Math.abs(l - t.l) > this.sideOf(t) + pad) continue;
        const d = Math.abs(l - (t.gorge ? this.sweepOf(t, s - t.sa) : t.l));
        if (d < near) { near = d; best = t; }
      }
    }
    return best ?? this.caveAt(s, l, pad + BLEND);
  }

  /** Systems whose field reaches s, l. */
  around(s: number, l: number, out: Tunnel[], pad = 0): Tunnel[] {
    out.length = 0;
    const t = this.systemAt(s, l, pad);
    if (t) out.push(t);
    return out;
  }

  /** Systems whose field reaches into the box s0..s1, l0..l1 (each once). */
  within(s0: number, s1: number, l0: number, l1: number, out: Tunnel[]): Tunnel[] {
    out.length = 0;
    const L = this.fp.sectionLength;
    for (let k = Math.floor(s0 / L) - 1; k <= Math.floor(s1 / L) + 1; k++) {
      for (let b = this.fp.bandOf(l0); b <= this.fp.bandOf(l1); b++) {
        for (const t of this.tunnels(k, b)) {
          const r = this.reachOf(t);
          if (t.sb + r > s0 && t.sa - r < s1 && t.l + r > l0 && t.l - r < l1 && !out.includes(t)) out.push(t);
        }
      }
    }
    for (const t of this.caves) { const r = this.reachOf(t); if (t.sb + r > s0 && t.sa - r < s1 && t.l + r > l0 && t.l - r < l1) out.push(t); }
    return out;
  }

  /** How far under the snow a floor can lie: the spur's highest lift, m. */
  // (a spur's: two spurs' lifts can stack where they overlap, and its floor may cut under the old snow)
  maxDepth(t: Tunnel): number { return t.cave ? CAVE_CUT_DEEP : t.bore ? t.hump * 1.13 + 3 : t.gorge ? t.gorge.height + 5 : t.dig > 0 ? t.dig + DIVE + HALL_DIVE + 12 : 2 * t.hump * 1.13 + CHORD_DIG; }

  /** The bare ground at (s, l): the run's line, the snowfield and the landforms, before any hit or snow. */
  private bareAt(s: number, l: number, slot = 0): number {
    if (s !== this.bareS[slot] || l !== this.bareL[slot]) {
      this.bareS[slot] = s; this.bareL[slot] = l;
      this.bareY[slot] = this.fp.runY(s) + this.fp.groundOffset(s, l);
    }
    return this.bareY[slot]!;
  }

  /** The bare ground the systems are laid out on (FeaturePlacer.laidOffset). */
  private laidAt(s: number, l: number): number { return this.fp.runY(s) + this.fp.laidOffset(s, l); }

  /** As laidAt, for the search that asks about the same few lines down a face again and again: kept every 2 m down each. */
  private columnAt(s: number, l: number): number {
    if (this.column.size > 40000) this.column.clear();
    const i = Math.floor(s / 2), f = s / 2 - i, a = this.columnNode(i, l);
    return a + (this.columnNode(i + 1, l) - a) * f;
  }

  private columnNode(i: number, l: number): number {
    const key = i * 65536 + Math.round(l * 4) + 32768;
    let y = this.column.get(key);
    if (y === undefined) this.column.set(key, (y = this.fp.runY(i * 2) + this.fp.laidOffset(i * 2, l)));
    return y;
  }

  private readonly column = new Map<number, number>();

  /** The snow at (s, l) with no hit on it, kept per slot as bareAt's. */
  private openAt(s: number, l: number, slot: number): number {
    if (s !== this.openS[slot] || l !== this.openL[slot]) {
      this.openS[slot] = s; this.openL[slot] = l;
      this.openY[slot] = this.fp.runY(s) + this.fp.groundOffset(s, l) + this.fp.snowDepth(s, l);
    }
    return this.openY[slot]!;
  }

  /** 0..1: how far down a dug system's floors are at s (0 at the mouths). */
  private digOf(t: Tunnel, s: number): number {
    const u = s - t.sa;
    return smooth01(u / DIG_IN) * smooth01((t.sb - t.sa - u) / DIG_OUT);
  }

  /**
   * The ground a route's floor is laid on at (s, l), ground h there: under a spur the slope's own
   * snow (h less the spur's lift); in a dug system the bare ground at the route's centre line `c`
   * (flat across the tube), sunk by the dig.
   */
  private baseOf(t: Tunnel, s: number, l: number, h: number, c: number, slot = 0): number {
    if (t.dig > 0) return this.bareAt(s, c, slot) - t.dig * this.digOf(t, Math.min(t.sb, Math.max(t.sa, s)));
    // (a gallery's: the snow as it would lie without the gorge's walls, so it runs out level onto the gorge floor)
    if (t.gorge) {
      // (flat across once inside, as a spur's)
      const m = t.routes[slot]!, u = s - t.sa, w = smooth01((u - m.from!) / 14) * smooth01((m.to! - u) / 14), open = this.openAt(s, l, slot);
      return w <= 0 ? open : open + (this.openAt(s, c, slot + 2) - open) * w;
    }
    // A spur's floor: the slope's own snow at the mouths, and inside the old snow along its centre
    // smoothed out (profileOf), flat across: no sudden drop or bump of the slope shows in it. It never cuts
    // more than CHORD_DIG under the old snow, nor rises over it by more than the spur leaves room for a roof.
    const hump = this.humpOf(t, s, l), snow = h - hump;
    if (t.bore) return snow;
    const u = s - t.sa, len = t.end ?? t.sb - t.sa;
    const w = smooth01(u / CHORD_IN) * smooth01((len - u) / CHORD_IN);
    if (w <= 0) return snow;
    // (all read down the centre line, so the floor is flat across)
    const prof = (t.prof ??= this.profileOf(t));
    const x = Math.min(len / PROF_STEP, Math.max(0, u / PROF_STEP)) + PROF_PAD, i = Math.min(Math.floor(x), prof.length / 2 - 2), f = x - i;
    const even = prof[i * 2]! + (prof[i * 2 + 2]! - prof[i * 2]!) * f, old = prof[i * 2 + 1]! + (prof[i * 2 + 3]! - prof[i * 2 + 1]!) * f;
    const laid = Math.min(Math.max(even, old - CHORD_DIG), old + Math.max(0, this.humpOf(t, s, this.lineOf(t, s)) - TUBE_H - 2));
    return snow + (laid - snow) * w;
  }

  /**
   * A spur's floor down its centre line, every PROF_STEP m from PROF_PAD steps before its entrance to
   * as many past its exit: pairs (smoothed, old). The old snow (under the spur's lift) smoothed over
   * about 20 m (two box passes, reading the open slope past the mouths too, so the smoothing does not
   * lift or sink the floor at them): a drop or knee of the slope under the spur comes as one long bend.
   */
  private profileOf(t: Tunnel): Float64Array {
    const n = Math.ceil((t.sb - t.sa) / PROF_STEP) + 1 + 2 * PROF_PAD, r = PROF_SMOOTH / PROF_STEP;
    const a = new Float64Array(n), b = new Float64Array(n), out = new Float64Array(2 * n);
    for (let i = 0; i < n; i++) {
      const s = t.sa + (i - PROF_PAD) * PROF_STEP;
      const l = this.lineOf(t, s);
      a[i] = out[i * 2 + 1] = this.fp.surfaceHeight(s, l) - this.humpOf(t, s, l);
    }
    for (let pass = 0; pass < 2; pass++) {
      const src = pass === 0 ? a : b, dst = pass === 0 ? b : a;
      for (let i = 0; i < n; i++) {
        let sum = 0, m = 0;
        for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) { sum += src[k]!; m++; }
        dst[i] = sum / m;
      }
    }
    for (let i = 0; i < n; i++) out[i * 2] = a[i]!;
    return out;
  }

  /** Where route r of system t is at s (written into a shared object: read it before the next call). */
  at(t: Tunnel, r: Route, s: number): RouteAt {
    const o = this.ra, len = t.sb - t.sa, u = s - t.sa;
    // The routes leave one mouth together, part (a blade of ice grows between them), weave over
    // and under each other and meet again at one exit.
    const th = (Math.PI * t.waves * u) / len, sn = Math.sin(th);
    o.bank = 0; o.cup = 0;
    if (t.cave) {
      const a = t.cave.lanes[Math.max(0, t.routes.indexOf(r))]!, q = Math.max(a.from, Math.min(a.to, u));
      o.c = t.cave.l + read(a.c, q); o.cosA = 1; o.rise = 0; o.w = read(a.w, q); o.ht = read(a.ht, q); o.hall = 0;
      return o;
    }
    if (t.bore) {
      const c0 = pathAt(r.path!, u - 1), c2 = pathAt(r.path!, u + 1), dc = (c2 - c0) / 2;
      o.c = t.l + pathAt(r.path!, u); o.cosA = 1 / Math.sqrt(1 + dc * dc);
      o.rise = 0; o.w = t.bore.w + FLARE * (1 - smooth01(u / FLARE_LEN)); o.ht = t.bore.ht; o.hall = 0;
      // (level with the snow at the mouths, so nobody meets a step riding in or out)
      o.cup = (t.bore.cup / CUP_H) * smooth01((u - 2) / 14) * smooth01((len - u - 2) / 14);
      return o;
    }
    if (t.gorge) return this.galleryAt(t, r, u);
    if (t.end !== undefined) return this.roofKickerAt(t, t.end, u);
    if (t.hump > 0) {
      // A spur: a bobsleigh line, its curves banked (see BANK_V), its floor a powder U.
      const w0 = this.weave(t, u - 1), w1 = this.weave(t, u), w2 = this.weave(t, u + 1);
      o.c = t.l + w1;
      const dc = (w2 - w0) / 2;
      o.cosA = 1 / Math.sqrt(1 + dc * dc);
      const ends = smooth01((u - 4) / 20) * smooth01((len - u - 4) / 20);
      // (the curve averaged over BANK_EASE m each way, as a bob track eases into its banks: read at
      // one spot it doubled within a metre where the weave starts to fade out, a ledge across the floor
      // that stopped a rider dead in every short spur)
      const turn = (this.weave(t, u + BANK_EASE) - 2 * w1 + this.weave(t, u - BANK_EASE)) / (BANK_EASE * BANK_EASE);
      o.bank = Math.max(-BANK_MAX, Math.min(BANK_MAX, -turn * (BANK_V * BANK_V) / 9.81)) * ends;
      o.cup = smooth01((u - 2) / 14) * smooth01((len - u - 2) / 14);
    } else {
      o.c = t.l + r.side * t.amp * sn;
      const dc = r.side * t.amp * Math.cos(th) * (Math.PI * t.waves) / len;
      o.cosA = 1 / Math.sqrt(1 + dc * dc);
    }
    // Over or under the other route: as the two draw together the lifted one climbs and (dug) the
    // other dives, all the way before their tubes could touch. Not at the shared mouths: there the
    // two are one tube on one floor.
    const sep = 2 * t.amp * Math.abs(sn), ends = smooth01((u - 12) / 36) * smooth01((len - u - 12) / 36);
    const cross = t.amp > 0 && t.routes.length > 1 ? smooth01((SEP_FREE - sep) / (SEP_FREE - 2 * TUBE_W - 2)) * ends : 0;
    o.rise = t.dig > 0 ? (r.lifted ? UP : -DIVE) * cross : r.lifted ? LIFT * cross : 0;
    if (t.sweep) o.rise -= t.sweep.dips * (0.5 - 0.5 * Math.cos((2 * Math.PI * Math.round(len / DIP_LONG) * u) / len));
    o.w = TUBE_W; o.ht = TUBE_H; o.hall = 0;
    if (t.dig > 0) {
      // The exit kicker: up out of the open cut at the end and off its lip, out over the slope.
      const x = u - (len - EXIT_AT - EXIT_RUN);
      if (x > 0 && x < EXIT_RUN) o.rise += EXIT_H * (x / EXIT_RUN) ** 2;
      else if (x >= EXIT_RUN) o.rise += EXIT_H * (1 - smooth01((x - EXIT_RUN) / 4));
    }
    if (!Number.isNaN(r.kick)) {
      // The hall: wider and taller round the kicker and its landing.
      const mid = r.kick + 8;
      o.hall = smooth01((HALL_HALF - Math.abs(u - mid)) / 12);
      o.w += (HALL_W - TUBE_W) * o.hall; o.ht += (HALL_H - TUBE_H) * o.hall;
      // (sinking ahead of the hall in a long roll-in and climbing back long after its landing)
      if (t.dig > 0) o.rise -= HALL_DIVE * smooth01((u - (mid - HALL_HALF - 14)) / 16) * smooth01((mid + HALL_HALF + 40 - u) / 30);
      // The kicker: a curved run-up to the lip, a landing down to a step lower, the floor back over 30 m.
      const x = u - (r.kick - KICK_RUN);
      if (x > 0 && x < KICK_RUN) o.rise += KICK_H * (x / KICK_RUN) ** 2;
      else if (x >= KICK_RUN) {
        const after = u - r.kick;
        o.rise += (KICK_H + KICK_DROP) * (1 - smooth01(after / KICK_LAND)) - KICK_DROP + KICK_DROP * smooth01((after - KICK_LAND - 4) / KICK_BACK);
      }
    }
    return o;
  }

  /** A gallery's line at u: one long sweep from the slope outside in under the rim to the gorge floor, banked like a spur's curves. */
  private sweepOf(t: Tunnel, u: number): number {
    const r = t.routes[0]!;
    return t.l + r.side * t.amp * (1 - 2 * sweep01((u - r.from!) / (r.to! - r.from!)));
  }

  private galleryAt(t: Tunnel, r: Route, u: number): RouteAt {
    const o = this.ra, m = t.routes[0]!, c0 = this.sweepOf(t, u - 1), c1 = this.sweepOf(t, u), c2 = this.sweepOf(t, u + 1);
    o.rise = 0; o.w = TUBE_W; o.ht = TUBE_H; o.hall = 0;
    let c = c1, dc = (c2 - c0) / 2;
    if (r.sky) {
      // The sky hole's chute: straight down the rim, its ramp done before it draws near the gallery, then into it.
      const join = smooth01((u - r.sky.down - 2) / 34), join2 = smooth01((u - r.sky.down - 1) / 34);
      c = r.sky.l + (c1 - r.sky.l) * join;
      dc = r.sky.l + (c2 - r.sky.l) * join2 - c;
      o.rise = u <= 0 ? r.sky.top + 0.1 - u : r.sky.top * (1 - ramp01(u / r.sky.down));
      o.w = SKY_W + (TUBE_W - SKY_W) * join; o.ht = SKY_H + (TUBE_H - SKY_H) * join;
    } else {
      const ends = smooth01((u - m.from! - 4) / 20) * smooth01((m.to! - u - 22) / 20);
      o.bank = Math.max(-BANK_MAX, Math.min(BANK_MAX, -(c2 - 2 * c1 + c0) * (BANK_V * BANK_V) / 9.81)) * ends;
      o.cup = 0.6 * ends;
    }
    o.c = c;
    o.cosA = 1 / Math.sqrt(1 + dc * dc);
    return o;
  }

  /** A roof kicker's tube: straight, its floor curving up through the spur to the lip in the hole, its vault drawn in round the hole. */
  private roofKickerAt(t: Tunnel, end: number, u: number): RouteAt {
    const o = this.ra, near = smooth01((u - end + 38) / 22);
    o.c = t.l; o.cosA = 1; o.hall = 0;
    o.rise = u >= end ? this.humpOf(t, t.sa + u, t.l) + 0.05 : t.hump * (Math.max(0, u - ROOF_FROM) / (end - ROOF_FROM)) ** ROOF_POW;
    o.w = TUBE_W + (ROOF_W - TUBE_W) * near; o.ht = TUBE_H + (ROOF_H - TUBE_H) * near;
    o.cup = 0.7 * smooth01((u - 2) / 14) * smooth01((end - 14 - u) / 20);
    return o;
  }

  /** How far (s) lies in from the system's nearer end, m (a roof kicker's far end is its hole). */
  fromMouth(t: Tunnel, s: number): number {
    if (t.cave) return fromCuts(t.cave, s - t.sa);
    return Math.min(s - t.sa - (t.routes[0]!.from ?? 0), t.end !== undefined ? t.sa + t.end - s : t.sb - s);
  }

  /** How much snow lies over the ground system t's floors are laid on, at (s, l): a spur's lift or a gorge's wall, m. */
  private liftOf(t: Tunnel, s: number, l: number): number {
    return t.gorge ? this.fp.heightAt(t.gorge, s - t.gorge.s, l) : this.humpOf(t, s, l);
  }

  /** Does route r run at s at all? */
  private runs(t: Tunnel, r: Route, s: number, pad = 0): boolean {
    return s >= t.sa + (r.from ?? 0) - pad && s <= t.sa + (r.to ?? t.sb - t.sa) + pad;
  }

  /** A spur's centre line off its line l at u m in: curves eased in from the mouths, m. */
  private weave(t: Tunnel, u: number): number {
    const len = t.sb - t.sa;
    if (t.amp <= 0) return 0;
    const env = smooth01(u / WEAVE_IN) * smooth01((len - u) / WEAVE_IN);
    return (t.sweep ? t.sweep.turn : 1) * t.amp * Math.sin((Math.PI * t.waves * u) / len) * env;
  }

  /** The bank's lift at l: the tube tilts round a line just inside its middle (pivoting at the inside wall raised the outside roof up under the snow's skin), m. */
  private tilt(p: RouteAt, l: number): number {
    return p.bank * (l - p.c) + 0.35 * Math.abs(p.bank) * p.w;
  }

  /** The powder U's rise at l over the tilted floor, m. */
  private cupOf(p: RouteAt, l: number): number {
    if (p.cup <= 0) return 0;
    const q = Math.min(1.2, Math.max(0, (Math.abs((l - p.c) * p.cosA) / p.w - CUP_FLAT) / (1 - CUP_FLAT)));
    return CUP_H * p.cup * q * q;
  }

  /**
   * Is (s, l) over a tube or before its mouths (with a margin r)? Seed-only. Only where its roof is
   * thin (the mouths, and a dug system's crossings): elsewhere the slope over it is whole. (A spur's
   * roof is its hump: it counted as thick everywhere once, so the rider's near powder patch, which
   * re-lays the plain surface, was never hidden and closed the mouth as the rider rode up to it.)
   */
  overTube(s: number, l: number, r = 0): boolean {
    const t = this.systemAt(s, l, 8 + r);
    if (!t) return false;
    if (t.cave) return overCut(t.cave, s, l, r);
    const ss = Math.min(t.sb, Math.max(t.sa, s));
    for (const ro of t.routes) {
      if (!this.runs(t, ro, ss, 6)) continue;
      const p = this.at(t, ro, ss), dug = t.dig > 0 ? t.dig * this.digOf(t, ss) : this.liftOf(t, ss, t.gorge || t.bore ? p.c : t.l);
      if (dug - p.rise - p.ht > 4) continue;
      if (Math.abs(l - p.c) < p.w + 4 + r) return true;
    }
    return false;
  }

  /** Has a hall's open cut taken the snow away at (s, l), where it lay at height h: is there air a good step below it? */
  cutAway(s: number, l: number, h: number): boolean {
    const t = this.caveAt(s, l);
    return !!t && overCut(t.cave!, s, l, 9) && caveField(t.cave!, s, l, h - 1.5, h, this.fp.runY(s)) < 0;
  }

  /** Is (s, l) on the way in to a winding tunnel or out of one, where no tree or boulder may stand? */
  inClearing(s: number, l: number, r = 0): boolean {
    for (let i = 0; i < this.caves.length; i++) { const c = this.caves[i]!.cave!; if (c.clearing && onClearing(c, s, l, r)) return true; }
    return false;
  }

  /** Is (s, l) on a tube's stretch of slope, however thick the roof there? (overTube only answers where it is thin.) */
  onSystem(s: number, l: number, pad = 0): boolean {
    return this.systemAt(s, l, pad) !== null;
  }

  /** The spur's lift of the bare slope at (s, l), m. */
  humpOf(t: Tunnel, s: number, l: number): number {
    const u = s - t.sa, len = t.sb - t.sa, ad = t.bore ? this.beside(t, u, l) : Math.abs(l - t.l), half = this.humpHalf(t), flank = t.slim ? SLIM_SIDE : HUMP_SIDE;
    if (t.hump <= 0 || u <= 0 || u >= len || ad >= half + flank) return 0;
    const rise = t.bore ? t.bore.rise : t.slim ? SLIM_RISE : RISE, fall = t.bore ? t.bore.fall : t.slim ? SLIM_RISE : FALL, across = ad < half ? 1 : smooth01(1 - (ad - half) / flank);
    if (t.back && u >= t.end!) {
      const x = (u - t.end!) / BACK_STEP, i = Math.min(t.back.length - 2, Math.floor(x));
      return (t.back[i]! + (t.back[i + 1]! - t.back[i]!) * (x - i)) * across;
    }
    const along = u < rise ? smooth01(u / rise) : t.end === undefined && u > len - fall ? smooth01((len - u) / fall) : 1;
    // (wind-built, so not a perfect loaf: a little lumpy on top)
    const lumps = t.slim ? 1 : 1 + 0.12 * valueNoise2((t.bore ? 0 : this.seed) + 911, s * 0.06, l * 0.06);
    return t.hump * along * across * lumps;
  }

  /** How far l lies outside the outermost paths of a track's tunnel, u m in (0 between them). */
  private beside(t: Tunnel, u: number, l: number): number {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < t.routes.length; i++) { const c = t.l + pathAt(t.routes[i]!.path!, u); lo = Math.min(lo, c); hi = Math.max(hi, c); }
    return Math.max(0, lo - l, l - hi);
  }

  /** Terrain hook: lay every spur into the chunk's heights (game and mountain threads alike). */
  readonly decorate = (chunk: TerrainChunk, gen: { cell: number; chunkLength: number; width: number }): void => {
    const s0 = chunk.s0, s1 = s0 + gen.chunkLength, cell = gen.cell, nl = chunk.nl, hs = chunk.heights;
    const near = this.near;
    near.length = 0;
    const L = this.fp.sectionLength;
    for (let k = Math.floor(s0 / L) - 1; k <= Math.floor(s1 / L); k++) {
      for (let b = this.fp.bandOf(chunk.l0); b <= this.fp.bandOf(chunk.l0 + gen.width); b++) {
        for (const t of this.tunnels(k, b)) if (t.hump > 0 && t.sb > s0 && t.sa < s1) near.push(t);
      }
    }
    if (near.length === 0) return;
    for (const t of near) {
      const half = this.spurHalf(t);
      const j0 = Math.max(0, Math.floor((t.l - half - chunk.l0) / cell));
      const j1 = Math.min(nl - 1, Math.ceil((t.l + half - chunk.l0) / cell));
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

  /** The nearest route of t to (s, l) (by lateral distance to its centre line). */
  routeNear(t: Tunnel, s: number, l: number): Route {
    if (t.cave) return t.routes[wayAt(t.cave, s, l)]!;
    let best = t.routes[0]!, bd = Infinity;
    for (const r of t.routes) {
      if (r.sky && !this.runs(t, r, s)) continue;
      const d = Math.abs(l - this.at(t, r, s).c);
      if (d < bd) { bd = d; best = r; }
    }
    return best;
  }

  /** A dug route's floor on its centre line at s, from the seed alone (no snow chunk needed). NaN for a spur's. */
  dugFloor(t: Tunnel, r: Route, s: number): number {
    if (t.dig <= 0) return NaN;
    const p = this.at(t, r, s), rise = p.rise;
    return this.baseOf(t, s, p.c, 0, p.c) + rise;
  }

  /** A spur's floor at (s, l), on the snow as the game makes it. */
  spurFloor(t: Tunnel, s: number, l: number): number {
    return this.floorAt(t, s, this.surface, l);
  }
  private readonly surface: HeightFn = (s, l) => this.fp.surfaceHeight(s, l);

  /** Which side of the rim round a hall's mouths (s, l, y) lies on (halls/Cave, caveRim). */
  hallRim(t: Tunnel, s: number, l: number, y: number, h: number): number { return caveRim(t.cave!, s, l, y, h, this.fp.runY(s)); }
  /** The floor of a hall under (s, l, y), ground h there, or NaN where no part of it is round them. */
  hallFloorUnder(t: Tunnel, s: number, l: number, y: number, h: number): number { return caveFloor(t.cave!, s, l, y, h, this.fp.runY(s)); }

  /** A route's floor at (s, l): the ground it is laid on (baseOf), plus its rise. */
  floorAt(t: Tunnel, s: number, height: HeightFn, l = t.l, r: Route = this.routeNear(t, s, l)): number {
    if (t.cave) {
      const h = height(s, l), run = this.fp.runY(s), a = t.cave.lanes[t.routes.indexOf(r)]!;
      const f = caveFloor(t.cave, s, l, run + read(a.f, s - t.sa), h, run);
      return f === f ? f : run + read(a.f, s - t.sa);
    }
    const p = this.at(t, r, s), c = p.c, rise = p.rise, lift = this.tilt(p, l) + this.cupOf(p, l);
    return this.baseOf(t, s, l, height(s, l), c) + rise + lift;
  }

  /**
   * The mountain with system t in it at (s, l, y), ground h there: positive in snow and ice. Each
   * route's vault is blended into the surface with a smooth minimum (rounded mouths), then cut off
   * at its floor, so a floor never dips where it meets the slope at a mouth, and curves up into the
   * walls like a pipe's transition (flat where the spur thins at the mouths, so never a bulge there).
   * The routes' air is the union of theirs.
   */
  tubeField(t: Tunnel, s: number, l: number, y: number, h: number): number {
    if (t.cave) return caveField(t.cave, s, l, y, h, this.fp.runY(s));
    let d = h - y;
    for (let i = 0; i < t.routes.length; i++) {
      const r = t.routes[i]!, cap = Math.max(t.sa + (r.sky ? -3 : r.from ?? 0) - s, s - t.sa - (r.to ?? t.sb - t.sa));
      const p = this.at(t, r, s), base = this.baseOf(t, s, l, h, p.c, i);
      // (the vault tilts with the bank; the floor is its tilted line with the powder U on it)
      const floor0 = base + p.rise + this.tilt(p, l), floor = floor0 + this.cupOf(p, l);
      const pipe = PIPE * smooth01((h - base) / 4);
      const dl = ((l - p.c) * p.cosA) / p.w, dy = Math.max(0, y - floor0) / p.ht;
      // (its end at a mouth rounded off, not a cut edge through the spur)
      const vault = smax((Math.sqrt(dl * dl + dy * dy) - 1) * p.w, cap, MOUTH_ROUND);
      // The floor's transition into the walls rounds off only round the vault (out in the ice beside
      // it the field stays the plain snow's, and smoothly so: a jump in the field would show as
      // teeth in the mesh). A floor never stands above the snow.
      const g0 = smin(h - y, vault, BLEND);
      const g = smax(g0, Math.min(floor, h) - y, pipe * (1 - smooth01((vault - PIPE) / PIPE)));
      if (g < d) d = g;
    }
    return d;
  }

  /** The field over real height y with the ground h there (G(s, l, y) = solid(y - h)). */
  private fieldAt(s: number, l: number, y: number, h: number, list: readonly Tunnel[]): number {
    return this.solid(s, l, y - h, h, list);
  }

  /**
   * The ground under height y at (s, l) where a tube runs and y is down in it: the top of the snow
   * below y in the same field the mesh is drawn from. NaN where it is the plain surface h.
   */
  floorUnder(s: number, l: number, y: number, h: number, _height?: HeightFn): number {
    const list = this.around(s, l, this.probe, BLEND + 1);
    if (list.length === 0) return NaN;
    const t = list[0]!;
    if (t.cave) {
      const f = caveFloor(t.cave, s, l, y, h, this.fp.runY(s));
      return f < h - 0.05 ? f : NaN;
    }
    if (s < t.sa - BLEND || s > t.sb + BLEND) return NaN;
    const ss = Math.min(t.sb, Math.max(t.sa, s));
    // The route the rider is in: under its vault, over its floor (the highest such, where two stack).
    let floor = NaN, roof = NaN;
    for (let i = 0; i < t.routes.length; i++) {
      if (!this.runs(t, t.routes[i]!, ss, BLEND)) continue;
      const p = this.at(t, t.routes[i]!, ss), dl = Math.min(1, Math.abs((l - p.c) * p.cosA) / (p.w + BLEND));
      if (dl >= 1) continue;
      const f0 = this.baseOf(t, ss, l, h, p.c, i) + p.rise + this.tilt(p, l), f = f0 + this.cupOf(p, l), top = f0 + p.ht * Math.sqrt(1 - dl * dl);
      if (y > top - 0.3 || y < f - 1.5) continue;
      if (Number.isNaN(floor) || f > floor) { floor = f; roof = top; }
    }
    if (Number.isNaN(floor) || h < floor + 0.05) return NaN;
    // From the rider (or, if the rider is in the snow of a wall, from just over the floor) down to snow.
    let top = Math.min(y, floor + (roof - floor) * 0.8);
    if (this.fieldAt(s, l, top, h, list) > 0) top = floor + 1;
    // (in the corner of floor and wall, deep under the roof: still the floor, never the snow on top)
    if (this.fieldAt(s, l, top, h, list) > 0) return h - floor > 2.5 ? floor : NaN;
    let lo = top - 0.75;
    while (this.fieldAt(s, l, lo, h, list) <= 0) {
      lo -= 0.75;
      if (lo < floor - 4) return NaN;
    }
    let hi = lo + 0.75;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (this.fieldAt(s, l, mid, h, list) > 0) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /**
   * Walls and vault: how far a point at y sits in their snow (0 in the air) and which way is out
   * (written to `out` as ds, dl, dy, a unit vector), kept `clear` metres off it. Only under the spur's surface.
   */
  wallPush(s: number, l: number, y: number, h: number, height: HeightFn, out: Float64Array, clear = 0.05): number {
    if (y > h - 0.25) return 0;
    const list = this.around(s, l, this.probe, BLEND + 1);
    if (list.length === 0) return 0;
    const f = this.fieldAt(s, l, y, h, list);
    if (f <= -clear) return 0;
    const e = 0.3;
    const gs = this.fieldAt(s + e, l, y, height(s + e, l), list) - this.fieldAt(s - e, l, y, height(s - e, l), list);
    const gl = this.fieldAt(s, l + e, y, height(s, l + e), list) - this.fieldAt(s, l - e, y, height(s, l - e), list);
    const gy = this.fieldAt(s, l, y + e, h, list) - this.fieldAt(s, l, y - e, h, list);
    const n = Math.hypot(gs, gl, gy) || 1;
    out[0] = -gs / n; out[1] = -gl / n; out[2] = -gy / n;
    return f + clear;
  }

  /** How dark it is at (s, l, y) under ground h: 0 outside, toward 1 deep in a tube. */
  darkAt(s: number, l: number, y: number, h: number): number {
    if (y > h - 0.5) return 0;
    const t = this.systemAt(s, l, BLEND + 1);
    if (!t) return 0;
    return smooth01((this.fromMouth(t, s) - 3) / 12) * smooth01((h - y - 1) / 3);
  }

  /** The lips of a system's own kickers: where each stands (s, middle l) and the route it lies on. */
  lips(t: Tunnel): { s: number; l: number; route: number }[] {
    if (t.cave) return (t.cave.lips ?? []).map((p) => ({ s: t.sa + p.u, l: t.cave!.l + p.x, route: p.lane }));
    if (t.end !== undefined) return []; // (its jump stands on the roof, under the open sky)
    const out: { s: number; l: number; route: number }[] = [];
    t.routes.forEach((r, route) => {
      if (!Number.isNaN(r.kick)) out.push({ s: t.sa + r.kick, l: this.at(t, r, t.sa + r.kick).c, route });
      if (t.dig > 0 && route === 0) out.push({ s: t.sb - EXIT_AT, l: this.at(t, r, t.sb - EXIT_AT).c, route });
    });
    return out;
  }

  /** The take-off of a hall's kicker or a dug system's exit kicker: a rider leaving it is meant to fly. */
  lipAt(s: number, l: number): boolean {
    const t = this.systemAt(s, l, 0);
    if (!t) return false;
    if (t.cave) return false; // (asked without a height: the snow over a hall is no lip because its floor is one)
    const u = s - t.sa;
    if (t.end !== undefined) return Math.abs(u - t.end) <= 1.5 && Math.abs(l - t.l) < ROOF_W - 0.5;
    for (const r of t.routes) {
      const hall = !Number.isNaN(r.kick) && Math.abs(u - r.kick) <= 1.5, exit = t.dig > 0 && Math.abs(t.sb - EXIT_AT - s) <= 1.5;
      if (!hall && !exit) continue;
      const p = this.at(t, r, s);
      if (Math.abs(l - p.c) < p.w - 1) return true;
    }
    return false;
  }

  /** The system in `list` whose spur is nearest (s, l), or null. */
  nearest(s: number, l: number, list: readonly Tunnel[]): Tunnel | null {
    let best: Tunnel | null = null, bd = Infinity;
    for (const t of list) {
      const ds = s < t.sa ? t.sa - s : s > t.sb ? s - t.sb : 0, d = ds + Math.abs(l - t.l);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  /** The cave-and-mountain field at a point given its height over the snow y' (positive = solid). */
  solid(s: number, l: number, yRel: number, h: number, list: readonly Tunnel[], _height?: HeightFn): number {
    // (each system's own field is never more solid than the plain snow: their air is the union)
    let d = -yRel;
    for (let i = 0; i < list.length; i++) d = Math.min(d, this.tubeField(list[i]!, s, l, yRel + h, h));
    return d;
  }
}
