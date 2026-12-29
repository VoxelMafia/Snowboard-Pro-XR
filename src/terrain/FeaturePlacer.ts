import { Vector3 } from 'three';
import { CellNoise, hash2, valueNoise2 } from '../core/Rng';
import { linkRails, makeRail, type Rail, type RailProvider } from '../physics/Rails';
import { CRIB } from './RailMasts';
import type { RockBody } from '../physics/SnowboardPhysics';
import type { SurfaceType } from '../physics/SurfaceModel';
import { type HeliPeak, heliPeaks } from '../progress/Progress';
import { landingLevel } from './KickerLanding';
import { designKickers, growKickers, designMonster, kickerProfile, LAND_HALF, LAND_SIDES, LIP_FACE, M_FACE, wallFall, wedgeAcross, wedgeRise, LAND_OPEN, landingRise, wedgeHalf, M_EDGE, M_LAND, M_WEDGE, monsterBlend, monsterGround, monsterSlot, monsterWedge, SEAM_REACH } from './BackcountryKickers';
import type { ChunkGenerator, TerrainChunk } from './ChunkGenerator';
import { designFlow, forgetChains } from './FlowLines';
import { designFreeride, freeZoneOf, type FreeZone } from './FreerideDesigner';
import { pillowStairs } from './PillowStairs';
import { designSection, PARK_HALF, PARK_START_K, zoneOf, type ZoneKind } from './ParkDesigner';
import { type IceWall, pushFromIce } from './IceWalls';
import { bedded, blockFaces, type BlockFaces, type BlockMeeting, meetBlock } from './SeracBlock';
import { SECTIONS_KEPT, type Tunnel, Tunnels } from './Tunnels';
import { softenRunouts } from './SoftRunouts';
import { designWild, TRAIL_CLEAR, TRAIL_LINING, TRAIL_LINING_P, trailAt, type Trail } from './WildLines';

export type ParkKind = 'roller' | 'whoops' | 'bank' | 'sideHit' | 'tabletop' | 'stepDown' | 'box' | 'rail'
  | 'berm' | 'stepUp' | 'hip' | 'quarter' | 'halfpipe' | 'catTrack';
export type FreerideKind = 'cliff' | 'rockBand' | 'pillows' | 'spine' | 'windLip' | 'couloir' | 'glade' | 'crevasse' | 'pond';
export type FeatureKind = ParkKind | FreerideKind;

/**
 * A terrain feature in spline-local space. `s` is where it starts, `length` its extent along the
 * run, `lateral` its centre across the run. Jumps carry their anatomy (in-run, lip, deck/gap,
 * knuckle, landing) so the trick system can tell a sweet-spot landing from a case or a flat-bottom.
 */
export interface Feature {
  kind: FeatureKind;
  id: number;
  s: number;
  length: number;
  lateral: number;
  width: number;
  height: number;
  /** Jumps: in-run ramp length, deck (tabletop) or gap (step-down) length, landing length. */
  inRun: number;
  deck: number;
  landing: number;
  /** Step-down: landing knuckle height above the snow. */
  knuckleHeight: number;
  /** Whoops: bump count. Pillows: pillow count. */
  count: number;
  /** Bank/side-hit/wind lip: which way it faces (+1 / -1). */
  side: number;
  /** Rails/boxes: top height above the snow at start and end. */
  topStart: number;
  topEnd: number;
  /** Rock band: lateral centres of the two walk-around gaps. */
  gapA: number;
  gapB: number;
  /** End-zone build (backcountry scale). */
  huge: boolean;
  /** Hidden stash: tucked in a clearing inside a glade, worth double to whoever finds it. */
  stash?: boolean;
  /** Part of a designed park zone (ParkDesigner), not a scattered one-off. */
  set?: boolean;
  /** Laid by the freeride designer: wind and snow built it, nobody shaped or dyed it. */
  natural?: boolean;
  /**
   * A deadfall line: storm-felled trunks lying end to end down the fall line, ridden as one line
   * (Rail.line). `line` is the line's id, `piece` this trunk's place in it, `pieces` how many.
   */
  line?: number;
  piece?: number;
  pieces?: number;
  /** A line's trunk lies a little across the fall line: its tip is this far to the side of its root end, metres (`lateral` is its middle). */
  skew?: number;
  /** A line's trunk whose root end rests on a boulder this many metres high (a kink in the line). */
  prop?: number;
  /**
   * What a line is made of (absent = 'trunk'): fallen trunks; an old wooden avalanche fence
   * (snow-fence boards on posts) set across an open face; a pasture fence with a top rail down a
   * ridge; or the steel cable of an abandoned material ropeway, hung from wooden pylons.
   */
  look?: LineLook;
  /** How far a line piece's start was raised off its planned height when built (tall legs over a knuckle), metres. */
  lift?: number;
  /** Glacier ice: a serac (an ice cliff) whose face is blue ice rather than granite. */
  ice?: boolean;
  /** Crevasse: width of the open slot to clear, metres. */
  slot?: number;
  /** Snag kicker: a dead tree leans out of the snow beside the kicker, on this side (+1 / -1). */
  snag?: number;
  /**
   * A snow-capped stump (a 'rail' with no length to speak of): a cut trunk standing this many
   * metres out of the snow under a mushroom of snow. Ollie onto its cap and stall, or ride round it.
   */
  stump?: number;
  /**
   * Backcountry kicker (a 'stepDown' with no built landing): a shovelled wedge of snow with this
   * many metres of packed run-in track above its ramp, and deep untouched powder to land in.
   */
  /** Backcountry kicker: the bigger builds it could take (biggest first) once the face is laid (see growKickers). */
  big?: Feature[] | undefined;
  runIn?: number;
  /** A backcountry kicker's ramp curve h = H (r / ramp)^rampPow (2 when absent). */
  rampPow?: number;
  /** A popper built higher than its spot was found for (FlowLines.grow). */
  grown?: boolean;
  /** Natural drops: how deep the landing below is dug, 0..1 of its full depth (see softenRunouts; 1 when absent). */
  dig?: number;
  /**
   * A monster kicker (one section of a face shaped for it, about every kilometre): the snow
   * surface itself along its middle, absolute height every metre from `s` (BackcountryKickers).
   */
  sculpt?: Float32Array;
  /** A backcountry kicker at the head of a freeride line: the line's own hits follow below it (FreerideDesigner). */
  head?: boolean;
  /** The landing built below a flow kicker: snow heaped on the hill every metre past its lip, m, easing off over `landEdge` metres to its left (-l) and right (KickerLanding). */
  land?: Float32Array;
  landEdge?: readonly [number, number];
  /** ...and the kicker's length without it, m. */
  bareLength?: number;
  /** Laid by the wild layer (WildLines): the Natural Selection hits, jibs and trails on the ground left between the lines. */
  wild?: boolean;
  /** Laid by FlowLines, after everything else, to link the hits and tunnels into one line: what it is for. */
  flow?: FlowRole;
  /** Laid by the glacier (GlacierFace), after every hit and tunnel of its section. */
  glacier?: boolean;
  /** Laid by the canyon side (CanyonFace), as the glacier lays its own. */
  canyon?: boolean;
  /** Laid by the sunny forest side (ForestFace). */
  forest?: boolean;
  /** Laid by a dream line (src/dream), after everything else. */
  dream?: boolean;
  /** A pillow line built as a staircase: how many tiers of pillows it drops down (PillowStairs). */
  tiers?: number;
  /** A glade that names every tree of its own: s, l and scale of each. */
  timber?: Float32Array;
  /** Its ground is levelled out (a glacier's crevasse): the bare ground's height at its upper end, half way down and at its lower end, each on its left edge, middle and right edge, m. */
  grade?: readonly number[];
  /** A glade that is a winding tree trail: its cut stays clear, close timber lines it (WildLines). */
  trail?: Trail;
}

/** A popper off a tunnel's exit, one from a tunnel into the next, a kicker into a tunnel's mouth, a rail to land into, a hit along a gorge's rim, a chain of its own on open ground. */
export type FlowRole = 'exit' | 'needle' | 'entry' | 'rail' | 'rim' | 'open';

export type LineLook = 'trunk' | 'avyFence' | 'pasture' | 'cable' | 'tubeOrange' | 'tubePurple';

/** Collision (and drawn) radius of the boulder under a deadfall line's kink, metres. */
/**
 * Rails kept built: enough for the longest line (a railyard lane is some 50 pieces) and all those
 * around the rider, the wild layer's lines included (fewer and the cache throws out lines still
 * in reach, rebuilding them every step).
 */
/** Snow left loose on a kicker's shovelled run-in, ramp and lip, m: packed firm like a groomer. */
const PACKED = 0.04;
/** A monster's run-in keeps a softer top: its speed and reach are tuned on it. */
const MONSTER_PACKED = 0.22;
const RAIL_CACHE = 1024;
/** How much steeper (rise per metre) a crazy tube may fall from one piece to the next. */
const TUBE_BEND = 0.22;
/** What a fallen trunk (0.17 to 0.27 m in radius) is thicker than a tube, m. */
const TRUNK = 0.12;
/** The steel grate of an avalanche fence leans back below the beam the board slides on: by so much it is thicker than a tube, m. */
const GRATE = 0.1;
/** The posts and the round top rail of a wooden fence are thicker than a tube by so much, m. */
const POSTS = 0.05;
/** What riders come flying off, and how far past its lip and beyond its edges a fence would be in their way, m. */
const JUMPS: ReadonlySet<FeatureKind> = new Set<FeatureKind>(['tabletop', 'stepDown', 'stepUp', 'hip', 'crevasse', 'cliff', 'rockBand', 'windLip']), LANDS = 110, LANDS_BESIDE = 6;
export const PROP_RADIUS = 0.9;
/** No tree and no ice block stands straight above a backcountry kicker's run-in for so far, nor straight below its landing (the big ones carry a fast rider past it), so far to either side of its middle, m. */
const LINE_IN = 42, LINE_OUT = 95, LINE_HALF = 3.2, LONGEST_KICKER = 100;
/**
 * Further down, to DOWN_END metres below the lip, a tree that stands straight ahead or where a gully leads the rider goes a few metres
 * aside instead: whoever has just landed at 20 m/s sees it too late. The gully's way is worked out from DOWN_FROM metres on, every
 * DOWN_STEP, for a rider at DOWN_SPEED m/s who gives way to the slope across by a part of it (DOWN_GRIP, 1/s), and is the wider
 * (DOWN_WIDE metres a metre) the further it leads off to the side; straight down it is DOWN_HALF to either side.
 */
const DOWN_END = 190, DOWN_FROM = 36, DOWN_STEP = 4, DOWN_SPEED = 20, DOWN_GRIP = 0.3, DOWN_WIDE = 0.45, DOWN_ASIDE = 3, DOWN_HALF = 5;
/** Of the trees a face would have, the canyon side keeps this part. */
const FEW_PINES = 0.22;
const AWAY = new Float64Array(2);
/** How far a pond's water lies below its snowy shore, metres, and how wide the bank down to it is. */
export const POND_SINK = 1.2, POND_BANK = 4;

/** Landforms a world is made of (a cliff or a rock band is shaped over: the face is cut for the monster). A monster kicker is never shaped across one. */
const LANDFORMS: ReadonlySet<FeatureKind> = new Set<FeatureKind>(['spine', 'couloir', 'crevasse', 'pond', 'halfpipe', 'quarter', 'catTrack']);

/** A dead snag beside a kicker: where its trunk leaves the snow and where its broken top ends. */
export interface Snag {
  base: Vector3;
  tip: Vector3;
}

/**
 * Ski-resort furniture in spline-local space. Lift towers carry `lift` (lift id) and `seq` (order
 * from the bottom station up) so consumers can string cables between consecutive towers.
 * `yaw` is relative to the fall line (0 = facing downhill).
 */
export interface ResortProp {
  kind: 'liftTower' | 'pisteMarker' | 'fence' | 'hut' | 'routeSign' | 'trailMap' | 'freerideGate';
  /** Route signs: the piste grade (seq 0), or in the park (seq 1) the zone's grade or a jump line's size. */
  grade?: 'blue' | 'red' | 'black';
  s: number;
  l: number;
  yaw: number;
  lift: number;
  seq: number;
  /** Collision radius (0 = not an obstacle, e.g. markers). */
  r: number;
}

/** Lift spacing down the fall line: each band gets a chairlift every LIFT_PERIOD metres. */
const LIFT_PERIOD = 1500;
const LIFT_SPAN = 1150;
const TOWER_GAP = 70;
/** How far past its lip the cut beside a kicker runs out, and how wide it fades to its sides, m (flightCut). */
const CUT_OUT = 26, CUT_EDGE = 3.5;
/**
 * The packed snow turns back to powder over this many metres past a lip: at once below the wedge itself, where the riders come
 * down who fall short or come over it from above (on packed snow they fell), slower beside it, where they ride by (a step there threw them up).
 */
const DEEP_BELOW = 1.2, DEEP_BESIDE = 4;
/** Rails on ridges (railsOnRidges): crests tried and lines laid per section, and how much of a crest (FeaturePlacer.ridge) counts. */
const RIDGE_TRIES = 12, RIDGE_LINES = 2, RIDGE_CREST = 0.65;

/** A boulder or outcrop on a rock face; solid (the rider can hit it). */
export interface Rock {
  s: number;
  l: number;
  /** Size, metres (boulder radius ~ scale); `sx`/`sy` stretch it, `yaw` turns it. */
  scale: number;
  sx: number;
  sy: number;
  yaw: number;
  /** Collision radius at board height, metres. */
  r: number;
  /** A tumbled serac block of glacier ice rather than granite: hit as it is cut and lies (SeracBlock), not as a dome. */
  ice?: boolean;
  /** A stump feature's trunk (FeatureKind 'rail' with `stump`): solid up to `sy`, its cap is a rail. */
  stump?: boolean;
}

/** Loose boulders scattered over the open slopes (off: the faces are clean snow, see granite()). */
const LOOSE_ROCK = false;
/** Most boulders one terrain row of one band may hold; renderers size their buffers from it so none goes undrawn. */
export const ROCKS_PER_ROW = 24;
/** Granite stays as sparse as ever; the rest of a row's budget is for icefall blocks. */
const GRANITE_PER_ROW = 8;
/** No boulder and no block of ice reaches further from its middle than this, a body beside it included, m. */
const ROCK_REACH = 7;

/** A tree trunk the rider can hit. */
export interface Tree {
  s: number;
  l: number;
  /** Collision radius at board height, metres. */
  r: number;
  /** Visual scale. */
  scale: number;
  /** A bare white mountain birch (the tree powder world) rather than a spruce. */
  birch?: boolean;
}

/** How far beside a shaped hit its snow lies over bare rock, m. */
const SNOW_OUT = 16;
const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** 0 -> 1 -> 0 window over [0, len] with soft shoulders of length `edge`. */
const window1 = (u: number, len: number, edge: number): number => smooth(u / edge) * smooth((len - u) / edge);

const PARK: ReadonlySet<FeatureKind> = new Set(['roller', 'whoops', 'bank', 'sideHit', 'tabletop', 'stepDown', 'box', 'rail', 'berm', 'stepUp', 'hip', 'quarter', 'halfpipe', 'catTrack']);
/** Features that fall away out of sight: the approach to them must stay clear so the rider can read them. */
const BLIND: ReadonlySet<FeatureKind> = new Set(['cliff', 'rockBand', 'stepDown', 'windLip']);

/** Sections per pacing wave: build-up, peak, then a breather section before the next wave. */
export const WAVE = 4;

/** Metres inside an edge as they are; outside it 0.5 at the foot of the wall `wall` metres wide, and on from there. */
const beyond = (x: number, wall: number): number => (x >= 0 ? x : x > -wall ? (0.5 * x) / wall : x + wall - 0.5);
const NONE: readonly Feature[] = [];
const NO_WALLS: readonly IceWall[] = [];

/** Lateral width of one band of mountain. The mountain repeats sideways band after band, each
 * one its own groomer, lines and features, so the face is endless in every direction. */
export const BAND = 200;

/**
 * The run starts on a summit: a peak at (SUMMIT_S, 0) standing SUMMIT_H above the slope, with a
 * flat top for the lift station, a steep drop-in face below it and the range falling away on all
 * sides. The rider spawns here.
 */
export const SUMMIT_S = 190;
/** Where the rider spawns: just over the summit's lip, on ~25 degrees, so leaning drops straight in. */
export const SPAWN_S = SUMMIT_S + 22;
/** Lateral of the spawn: the true peak, on top of the first freeride face (the lift arrives on its shoulder at 0). */
export const SPAWN_L = -200;
/**
 * The shelf the riders stand on: a wide, gentle field of powder cut into the crest behind the spawn,
 * its front edge square to the fall line, so a whole crew looks down the face side by side.
 * Along the spawn line it reaches SHELF_HALF to either side and SHELF_BACK up the hill.
 */
const SHELF_HALF = 46, SHELF_BACK = 52;
/** Its slope (about 4 degrees), and the slope the edge rolls over into (about 28). */
const SHELF_TILT = 0.07, SHELF_DROP = 0.53;
/** The roll from one to the other, metres down the hill from the spawn: the riders stand on the edge itself. */
const ROLL_FROM = -7, ROLL_TO = 10;
const SUMMIT_H = 150; // high enough to look down into the valley (the north-star view)
/** How far a band's features can reach past its centre (lane spread + widest build). */
const REACH = 165;
/** How many sections before its own the planting of a section reads (plantReady). */
const PLANT_BACK = 2;
/** Length of the stretch whose features featuresAt keeps at hand, m. */
const WIN = 32;

/**
 * The open-world course designer. The mountain is endless downhill and sideways: it repeats
 * across the fall line in bands, and in each band a groomed corridor wanders down with
 * ungroomed freeride on both sides, and park and freeride features are mixed side by side so the
 * rider chooses a line. Everything escalates with distance (roguelike difficulty) toward an end
 * zone where backcountry-scale park builds sit inside the freeride. All of it is a pure function
 * of (seed, s, lateral), so any chunk can be generated independently and in any order.
 */
export class FeaturePlacer implements RailProvider {
  private readonly cache = new Map<number, Feature[]>();
  private readonly treeCache = new Map<number, Tree[]>();
  private spline: ChunkGenerator['spline'] | null = null;
  private terrain: ChunkGenerator | null = null;
  private readonly railCache = new Map<number, Rail>();
  private readonly nearList: Rail[] = [];
  private readonly loc = new Float64Array(2);
  private hintS = 0;
  private obstacleHint = 0;
  private readonly w = new Float64Array(2);
  private readonly scratch: Feature[] = [];

  constructor(
    private readonly seed: number,
    readonly sectionLength = 260,
    /** Half-width of the rideable descent (beyond it the terrain banks up into the valley walls). */
    readonly rideHalf = 90,
    /**
     * false (the game): the whole mountain is backcountry. true: the earlier resort layout, with
     * pistes, lifts and park lanes on two bands of every three (kept for its tests and for reuse).
     */
    readonly resortMode = false,
  ) {
    const noise = (n: number): CellNoise => new CellNoise(seed + n);
    this.n0 = noise(0); this.n7 = noise(7); this.n53 = noise(53); this.n57 = noise(57); this.n71 = noise(71);
    this.n73 = noise(73); this.n75 = noise(75); this.n77 = noise(77); this.n79 = noise(79); this.n81 = noise(81);
    this.n83 = noise(83); this.n85 = noise(85); this.n87 = noise(87); this.n89 = noise(89); this.n91 = noise(91);
    this.n93 = noise(93); this.n95 = noise(95); this.n131 = noise(131); this.n133 = noise(133);
  }

  private tunnelField: Tunnels | null = null;
  /** The tunnels through the mountain (laid into every chunk's heights by the decorate pass). */
  get tunnels(): Tunnels { return (this.tunnelField ??= new Tunnels(this, this.seed)); }

  /** Ground that must stay clear (the pass roads): no features, trees or rocks are placed on it. */
  private keepOut: ((s: number, l: number, margin: number) => boolean) | null = null;

  /**
   * Keep features, trees and rocks off some ground (the pass roads: `roads.onRoad`). The test
   * must depend only on the seed, never on terrain heights. Drops whatever was already placed.
   */
  setKeepOut(test: ((s: number, l: number, margin: number) => boolean) | null): void {
    this.keepOut = test;
    this.cache.clear();
    this.laidCache.clear();
    forgetChains(this);
    this.treeCache.clear();
    this.rockCache.clear();
    this.railCache.clear();
    this.kickCache.clear();
    this.kickKey = NaN;
    this.atS = NaN;
    this.winSt[0] = this.winSt[1] = NaN;
  }

  /** True if a feature's footprint (run-in to landing, plus a margin) touches kept-out ground. */
  blocked(f: Feature, margin = 6): boolean {
    const keep = this.keepOut;
    if (!keep || f.kind === 'glade') return false; // (a glade's trees are checked one by one)
    const half = f.width / 2;
    const end = f.length + 10;
    for (let u = -10; ; u = Math.min(u + 4, end)) {
      for (const dl of [-half, 0, half]) if (keep(f.s + u, f.lateral + dl, margin)) return true;
      if (u === end) return false;
    }
  }

  // --- Bands ---------------------------------------------------------------------------------

  /** Band index containing lateral l (band 0 is centred on l = 0). */
  bandOf(l: number): number {
    return Math.round(l / BAND);
  }

  /** Per-band seed; band 0 keeps the world seed so the centre band is unchanged. */
  private bandSeed(b: number): number {
    return b === 0 ? this.seed : hash2(this.seed ^ 0xba4d, b) >>> 0;
  }

  private static key(k: number, b: number): number {
    return k * 65536 + (b + 32768);
  }

  /**
   * The whole mountain is backcountry: every band is a freeride face, 200 m of open powder with
   * no piste, lift or park, only what the mountain makes (spines, cliffs, pillows, wind lips,
   * gullies, glades). In resort mode only every third band (…, -4, -1, 2, 5, …) is one.
   */
  isFreeride(b: number): boolean {
    return !this.resortMode || (((b % 3) + 3) % 3) === 2;
  }

  /** Deterministic 32-bit hash for band b (for designers that lay out a band's content). */
  bandRand(b: number, n: number): number {
    return hash2(this.bandSeed(b) ^ 0x9a4c, n) >>> 0;
  }

  bandCenter(b: number): number {
    return b * BAND;
  }

  /** Base slope pitch at s, radians (a typical 20 degrees before the terrain is attached). */
  /** Height of the run's own line at s (before the spline is known, a 0.35 slope). */
  runY(s: number): number {
    return this.spline ? this.spline.y(s) : -0.35 * s;
  }

  pitchAt(s: number): number {
    return this.spline ? this.spline.pitch(s) : 0.35;
  }

  // --- Terrain park ----------------------------------------------------------------------------

  /**
   * Lateral centre of band b's park lane: a straight groomed run beside the wandering piste, on
   * the side away from the lift. The piste swings over to touch it and away again, so the park
   * is always a traverse away and never in the way.
   */
  parkLateral(b: number): number {
    const liftSide = Math.sign(this.liftLateral(b) - b * BAND) || 1;
    return b * BAND - liftSide * 74;
  }

  /** 1 on band b's park lane (it opens below the summit face), 0 off it; soft 4 m edge. */
  parkLane(s: number, l: number, b = this.bandOf(l)): number {
    if (this.isFreeride(b)) return 0;
    const on = smooth((s - (PARK_START_K * this.sectionLength - 30)) / 30);
    return on <= 0 ? 0 : on * smooth((PARK_HALF + 2 - Math.abs(l - this.parkLateral(b))) / 4);
  }

  /** The themed park zone of section k in band b (null above the park). */
  zone(k: number, b = 0): ZoneKind | null {
    return zoneOf(this, k, b);
  }

  // --- Course shape --------------------------------------------------------------------------

  /** Difficulty 0..1 at section k (reaches 1 around 7.8 km). */
  difficulty(k: number): number {
    // Backcountry is extreme from the first turn and full size by 3.5 km.
    return Math.min(1, (this.resortMode ? 0 : 0.55) + Math.max(0, k) / 30);
  }

  difficultyAt(s: number): number {
    return this.difficulty(s / this.sectionLength);
  }

  /** Lateral centre of band b's groomed corridor at s: it wanders across its band. */
  corridorCenter(s: number, b = 0): number {
    const c = this.corridor;
    if (s !== c[0] || b !== c[1]) {
      const p = (this.bandSeed(b) % 997) * 0.01;
      c[0] = s; c[1] = b;
      c[2] = b * BAND + 32 * Math.sin(s / 210 + p) + 12 * Math.sin(s / 67 + p * 2.3);
    }
    return c[2]!;
  }
  /** The last one asked for: s, band, centre. */
  private readonly corridor = new Float64Array([NaN, NaN, 0]);

  /** Half-width of the groomer: generous at the top, a narrow cat-track by the end zone. */
  corridorHalf(s: number): number {
    return 15 - 6 * this.difficultyAt(s);
  }

  /** 1 on the groomed corridor, 0 in ungroomed freeride (soft 4 m edge). */
  groomed(s: number, l: number): number {
    const b = this.bandOf(l);
    if (this.isFreeride(b)) return 0;
    return Math.max(smooth((this.corridorHalf(s) + 2 - Math.abs(l - this.corridorCenter(s, b))) / 4), this.parkLane(s, l, b));
  }

  /**
   * Snow surface: groomer on the pistes. Off-piste follows the wind: crests are scoured to wind
   * crust and ice, lee slopes and gully floors are loaded with powder, crud in between.
   */
  surfaceAt(s: number, l: number): SurfaceType {
    if (this.groomed(s, l) > 0.5) return 'groomer';
    if (this.waterAt(s, l) > 0.5) return 'water';
    if (this.onIceCliff(s, l)) return 'glacier';
    const d = this.difficultyAt(s);
    const r = this.ridge(s, l);
    const n = valueNoise2(this.seed + 41, s * 0.025, l * 0.025);
    const m = valueNoise2(this.seed + 43, s * 0.07, l * 0.07);
    if (this.isFreeride(this.bandOf(l))) return r > 0.93 && m > 0.3 ? 'windcrust' : 'powder'; // untracked face
    // Deep winter: powder is the rule. Only the most exposed crests are scoured, and crud is patchy.
    if (r > 0.88 && n < -0.25 + 0.35 * d) return 'ice';
    if (r > 0.82 || m > 0.74) return 'windcrust';
    if (r < 0.55) return 'powder'; // wind-loaded gullies, lee slopes and open faces
    return n > 0.45 ? 'crud' : 'powder';
  }

  /** Piste grade of band b's groomer: blue from the summit, red and black either side, mixed beyond. */
  grade(b: number): 'blue' | 'red' | 'black' {
    if (b === 0) return 'blue';
    if (b === 1) return 'red';
    if (b === -2 || this.isFreeride(b)) return 'black'; // (a freeride face has no piste; ungroomed counts as black)
    return (['blue', 'red', 'black'] as const)[hash2(this.bandSeed(b), 0x67ad) % 3]!;
  }

  /**
   * Snowpack depth in metres: knee-deep off-piste powder with gentle wind-formed pillows around
   * a 65 cm average. Groomers stay firmly packed beneath a thin top layer.
   */
  snowDepth(s: number, l: number): number {
    // Open water carries no snow; its banks thicken back to the full pack.
    const depth = this.looseSnow(s, l) * (this.resortMode || !this.isFreeride(this.bandOf(l)) ? 1 : 1 - this.pondBlendAt(s, l));
    return this.resortMode ? depth : this.kickerSnow(s, l, depth);
  }

  /** The snowpack before a crew packs a kicker's track into it, m (seed only: it asks for no hit, so hits can be designed on it). */
  looseSnow(s: number, l: number): number {
    const g = this.groomed(s, l);
    const pillow = 0.5 + valueNoise2(this.seed + 97, s * 0.07, l * 0.07) * 0.375 + valueNoise2(this.seed + 101, s * 0.15, l * 0.12) * 0.125;
    // Tree powder and the shredverse carry the deepest snow on the mountain.
    const fz = this.resortMode ? null : this.freeZone(Math.floor(s / this.sectionLength), this.bandOf(l));
    const deep = fz === 'japan' ? 0.3 : fz === 'shredverse' ? 0.35 : 0;
    const offPiste = 0.55 + pillow * 0.2 + deep;
    return g * 0.04 + (1 - g) * offPiste;
  }

  // --- Backcountry kickers -----------------------------------------------------------------

  /** The bare ground's offset from the spline before any feature: the snowfield plus the landforms (seed only). */
  groundOffset(s: number, l: number): number {
    return this.n0.at(s * 0.02, l * 0.02) * 1.2 + this.n7.at(s * 0.08, l * 0.08) * 0.25 + this.mountainRelief(s, l); // (baseOffsetOf)
  }

  /**
   * The same as the course is laid out on it. No hit is ever moved: where the snow of a side is put right after its
   * hits were laid (a wall taken away, a climb smoothed), the designers go on reading it as it was, and the hits
   * stand on the new snow in their old places. What they are drawn and ridden on is groundOffset.
   */
  laidOffset(s: number, l: number): number {
    this.laying = true;
    const h = this.groundOffset(s, l);
    this.laying = false;
    return h;
  }
  /** What hit f adds to the ground (heightAt) as the course is laid out on it: a kicker is dug level into the hill it was laid on. */
  laidHeight(f: Feature, u: number, l: number): number {
    this.laying = true;
    const h = this.heightAt(f, u, l);
    this.laying = false;
    return h;
  }
  /** mountainRelief is asked for the ground of the layout. */
  protected laying = false;

  private readonly kickCache = new Map<number, readonly Feature[]>();
  private kickKey = NaN;
  private kickNow: readonly Feature[] = NONE;

  /**
   * The backcountry kickers of section k on face b. Each lies wholly inside its own section and
   * face, so one short list answers every question about a point (asked many times a physics step).
   */
  /** True once section (k, b) has been laid out (asking for it then costs nothing). */
  sectionReady(k: number, b: number): boolean {
    return this.cache.has(FeaturePlacer.key(k, b));
  }

  kickers(k: number, b: number): readonly Feature[] {
    if (k < 1 || this.resortMode) return NONE;
    const key = FeaturePlacer.key(k, b);
    if (key === this.kickKey) return this.kickNow;
    let list = this.kickCache.get(key);
    if (!list) {
      this.section(k, b);
      list = this.kickCache.get(key) ?? NONE;
    }
    this.kickKey = key;
    this.kickNow = list;
    return list;
  }

  /** The backcountry kicker whose footprint (run-in to the end of the landing, plus a margin) holds (s, l). */
  kickerAt(s: number, l: number, margin = 0): Feature | null {
    const k = Math.floor(s / this.sectionLength), b = this.bandOf(l);
    // (a kicker on the seam between two faces belongs to the lower-numbered one and reaches a little into the next)
    for (let near = 0; near < 2; near++) {
      if (near === 1 && l - b * BAND >= SEAM_REACH - BAND / 2) break;
      const list = this.kickers(k, b - near);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!, u = s - f.s;
        if (u > -margin && u < f.length + margin && Math.abs(l - f.lateral) < f.width / 2 + margin) return f;
      }
    }
    return null;
  }

  /** Does (s, l) lie on the landing of a natural drop that is dug less deep than it was (softenRunouts)? */
  softAt(s: number, l: number): boolean {
    const k = Math.floor(s / this.sectionLength), b = this.bandOf(l);
    for (let j = k - 1; j <= k; j++) for (let c = b - 1; c <= b + 1; c++) {
      if (!this.sectionReady(j, c)) continue;
      const list = this.section(j, c);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!;
        if ((f.dig ?? 1) < 1 && s > f.s + f.inRun && s < f.s + f.length && Math.abs(l - f.lateral) < f.width / 2 + 8) return true;
      }
    }
    return false;
  }

  /**
   * 0..1 on the snow a crew has worked: the run-in track and the wedge, one width all the way, ending
   * just behind the lip; `edge` is how far it fades out to the sides.
   */
  private kickerWorked(f: Feature, u: number, dl: number, edge: number): number {
    const v = u - f.inRun;
    if (u <= 0 || v >= 1.5) return 0;
    const track = f.runIn!;
    // (one width from the top of the run-in to the lip: the track runs straight into the wedge, sides parallel)
    const w = wedgeHalf(f) + 0.4;
    return smooth(u / Math.min(6, 0.5 * track)) * (v < 0 ? 1 : 1 - v / 1.5) * this.fade(dl, w, edge);
  }

  /**
   * The dig carried on past the lip: where the hill leans across a kicker, its high side was cut level
   * up to the lip and stood again 1.5 m behind it, a wall as tall as the cut right in the flight (2.6 m
   * at the first big one, it stopped whoever drifted onto it). Here the cut runs out over the
   * next metres instead. It only ever digs, and nothing down the kicker's middle, where riders fly
   * and land. (The ground alone knows, like wallEase: hits are laid out as before.)
   */
  private flightCut(f: Feature, u: number, l: number): number {
    // (a campaign track's own kicker stands on snow its track has levelled already)
    if (f.kind !== 'stepDown' || f.runIn === undefined || f.sculpt || f.wedge !== undefined || f.land) return 0;
    const v = u - f.inRun, dl = l - f.lateral, w = wedgeHalf(f) + 0.4;
    if (v <= 0 || v >= CUT_OUT || Math.abs(dl) >= w + CUT_EDGE) return 0;
    const high = this.mountainRelief(f.s + u, l) - this.mountainRelief(f.s + u, f.lateral);
    if (high <= 0) return 0;
    const cut = smooth((CUT_OUT - v) / (CUT_OUT - 6)) * this.fade(dl, w, CUT_EDGE);
    return -high * Math.max(0, cut - this.kickerWorked(f, u, dl, 2.5));
  }

  /**
   * What a backcountry kicker adds to the ground: the wedge, and under run-in and wedge the hill
   * dug level across. Hardly any of this mountain lies level, so the crew cuts the track into
   * the slope on its high side and builds it up on the low one: the rider comes in flat-based
   * and leaves the lip square however the face leans.
   */
  private kickerHeight(f: Feature, u: number, l: number, wedge = true): number {
    if (f.sculpt) return 0; // (a monster's snow is shaped in decorateSteps, after everything else)
    const dl = l - f.lateral, half = wedgeHalf(f), ad = Math.abs(dl);
    if (f.land && u > f.inRun) return this.landingHeight(f, u, l, dl, wedge);
    if (ad >= half + 4) return 0;
    // (clean-cut side walls, the way a crew shapes it: they throw a crisp shadow beside the ramp)
    let h = wedge ? kickerProfile(f, u) * wedgeAcross(f, dl) : 0;
    const m = this.kickerWorked(f, u, dl, 2.5);
    if (m > 0) h += (this.mountainRelief(f.s + u, f.lateral) - this.mountainRelief(f.s + u, l)) * m;
    // The snow dug out of the track is thrown up either side: two low berms line the run-in and
    // the wedge, so the build reads from the top of the pitch, a line drawn on the white.
    const x = ad - half - 1.4;
    if (u > 0 && u < f.inRun + 0.5 && x > -1.2 && x < 1.2) h += 0.55 * (1 - Math.abs(x) / 1.2) ** 1.5 * smooth(u / 6) * smooth((f.inRun + 0.5 - u) / 2);
    return h;
  }

  /** Past the lip of a kicker with a built landing: the wedge's cut face, and the landing, heaped up and level across. */
  private landingHeight(f: Feature, u: number, l: number, dl: number, wedge: boolean): number {
    // (it starts behind the lip no wider than the wedge and opens out below it: whoever rides by beside the wedge meets no step)
    const v = u - f.inRun, open = smooth(v / LAND_OPEN), w = Math.min(LAND_HALF, wedgeHalf(f) - 1);
    const bank = this.fade(dl, w + (LAND_HALF - w) * open, Math.min(f.landEdge![dl < 0 ? 0 : 1], 1.5 + LAND_SIDES * v)), level = Math.max(this.kickerWorked(f, u, dl, 2.5), bank * landingLevel(v, f.land!.length - 1));
    const h = (wedge ? kickerProfile(f, u) * wedgeAcross(f, dl) : 0) + landingRise(f, v) * bank;
    // (the dig on the high side runs out over the next metres, as in flightCut: ended at the lip it left a wall as tall as the cut)
    const cut = v < CUT_OUT ? smooth((CUT_OUT - v) / (CUT_OUT - 6)) * this.fade(dl, wedgeHalf(f) + 0.4, CUT_EDGE) : 0;
    if (level <= 0 && cut <= 0) return h;
    const across = this.mountainRelief(f.s + u, f.lateral) - this.mountainRelief(f.s + u, l);
    return h + across * (across < 0 ? Math.max(level, cut) : level);
  }

  /**
   * The snow around a backcountry kicker: its run-in and wedge are boot-packed and shovelled
   * (a firm track sunk into the powder, widening onto the ramp), and its landing is the deepest
   * untouched snow on the slope.
   */
  /**
   * How firmly a crew packed the snow at (s, l), 0..1: a backcountry kicker's sidestepped run-in,
   * its ramp and lip (drawn smoother, with faint sidestep ridges, like a groomer). 0 elsewhere.
   */
  /**
   * How much of the snow at (s, l) is a kicker's wedge standing on its ground (the rest is the
   * ground), m. The heightfield is laid without it (decorateSteps) and ChunkGenerator adds it at the very
   * point it is asked for: on a grid of a metre the walls came out ragged and the lip a hand's breadth off.
   */
  readonly kickerWedge = (s: number, l: number): number => {
    if (this.resortMode) return 0;
    const k = Math.floor(s / this.sectionLength), b = this.bandOf(l);
    for (let near = 0; near < 2; near++) {
      if (near === 1 && l - b * BAND >= SEAM_REACH - BAND / 2) break; // (see kickerAt)
      const list = this.kickers(k, b - near);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!, u = s - f.s, dl = l - f.lateral;
        if (u <= f.runIn! || u >= f.inRun + (f.sculpt ? M_FACE : LIP_FACE)) continue;
        const h = f.sculpt ? monsterWedge(f, u, dl) : kickerProfile(f, u) * wedgeAcross(f, dl);
        if (h > 0) return h;
      }
    }
    return 0;
  };

  /**
   * Where on a kicker (s, l) lies, for the blue its crew sprayed along its edges into the snow (render/SnowMaterial).
   * out[0] tells the way to the lip: 1 on it, a metre up the ramp 2, at the foot of the face behind it 0.5; out[1] the
   * same to the side walls: 1 on their edge, 2 a metre in, 0.5 at their foot; out[2]: 0..1, how much there is to mark (the ramp stands clear of its run-in). All 0 off a kicker.
   */
  kickerEdge(s: number, l: number, out: Float32Array): Float32Array {
    out[0] = out[1] = out[2] = out[3] = 0;
    if (this.resortMode) return out;
    const k = Math.floor(s / this.sectionLength), b = this.bandOf(l);
    for (let near = 0; near < 2; near++) {
      if (near === 1 && l - b * BAND >= SEAM_REACH - BAND / 2) break; // (see kickerAt)
      const list = this.kickers(k, b - near);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!, u = s - f.s, wall = wallFall(f);
        if (u <= f.runIn! || u >= f.inRun + 1) continue;
        const v = beyond(f.inRun - u, LIP_FACE), x = beyond(wedgeHalf(f) - wall - Math.abs(l - f.lateral), wall);
        if (v <= -1 || x <= -1) continue;
        const rise = wedgeRise(f, Math.min(u, f.inRun)), up = Math.min(1, Math.max(0, (rise - 0.1) / 0.25));
        if (rise <= out[3]!) continue;
        out[0] = 1 + Math.min(1, v); out[1] = 1 + Math.min(1, x); out[2] = up; out[3] = rise;
      }
    }
    return out;
  }

  kickerPacked(s: number, l: number): number {
    if (this.resortMode) return 0;
    const k = Math.floor(s / this.sectionLength), b = this.bandOf(l);
    for (let near = 0; near < 2; near++) {
      if (near === 1 && l - b * BAND >= SEAM_REACH - BAND / 2) break; // (see kickerAt)
      const list = this.kickers(k, b - near);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!, u = s - f.s;
        if (u <= 0 || u >= f.inRun + 1.5) continue;
        if (f.sculpt) { const m = monsterBlend(f, u, l - f.lateral) * (u < f.inRun ? 1 : 1 - (u - f.inRun) / 1.5); if (m > 0) return m; continue; }
        if (Math.abs(l - f.lateral) > f.width / 2 + 4) continue;
        const m = this.kickerWorked(f, Math.min(u, f.inRun - 0.01), l - f.lateral, 1.5) * (u < f.inRun ? 1 : 1 - (u - f.inRun) / 1.5);
        if (m > 0) return m;
      }
    }
    return 0;
  }

  /** The snow down a kicker's middle, v metres past its lip (before it: its packed track) and `left` metres above the end of its landing, m (see kickerSnow). */
  landingSnow(s: number, l: number, v: number, left: number): number {
    const d = this.looseSnow(s, l) + (v > 1.5 ? 0.4 * smooth((v - 1.5) / 8) * smooth(left / 10) : 0);
    return v < DEEP_BELOW ? d + (Math.min(d, PACKED) - d) * (v < 0 ? 1 : 1 - smooth(v / DEEP_BELOW)) : d;
  }

  private kickerSnow(s: number, l: number, depth: number): number {
    const k = Math.floor(s / this.sectionLength), b = this.bandOf(l);
    let add = 0, pack = 0, firm = 0;
    for (let near = 0; near < 2; near++) {
      if (near === 1 && l - b * BAND >= SEAM_REACH - BAND / 2) break; // (see kickerAt)
      const list = this.kickers(k, b - near);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!, u = s - f.s;
        if (u <= 0 || u >= f.length) continue;
        const dl = l - f.lateral, half = f.width / 2;
        if (f.sculpt) {
          // A monster's run-in and wedge are packed smooth, its landing one even sheet of deep powder.
          const m = monsterBlend(f, u, dl);
          // (packed in from the powder over its first 16 m: the rider rises out of the deep snow onto the track, no step)
          // (and back to powder over the metres behind the lip: at once, it stood a step of 0.85 m in the way of whoever rides off beside it)
          const past = u - f.inRun - 1;
          if (m > 0 && past < 4) pack = Math.max(pack, m * smooth(Math.min(1, u / 16)) * (past < 0 ? 1 : 1 - smooth(past / 4)));
          if (m > 0 && past > 0) add = Math.max(add, 0.4 * m * smooth(past / 8));
          continue;
        }
        if (Math.abs(dl) > half + 8) continue;
        const v = u - f.inRun, below = f.wedge === undefined ? DEEP_BELOW : DEEP_BESIDE; // metres past the lip (a campaign track keeps the snow its times were ridden on)
        // (packed firm on the run-in, ramp and lip; back to powder over the cut face and the knuckle)
        if (v < DEEP_BESIDE) firm = Math.max(firm, this.kickerWorked(f, Math.min(u, f.inRun - 0.01), dl, 1.5) * (v <= 0 ? 1 : 1 - smooth(v / (below + (DEEP_BESIDE - below) * smooth((Math.abs(dl) - wedgeHalf(f) + 1) / 1.5)))));
        if (v > 1.5) add = Math.max(add, 0.4 * smooth((v - 1.5) / 8) * smooth((f.length - u) / 10) * this.fade(dl, half + 2, 6));
      }
    }
    // Where kickers overlap, every one counts: the most packed track and the deepest landing sheet.
    // (Taking the first kicker found, the snow stepped wherever its footprint ended inside another's.)
    const d = depth + add, m = d + (Math.min(d, MONSTER_PACKED) - d) * pack;
    return m + (Math.min(m, PACKED) - m) * firm;
  }

  // --- Landforms ---------------------------------------------------------------------------

  // (the relief is read point after point down a line or along a row: each noise keeps its last cell, and what only depends on s its last row)
  private readonly n0: CellNoise; private readonly n7: CellNoise; private readonly n53: CellNoise; private readonly n57: CellNoise; private readonly n71: CellNoise;
  private readonly n73: CellNoise; private readonly n75: CellNoise; private readonly n77: CellNoise; private readonly n79: CellNoise; private readonly n81: CellNoise;
  private readonly n83: CellNoise; private readonly n85: CellNoise; private readonly n87: CellNoise; private readonly n89: CellNoise; private readonly n91: CellNoise;
  private readonly n93: CellNoise; private readonly n95: CellNoise; private readonly n131: CellNoise; private readonly n133: CellNoise;

  /** Domain warp: bends every landform so ridges and gullies meander like water, never straight. */
  private warp(s: number, l: number, out: Float64Array): Float64Array {
    out[0] = s + 35 * this.n73.at(s / 310, l / 310);
    out[1] = l + 55 * this.n71.at(s / 260, l / 260);
    return out;
  }
  private readonly wp = new Float64Array(2);

  /**
   * Drainage pattern 0..1: 1 on ridge crests, 0 in gully floors. Ridges and gullies run down the
   * fall line (stretched ~5x along it), the way meltwater carves a real face, and a finer second
   * set of spurs branches off the big ones.
   */
  ridge(s: number, l: number): number {
    const w = this.warp(s, l, this.wp);
    const a = 1 - Math.abs(this.n75.at(w[1]! / 120, w[0]! / 900));
    const b = 1 - Math.abs(this.n77.at(w[1]! / 46, w[0]! / 340));
    return Math.min(1, Math.max(0, (a * a * 0.75 + b * b * 0.25 - 0.15) / 0.75));
  }

  /** How much of the landform relief survives here: pistes are smoothed, freeride is raw. */
  private natural(s: number, l: number): number {
    const b = this.bandOf(l);
    const off = Math.abs(l - this.corridorCenter(s, b)) - this.corridorHalf(s);
    let x = off;
    // The park lane is cut and shaped like a piste (fading in where it opens below the summit face).
    if (s > PARK_START_K * this.sectionLength - 90) {
      const open = 35 * (1 - smooth((s - (PARK_START_K * this.sectionLength - 90)) / 90));
      // (A park lane sits near its band's edge, so the neighbours' lanes count too: no seam between bands.)
      for (let q = b - 1; q <= b + 1; q++) {
        if (this.isFreeride(q)) continue;
        const px = Math.abs(l - this.parkLateral(q)) - PARK_HALF + open;
        if (px < x) x = px;
      }
    }
    // A freeride face keeps its relief; only its central fall line is eased a little.
    if (this.isFreeride(b)) return Math.min(0.8 + 0.2 * smooth(off / 35), 0.45 + 0.55 * smooth(x / 35));
    return 0.45 + 0.55 * smooth(x / 35); // a groomer is cut into the slope, banking out over ~35 m
  }

  /**
   * Mountain relief added to the base slope: big ridge/gully drainage, benches (flatter shelves
   * that roll over into steeper pitches, where features naturally sit) and small lumps off-piste.
   * Everything grows with difficulty: the mountain gets bigger the further you go.
   */
  mountainRelief(s: number, l: number): number {
    const d = this.difficultyAt(s);
    const nat = this.natural(s, l);
    // Scale is big from the first metre (the features, not the mountain, carry the difficulty curve).
    // Freeride faces are wilder: 0 at the band's edges (so neighbours meet seamlessly), 1 at its heart.
    const fb = this.bandOf(l);
    const fw = this.isFreeride(fb) ? Math.cos((Math.PI * (l - fb * BAND)) / BAND) ** 2 : 0;
    const r = this.ridge(s, l);
    const ridge = (r - 0.45) * (16 + 14 * d) * (1 + 0.3 * fw);
    // Valley-flank erosion runnels & craggy strata shoulders (purely continuous in (s, l), fading in
    // across the outer valley flanks so central pistes, bowls and jump landings stay bit-exact).
    const flankMask = smooth((Math.abs(l) - 420) / 260) * (1 - this.groomed(s, l)) * nat;
    let erosion = 0;
    if (flankMask > 0) {
      const w = this.wp; // (as ridge() left it: the warp at s, l)
      const runnel = (1 - Math.abs(this.n81.at(w[1]! / 24, w[0]! / 180))) ** 1.6;
      const strataStep = this.n89.at((w[1]! * 0.7 + w[0]! * 0.25) / 30, w[0]! / 210);
      erosion = ((runnel - 0.42) * (2.8 + 2.2 * d) * smooth((r - 0.30) / 0.35) + strataStep * 1.4 * r * r) * flankMask;
    }
    // Benches: a gentle sinusoidal step down the fall line, phase-warped across the face.
    const x = s / 230 + 0.35 * this.n79.at(s / 600, l / 200);
    // Momentum: a bench may flatten the slope but never tip it uphill (no basins that strand the
    // rider), so its pitch change stays under half the base pitch.
    const row = this.benchRow;
    if (s !== row[0]) {
      row[0] = s;
      row[1] = Math.min(1.2 + 4.5 * d, (0.5 * Math.tan(this.spline ? this.spline.pitch(s) : 0.14) * 230) / (2 * Math.PI));
    }
    const amp = row[1]!;
    const bench = amp * Math.sin(2 * Math.PI * x);
    const off = 1 - this.groomed(s, l);
    const mid = this.n53.at(s * 0.06, l * 0.05) * (0.5 + 1.0 * d) * (1 + 0.8 * fw);
    const small = this.n57.at(s * 0.2, l * 0.2) * 0.25;
    const rest = this.macro(s, l) + this.longWave(s, l) + (fw > 0 ? this.bowl(s, fb, fw) + this.fluting(s, l, fb) * fw : 0) + ridge * nat + erosion + bench * (0.6 + 0.4 * nat) + (mid + small) * off;
    return this.summit(s, l) + rest * this.summitFlat(s, l);
  }

  /** The last row's bench height: s, amplitude (NaN: forgotten, the run's pitch has changed). */
  private readonly benchRow = new Float64Array([NaN, 0]);

  /**
   * The long run: past the first kilometre the whole face rolls through stages about a kilometre
   * long, steep headwalls (up to 8 degrees over the base pitch) easing onto shelves and breaking
   * away again, each of a different length and strength, so no two kilometres ride alike and
   * the horizon keeps dropping out of sight. Never enough to tip the fall line uphill.
   */
  private stageX(s: number, l: number): number {
    return s / 1150 + 0.5 * this.n131.at(s / 2900, l / 1400);
  }

  /**
   * Where a point sits on its stage of the mountain: 'steep' on the headwall, 'mellow' on the
   * shelf below it, 'mid' on the rollovers between (null above 1.3 km, before the stages begin).
   * The worlds follow it the way they do on a real mountain: spines, couloirs and cliffs on the
   * headwalls, bowls and ridges on the rollovers, pillows and tree powder on the shelves.
   */
  stageAt(s: number, l: number): 'steep' | 'mid' | 'mellow' | null {
    if (this.resortMode || s < 1300) return null;
    const c = Math.cos(2 * Math.PI * this.stageX(s, l)); // slope of the stage wave: negative = falling away
    return c < -0.45 ? 'steep' : c > 0.45 ? 'mellow' : 'mid';
  }

  private longWave(s: number, l: number): number {
    if (this.resortMode) return 0;
    const on = smooth((s - 900) / 900);
    if (on <= 0) return 0;
    const x = this.stageX(s, l);
    const strength = 0.55 + 0.45 * this.n133.at(s / 4300, l / 2000) + 0.25 * smooth((s - 3500) / 6000);
    return 34 * on * Math.min(1.15, Math.max(0.35, strength)) * Math.sin(2 * Math.PI * x);
  }

  /**
   * The bare face of a cliff, rock band or couloir wall and the lip above it, 0..1 (wind and gravity
   * strip them): glacier ice, which the renderer paints there whatever the mesh's slope (TileBaker).
   */
  rockFaceAt(s: number, l: number): number {
    let m = 0;
    const list = this.featuresAt(s, l);
    for (let i = 0; i < list.length; i++) if (!list[i]!.ice) m = Math.max(m, this.bareFace(list[i]!, s, l));
    return m;
  }

  private bareFace(f: Feature, s: number, l: number): number {
    if (f.kind === 'couloir') {
      // Couloir walls are bare where they stand steepest, snow at their foot and on top.
      const a = Math.abs(l - f.lateral) - f.width / 2, us = s - f.s;
      if (a <= 0.5 || a >= 9 || us <= 10 || us >= f.length - 10) return 0;
      const rag = 0.85 + 0.3 * valueNoise2(this.seed + 139, s * 0.3, l * 0.5);
      return Math.min(1, rag * Math.sin((Math.PI * (a - 0.5)) / 8.5) ** 0.6);
    }
    // (Steps under 2.5 m are buried: pillows and poppers stay white.)
    if ((f.kind !== 'cliff' && f.kind !== 'rockBand') || f.height < 2.5) return 0;
    const u = s - f.s - f.inRun;
    const below = 4 + f.height * 0.25; // (the drawn mesh smears the face over a few metres; where riders land it is snow)
    if (u < -2 || u > below) return 0;
    const dl = l - f.lateral;
    let lat = f.kind === 'cliff' ? this.fade(dl, f.width / 2 - 1, 3) : this.fade(dl, f.width / 2 - 2, 6);
    if (f.kind === 'rockBand') lat *= 1 - this.fade(l - f.gapA, 5, 4) - this.fade(l - f.gapB, 6, 4) * 0.999;
    // Ragged edges, and snow-filled ledges breaking the band up.
    const rag = 0.9 + 0.25 * valueNoise2(this.seed + 137, s * 0.5, l * 0.22);
    return Math.min(1, Math.max(0, lat) * rag * (u < 0 ? 1 + u / 2 : 1 - (u / below) ** 3));
  }

  /**
   * Is the board on the ice of a cliff's face or a couloir's wall? From the lip down only: the run
   * to the lip and the take-off are snow, as they always were.
   */
  private onIceCliff(s: number, l: number): boolean {
    if (this.resortMode) return false;
    const list = this.featuresAt(s, l);
    for (let i = 0; i < list.length; i++) {
      const f = list[i]!;
      if ((f.kind === 'couloir' || s >= f.s + f.inRun) && this.bareFace(f, s, l) > 0.5) return true;
    }
    return false;
  }

  /**
   * Ponds and lakes: a flat sheet of open water (the feature's deck, between an upstream and a
   * downstream bank of inRun and landing metres). The decorate pass levels the ground under it,
   * blends the banks back into the face and sinks the water POND_SINK below its snowy shore, the
   * way a tarn lies in its basin below the rim. The shoreline is a lobed, kidney-bent blob of its
   * own for every pond (a few waves round its centre and a ragged edge), never a rounded square.
   * `depth` runs 0 at the shore to 1 out in the deep middle (the snow shader colours by it), `sink`
   * from 0 at the top of the shore bank to 1 at the waterline.
   */
  private readonly pond = { blend: 0.5, water: 0.5, depth: 0, sink: 0 }; // (reused: read it before the next call)
  private pondShape(f: Feature, s: number, l: number): { blend: number; water: number; depth: number; sink: number } {
    const out = this.pond;
    out.blend = out.water = out.depth = out.sink = 0;
    const u = s - f.s, dl = Math.abs(l - f.lateral);
    const PB = Math.min(10, f.inRun); // lateral bank (a little tarn's as narrow as its ends)
    const w = f.width / 2;
    if (u <= 0 || u >= f.length || dl >= w + PB || !this.terrain || !this.pondFits(f, this.terrain)) return out;
    // The shoreline: q is 1 on it, less on the water.
    // (its own lobes from its id: three phases of 5 bits, four sizes of 3 bits)
    const h = hash2(this.seed ^ 0x7a12, f.id), TAU = Math.PI * 2 / 31;
    const bend = (((h >>> 23) & 7) / 7 - 0.5) * 0.2; // (a kidney: the far ends curl one way)
    const y = (l - f.lateral) / w;
    const x = (u - f.inRun) / f.deck * 2 - 1 + bend * (y * y - 0.35);
    const a = Math.atan2(y, x), r = Math.hypot(x, y);
    const R0 = 0.82 + 0.08 * ((h >>> 14) & 7) / 7 * Math.cos(2 * a + (h & 31) * TAU)
      + 0.07 * ((h >>> 17) & 7) / 7 * Math.cos(3 * a + ((h >>> 5) & 31) * TAU)
      + 0.03 * ((h >>> 20) & 7) / 7 * Math.cos(5 * a + ((h >>> 10) & 31) * TAU);
    // (no lobe, kidney bend counted in, reaches the edge of the footprint: the big ones are squeezed
    // in softly, so the shore stays round and lobed instead of being cut straight)
    const R = R0 > 0.8 ? 0.8 + (R0 - 0.8) * 0.4 : R0;
    const q = r / R + 0.05 * valueNoise2(this.seed + 151, s * 0.2, l * 0.2);
    // Metres beyond the shoreline. The basin follows the water's own lobes: a narrow flat beach, then
    // the bank, as long as the feature's bank up and down the fall line and PB at the sides (no
    // rectangle of levelled snow round it), fading to nothing at the feature's footprint.
    const cx = x / Math.max(r, 1e-6), cy = y / Math.max(r, 1e-6), axial = cx * cx;
    const out1 = (q - 1) * R * Math.hypot(cx * f.deck / 2, cy * w);
    const bank = x > 0 ? f.landing : f.inRun;
    // The bank above the water keeps most of the face's own fall and only gives it up low down: eased in
    // evenly it stood as a wall there, and whoever came off its edge dropped onto the flat.
    const t = Math.max(0, Math.min(1, 1 - (out1 - 1.5) / (PB + (bank - PB) * axial))), even = smooth(t);
    out.blend = (cx < 0 ? even + (t ** 1.5 - even) * axial : even) * smooth(u / 2) * smooth((f.length - u) / 2) * smooth((w + PB - dl) / 2);
    const inDeck = u >= f.inRun && u <= f.inRun + f.deck;
    // (soft over a couple of metres: the 2 m mesh draws a smooth shore; a lobe that would reach past
    // the levelled flat fades out before its edge instead of being cut straight)
    const xr = Math.abs((u - f.inRun) / f.deck * 2 - 1);
    out.water = inDeck ? smooth((1 - q) / 0.22) * smooth((1 - xr) / 0.15) * smooth((1 - Math.abs(y)) / 0.15) : 0;
    out.depth = inDeck ? smooth((1 - q - 0.06) / 0.6) : 0;
    // The snow bank down to the water: POND_BANK metres wide at the sides, up and down the fall line
    // as long as the bank there, so a skimmer glides in and rides out on one smooth ramp.
    out.sink = smooth(1 - out1 / (POND_BANK + (bank - POND_BANK) * axial)) * out.blend;
    return out;
  }

  /** How deep the open water at (s, l) is, 0 at its shore to 1 in the deep middle (0 off the water). */
  waterDepthAt(s: number, l: number): number {
    if (this.resortMode) return 0;
    let m = 0;
    const list = this.featuresAt(s, l);
    for (let i = 0; i < list.length; i++) if (list[i]!.kind === 'pond') m = Math.max(m, this.pondShape(list[i]!, s, l).depth);
    return m;
  }

  /** Open water, 0..1 (1 on the water, 0 on its banks and everywhere else). */
  waterAt(s: number, l: number): number {
    if (this.resortMode) return 0;
    let m = 0;
    const list = this.featuresAt(s, l);
    for (let i = 0; i < list.length; i++) if (list[i]!.kind === 'pond') m = Math.max(m, this.pondShape(list[i]!, s, l).water);
    return m;
  }

  /** How far the ground at (s, l) is levelled toward a pond's water, 0..1. */
  pondBlendAt(s: number, l: number): number {
    let m = 0;
    const list = this.featuresAt(s, l);
    for (let i = 0; i < list.length; i++) if (list[i]!.kind === 'pond') m = Math.max(m, this.pondShape(list[i]!, s, l).blend);
    return m;
  }
  private readonly pondFit = new Map<number, boolean>();

  /**
   * Water only lies where the ground can hold it: about 23 degrees or gentler across the pond's
   * footprint. On a steeper face levelling it would dig a pit with a wall above and a dam below,
   * so there the snow simply carries on (the designers place ponds on every face they suit).
   */
  pondFits(f: Feature, gen: ChunkGenerator): boolean {
    let ok = this.pondFit.get(f.id);
    if (ok !== undefined) return ok;
    const H = (s: number) => gen.spline.y(s) + gen.baseOffset(s, f.lateral) + this.mountainRelief(s, f.lateral);
    ok = H(f.s) - H(f.s + f.length) <= 0.42 * f.length;
    if (this.pondFit.size > 512) this.pondFit.clear();
    this.pondFit.set(f.id, ok);
    return ok;
  }

  /**
   * True on the shredverse's snow-shaped hits (kickers, booters, hips and wall-ride walls): packed
   * snow that stays white however steep, where the renderer would otherwise show bare rock.
   */
  snowShapedAt(s: number, l: number): boolean {
    if (this.resortMode) return false;
    // A backcountry kicker's wedge is packed snow in every world.
    const kick = this.kickerAt(s, l, 4);
    if (kick && s < kick.s + kick.inRun + 3) return true; // (the dug track's banks and the wedge)
    if (this.freeZone(Math.floor(s / this.sectionLength), this.bandOf(l)) !== 'shredverse') return false;
    for (const f of this.featuresAt(s, l)) {
      if (!f.natural) continue;
      const u = s - f.s, dl = l - f.lateral;
      if (u < -1 || u > f.length + 1) continue;
      if (f.kind === 'quarter') {
        const x = dl * f.side + f.width / 2;
        if (x > -1 && x < f.inRun + 9) return true;
      } else if ((f.kind === 'tabletop' || f.kind === 'stepDown' || f.kind === 'hip') && Math.abs(dl) < f.width / 2 + 4) return true;
    }
    return false;
  }

  /**
   * How far the snow shaped into hits (snowShapedAt) reaches over the bare rock round them, 0..1: it runs out beside each along a
   * wandering line. (Ending with the hit's box it stood as a white square in a face of rock.)
   */
  shapedSnowRound(s: number, l: number): number {
    if (this.resortMode) return 0;
    const L = this.sectionLength, k = Math.floor(s / L), b = this.bandOf(l), seam = Math.min(1, (s - k * L) / 12, ((k + 1) * L - s) / 12);
    const shaped = this.freeZone(k, b) === 'shredverse';
    let m = 0;
    for (const f of this.section(k, b)) {
      let end = f.length + 1, mid = f.lateral, half = f.width / 2 + 4;
      if (f.runIn !== undefined) end = f.inRun + 3;
      else if (!shaped || !f.natural) continue;
      else if (f.kind === 'quarter') { half = (f.inRun + 10) / 2; mid += f.side * (half - 1 - f.width / 2); }
      else if (f.kind !== 'tabletop' && f.kind !== 'stepDown' && f.kind !== 'hip') continue;
      const d = Math.hypot(Math.max(0, f.s - s, s - f.s - end), Math.max(0, Math.abs(l - mid) - half));
      if (d >= SNOW_OUT) continue;
      const ragged = 6 * this.n83.at(s / 19, l / 19) + 3 * this.n85.at(s / 7, l / 7);
      m = Math.max(m, (1 - smooth((d + ragged) / SNOW_OUT)) * Math.min(seam, (SNOW_OUT - d) / 4));
    }
    return m;
  }

  /**
   * Glacier ice, 0..1: serac faces and the walls of crevasse slots show blue ice; the renderer
   * tints the snow there (only glacier worlds have any).
   */
  iceAt(s: number, l: number): number {
    if (this.resortMode || (!this.frozen(l) && this.freeZone(Math.floor(s / this.sectionLength), this.bandOf(l)) !== 'glacier')) return 0;
    let m = 0;
    for (const f of this.featuresAt(s, l)) {
      const u = s - f.s - f.inRun, dl = l - f.lateral;
      if (f.kind === 'cliff' && f.ice) {
        // The face only (and the cell the mesh smears it over): its landing is snow.
        if (u < -1.5 || u > 3.5) continue;
        const rag = 0.85 + 0.3 * valueNoise2(this.seed + 141, s * 0.4, l * 0.3);
        m = Math.max(m, this.fade(dl, f.width / 2 - 1, 3) * rag * (u < 0 ? 1 + u / 1.5 : 1 - smooth((u - 1.5) / 2)));
      } else if (f.kind === 'crevasse') {
        const g = f.slot ?? 3;
        if (u < -1.5 || u > g + 1.5) continue;
        m = Math.max(m, this.fade(dl, f.width / 2 - 4, 4) * (u < 0 ? 1 + u / 1.5 : u > g ? 1 - (u - g) / 1.5 : 1));
      }
    }
    return Math.min(1, m);
  }

  /** The freeride zone of section k in band b (null on piste bands). */
  freeZone(k: number, b: number): FreeZone | null {
    return freeZoneOf(this, k, b);
  }

  /**
   * Spine wall: in a 'spines' zone the face is fluted into knife-edged ribs about 22 m apart
   * and up to 7 m high, running down the fall line and wandering a little, the way a steep
   * maritime face sheds its snow.
   */
  /**
   * 1 on an Alaska spine wall, where wet maritime snow plasters faces far steeper than anywhere
   * else holds it (the flanks stay white to about 65 degrees), 0 elsewhere.
   */
  plasteredAt(s: number, l: number): number {
    if (this.resortMode) return 0;
    const L = this.sectionLength, k = Math.floor(s / L);
    if (this.freeZone(k, this.bandOf(l)) !== 'spines') return 0;
    return window1(s - k * L, L, 45);
  }

  private fluting(s: number, l: number, b: number): number {
    const L = this.sectionLength, k = Math.floor(s / L);
    if (this.freeZone(k, b) !== 'spines') return 0;
    const win = window1(s - k * L, L, 45);
    if (win <= 0) return 0;
    const ph = (l + 14 * this.n83.at(s / 110, l / 240)) / 22;
    const crest = 1 - Math.abs(Math.sin(Math.PI * ph));
    // The wall itself: a rollover at the top, then as much as 15 degrees steeper than the face around
    // it for 130 m, flutes up to 14 m deep (backcountry only; never enough to tip it uphill).
    const u = s - k * L;
    const wall = this.resortMode ? 0 : 34 * (u < 130 ? smooth(u / 130) : 1 - smooth((u - 130) / 130));
    const flutes = (this.resortMode ? 7.5 : 14) * win * crest ** 1.4 * (0.7 + 0.3 * this.n85.at(s / 60, l / 30));
    if (this.resortMode) return wall + flutes;
    // Sluff runnels: every sluff that pours off the crests cuts a groove down the flank, so each
    // spine's sides are ribbed with sharp little flutes about 4.5 m apart (the Alaska look). They
    // follow the fall line, run deepest just under the crest and fade out in the trough below,
    // where the sluff piles up smooth.
    const flank = Math.abs(Math.cos(Math.PI * ph));
    const rp = (l + 3 * this.n87.at(s / 38, l / 16)) / 4.5;
    const runnel = (1 - Math.abs(Math.sin(Math.PI * rp))) ** 2;
    return wall + flutes + 2.2 * win * flank * flank * runnel;
  }

  /** Length of one freeride bowl down the fall line: headwall, floor, then the lip into the next. */
  static readonly BOWL = 700;

  /** Where band b's bowls start (each band's are offset so neighbouring faces differ). */
  private bowlPhase(b: number): number {
    return this.bandSeed(b) % FeaturePlacer.BOWL;
  }

  /**
   * Freeride bowls: the face is scooped into a chain of amphitheatres, up to 30 m deep at its
   * heart with rims along the band's edges. Each bowl opens with a headwall about 7 degrees
   * steeper than the run and eases onto a floor about 7 degrees flatter (never uphill), then
   * rolls over the lip into the next one.
   */
  private bowl(s: number, b: number, fw: number): number {
    const row = this.bowlRow;
    if (s !== row[0] || b !== row[1]) {
      row[0] = s; row[1] = b;
      row[2] = 0.3 + 0.7 * Math.sin((Math.PI * (s + this.bowlPhase(b))) / FeaturePlacer.BOWL) ** 2;
      row[3] = smooth((s - 350) / 450);
    }
    return -30 * fw * row[2]! * row[3]!;
  }
  /** The last row's bowl: s, band, its depth along the face, how far the bowls have opened. */
  private readonly bowlRow = new Float64Array([NaN, NaN, 0, 0]);

  /**
   * A start for the dream run: the top of a bowl headwall on the first freeride face, far down
   * the mountain where difficulty is at its peak (steepest pitch, biggest drops and spines), on
   * the face's open fall line (clear of trees and rocks). `heading` is the fall-line heading at s
   * (travel direction is (sin h, -cos h)); it needs the terrain attached, else it is 0.
   */
  dreamStart(minS = 8000): { s: number; l: number; heading: number; band: number } {
    const band = -1, B = FeaturePlacer.BOWL, ph = this.bowlPhase(band);
    let s = Math.ceil((minS + ph) / B) * B - ph + 12; // just over the lip, where the headwall starts to fall away
    // Of the next four bowls, take the one whose headwall drops the most.
    const t = this.terrain;
    if (t) {
      let best = -Infinity;
      for (let n = 0, c = s; n < 4; n++, c += B) {
        const drop = t.heightLocal(c, this.corridorCenter(c, band)) - t.heightLocal(c + 150, this.corridorCenter(c + 150, band));
        if (drop > best) { best = drop; s = c; }
      }
    }
    const l = this.corridorCenter(s, band);
    return { s, l, heading: this.spline ? this.spline.heading(s, l) : 0, band };
  }

  /** Where the helicopter drops riders: clean peaks, no tunnel and no jump line on them. */
  get peaks(): readonly HeliPeak[] { return (this.drops ??= this.heliPeaks()); }
  protected heliPeaks(): HeliPeak[] { return heliPeaks(SPAWN_S, SPAWN_L); }
  private drops: HeliPeak[] | null = null;

  /** Summit dome: a peak, not an endless wall, so the rest of the range drops away beside it too. */
  summit(s: number, l: number): number {
    // Short, steep back side (so it really is a peak, falling away behind you as well), long face ahead.
    // The dome's crest sits 24 m past the spawn so its rise cancels the base pitch there: a level platform.
    // The summit is a ridge: the lift arrives on its shoulder (around lateral 0, where the pistes
    // start), and it climbs 70 m more to the true peak over the freeride face (w = 1). There the
    // face is taller, far longer and breaks away at once: steep within 30 m and for 600 m after.
    const line = this.summitLine;
    if (l !== line[0]) {
      line[0] = l;
      line[1] = smooth((-l - 70) / 130); // (the blue piste wanders to -59 at most: it stays on the shoulder)
      line[2] = Math.exp(-(((l + 100) / 450) ** 4));
    }
    const w = line[1]!;
    // On the peak the crest sits 26 m further back, so the spawn stands on the lip itself, on
    // about 28 degrees, looking straight down the face.
    const c = SUMMIT_S + 20 - 26 * w;
    const x = Math.abs(s - c) / (s < c ? 130 : 360 + 240 * w);
    const along = Math.exp(-(x ** (s < c ? 2 : 2 - 0.6 * w)));
    return (SUMMIT_H + 70 * w) * along * line[2]!;
  }
  /** The last line's summit: l, how much of the true peak it is on, its height across. */
  private readonly summitLine = new Float64Array([NaN, 0, 0]);

  /** 0.15 on the summit platform (smoothed for the station), 1 everywhere else. */
  private summitFlat(s: number, l: number): number {
    const q = ((s - SUMMIT_S) / 45) ** 2;
    return q > 40 ? 1 : 1 - 0.85 * Math.exp(-q - ((l + 100) / 300) ** 4); // (past 40 it is 1 to the last bit)
  }

  /**
   * Valley-scale shape, hundreds of metres across: broad spurs and bowls that the ridges and
   * gullies are carved into, so the face reads as a mountain from a distance. Gentle enough
   * (under ~3 degrees of extra tilt) that pistes ride straight over it.
   */
  macro(s: number, l: number): number {
    const a = this.n91.at(l / 650, s / 1500);
    const b = this.n93.at(l / 260 + 0.5 * a, s / 700);
    // Valley-scale secondary spurs & cirque shoulders across the outer flanks.
    const away = smooth((Math.abs(l) - 420) / 260);
    const spur = away > 0 ? ((1 - Math.abs(this.n95.at(l / 185 + 0.35 * b, s / 520))) - 0.55) * away : 0;
    return 26 * a + 8 * b + 5.5 * spur;
  }

  /** Lateral of the nearest crest (mode 1) or gully floor (mode -1) within `range` of l. */
  snapToLandform(s: number, l: number, mode: 1 | -1, range: number): number {
    let best = l, bv = -Infinity;
    for (let x = l - range; x <= l + range; x += 4) {
      const v = mode * this.ridge(s, x) - Math.abs(x - l) * 0.002;
      if (v > bv) { bv = v; best = x; }
    }
    return best;
  }

  // --- Lines and pacing --------------------------------------------------------------------

  /**
   * Lateral centre of line `lane` at s. Lane 0 is the groomer (park line); lanes -1 and +1 are
   * freeride lines either side. Features are strung along a line so it reads as a continuous run
   * of hits the rider can commit to, while the other lines stay visible side by side.
   */
  /** 1 where freeride line `lane` has merged back into the groomer, 0 where it runs its own way. */
  laneMerge(s: number, lane: number, b = 0): number {
    const p = (this.bandSeed(b) % 613) * 0.013 + lane * 1.7;
    return smooth((Math.cos((2 * Math.PI * s) / 900 + p) - 0.55) / 0.45);
  }

  laneCenter(s: number, lane: number, b = 0): number {
    const cc = this.corridorCenter(s, b);
    if (lane === 0) return cc;
    const p = (this.bandSeed(b) % 613) * 0.013 + lane * 1.7;
    const edge = b * BAND + (lane > 0 ? this.rideHalf - 16 : -(this.rideHalf - 16));
    const gap = this.corridorHalf(s) + 22;
    const base = lane > 0 ? cc + gap : cc - gap;
    // Wander between the groomer edge and the valley wall, never crossing either.
    // Lines braid like a river: they peel away from the groomer, run their own way, then merge
    // back to it every ~900 m (a regroup point where the rider can switch lines).
    const t = 0.5 + 0.5 * Math.sin(s / 170 + p);
    const merge = this.laneMerge(s, lane, b);
    const lo = Math.min(base, edge), hi = Math.max(base, edge);
    const away = lane > 0 ? t * 0.8 * (1 - merge) : 1 - t * 0.8 * (1 - merge);
    return lo + (hi - lo) * away;
  }

  /** True for the breather section closing each pacing wave: few, small, flowing features. */
  isBreather(k: number): boolean {
    return k >= WAVE && k % WAVE === WAVE - 1;
  }

  /** The section before each breather: the wave's climax, opened by a landmark drop. */
  isPeak(k: number): boolean {
    return k >= 2 && k % WAVE === WAVE - 2;
  }

  /** Pacing within a wave: 0.75 at the start, building to 1 at the peak section. */
  wavePhase(k: number): number {
    return this.isBreather(k) ? 0.5 : 0.75 + 0.25 * ((k % WAVE) / (WAVE - 2));
  }

  // --- Features ----------------------------------------------------------------------------

  /** Features in section k of band b, cached. More slots and bigger builds as difficulty rises. */
  section(k: number, b = 0): readonly Feature[] {
    const list = this.designed(k, b), got = this.softened.get(list);
    if (got) return got;
    const soft = this.soften(list);
    this.softened.set(list, soft);
    return soft;
  }
  private readonly softened = new WeakMap<readonly Feature[], readonly Feature[]>();
  /** The list with the landings that rise against the rider dug less deep: last of all, whatever is laid out round a hit goes by it as it was designed. */
  protected soften(list: readonly Feature[]): readonly Feature[] {
    return softenRunouts(list, (s, l) => this.runY(s) + this.groundOffset(s, l), (f, u, l) => this.heightAt(f, u, l));
  }

  /** The section's hits as they were designed. */
  private designed(k: number, b: number): readonly Feature[] {
    const key = FeaturePlacer.key(k, b), got = this.cache.get(key);
    if (got) return got;
    // What links the hits and the tunnels into lines goes in after both, on ground they left free
    // (FlowLines): nothing laid before moves, and the tunnels are laid out from laidOut alone.
    const laid = this.laidOut(k, b), tunnels = this.tunnels;
    tunnels.designing++;
    const flow = this.isFreeride(b) && !this.resortMode && k >= 1 ? designFlow(this, k, b) : NONE;
    tunnels.designing--;
    const list = flow.length ? [...laid, ...flow] : laid as Feature[];
    this.store(key, list);
    return list;
  }

  /** Section (k, b) as it is before a face's own character adds to it (GlacierFace): what the filled-in tunnels are laid out round. */
  lined(k: number, b: number): readonly Feature[] { return this.designed(k, b); }

  // --- A face of ice (MountainPlacer): nothing of it on the plain slope -----------------------------

  /** Does lateral l lie on a face that is a glacier: no trees, its rock is ice? */
  frozen(_l: number): boolean { return false; }
  /** Does it lie on a face with walls of its own (iceWalls), a glacier's or a canyon's? */
  walled(_l: number): boolean { return false; }
  /** Does it lie on the canyon side: its rock is black rock, its trees are few? */
  sandy(_l: number): boolean { return false; }
  /** Is the ground within `margin` metres of (s, l) the mountain's own, no track laid through it? */
  wildGround(_s: number, _l: number, _margin = 0): boolean { return true; }
  /** The walls of ice or black rock standing in section (k, b), sent over with it by the mountain thread (sectionReady answers for both). */
  iceWalls(_k: number, _b: number): readonly IceWall[] { return NO_WALLS; }
  /** What stands in the way of anybody who does not slide along the walls of ice: obstacleAt and those walls. */
  solidAt(x: number, z: number, radius: number, at?: number): 'tree' | 'rock' | 'obstacle' | null { return this.obstacleAt(x, z, radius, at); }
  /** Does a ball of `radius` at world (x, z), height `at`, touch a wall of ice or rock? */
  inWall(_x: number, _z: number, _radius: number, _at?: number): boolean { return false; }
  /** How deep that ball is in the wall (0: free of it), and in `out` the level way out, a unit vector in the world. */
  wallPush(_x: number, _z: number, _radius: number, _at: number, _out: Vector3): number { return 0; }

  private readonly laidCache = new Map<number, Feature[]>();

  /** Section (k, b) without its flow hits (Feature.flow): everything the tunnels are laid out round. */
  laidOut(k: number, b = 0): readonly Feature[] {
    const key = FeaturePlacer.key(k, b);
    let list = this.laidCache.get(key);
    if (list) return list;
    list = [];
    // The designed park goes in first (cat track, then the zone down the park lane); scattered
    // features fill in around it, and piste-edge side hits take whatever room is left.
    const plan = designSection(this, k, b);
    const free = this.isFreeride(b);
    // A freeride face is laid out by its zone (four lines of linked natural hits).
    if (free) list.push(...designFreeride(this, k, b));
    list.push(...plan.fixed);
    for (const f of plan.zone) if (!plan.fixed.some((g) => this.overlaps(f, g))) list.push(f);
    if (k >= 1) {
      const d = this.difficulty(k);
      const slots = this.isBreather(k) || free ? 2 : 4 + Math.floor(3 * d);
      for (let slot = 0; slot < slots; slot++) {
        // If the line is taken (or a drop's approach would be blind), try the other line.
        for (const flip of [false, true]) {
          const f = this.makeFeature(k, slot, slots, flip, b);
          if (f && !list.some((g) => this.overlaps(f, g))) { list.push(f); break; }
        }
      }
    }
    for (const f of plan.hits) if (!list.some((g) => this.overlaps(f, g))) list.push(f);
    // Discovery: most glades hide a stash in a clearing at their heart.
    for (const g of list.slice()) {
      if (g.kind !== 'glade' || (hash2(this.bandSeed(b) ^ 0x57a5, g.id) & 255) > 200) continue;
      const stash = this.makeStash(g, k);
      if (!list.some((o) => this.overlaps(stash, o))) list.push(stash);
    }
    // Backcountry kickers last, on the rollovers still free (nothing laid before them moves).
    // Two never stand side by side: one has to be ridden past to reach the next.
    // Up to once a kilometre a face gives a section to a monster kicker: the snow is shaped for it
    // from the top of its run-in to the end of its landing, down one strip of the face. The hits
    // that lay in that strip give way to it; the face's other lines stay as they are, and what was
    // designed for its own sake (a landform such as a spine, a couloir or a pond; a snag, a deadfall
    // or a fence line; a shredverse build) never gives way: the monster takes the strip with the least in it.
    const slot = free && !this.resortMode && this.freeZone(k, b) !== 'shredverse' ? monsterSlot(k, b) : 0; // (the shredverse is a park of its own)
    // (its turn only where none stands in the sections just above. Those already laid out are asked first,
    // the others only once a monster is found that would fit here: laying them out is dear)
    const above = (all: boolean): boolean => {
      for (let back = 1; back < slot; back++) if ((all || this.laidCache.has(FeaturePlacer.key(k - back, b))) && this.laidOut(k - back, b).some((g) => g.sculpt)) return true;
      return false;
    };
    if (slot > 0 && !above(false)) {
      const s0 = k * this.sectionLength, all = list;
      // (a hit within `edge` of its landing gives way; a landform only keeps out of the landing itself, its foot may stand in the snow the landing eases into)
      const across = (g: Feature, lc: number, edge: number): boolean => g.kind !== 'glade' && Math.abs(g.lateral - lc) < g.width / 2 + M_LAND + edge && g.s < s0 + 262 && g.s + g.length > s0;
      const kept = (g: Feature): boolean => g.snag !== undefined || g.line !== undefined || g.set === true || g.stash === true || LANDFORMS.has(g.kind);
      const cost = (lc: number): number => {
        let c = 0;
        for (const g of all) if (across(g, lc, M_EDGE)) c += !kept(g) ? (across(g, lc, M_EDGE / 2) ? 1 : 0) : across(g, lc, g.line !== undefined ? M_EDGE : 2) ? Infinity : 0; // (a rail line lies on the snow: none in the snow the monster eases into)
        return c;
      };
      const m = designMonster(this, k, b, cost);
      if (m && !above(true)) list = [...all.filter((g) => kept(g) || !across(g, m.lateral, M_EDGE / 2)), m];
    }
    if (free && !this.resortMode && k >= 1) {
      const laid = list;
      const kickerFree = (f: Feature, self: Feature | null): boolean => {
        for (const g of laid) {
          if (g === self) continue;
          if (this.overlaps(f, g, 3) || this.shapes(g, f)) return false; // (a narrow wedge: it fits the open ground between two lines)
          // (nor in the snow a monster shapes: its landing runs out wide into the face)
          if (g.sculpt && Math.abs(g.lateral - f.lateral) < f.width / 2 + M_LAND + M_EDGE + 8 && g.s < f.s + f.length && f.s < g.s + g.length) return false;
          if (g.runIn !== undefined && Math.abs(g.lateral - f.lateral) < 20 && g.s < f.s + f.length + 8 && f.s < g.s + g.length + 8) return false;
          // A kicker never throws a rider at a drop: its flight, landing and run-out stay clear of cliffs.
          if ((g.kind === 'cliff' || g.kind === 'rockBand') && g.s + g.length > f.s + f.inRun && g.s < f.s + f.length + 45 && Math.abs(g.lateral - f.lateral) < g.width / 2 + 18) return false;
        }
        return true;
      };
      // (a kicker on the seam to the next face keeps clear of that face's lines too: asked last, for that face has to be laid out for it)
      const seamFree = (f: Feature): boolean => {
        if (f.lateral > b * BAND + 80) for (const g of this.laidOut(k, b + 1)) {
          if (this.overlaps(f, g, 3) || this.shapes(g, f)) return false;
          if (g.sculpt && Math.abs(g.lateral - f.lateral) < f.width / 2 + M_LAND + M_EDGE + 8 && g.s < f.s + f.length && f.s < g.s + g.length) return false;
          if (g.runIn !== undefined && Math.abs(g.lateral - f.lateral) < 20 && g.s < f.s + f.length + 8 && f.s < g.s + g.length + 8) return false; // (nor side by side with that face's own)
        }
        return true;
      };
      designKickers(this, k, b, (f) => kickerFree(f, null), seamFree, (f) => laid.push(f));
      // Then each kicker built as big as its slope takes, where the bigger wedge, flight and landing
      // touch nothing laid before it; the rails below and the wild layer are laid around the big one.
      // (nothing taken away for it: the rails it would have below keep all their pieces, and a kicker
      // by a glade stays its size, the trees close beside it)
      growKickers(laid, (g, self) => kickerFree(g, self) && this.railRoom(k, b, self, g) && !laid.some((t) => t.kind === 'glade' && Math.abs(t.lateral - g.lateral) < t.width / 2 + g.width / 2 + 20 && t.s < g.s + g.length && g.s < t.s + t.length) && seamFree(g));
      this.railsBelowKickers(k, b, laid);
      // The wild layer last (a Natural Selection face): hits, jibs and a tree trail on whatever
      // ground is still open. Nothing laid before it moves.
      designWild(this, k, b, laid, (f) => {
        for (const g of laid) {
          if (g.kind === 'glade') continue;
          if (this.overlaps(f, g, 4) || this.shapes(g, f) || this.shapes(f, g)) return false;
          if (g.sculpt && Math.abs(g.lateral - f.lateral) < f.width / 2 + M_LAND + M_EDGE + 8 && g.s < f.s + f.length && f.s < g.s + g.length) return false;
          if (g.runIn !== undefined && Math.abs(g.lateral - f.lateral) < (g.width + f.width) / 2 + 8 && g.s < f.s + f.length + 10 && f.s < g.s + g.length + 10) return false;
          // (never in the flight or run-out of a drop above it)
          if ((g.kind === 'cliff' || g.kind === 'rockBand' || g.kind === 'crevasse') && f.s >= g.s && f.s < g.s + g.length + 25 && Math.abs(g.lateral - f.lateral) < (g.width + f.width) / 2 + 6) return false;
          // (nor up against a rail line: its riders hop off to either side)
          if (g.line !== undefined && Math.abs(g.lateral - f.lateral) < (g.width + f.width) / 2 + 6 && g.s < f.s + f.length + 6 && f.s < g.s + g.length + 6) return false;
        }
        return true;
      }, (f) => laid.push(f));
      // Rails on the crests too, on whatever ground the wild layer left.
      this.railsOnRidges(k, b, laid);
    }
    if (this.keepOut) {
      const all = list;
      list = all.filter((f) => !this.blocked(f));
      // A deadfall line with a trunk missing is no line: the rest of it goes too.
      if (list.length !== all.length) list = list.filter((f) => !f.line || all.every((g) => g.line !== f.line || list!.includes(g)));
    }
    // No snow-capped burn stumps (Darius, 2026-12-20: they read as mushrooms, little props lying
    // about the face). Taken out after the layout, so nothing else in the section moves.
    if (list.some((f) => f.stump)) list = list.filter((f) => !f.stump);
    this.keepLaid(key, list);
    return list;
  }

  /**
   * Section (k, b) as laid out on the mountain thread (the same seed and the same design, so the
   * same list): kept as if laid out here, so the riding thread never stops to design a section.
   */
  adoptSection(k: number, b: number, list: Feature[], tunnels?: Tunnel[], _walls?: IceWall[]): void {
    if (tunnels) this.tunnels.adopt(k, b, tunnels);
    const key = FeaturePlacer.key(k, b);
    if (this.cache.has(key)) return;
    this.store(key, list);
    if (!this.laidCache.has(key)) this.keepLaid(key, list.some((f) => f.flow) ? list.filter((f) => !f.flow) : list);
  }

  private keepLaid(key: number, list: Feature[]): void {
    if (this.laidCache.size > SECTIONS_KEPT) this.laidCache.delete(this.laidCache.keys().next().value!);
    this.laidCache.set(key, list);
  }

  private store(key: number, list: Feature[]): void {
    if (this.cache.size > SECTIONS_KEPT) {
      const old = this.cache.keys().next().value!;
      this.cache.delete(old);
      this.kickCache.delete(old);
      this.winSt[0] = this.winSt[1] = NaN; // (a remade section brings new feature objects)
    }
    this.cache.set(key, list);
    const kicks = list.filter((f) => f.runIn !== undefined);
    this.kickCache.set(key, kicks.length ? kicks : NONE);
  }

  /**
   * True if g shapes any of the ground under f's footprint, whatever g is: a couloir's walls, a
   * gully's rims and a spine's flanks reach well past the width they are laid out by.
   */
  shapes(g: Feature, f: Feature): boolean {
    // (pillows, ponds and logs keep to their width, which overlaps() has already asked about)
    if (g.kind === 'glade' || g.kind === 'rail' || g.kind === 'box' || g.kind === 'pillows' || g.kind === 'pond' || g.runIn !== undefined) return false;
    const from = Math.max(f.s, g.s), to = Math.min(f.s + f.length, g.s + g.length), reach = f.width / 2 + 3;
    if (from >= to || Math.abs(g.lateral - f.lateral) > g.width / 2 + reach + 30 + (g.kind === 'couloir' ? g.deck : 0)) return false;
    for (let s = from + 0.5; s < to; s += 6) {
      for (let dl = -reach; dl <= reach; dl += reach) if (this.heightAt(g, s - g.s, f.lateral + dl) !== 0) return true;
    }
    return false;
  }

  /**
   * The way a film crew's line map reads: a kicker, its landing, and right below it in the same
   * line a rail to carry the speed on (a fallen trunk lying down the fall line, or an old fence
   * running down it), before the line goes on. Most kickers get one where the
   * ground below its landing is free; the rail starts drifted in, 3 m past the end of the landing.
   */
  /**
   * Rails on the ridges, not only down the gullies (Darius, 2026-12-20: "also place rails on kämmen").
   * Where a freeride face has a clear crest, up to two lines follow it down: an old pasture fence
   * along the ridge back (as on real alpine spurs, where fences mark the crest) or a steel tube line
   * laid over the ridgeline, each bay bending with the crest. Laid last, only where the ground is
   * still free: nothing laid before moves.
   */
  private railsOnRidges(k: number, b: number, laid: Feature[]): void {
    const L = this.sectionLength, s0 = k * L, bc = b * BAND;
    const h = hash2(this.bandSeed(b) ^ 0x41d6, k);
    const r = (i: number): number => (hash2(h, i) >>> 8) / 16777216;
    let n = 0, lines = 0;
    for (let c = 0; c < RIDGE_TRIES && lines < RIDGE_LINES; c++) {
      const tube = r(c * 8) < 0.45, len = tube ? 8 : 10;
      const count = tube ? 4 + Math.floor(r(c * 8 + 1) * 3) : 4 + Math.floor(r(c * 8 + 1) * 4);
      const start = s0 + 12 + r(c * 8 + 2) * (L - 24 - count * len);
      if (start < s0 + 8) continue;
      // The crest nearest a random point across the face, if it is a real one.
      const l0 = this.snapToLandform(start, bc + (r(c * 8 + 3) * 2 - 1) * (this.rideHalf - 20), 1, 45);
      if (this.ridge(start, l0) < RIDGE_CREST || Math.abs(l0 - bc) > this.rideHalf - 12) continue;
      // Each bay ends on the crest further down (a bay bends 2.5 m at most).
      const pts: number[] = [l0];
      let ok = true;
      for (let j = 1; j <= count && ok; j++) {
        const s = start + j * len, prev = pts[j - 1]!;
        const at = Math.max(prev - 2.5, Math.min(prev + 2.5, this.snapToLandform(s, prev, 1, 8)));
        if (this.ridge(s, at) < RIDGE_CREST - 0.15) ok = false;
        pts.push(at);
      }
      if (!ok) continue;
      // Clear of everything laid, of other lines and of the open fall line down the face.
      const lo = Math.min(...pts), hi = Math.max(...pts);
      const probe: Feature = {
        kind: 'rail', id: -1, s: start, lateral: (lo + hi) / 2, length: count * len, width: hi - lo + 3, height: 0, inRun: 0, deck: 0,
        landing: 0, knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false,
      };
      let clear = true;
      for (let u = 0; u <= count * len && clear; u += 8) {
        const s = start + u;
        if (Math.abs(probe.lateral - this.corridorCenter(s, b)) < this.corridorHalf(s) + probe.width / 2 + 6) clear = false;
      }
      if (clear) for (const g of laid) {
        if (g.kind === 'glade') continue;
        if (this.overlaps(probe, g, 4) || this.shapes(g, probe)) { clear = false; break; }
        if (g.line !== undefined && Math.abs(g.lateral - probe.lateral) < (g.width + probe.width) / 2 + 10 && g.s < start + count * len + 10 && start < g.s + g.length + 10) { clear = false; break; }
        // (never in the flight or run-out of a drop above it)
        if ((g.kind === 'cliff' || g.kind === 'rockBand' || g.kind === 'crevasse') && start + count * len > g.s && start < g.s + g.length + 25 && Math.abs(g.lateral - probe.lateral) < (g.width + probe.width) / 2 + 6) { clear = false; break; }
      }
      if (!clear) continue;
      let top = 0.15, line = 0;
      for (let j = 0; j < count; j++) {
        const sk = pts[j + 1]! - pts[j]!;
        const id = 2 ** 47 + (k * 64 + n++) * 65536 + (b + 32768);
        if (j === 0) line = id;
        // (a fence's last bay sinks into the snow; a tube rises over the crest's rolls and steps down at its end)
        const topEnd = tube ? (j === count - 1 ? 0.45 : j % 3 === 1 ? 0.95 : 0.7) : j === count - 1 ? 0.6 : 1;
        laid.push({
          kind: 'rail', id, s: start + j * len, lateral: pts[j]! + sk / 2, length: len, width: 1.2 + Math.abs(sk), height: 0, inRun: 0, deck: 0,
          landing: 0, knuckleHeight: 0, count: 0, side: 1, topStart: top, topEnd, gapA: 0, gapB: 0, huge: false, natural: true,
          skew: sk, line, piece: j, pieces: count, look: tube ? (r(c * 8 + 4) < 0.5 ? 'tubeOrange' : 'tubePurple') : 'pasture',
        });
        top = topEnd;
      }
      lines++;
    }
  }

  /** True if kicker f, built to `big`, still leaves room below for every piece of the rail line railsBelowKickers gives it. */
  private railRoom(k: number, b: number, f: Feature, big: Feature): boolean {
    const end = k * this.sectionLength + this.sectionLength - 6;
    const h = hash2(this.bandSeed(b) ^ 0x2a11, f.id % 1048576);
    const r = (i: number): number => (hash2(h, i) >>> 8) / 16777216;
    if (r(0) > 0.75) return true;
    const fence = r(1) < 0.4, len = fence ? 9 : 10 + r(3) * 2, count = fence ? 3 : 2 + Math.floor(r(2) * 3);
    const room = (g: Feature): number => Math.min(count, Math.floor((end - (g.s + g.length + 3)) / len));
    return room(big) >= room(f);
  }

  private railsBelowKickers(k: number, b: number, laid: Feature[]): void {
    const s0 = k * this.sectionLength, end = s0 + this.sectionLength - 6;
    let n = 0;
    for (const f of laid.slice()) {
      if (f.runIn === undefined || f.id < 2 ** 43 || f.id >= 2 ** 44) continue; // (backcountry kickers only)
      const h = hash2(this.bandSeed(b) ^ 0x2a11, f.id % 1048576);
      const r = (i: number): number => (hash2(h, i) >>> 8) / 16777216;
      if (r(0) > 0.75) continue;
      const fence = r(1) < 0.4, len = fence ? 9 : 10 + r(3) * 2;
      const start = f.s + f.length + 3, l = f.lateral + (r(4) - 0.5) * 3;
      // As long as the ground below allows: three or four pieces, at least two.
      let count = fence ? 3 : 2 + Math.floor(r(2) * 3);
      const free = (c: number): boolean => {
        if (start + c * len > end) return false;
        const probe = { ...f, kind: 'rail' as const, s: start, length: c * len, width: 3, lateral: l };
        return !laid.some((g) => g !== f && (this.overlaps(probe, g, 3) || (g.line !== undefined && Math.abs(g.lateral - l) < 12 && g.s < start + c * len + 10 && start < g.s + g.length + 10)));
      };
      while (count >= 2 && !free(count)) count--;
      if (count < 2) continue;
      let at = start, lat = l, top = 0.15, line = 0;
      for (let j = 0; j < count; j++) {
        const sk = (r(10 + j) - 0.5) * (fence ? 1 : 1.6);
        const id = 2 ** 44 + (k * 64 + n++) * 65536 + (b + 32768);
        if (j === 0) line = id;
        const topEnd = fence ? (j === count - 1 ? 0.6 : 0.9) : j === count - 1 ? 0.45 : 0.5;
        laid.push({
          kind: 'rail', id, s: at, lateral: lat + sk / 2, length: len, width: 1.2 + Math.abs(sk), height: 0, inRun: 0, deck: 0,
          landing: 0, knuckleHeight: 0, count: 0, side: 1, topStart: top, topEnd, gapA: 0, gapB: 0, huge: false, natural: true,
          skew: sk, line, piece: j, pieces: count, ...(fence ? { look: 'pasture' as const } : {}),
        });
        at += len; lat += sk; top = topEnd;
      }
    }
  }

  overlaps(a: Feature, b: Feature, beside = 6): boolean {
    if (a.kind === 'glade' || b.kind === 'glade') return false; // trees just skip other footprints
    // Sightlines: a drop you can't see the lip of needs a clean approach, so nothing tall sits in
    // the 30 m above it in the same line.
    const [up, down] = a.s <= b.s ? [a, b] : [b, a];
    const pad = BLIND.has(down.kind) ? 30 : 10;
    const sOver = down.s < up.s + up.length + pad && up.s < down.s + down.length + 10;
    const lOver = Math.abs(a.lateral - b.lateral) < (a.width + b.width) / 2 + beside;
    return sOver && lOver;
  }

  private makeFeature(k: number, slot: number, slots: number, flip: boolean, b: number): Feature | null {
    const h = hash2(this.bandSeed(b) ^ 0x6b1c, k * 8 + slot);
    const r = (n: number): number => (hash2(h, n) >>> 8) / 16777216;
    const d = this.difficulty(k);
    const breather = this.isBreather(k);
    const end = d >= 0.75 && !breather; // end zone: huge park builds mixed into big-mountain freeride
    const weights: [FeatureKind, number][] = [
      ['roller', 2.2 - 1.6 * d],
      ['whoops', k >= 3 ? 0.8 + 1 * d : 0],
      ['bank', 1.0],
      ['sideHit', 1.2],
      ['tabletop', 1.8 + (end ? 2.5 : d)],
      ['stepDown', k >= 4 ? 0.4 + (end ? 2.5 : 1.5 * d) : 0],
      ['box', 1.4 - 0.8 * d],
      ['rail', k >= 3 ? 0.4 + (end ? 2 : 1.2 * d) : 0],
      ['glade', 1.2 + 1.2 * d],
      ['pillows', 1.2 + 1.4 * d],
      ['windLip', 0.8 + 0.6 * d],
      ['spine', k >= 2 ? 0.3 + 1.2 * d : 0],
      ['cliff', k >= 2 ? 0.3 + 1.8 * d : 0],
      ['rockBand', k >= 5 ? 0.2 + 1.2 * d : 0],
      ['couloir', k >= 6 ? 0.2 + 1.2 * d : 0],
    ];
    const free = this.isFreeride(b);
    if (free) for (const w of weights) { if (PARK.has(w[0])) w[1] = 0; else if (w[0] === 'pillows' || w[0] === 'windLip' || w[0] === 'spine') w[1] *= 1.6; }
    let total = 0;
    for (const [, wt] of weights) total += wt;
    let pick = r(1) * total * 1.1;
    let kind: FeatureKind | null = null;
    for (const [kk, wt] of weights) {
      if (pick < wt) { kind = kk; break; }
      pick -= wt;
    }
    // Landmark: the peak of each wave opens with a signature drop in a freeride line, visible
    // from above so the rider can plan for it (or pick the other line).
    if (slot === 0 && this.isPeak(k)) kind = d >= 0.5 && r(10) < 0.4 ? 'rockBand' : 'cliff';
    if (!kind) return null;
    // Breathers are flow terrain: swap hard hits for rollers, banks, side hits and glades.
    if (breather && (kind === 'cliff' || kind === 'rockBand' || kind === 'couloir' || kind === 'stepDown' || kind === 'rail')) {
      kind = free ? (['glade', 'pillows', 'windLip'] as const)[Math.floor(r(8) * 3)]! : (['roller', 'bank', 'sideHit', 'glade', 'pillows'] as const)[Math.floor(r(8) * 5)]!;
    }
    const scale = (1 + d * 1.2) * this.wavePhase(k) * (end && PARK.has(kind) ? 1.6 : 1);
    const side = (r(4) < 0.5 ? -1 : 1) * (flip ? -1 : 1);
    const span = (this.sectionLength - 40) / slots;
    const s = k * this.sectionLength + 20 + slot * span + r(3) * span * 0.3;
    const cc = this.corridorCenter(s, b);
    const bc = b * BAND;
    // Line choice: park builds start near the groomer and drift into the open as it gets harder;
    // freeride features live off the corridor.
    const spread = this.rideHalf - 18;
    const parkLat = cc + (r(5) * 2 - 1) * (22 + 40 * d);
    // Freeride features are strung along one of the two freeride lines (with some jitter), so a
    // line is a sequence of hits rather than scattered one-offs; a few still land in between.
    const lane = side;
    const freeLat = r(9) < 0.75
      ? bc + Math.max(-spread, Math.min(spread, this.laneCenter(s, lane, b) - bc + (r(5) * 2 - 1) * 8))
      : bc + (r(5) * 2 - 1) * spread;
    const f: Feature = {
      kind, id: (k * 8 + slot) * 65536 + (b + 32768), s, length: 0, lateral: 0, width: 0, height: 0, inRun: 0, deck: 0,
      landing: 0, knuckleHeight: 0, count: 0, side, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: end && PARK.has(kind),
    };
    switch (kind) {
      case 'roller':
        f.height = (1.0 + r(2) * 0.8) * scale;
        f.length = 26 + r(6) * 14;
        f.width = 34;
        f.lateral = cc;
        break;
      case 'whoops':
        f.count = 4 + Math.floor(r(6) * 4);
        f.height = (0.4 + r(2) * 0.35) * (1 + d * 0.6);
        f.length = f.count * (8 + r(7) * 3);
        f.width = 30;
        f.lateral = cc;
        break;
      case 'bank':
        f.height = Math.tan((14 + r(2) * 12 + d * 10) * (Math.PI / 180));
        f.length = 50 + r(6) * 30;
        f.width = 30;
        f.lateral = cc;
        break;
      case 'sideHit':
        f.height = (1.2 + r(2) * 1.0) * scale;
        f.length = 14 + r(6) * 8;
        f.width = 7;
        f.lateral = d < 0.3 ? cc + side * (this.corridorHalf(s) + 3) : freeLat;
        break;
      case 'tabletop':
        f.height = (2.4 + r(2) * 1.2) * scale;
        f.width = 12 + r(6) * 4 + (f.huge ? 6 : 0);
        f.inRun = f.height * 4.2;
        f.deck = 8 + f.height * 2.5;
        f.landing = f.height * 6;
        f.length = f.inRun + f.deck + f.landing;
        f.lateral = f.huge ? freeLat : parkLat;
        break;
      case 'stepDown':
        f.height = (2.0 + r(2) * 1.0) * scale;
        f.width = 12 + r(6) * 3 + (f.huge ? 6 : 0);
        f.inRun = f.height * 4;
        f.deck = 6 + f.height * 2;
        f.knuckleHeight = f.height * 0.55;
        f.landing = f.height * 6.5;
        f.length = f.inRun + f.deck + 2 + f.landing;
        f.lateral = f.huge ? freeLat : parkLat;
        break;
      case 'box':
      case 'rail':
        f.length = (kind === 'box' ? 8 + r(6) * 6 : 7 + r(6) * 8 * (1 + d)) * (f.huge ? 2.2 : 1);
        f.width = 1.2;
        f.lateral = f.huge ? freeLat : parkLat;
        f.topStart = kind === 'box' ? 0.3 : 0.4;
        f.topEnd = kind === 'box' ? 0.3 : 0.4 + r(2) * 0.6 * d;
        break;
      case 'glade':
        f.length = 60 + r(6) * 80;
        f.width = 25 + r(2) * 35;
        f.lateral = freeLat;
        f.count = 1; // density level
        break;
      case 'pillows':
        f.count = 5 + Math.floor(r(6) * (6 + 8 * d));
        f.height = 1.0 + r(2) * (1 + 1.5 * d);
        f.length = 20 + f.count * 2;
        f.width = 14 + r(7) * 10;
        f.lateral = freeLat;
        break;
      case 'spine':
        f.height = 2 + r(2) * (2 + 3 * d);
        f.length = 40 + r(6) * 40;
        f.width = f.height * 3.5;
        f.lateral = freeLat;
        break;
      case 'windLip':
        f.height = 0.8 + r(2) * (0.8 + 1.4 * d);
        f.length = 30 + r(6) * 40;
        f.width = 10;
        f.lateral = freeLat;
        break;
      case 'cliff':
        f.height = 2 + r(2) * (2 + 6 * d); // drop height
        f.width = 14 + r(6) * 20;
        f.inRun = 10 + f.height * 3; // approach
        f.landing = 10 + f.height * 4; // long enough for real approach speeds
        f.deck = 10 + f.height * 3; // runout
        f.length = f.inRun + 0.8 + f.landing + f.deck;
        f.lateral = freeLat;
        break;
      case 'rockBand':
        f.height = 1.5 + r(2) * (1.5 + 3 * d);
        f.width = 70 + r(6) * 50;
        f.inRun = 10 + f.height * 3;
        f.landing = 10 + f.height * 4; // long enough for real approach speeds
        f.deck = 10 + f.height * 3;
        f.length = f.inRun + 0.8 + f.landing + f.deck;
        f.lateral = bc + (freeLat - bc) * 0.4;
        f.gapA = f.lateral + (r(7) - 0.5) * f.width * 0.8;
        f.gapB = cc; // the groomer always gets a way down
        break;
      case 'couloir':
        f.height = 6 + r(2) * 10 * d; // wall height
        f.width = 14 - 5 * d + r(6) * 4; // channel width
        f.length = 60 + r(7) * 60;
        f.lateral = freeLat;
        break;
    }
    if (kind === 'rockBand') {
      // A rock band stops short of the park lane.
      const ps = Math.sign(this.parkLateral(b) - bc);
      const over = ps * (f.lateral - bc) + f.width / 2 - (74 - PARK_HALF - 10);
      if (over > 0) f.lateral -= ps * over;
    }
    this.fitToLandform(f, b);
    return f;
  }

  /** A small natural hit hidden inside glade g: a pillow stack or a wind lip in a clearing. */
  private makeStash(g: Feature, k: number): Feature {
    const d = this.difficulty(k);
    const pillows = (hash2(g.id, 0x51) & 1) === 0;
    const f: Feature = {
      kind: pillows ? 'pillows' : 'windLip', id: g.id + 7 * 65536 * 1024, s: g.s + g.length * 0.4, length: 0, lateral: g.lateral,
      width: 0, height: 0, inRun: 0, deck: 0, landing: 0, knuckleHeight: 0, count: 0, side: g.side, topStart: 0, topEnd: 0,
      gapA: 0, gapB: 0, huge: false, stash: true,
    };
    if (pillows) {
      f.count = 6 + Math.floor(4 * d);
      f.height = 1.2 + 1.2 * d;
      f.length = 20 + f.count * 2;
      f.width = 14;
    } else {
      f.height = 1.0 + 1.2 * d;
      f.length = 30;
      f.width = 10;
    }
    return f;
  }

  /** The stash feature covering (s, l), if any. */
  stashAt(s: number, l: number): Feature | null {
    for (const f of this.featuresIn(s - 2, s + 2, this.scratch, l, l)) {
      if (f.stash && s >= f.s && s <= f.s + f.length && Math.abs(l - f.lateral) < f.width / 2 + 3) return f;
    }
    return null;
  }

  /**
   * Features sit where the mountain would make them: wind lips (cornices) and spines on crests,
   * glades, pillows and couloirs in sheltered gullies, cliffs and rock bands at the rollover of a
   * bench, where the slope breaks away.
   */
  private fitToLandform(f: Feature, b: number): void {
    const bc = b * BAND, lim = this.rideHalf - 10;
    const clampL = (x: number) => bc + Math.max(-lim, Math.min(lim, x - bc));
    switch (f.kind) {
      case 'windLip':
      case 'spine':
        f.lateral = clampL(this.snapToLandform(f.s + f.length / 2, f.lateral, 1, 40));
        break;
      case 'glade':
      case 'pillows':
      case 'couloir':
        f.lateral = clampL(this.snapToLandform(f.s + f.length / 2, f.lateral, -1, 24));
        break;
      case 'cliff':
      case 'rockBand': {
        // Put the face at the nearest bench rollover (bench phase x = s/230 + warp; rollover at x = k + 0.5).
        const face = f.s + f.inRun;
        const x = face / 230 + 0.35 * valueNoise2(this.seed + 79, face / 600, f.lateral / 200);
        const dx = Math.round(x - 0.5) + 0.5 - x;
        if (Math.abs(dx * 230) < 40) f.s += dx * 230;
        break;
      }
    }
  }

  /** Height a feature adds at local (u along from its start, l absolute lateral). */
  heightAt(f: Feature, u: number, l: number): number {
    if (u <= 0 || u >= f.length) return 0;
    const dl = l - f.lateral;
    switch (f.kind) {
      case 'roller':
        return f.height * Math.sin((Math.PI * u) / f.length) ** 2 * this.fade(dl, f.width / 2, 8);
      case 'whoops':
        return f.height * Math.sin((Math.PI * u * f.count) / f.length) ** 2 * window1(u, f.length, 6) * this.fade(dl, f.width / 2, 6);
      case 'bank': {
        const across = Math.min(12, Math.max(0, dl * f.side + 6));
        return f.height * across * window1(u, f.length, 12) * this.fade(dl, f.width / 2, 8);
      }
      case 'sideHit': {
        const x = dl * f.side + f.width / 2; // 0 at inside edge, width at outside
        if (x <= 0) return 0;
        const prof = Math.min(1, x / f.width) ** 2;
        return f.height * prof * window1(u, f.length, 4) * smooth((f.width + 4 - x) / 4);
      }
      case 'tabletop':
      case 'stepDown': {
        if (f.runIn !== undefined) return this.kickerHeight(f, u, l);
        const side = this.fade(dl, f.width / 2, 3);
        return side <= 0 ? 0 : this.jumpProfile(f, u) * side;
      }
      case 'berm': {
        // Banked turn: the riding line swings out by inRun metres at the apex and the bank wraps
        // its outside, tallest at the apex.
        const arc = Math.sin((Math.PI * u) / f.length);
        const x = dl * f.side - f.inRun * arc; // distance outside the riding line
        if (x <= 0 || x >= 8.5) return 0;
        return f.height * Math.min(1, x / 5) ** 1.5 * smooth((8.5 - x) / 3) * arc;
      }
      case 'stepUp': {
        const side = this.fade(dl, f.width / 2, 3);
        return side <= 0 ? 0 : this.stepUpProfile(f, u) * side;
      }
      case 'hip': {
        // A kicker whose landing is a ridge falling away to both sides: air off the lip, land on a flank.
        if (u < f.inRun) return f.height * (u / f.inRun) ** 2 * this.fade(dl, 3, 3);
        const v = u - f.inRun, q = smooth(v / 5);
        return f.height * (1 - smooth(v / f.landing)) * this.fade(dl, 3 * (1 - q), 3 + 3 * q);
      }
      case 'quarter': {
        // Side wall: a transition of radius inRun curving up from the lane, a deck, then the back.
        const x = dl * f.side + f.width / 2;
        if (x <= 0 || x >= f.inRun + 5) return 0;
        const p = x < f.inRun ? (x / f.inRun) ** 2 : smooth((f.inRun + 5 - x) / 3);
        return f.height * Math.min(1, p) * window1(u, f.length, 6);
      }
      case 'halfpipe': {
        if (f.natural) {
          // A gully: rounder and wider than a cut pipe, its rims easing back into the face.
          const a = Math.abs(dl) - 4;
          if (a <= 0 || a >= 18) return 0;
          return f.height * (a < 10 ? smooth(a / 10) : smooth((18 - a) / 8)) * window1(u, f.length, 20);
        }
        // Two walls either side of a 7 m flat bottom: 5 m transitions, decks, then the outside.
        const a = Math.abs(dl) - 3.5;
        if (a <= 0 || a >= 10.5) return 0;
        const p = a < 5 ? (a / 5) ** 2 : smooth((10.5 - a) / 3);
        return f.height * Math.min(1, p) * window1(u, f.length, 14);
      }
      case 'catTrack': {
        // A road benched across the slope: cut on the uphill side, fill on the downhill side.
        const lat = this.fade(dl, f.width / 2, 14);
        if (lat <= 0) return 0;
        const a = f.height;
        const p = u < 5 ? -a * smooth(u / 5) : u < 12 ? -a + (2 * a * (u - 5)) / 7 : a * (1 - smooth((u - 12) / 5));
        return p * lat;
      }
      case 'box':
      case 'rail':
      case 'glade':
        return 0;
      case 'pillows': {
        if (f.tiers) return pillowStairs(f, u, dl);
        let hmax = 0;
        const hh = hash2(this.seed ^ 0x9111, f.id);
        for (let i = 0; i < f.count; i++) {
          const ps = ((hash2(hh, i * 3) >>> 8) / 16777216) * (f.length - 8) + 4;
          const pl = ((hash2(hh, i * 3 + 1) >>> 8) / 16777216 - 0.5) * f.width;
          const ph = f.height * (0.6 + 0.4 * ((hash2(hh, i * 3 + 2) >>> 8) / 16777216));
          const sig = 1.3 + ph * 0.5;
          const r2 = ((u - ps) ** 2 + (dl - pl) ** 2) / (2 * sig * sig);
          if (r2 < 6) hmax = Math.max(hmax, ph * Math.exp(-r2 * r2 * 0.5)); // flat-topped, round-shouldered
        }
        return hmax;
      }
      case 'spine': {
        const t = Math.max(0, 1 - Math.abs(dl) / (f.width / 2));
        // (its ends rise no steeper than a rider climbs onto it: a tall spine eases in over more snow, never a step up)
        return f.height * t ** 1.6 * window1(u, f.length, Math.min(f.length / 3, Math.max(10, 2.5 * f.height)));
      }
      case 'windLip': {
        const x = dl * f.side; // rises over 8 m, then the lip drops away over ~1 m
        let p = 0;
        if (x > -8 && x <= 0) p = ((x + 8) / 8) ** 2;
        else if (x > 0 && x < 1.2) p = 1 - x / 1.2;
        return f.height * p * window1(u, f.length, 6);
      }
      case 'cliff':
      case 'rockBand': {
        let lat = f.kind === 'cliff' ? this.fade(dl, f.width / 2, 4) : this.fade(dl, f.width / 2, 8);
        if (f.kind === 'rockBand') lat *= 1 - this.fade(l - f.gapA, 5, 4) - this.fade(l - f.gapB, 6, 4) * 0.999;
        return lat <= 0 ? 0 : this.dropProfile(f, u) * Math.max(0, lat);
      }
      case 'pond':
        return 0; // (levelled by the decorate pass)
      case 'crevasse': {
        const lat = this.fade(dl, f.width / 2, 6);
        return lat <= 0 ? 0 : (this.crevasseProfile(f, u, dl) + (f.grade ? this.levelled(f, u, l) : 0)) * lat;
      }
      case 'couloir': {
        const a = Math.abs(dl) - f.width / 2;
        if (a <= 0) return 0;
        // (a gorge's walls carry broad rims, `deck` metres out from the floor: the high road)
        const wall = smooth(a / 5) * smooth((f.width / 2 + (f.deck > 0 ? f.deck : 28) - Math.abs(dl)) / (f.deck > 0 ? 16 : 10));
        // (a gorge's tall walls rise and fall over a long way, never against the fall line)
        return f.height * wall * window1(u, f.length, f.deck > 0 ? 70 : 15);
      }
    }
  }

  /**
   * How much of heightAt stands in the snow u m into f: all of it, but for the top end of a couloir's
   * walls. They rise over a long way there (a gorge's do in heightAt already): over their 15 m a
   * 20 m wall stood uphill across the run and stopped a rider dead, a rail line even led into one.
   * Only the ground knows: the hits are still laid out as if the wall were whole, so none moves.
   */
  private readonly onWall: Tunnel[] = [];
  private wallEase(f: Feature, u: number): number {
    if (f.kind !== 'couloir' || f.deck > 0) return 1;
    const run = Math.min(44, 2.6 * f.height);
    return u >= run || run <= 15 ? 1 : smooth(u / run) / Math.max(1e-6, smooth(u / 15));
  }

  /** 1 inside |d| <= half, fading to 0 over `edge`. */
  private fade(d: number, half: number, edge: number): number {
    const ad = Math.abs(d);
    return ad <= half ? 1 : ad >= half + edge ? 0 : smooth(1 - (ad - half) / edge);
  }

  /**
   * Natural drop: the slope above is built up (gentler approach), then a rock face falls away to a
   * landing steeper than the fall line, then a runout back to the base slope.
   */
  dropProfile(f: Feature, u: number): number {
    const D = f.height, dug = D * 0.8 * (this.laying ? 1 : (f.dig ?? 1)); // (what is laid out round it goes by it as designed)
    if (u < f.inRun) return D * smooth(u / f.inRun);
    u -= f.inRun;
    if (u < 0.8) return D - (u / 0.8) * D * 0.9; // the face
    u -= 0.8;
    if (u < f.landing) return D * 0.1 - (D * 0.1 + dug) * smooth(u / f.landing); // steep landing
    u -= f.landing;
    return -dug * (1 - smooth(u / f.deck)); // runout
  }

  /** What it takes to level the bumps out of a hit's ground (Feature.grade) at (f.s + u, l), m: nothing at its ends. */
  levelled(f: Feature, u: number, l: number): number {
    const g = f.grade!, x = Math.max(-1, Math.min(1, (2 * (l - f.lateral)) / f.width)), i = x < 0 ? 0 : 1, t = x < 0 ? x + 1 : x, v = u / f.length;
    const top = g[i]! + (g[i + 1]! - g[i]!) * t, mid = g[i + 3]! + (g[i + 4]! - g[i + 3]!) * t, low = g[i + 6]! + (g[i + 7]! - g[i + 6]!) * t;
    // (one even bend down through the three)
    return (top + (low - top) * v + (4 * mid - 2 * top - 2 * low) * v * (1 - v) - this.groundOffset(f.s + u, l)) * smooth(u / 8) * smooth((f.length - u) / 8);
  }

  /**
   * Crevasse: a drop whose face is an open slot. The upper lip is built up like a cliff's, then
   * the slot (9 m deep, pinching shut toward its ends where the snow bridges it), then the far
   * lip `height` lower with a steep landing and runout. A bergschrund is a tall one.
   */
  crevasseProfile(f: Feature, u: number, dl: number): number {
    const g = f.slot ?? 3, v = u - f.inRun;
    // (a glacier's lip is rounded off: a board that comes skimming down on its very edge would be turned into the slot)
    if (v < 0) return this.dropProfile(f, u) - (f.glacier && v > -1 ? 0.15 : 0);
    if (v >= g) return this.dropProfile(f, u - g + 0.8);
    const bridged = f.height * (1 - 0.9 * smooth(v / g)); // where the slot is closed
    const open = this.fade(dl, f.width / 2 - 4, 4);
    return bridged + (f.height * 0.1 - 10 - bridged) * open; // 10 m under the far lip
  }


  /**
   * Park dye, 0..1: the blue lines a shaper sprays so builds read against white snow. Take-off
   * lips and knuckles of jumps, the tops of berms, pipe and quarterpipe copings, side-hit lips.
   */
  paintAt(s: number, l: number): number {
    for (const f of this.featuresAt(s, l)) {
      const u = s - f.s;
      if (u <= 0 || u >= f.length || f.natural) continue;
      const dl = l - f.lateral;
      switch (f.kind) {
        case 'tabletop':
        case 'stepDown':
        case 'stepUp':
        case 'hip':
          if (Math.abs(dl) > f.width / 2 + 0.5) break;
          if (Math.abs(u - (f.inRun - 1)) < 1.1) return 1;
          if (f.kind === 'tabletop' && Math.abs(u - f.inRun - f.deck) < 0.8) return 0.6;
          break;
        case 'berm': {
          const arc = Math.sin((Math.PI * u) / f.length);
          const x = dl * f.side - f.inRun * arc;
          if (f.set && arc > 0.3 && x > 4.4 && x < 6.4) return 1;
          break;
        }
        case 'halfpipe': {
          const a = Math.abs(dl) - 3.5;
          if (a > 4.6 && a < 6.6 && u > 12 && u < f.length - 12) return 1;
          break;
        }
        case 'quarter': {
          const x = dl * f.side + f.width / 2;
          if (x > f.inRun - 0.4 && x < f.inRun + 1.6 && u > 5 && u < f.length - 5) return 1;
          break;
        }
        case 'sideHit': {
          const x = dl * f.side + f.width / 2;
          if (f.set && x > f.width - 1 && x < f.width + 1 && u > 4 && u < f.length - 4) return 0.8;
          break;
        }
      }
    }
    return 0;
  }

  /** On a glacier's crevasse, its run-in and landing too: it is flown as the speed carries it, a jump on top would land too hard. */
  softLipAt(s: number, l: number): boolean {
    if (!this.frozen(l)) return false;
    const list = this.featuresAt(s, l);
    for (let i = 0; i < list.length; i++) {
      const f = list[i]!, u = s - f.s;
      if (f.glacier && u > -6 && u < f.length && Math.abs(l - f.lateral) < f.width / 2 + 6) return true;
    }
    return false;
  }

  /** The last and first steps around the lip of a jump placed to be flown (cliffs, pillows and rollers are terrain, not jumps). */
  lipAt(s: number, l: number): boolean | 'track' {
    for (const f of this.featuresAt(s, l)) {
      if (f.kind !== 'tabletop' && f.kind !== 'stepDown' && f.kind !== 'stepUp' && f.kind !== 'hip') continue;
      // (hardly past it: whoever came down right behind a lip was thrown up again as if they stood on it)
      const past = s - f.s - f.inRun;
      if (Math.abs(l - f.lateral) < wedgeHalf(f) + 0.5 && past > -1.5 && past < (f.wedge === undefined ? 0.75 : 1.5)) return true;
    }
    // (and the kickers in the tunnels: the ice halls' and the dug systems' exits)
    return this.tunnels.lipAt(s, l);
  }

  /** Step-up: a short kicker, a dip, then a face up onto a deck higher than the lip. */
  stepUpProfile(f: Feature, u: number): number {
    const lip = f.height * 0.6;
    if (u < f.inRun) return lip * (u / f.inRun) ** 2;
    u -= f.inRun;
    if (u < 2.5) return lip - (lip - f.height * 0.3) * (u / 2.5);
    u -= 2.5;
    if (u < 1.5) return f.height * (0.3 + 0.7 * smooth(u / 1.5));
    u -= 1.5;
    if (u < f.deck) return f.height;
    return f.height * (1 - smooth((u - f.deck) / f.landing));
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
   * Landing zone for a jump or drop: 'sweet' on the landing slope, 'knuckle' short, 'gap' in a
   * step-down gap, 'flat' past the landing, or null.
   */
  landingZone(f: Feature, s: number): 'sweet' | 'knuckle' | 'flat' | 'gap' | null {
    const u = s - f.s - f.inRun;
    if (f.runIn !== undefined) {
      // A backcountry kicker has no table and no knuckle: clear the wedge and it is all powder.
      return u < 0 ? null : u < 3 ? 'knuckle' : u < 1 + f.landing ? 'sweet' : 'flat';
    }
    if (f.kind === 'cliff' || f.kind === 'rockBand') {
      if (u < 0.8) return null;
      if (u < 0.8 + f.landing) return 'sweet';
      return 'flat';
    }
    if (f.kind === 'stepUp') {
      if (u < 0) return null;
      if (u < 4) return 'knuckle'; // came up short into the face
      return u < 4 + f.deck + f.landing * 0.75 ? 'sweet' : 'flat';
    }
    if (f.kind === 'crevasse') {
      const g = f.slot ?? 3;
      return u < 0 ? null : u < g ? 'gap' : u < g + f.landing ? 'sweet' : 'flat';
    }
    if (f.kind === 'hip') return u < 0 ? null : u < f.landing * 0.8 ? 'sweet' : 'flat';
    if (f.kind !== 'tabletop' && f.kind !== 'stepDown') return null;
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

  /**
   * Features overlapping [s0, s1] from every band that can reach lateral [l0, l1] (default: the
   * centre band's neighbourhood). Writes into `out` (cleared first).
   */
  /** Features touching s0..s1 within reach of l0..l1. Read the returned list: `out` is only the memory it may use. */
  featuresIn(s0: number, s1: number, out: Feature[], l0 = 0, l1 = l0): readonly Feature[] {
    let n = 0; // (emptying the array first would throw its memory away each time)
    const k0 = Math.floor(s0 / this.sectionLength) - 1;
    const k1 = Math.floor(s1 / this.sectionLength);
    const b0 = Math.ceil((l0 - REACH) / BAND), b1 = Math.floor((l1 + REACH) / BAND);
    for (let k = Math.max(1, k0); k <= k1; k++) for (let b = b0; b <= b1; b++) {
      const list = this.section(k, b);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!;
        if (f.s < s1 && f.s + f.length > s0) out[n++] = f;
      }
    }
    if (n === 0) return NONE; // (emptying `out` would throw its memory away)
    if (out.length !== n) out.length = n;
    return out;
  }

  /**
   * Features within a metre of s that can reach lateral l. Renderers and physics ask several
   * questions about one point, and a terrain row asks them for hundreds of points at the same s,
   * so the last answer is kept (it depends on s and the bands in reach, not on l itself).
   */
  private featuresAt(s: number, l: number): readonly Feature[] {
    const b0 = Math.ceil((l - REACH) / BAND), b1 = Math.floor((l + REACH) / BAND);
    if (s !== this.atS || b0 !== this.atB0 || b1 !== this.atB1) {
      // Filtered from the features of the 32 m stretch round s, kept for the next samples there: the
      // rider and the snow vehicles each ask at a new s every time, and walking the sections for every
      // sample cost more than anything else in the ground lookups. Same features, same order: the
      // stretch is cut to the sections the exact walk would visit, so it sees no further section.
      const L = this.sectionLength, kA = Math.floor((s - 1) / L), kB = Math.floor((s + 1) / L);
      const st = Math.floor(s / WIN);
      let w = -1;
      for (let i = 0; i < 2; i++) {
        if (this.winSt[i] === st && this.winKA[i] === kA && this.winKB[i] === kB && this.winB0[i] === b0 && this.winB1[i] === b1) w = i;
      }
      if (w < 0) {
        w = this.winNext;
        this.winNext ^= 1;
        const s0 = Math.max(st * WIN - 1, kA * L), s1 = Math.min(st * WIN + WIN + 1, (kB + 1) * L - 1e-6);
        this.winNow[w] = this.featuresIn(s0, s1, this.winList[w]!, l, l);
        this.winSt[w] = st; this.winKA[w] = kA; this.winKB[w] = kB; this.winB0[w] = b0; this.winB1[w] = b1;
      }
      const all = this.winNow[w]!, out = this.atList;
      let n = 0;
      for (let i = 0; i < all.length; i++) {
        const f = all[i]!;
        if (f.s < s + 1 && f.s + f.length > s - 1) out[n++] = f;
      }
      if (out.length !== n) out.length = n;
      this.atNow = n === 0 ? NONE : out;
      this.atS = s; this.atB0 = b0; this.atB1 = b1;
    }
    return this.atNow;
  }
  /** The hits near the last points asked about are looked up afresh (another set of them counts from here on). */
  protected forgetNear(): void { this.atS = NaN; this.winSt[0] = this.winSt[1] = NaN; }
  private readonly winList: Feature[][] = [[], []];
  private readonly winNow: (readonly Feature[])[] = [NONE, NONE];
  private readonly winSt = [NaN, NaN];
  private readonly winKA = [0, 0];
  private readonly winKB = [0, 0];
  private readonly winB0 = [0, 0];
  private readonly winB1 = [0, 0];
  private winNext = 0;
  private readonly atList: Feature[] = [];
  private atNow: readonly Feature[] = [];
  private atS = NaN;
  private atB0 = 0;
  private atB1 = 0;

  /** Decorate hook for ChunkGenerator: freeride relief plus every feature's heightfield edit. */
  readonly decorate = (chunk: TerrainChunk, gen: ChunkGenerator): void => {
    for (const _ of this.decorateSteps(chunk, gen)) void _;
  };

  /** The snow's surface at (s, l) on the attached ground (seed-made ground and snow before one is attached). */
  surfaceHeight(s: number, l: number): number {
    return this.terrain ? this.terrain.heightLocal(s, l) : this.runY(s) + this.groundOffset(s, l) + this.snowDepth(s, l);
  }

  /** Read the ground from `gen` from now on, unless a finer one is attached already (decorating does this too). */
  attach(gen: ChunkGenerator): void {
    // (The landforms take their bench size from the run's pitch: whatever was laid out before the
    // run was known, kickers above all, is laid again so every thread ends with the same mountain.)
    if (!this.spline) {
      this.cache.clear();
      this.laidCache.clear();
    forgetChains(this);
      this.treeCache.clear();
      this.railCache.clear();
      this.kickCache.clear();
      this.kickKey = NaN;
      this.atS = NaN;
      this.winSt[0] = this.winSt[1] = NaN;
    }
    if (this.spline !== gen.spline) this.benchRow[0] = NaN;
    this.spline = gen.spline;
    if (this.terrain && gen.cell > this.terrain.cell) return;
    // Rows are cut by the attached terrain's chunk length: a new terrain re-cuts them.
    if (this.terrain && this.terrain.chunkLength !== gen.chunkLength) this.rockCache.clear();
    this.terrain = gen;
  }

  /** The same work a row at a time (ChunkGenerator.prepare). */
  *decorateSteps(chunk: TerrainChunk, gen: ChunkGenerator): Generator<void> {
    this.attach(gen);
    gen.wedgeAt = this.kickerWedge;
    const s0 = chunk.s0, s1 = chunk.s0 + gen.chunkLength;
    const l0 = chunk.l0, l1 = chunk.l0 + gen.width;
    for (let i = 0; i < chunk.ns; i++) {
      const s = s0 + i * gen.cell;
      for (let j = 0; j < chunk.nl; j++) {
        const l = l0 + j * gen.cell;
        chunk.heights[i * chunk.nl + j] = chunk.heights[i * chunk.nl + j]! + this.mountainRelief(s, l);
      }
      yield;
    }
    // (Its own list: the shared scratch may be refilled between two steps.)
    const inside = this.featuresIn(s0, s1, [], l0, l1);
    yield;
    for (const f of inside) {
      if (f.kind === 'box' || f.kind === 'rail' || f.kind === 'glade') continue;
      if (f.lateral + f.width / 2 + 40 < l0 || f.lateral - f.width / 2 - 40 > l1) continue;
      // (not under a tunnel: its floor and roof are laid on that wall)
      const eased = f.kind === 'couloir' && this.tunnels.within(f.s, f.s + 44, f.lateral - f.width / 2 - 28, f.lateral + f.width / 2 + 28, this.onWall).length === 0;
      for (let i = 0; i < chunk.ns; i++) {
        const u = s0 + i * gen.cell - f.s;
        if (u <= 0 || u >= f.length) continue;
        const ease = eased ? this.wallEase(f, u) : 1;
        for (let j = 0; j < chunk.nl; j++) {
          const l = l0 + j * gen.cell, add = (f.runIn === undefined ? this.heightAt(f, u, l) * ease : this.kickerHeight(f, u, l, false)) + this.flightCut(f, u, l);
          if (add !== 0) chunk.heights[i * chunk.nl + j] = chunk.heights[i * chunk.nl + j]! + add;
        }
      }
      yield;
    }
    // Ponds last: level the ground under the water to one flat sheet (one height for every chunk
    // and level of detail) and ease the banks into it.
    for (const f of inside) {
      if (f.kind !== 'pond' || !this.pondFits(f, gen)) continue;
      const sc = f.s + f.inRun + f.deck / 2;
      // (as much dug above as banked up below: on a face that eases off, the height at its centre alone put
      // the water at the foot of a wall)
      const H = (s: number): number => gen.spline.y(s) + gen.baseOffset(s, f.lateral) + this.mountainRelief(s, f.lateral);
      const level = Math.max(H(sc), (H(f.s) + H(f.s + f.length)) / 2);
      for (let i = 0; i < chunk.ns; i++) {
        const s = s0 + i * gen.cell;
        if (s <= f.s || s >= f.s + f.length) continue;
        const target = level - gen.spline.y(s);
        for (let j = 0; j < chunk.nl; j++) {
          const p = this.pondShape(f, s, l0 + j * gen.cell), m = p.blend;
          if (m <= 0) continue;
          const k = i * chunk.nl + j;
          chunk.heights[k] = chunk.heights[k]! + (target - chunk.heights[k]!) * m - POND_SINK * p.sink;
        }
      }
      yield;
    }
    // Monster kickers last of all: the snow along one is shaped to its own surface, whatever the
    // mountain and the hits around it did there, and eased back into the face at its edges.
    for (const f of inside) {
      if (!f.sculpt) continue;
      for (let i = 0; i < chunk.ns; i++) {
        const s = s0 + i * gen.cell, u = s - f.s;
        if (u <= 0 || u >= f.length) continue;
        const ground = monsterGround(f, u) - gen.spline.y(s);
        for (let j = 0; j < chunk.nl; j++) {
          // (eased in over its first 16 m too: the rider comes off the powder onto the track with no step up)
          const dl = l0 + j * gen.cell - f.lateral, m = monsterBlend(f, u, dl) * smooth(Math.min(1, u / 16));
          if (m <= 0) continue;
          const k = i * chunk.nl + j;
          chunk.heights[k] = chunk.heights[k]! + (ground - chunk.heights[k]!) * m;
        }
      }
      yield;
    }
    // The shelf on the summit, levelled the same way to the height of the spawn.
    if (s0 < SPAWN_S + 38 && s1 > SPAWN_S - SHELF_BACK - 22 && l0 < SPAWN_L + 80 && l1 > SPAWN_L - 80) {
      const level = gen.spline.y(SPAWN_S) + gen.baseOffset(SPAWN_S, SPAWN_L) + this.mountainRelief(SPAWN_S, SPAWN_L);
      for (let i = 0; i < chunk.ns; i++) {
        const s = s0 + i * gen.cell, down = level - gen.spline.y(s);
        for (let j = 0; j < chunk.nl; j++) {
          const h = this.shelf(s - SPAWN_S, l0 + j * gen.cell - SPAWN_L), k = i * chunk.nl + j;
          chunk.heights[k] = chunk.heights[k]! + (down + h - chunk.heights[k]!) * this.shelfBlend;
        }
      }
    }    // Tunnel spurs last: a line rides through them on its own snow.
    this.tunnels.decorate(chunk, gen);
  }

  /**
   * The summit shelf at u metres down the hill from the spawn and v across it: its height over the
   * spawn, and in `shelfBlend` how much of the ground it is there (0 = the mountain as it was).
   */
  private shelf(u: number, v: number): number {
    const a = Math.abs(v);
    this.shelfBlend = smooth((80 - a) / (80 - SHELF_HALF)) * smooth((u + SHELF_BACK + 22) / 22) * smooth((38 - u) / 30);
    if (this.shelfBlend <= 0) return 0;
    const roll = (x: number): number => {
      const t = Math.max(0, Math.min(ROLL_TO, x) - ROLL_FROM), w = ROLL_TO - ROLL_FROM;
      return -SHELF_TILT * x - (SHELF_DROP - SHELF_TILT) * ((t * t) / (2 * w) + Math.max(0, x - ROLL_TO));
    };
    // Either side of the line-up the wind has built the edge up into a lip.
    const lip = 1.1 * smooth((a - 17) / 9) * smooth((SHELF_HALF + 12 - a) / 14) * Math.exp(-(((u + 1) / 3.2) ** 2));
    return roll(u) - roll(0) + lip;
  }
  private shelfBlend = 0;

  /** True if (s, l) is on or near a feature footprint (keeps trees/clutter off builds). */
  nearFeature(s: number, l: number, margin: number): boolean {
    for (const f of this.featuresIn(s - margin, s + margin, this.scratch, l, l)) {
      if (f.kind === 'glade') continue;
      if (Math.abs(l - f.lateral) < f.width / 2 + margin) return true;
    }
    return false;
  }

  // --- Resort ---------------------------------------------------------------------------------

  /**
   * Lateral of band b's lift line. Lifts run dead straight up the fall line (as real ones do)
   * just outside the reach of the wandering groomer, on a side chosen per band.
   */
  liftLateral(b: number): number {
    const side = hash2(this.bandSeed(b), 0x11f7) & 1 ? 1 : -1;
    return b * BAND + side * 66;
  }

  /** True if (s, l) is in a lift's cleared corridor (no trees under the cable). */
  inLiftLine(s: number, l: number, margin = 11): boolean {
    const b = this.bandOf(l);
    if (this.isFreeride(b)) return false;
    if (Math.abs(l - this.liftLateral(b)) > margin) return false;
    const u = s - Math.floor(s / LIFT_PERIOD) * LIFT_PERIOD;
    return s >= 200 && u >= 180 && u <= 220 + LIFT_SPAN;
  }

  private readonly resortCache = new Map<number, ResortProp[]>();

  /**
   * Resort furniture for section k of band b: lift towers (with bottom and top station huts),
   * piste markers down both edges of the groomer, and safety fencing where a drop sits beside it.
   */
  resort(k: number, b = 0): readonly ResortProp[] {
    const key = FeaturePlacer.key(k, b);
    let list = this.resortCache.get(key);
    if (list) return list;
    list = [];
    if (k === 0 && b === 0 && this.resortMode) {
      // Summit hut beside the drop-in platform, looking down the face.
      list.push({ kind: 'hut', s: SUMMIT_S - 12, l: 20, yaw: 0, lift: -1, seq: -1, r: 3.6 });
    }
    if (k >= 0 && !this.isFreeride(b)) {
      const s0 = k * this.sectionLength, s1 = s0 + this.sectionLength;
      // Freeride access: where a freeride face lies beside this piste, a gate on that edge just
      // below the top and every 780 m after, so the way into the powder is always marked.
      for (const sd of [-1, 1]) {
        if (!this.isFreeride(b + sd)) continue;
        for (let s = SUMMIT_S + 70; s < s1; s += 780) {
          if (s >= s0) list.push({ kind: 'freerideGate', s, l: this.corridorCenter(s, b) + sd * (this.corridorHalf(s) + 5), yaw: 0, lift: -1, seq: 2, r: 0 });
        }
      }
      // Lift: towers every TOWER_GAP along the straight line, stations at both ends.
      const ll = this.liftLateral(b);
      const side = Math.sign(ll - b * BAND) || 1;
      for (let i = Math.max(0, Math.floor(s0 / LIFT_PERIOD) - 1); i * LIFT_PERIOD < s1; i++) {
        const bottom = i * LIFT_PERIOD + 200 + LIFT_SPAN, top = i * LIFT_PERIOD + 200;
        const lift = (i * 65536 + b + 32768);
        if (top < 200) continue;
        for (let n = 0, s = bottom; s >= top - 1e-6; n++, s -= TOWER_GAP) {
          if (s >= s0 && s < s1 && !this.nearFeature(s, ll, 3)) list.push({ kind: 'liftTower', s, l: ll, yaw: 0, lift, seq: n, r: 0.7 });
        }
        for (const [s, l] of [[bottom + 14, ll + side * 6], [top - 14, ll + side * 6]] as const) {
          if (s >= s0 && s < s1) list.push({ kind: 'hut', s, l, yaw: side > 0 ? -Math.PI / 2 : Math.PI / 2, lift, seq: -1, r: 3.6 });
        }
      }
      // Piste markers (poles) on both edges of the groomer.
      for (let s = Math.ceil(s0 / 30) * 30; s < s1; s += 30) {
        const cc = this.corridorCenter(s, b), half = this.corridorHalf(s) + 2.5;
        for (const sd of [-1, 1]) {
          const l = cc + sd * half;
          if (!this.nearFeature(s, l, 2)) list.push({ kind: 'pisteMarker', s, l, yaw: 0, lift: -1, seq: 0, r: 0 });
        }
      }
      // Route signs every 400 m on the groomer's edge (and at its top below the summit), trail-map
      // boards and freeride entry gates where the freeride lines peel away from the groomer.
      const grade = this.grade(b);
      for (let s = Math.ceil((s0 - SUMMIT_S - 30) / 400) * 400 + SUMMIT_S + 30; s < s1; s += 400) {
        if (s < s0) continue;
        list.push({ kind: 'routeSign', grade, s, l: this.corridorCenter(s, b) - this.corridorHalf(s) - 3, yaw: 0, lift: -1, seq: 0, r: 0 });
      }
      for (let s = Math.ceil(s0 / 30) * 30; s < s1; s += 30) {
        for (const lane of [-1, 1]) {
          if (this.laneMerge(s, lane, b) > 0.5 && this.laneMerge(s + 30, lane, b) <= 0.5) {
            const edge = this.corridorCenter(s, b) + lane * (this.corridorHalf(s) + 4);
            list.push({ kind: 'freerideGate', s, l: edge, yaw: 0, lift: -1, seq: 0, r: 0 });
            if (lane === 1) list.push({ kind: 'trailMap', s: s - 8, l: edge - lane * 3, yaw: 0, lift: -1, seq: 0, r: 0 });
          }
        }
      }
      // Park furniture: a start gate on the boardercross, a gate pole at every slalom berm, a
      // size sign (blue S/M, red L, black XL) at the top of each jump line, and a park sign.
      const zone = this.zone(k, b);
      if (zone) {
        const P = this.parkLateral(b), toPiste = Math.sign(b * BAND - P);
        list.push({ kind: 'routeSign', grade, s: s0 + 4, l: P + toPiste * (PARK_HALF + 1), yaw: 0, lift: -1, seq: 1, r: 0 });
        if (zone === 'bx') list.push({ kind: 'freerideGate', s: s0 + 12, l: P, yaw: 0, lift: -1, seq: 0, r: 0 });
        const seen = new Set<number>();
        for (const f of this.section(k, b)) {
          if (!f.set) continue;
          if (f.kind === 'berm' && zone !== 'flow') {
            list.push({ kind: 'pisteMarker', s: f.s + f.length / 2, l: f.lateral + f.side * (f.inRun + 6.5), yaw: 0, lift: -1, seq: 0, r: 0 });
          } else if (zone === 'jumps' && (f.kind === 'tabletop' || f.kind === 'stepUp' || f.kind === 'hip') && !seen.has(f.lateral)) {
            seen.add(f.lateral);
            const size = (['blue', 'blue', 'red', 'black'] as const)[Math.min(3, f.count)]!;
            list.push({ kind: 'routeSign', grade: size, s: f.s - 4, l: f.lateral + Math.sign(f.lateral - P) * 5.5, yaw: 0, lift: -1, seq: 1, r: 0 });
          } else if (f.kind === 'catTrack') {
            for (const sd of [-1, 1]) list.push({ kind: 'fence', s: f.s - 1, l: P + sd * (PARK_HALF + 3), yaw: Math.PI / 2, lift: -1, seq: 0, r: 0 });
          }
        }
      }
      // Safety fencing between the piste and any drop within 25 m of its edge.
      for (const f of this.section(k, b)) {
        if (f.kind !== 'cliff' && f.kind !== 'rockBand') continue;
        const face = f.s + f.inRun;
        const cc = this.corridorCenter(face, b), half = this.corridorHalf(face);
        const edge = Math.abs(f.lateral - cc) - f.width / 2 - half;
        if (f.kind === 'cliff' && edge > 25) continue;
        const sd = f.lateral > cc ? 1 : -1;
        for (let s = face - 12; s <= face + 12; s += 4) {
          const c2 = this.corridorCenter(s, b);
          list.push({ kind: 'fence', s, l: c2 + sd * (this.corridorHalf(s) + 4), yaw: Math.PI / 2, lift: -1, seq: 0, r: 0 });
        }
      }
    }
    if (this.resortCache.size > 64) this.resortCache.delete(this.resortCache.keys().next().value!);
    this.resortCache.set(key, list);
    return list;
  }

  // --- Rocks (obstacles) ---------------------------------------------------------------------

  private readonly rockCache = new Map<number, Rock[]>();
  private readonly rn = new Vector3();

  /**
   * Boulders and outcrops for terrain row c (one chunk length along the fall line) of band b: frost-shattered rock sits where the slope is
   * too steep to hold snow (steeper than ~40 degrees: cliff faces, rock bands, couloir walls,
   * ridge flanks). Shared by the renderer and the collision test, so what you see is what you hit.
   * Needs the terrain attached (via decorate); returns nothing before that.
   */
  rocks(c: number, b = 0): readonly Rock[] {
    const granite = this.granite(c, b);
    const t = this.terrain;
    if (!t || c < 0) return granite;
    // Burn stump trunks, drawn like boulders (never cached: a row can be asked for while its
    // section is still being laid out, and must not freeze without them).
    let list: Rock[] | null = null;
    const s0 = c * t.chunkLength, s1 = s0 + t.chunkLength;
    for (let k = Math.floor(s0 / this.sectionLength); k <= Math.floor(s1 / this.sectionLength); k++) {
      for (const f of this.section(k, b)) {
        if (!f.stump || f.s < s0 || f.s >= s1) continue;
        (list ??= granite.slice()).push({ s: f.s + f.length / 2, l: f.lateral, scale: f.stump, sx: 1, sy: f.stump * 0.58, yaw: (f.id % 628) / 100, r: 0.45, stump: true });
      }
    }
    return list ?? granite;
  }

  /** Lays the rocks of a row in small steps: first the snow they lie on, so rocks(c, b) is cheap afterwards. */
  *layRocks(c: number, b: number): Generator<void> {
    const t = this.terrain;
    if (!t || c < 0 || this.rockCache.has(FeaturePlacer.key(c, b))) return;
    const mid = (c + 0.5) * t.chunkLength;
    for (let q = t.lateralIndex(b * BAND - BAND / 2); q <= t.lateralIndex(b * BAND + BAND / 2 - 1); q++) {
      const steps = t.prepareAt(mid, q * t.width);
      if (steps) yield* steps;
    }
    this.granite(c, b);
    yield;
  }

  /** The rock (and ice) of a row, cached: what rocks() draws besides stumps, and what obstacleAt hits. */
  private granite(c: number, b: number): readonly Rock[] {
    const t = this.terrain;
    if (!t) return [];
    const key = FeaturePlacer.key(c, b);
    let list = this.rockCache.get(key);
    if (list) return list;
    list = [];
    if (c >= 0) {
      const s0 = c * t.chunkLength, bl0 = b * BAND - BAND / 2, cell = 2;
      for (let s = s0 + 1; s < s0 + t.chunkLength; s += cell) {
        const k = Math.floor(s / this.sectionLength), fz = this.freeZone(k, b);
        if (fz === 'glacier') {
          this.icefall(s, bl0, k, b, list);
          continue;
        }
        // No loose boulders lie about the open slopes any more (Darius, 2026-12-19): a face is
        // clean snow, rock is in its cliffs and crags. Only a glacier keeps its ice blocks.
        if (!LOOSE_ROCK) continue;
        for (let l = bl0; l < bl0 + BAND; l += cell) {
          const h = hash2(this.seed ^ 0x40c7, Math.round(s) * 8191 + Math.round(l + 100000));
          if ((h & 63) !== 0) continue;
          // A spine wall is all snow: its ribs are steep but there is nothing to hit on them.
          if (fz === 'spines' || fz === 'japan' || fz === 'bowl' || fz === 'shredverse' || fz === 'railyard') continue; // (and tree powder, open bowls and the shredverse are rock-free)
          // Pistes are cleared of rock, and builds keep their footprints clean.
          if (Math.abs(l - this.corridorCenter(s, b)) < this.corridorHalf(s) + 6 || this.inLiftLine(s, l) || this.parkLane(s, l, b) > 0) continue;
          if (this.keepOut?.(s, l, 2)) continue; // (roads are ploughed clear)
          if (this.kickerAt(s, l, 4)) continue; // (and nobody builds a kicker onto rock: run-in, wedge and landing are snow)
          const ny = t.normalLocal(s, l, this.rn).y;
          // Snow holds on anything short of a real face: 42 degrees, or 16 steeper than the run
          // itself where the mountain is already steep (deep winter, the open slopes stay white).
          if (ny > Math.cos(Math.max(0.733, this.pitchAt(s) + 0.28))) continue;
          const scale = 0.8 + ((h >>> 3) & 255) / 255 * 2.2;
          const sx = scale * (0.8 + ((h >>> 11) & 63) / 120), sy = scale * (0.6 + ((h >>> 17) & 63) / 150);
          list.push({ s, l, scale, sx, sy, yaw: ((h >>> 23) & 255) * 0.0246, r: 0.75 * Math.max(sx, scale) });
        }
      }
    }
    // Nothing lies over a tunnel or in front of its mouths (it would hang in the air over the opening).
    if (list.length) list = list.filter((r) => !this.tunnels.overTube(r.s, r.l, r.r) && !this.tunnels.inClearing(r.s, r.l, r.r));
    // Never more than a renderer can draw: thin an over-full row evenly rather than cut its end off.
    // (Granite stays as sparse as it always was; only an icefall fills a row.)
    const cap = list.some((r) => r.ice) ? ROCKS_PER_ROW : GRANITE_PER_ROW;
    if (list.length > cap) {
      const all = list, step = all.length / cap;
      list = [];
      for (let i = 0; i < cap; i++) list.push(all[Math.floor(i * step)]!);
    }
    if (this.rockCache.size > 512) this.rockCache.delete(this.rockCache.keys().next().value!);
    this.rockCache.set(key, list);
    return list;
  }

  /**
   * One cross-slope strip (at s) of a glacier icefall: tumbled serac blocks, mostly knee to
   * shoulder high with the odd house-sized one, heaped in clusters over the snow. Every line
   * the designer cut through the field stays a clean channel, and each takeoff, landing and
   * pool keeps its footprint, so the ice crowds the lines without ever standing in one.
   */
  private icefall(s: number, bl0: number, k: number, b: number, out: Rock[]): void {
    const t = this.terrain!;
    const feats = this.section(k, b);
    for (let l = bl0 + 1; l < bl0 + BAND; l += 2) {
      const h = hash2(this.seed ^ 0x1ce5, Math.round(s) * 8191 + Math.round(l + 100000));
      // Clusters: the ice comes down in tongues, thick in places and bare snow between.
      const heap = valueNoise2(this.seed + 0x1ce, s / 30, l / 18) + 0.35 * valueNoise2(this.seed + 0x1cf, s / 9, l / 7);
      if ((h & 1023) / 1024 >= 0.2 * smooth((heap + 0.05) / 0.45)) continue;
      if (this.keepOut?.(s, l, 3)) continue;
      if (this.kickerAt(s, l, 7)) continue; // (a kicker on the seam from the face beside this one)
      let clear = true;
      for (const f of feats) {
        const dl = Math.abs(l - f.lateral);
        // A line (anything narrower than the bergschrund) is a channel the whole way down.
        if (f.width <= 40 && dl < Math.min(f.width / 2, 8) + 7) { clear = false; break; }
        if (s > f.s - 16 && s < f.s + f.length + 12 && dl < f.width / 2 + 7) { clear = false; break; }
      }
      if (!clear) continue;
      // Stood on its foot: a block on a steep face would roll, so the field thins out there.
      if (t.normalLocal(s, l, this.rn).y < 0.72) continue;
      const u = ((h >>> 10) & 255) / 255;
      const scale = 0.55 + u * u * 3.3;
      const sx = scale * (0.8 + ((h >>> 18) & 31) / 52), sy = scale * (0.75 + ((h >>> 23) & 31) / 50);
      const block: Rock = { s, l, scale, sx, sy, yaw: ((h >>> 3) & 127) * 0.0495, r: 0.85 * Math.max(sx, scale), ice: true };
      if (!this.inJumpLine(block, b)) out.push(block);
    }
  }

  // --- Trees (obstacles) ---------------------------------------------------------------------

  /** Trees in section k of band b: dense in glades, scattered in freeride, none on the groomer. */
  trees(k: number, b = 0): readonly Tree[] {
    const key = FeaturePlacer.key(k, b);
    const planted = this.treeCache.get(key);
    if (planted) return planted;
    for (const _ of this.plant(k, b)) void _;
    return this.treeCache.get(key)!;
  }

  sectionPlanted(k: number, b: number): boolean { return this.treeCache.has(FeaturePlacer.key(k, b)); }

  /**
   * Is all laid out that planting section k of band b reads, so that plant() makes none of it on the spot (a section
   * takes 60 to 120 ms)? `missing` hears of each section that is not. From two sections before k: a tree in its first
   * metres asks what stands round it (nearFeature), and that reads the section before the one it looks back into.
   * The rider's own face has those behind him; a face beside a ridge, planted because it is in view, has not.
   */
  plantReady(k: number, b: number, missing?: (k: number, b: number) => void): boolean {
    let all = true;
    for (let q = Math.max(1, k - PLANT_BACK); q <= k + 1; q++) for (let c = b - 1; c <= b + 1; c++) {
      if (this.sectionReady(q, c) && (c !== b || q < k - 1 || this.tunnels.ready(q, c))) continue;
      all = false;
      missing?.(q, c);
    }
    // (its last row of trees may stand just past its end, where the tunnels one section on are asked about)
    if (!this.tunnels.ready(k + 2, b)) { all = false; missing?.(k + 2, b); }
    return all;
  }

  /** Are the trees round (s, l) planted, so that obstacleAt can answer at once? */
  planted(s: number, l: number): boolean {
    const k = Math.floor(s / this.sectionLength);
    for (let q = k - 1; q <= k + 1; q++) for (let b = this.bandOf(l - 2); b <= this.bandOf(l + 2); b++) if (!this.sectionPlanted(q, b)) return false;
    return true;
  }

  /** Where a tree at (s, l) goes that would stand in the snow heaped up for a kicker's landing: to its nearer side (l: it stands clear, or in the bare kicker's own way). */
  private besideLanding(s: number, l: number, b: number): number {
    const f = this.kickerAt(s, l, 5);
    if (!f?.land || s < f.s + f.bareLength! + 5) return l;
    const near = l < f.lateral ? -1 : 1;
    for (let out = 5.5; out < 40; out += 3) for (const side of [near, -near]) {
      const x = f.lateral + side * (f.width / 2 + out);
      if (this.bandOf(x) === b && !this.nearFeature(s, x, 5) && Math.abs(x - this.corridorCenter(s, b)) >= this.corridorHalf(s) + 5) return x;
    }
    return l;
  }

  /** Would a trunk, a block or a wall of face b stand in line with a backcountry kicker, where riders come at it or ride out of it straight on? */
  inJumpLine(t: { s: number; l: number; r: number }, b: number): boolean {
    const L = this.sectionLength;
    for (let k = Math.floor((t.s - LINE_OUT - LONGEST_KICKER) / L); k <= Math.floor((t.s + LINE_IN) / L); k++) for (const f of this.kickers(k, b)) {
      if (t.s > f.s - LINE_IN && t.s < f.s + f.length + LINE_OUT && Math.abs(t.l - f.lateral) < LINE_HALF + t.r) return true;
    }
    return false;
  }

  /** How far to the side the hill leads a rider who has come down off kicker f, m, every DOWN_STEP metres of s from DOWN_FROM below its lip on. */
  private wayDown(f: Feature): Float32Array {
    let way = this.ways.get(f);
    if (way) return way;
    way = new Float32Array(Math.ceil((DOWN_END - DOWN_FROM) / DOWN_STEP) + 1);
    this.ways.set(f, way);
    const lip = f.s + f.inRun, cp = Math.cos(this.pitchAt(lip)), y = (s: number, l: number): number => this.runY(s) + this.groundOffset(s, l);
    let v = DOWN_SPEED, aside = 0, across = 0;
    for (let i = 1; i < way.length; i++) {
      const s = lip + DOWN_FROM + (i - 1) * DOWN_STEP, l = f.lateral + aside, down = (y(s - 2, l) - y(s + 2, l)) / (4 * cp), side = (y(s, l - 2) - y(s, l + 2)) / 4;
      const n = 1 + down * down + side * side, dt = (DOWN_STEP * cp) / v;
      // (it glides at 0.05, and the air brakes from 18 m/s on)
      v = Math.max(6, v + (9.81 * (down / n - 0.05 / Math.sqrt(n)) - Math.max(0, 0.012 * (v * v - 324))) * dt);
      across += ((9.81 * side) / n - DOWN_GRIP * across) * dt;
      way[i] = aside += across * dt;
    }
    return way;
  }
  private readonly ways = new WeakMap<Feature, Float32Array>();

  /** Does a tree stand where riders ride on below a kicker of face b, straight down or as the hill leads them? */
  private inWayDown(t: { s: number; l: number; r: number }, b: number): boolean {
    const L = this.sectionLength;
    for (let k = Math.floor((t.s - DOWN_END - LONGEST_KICKER) / L); k <= Math.floor(t.s / L); k++) for (const f of this.kickers(k, b)) {
      const v = t.s - f.s - f.inRun - DOWN_FROM, dl = t.l - f.lateral;
      if (v <= -DOWN_FROM || v >= DOWN_END - DOWN_FROM || Math.abs(dl) > 60) continue;
      if (Math.abs(dl) < DOWN_HALF + t.r) return true;
      if (v < 0) continue;
      const way = this.wayDown(f), i = Math.floor(v / DOWN_STEP), aside = way[i]! + (way[i + 1]! - way[i]!) * (v / DOWN_STEP - i);
      if (Math.abs(aside) > DOWN_ASIDE && Math.abs(dl - aside) < LINE_HALF + t.r + DOWN_WIDE * Math.abs(aside)) return true;
    }
    return false;
  }

  /** Does a way through the wood run here, which no tree may step onto? */
  onWay(s: number, l: number): boolean {
    const list = this.section(Math.floor(s / this.sectionLength), this.bandOf(l));
    for (let i = 0; i < list.length; i++) {
      const g = list[i]!;
      if (g.trail && s > g.s && s < g.s + g.length && Math.abs(l - trailAt(g.trail, s - g.s)) < TRAIL_CLEAR) return true;
    }
    return false;
  }

  /** Where a tree goes that stands in a kicker's way down: the nearest place beside it where one may grow and has room among `others`; NaN where there is none. */
  private besideWay(t: Tree, b: number, others: readonly Tree[], count: number): number {
    const at = { s: t.s, l: t.l, r: t.r };
    for (let out = 1.5; out < 48; out += 1.5) for (const side of [-1, 1]) {
      at.l = t.l + side * out;
      if (this.bandOf(at.l) !== b || this.onWay(at.s, at.l) || this.inWayDown(at, b) || this.inJumpLine(at, b) || this.nearFeature(at.s, at.l, 5) || this.keepOut?.(at.s, at.l, 3) || this.inLiftLine(at.s, at.l)) continue;
      if (this.tunnels.overTube(at.s, at.l, at.r) || this.tunnels.inClearing(at.s, at.l, at.r) || this.groomed(at.s, at.l) > 0.05 || Math.abs(at.l - this.corridorCenter(at.s, b)) < this.corridorHalf(at.s) + 5) continue;
      let room = true;
      for (let i = 0; i < count && room; i++) room = Math.abs(others[i]!.s - at.s) > 1.8 || Math.abs(others[i]!.l - at.l) > 1.8;
      if (room) return at.l;
    }
    return NaN;
  }

  /** Does a bay of fence stand where riders come down off a jump? (There a wooden one, and the canyon's of steel, lets them through: nobody has the time to go round it.) */
  private inLanding(f: Feature): boolean {
    const b = this.bandOf(f.lateral), k = Math.floor(f.s / this.sectionLength);
    for (let q = Math.max(1, k - 1); q <= k; q++) for (const g of this.lined(q, b)) {
      const lip = g.s + g.inRun;
      if (JUMPS.has(g.kind) && f.s < lip + LANDS && f.s + f.length > lip && Math.abs(f.lateral - g.lateral) < (g.width + Math.abs(f.skew ?? 0)) / 2 + LANDS_BESIDE) return true;
    }
    return false;
  }

  /** Plant section k of band b (what trees() returns), a few rows per step so a renderer can spread it over frames. */
  *plant(k: number, b = 0): Generator<void> {
    const key = FeaturePlacer.key(k, b);
    if (this.treeCache.has(key)) return;
    const list: Tree[] = [];
    if (k >= 1 && !this.frozen(b * BAND)) {
      const d = this.difficulty(k);
      const s0 = k * this.sectionLength;
      const glades = this.section(k, b).filter((f) => f.kind === 'glade' && !f.timber);
      // A snag stands alone against the sky: the living trees keep their distance.
      const snags = this.section(k, b).filter((f) => f.snag).map((f) => this.snagFoot(f));
      const cell = 7;
      const bl0 = b * BAND - BAND / 2;
      const tz = this.freeZone(k, b);
      // (in the canyon only a pine here and there, none against its walls; those of the face to the left may stand over the seam)
      const sandy = this.sandy(b * BAND), walls = sandy ? this.iceWalls(k, b) : NO_WALLS;
      const treeless = tz === 'bowl' || tz === 'couloirs' || tz === 'gorge' || tz === 'ridge' || tz === 'glacier' || tz === 'shredverse' || tz === 'spines' || tz === 'railyard';
      for (let s = s0; s < s0 + this.sectionLength; s += cell) {
        yield;
        for (let l = bl0; l < bl0 + BAND; l += cell) {
          const hh = hash2(this.seed ^ 0x7ee5, Math.round(s) * 4099 + Math.round(l + 1000));
          const rnd = (n: number) => ((hash2(hh, n) >>> 8) / 16777216);
          const ts = s + rnd(1) * cell;
          let tl = l + rnd(2) * cell;
          if (tl >= bl0 + BAND || this.groomed(ts, tl) > 0.05 || Math.abs(tl - this.corridorCenter(ts, b)) < this.corridorHalf(ts) + 5) continue;
          if (this.inLiftLine(ts, tl)) continue; // cut lift line
          if (this.keepOut?.(ts, tl, 3)) continue; // (and nothing grows on a road)
          // Trees cluster where they'd grow: sheltered gullies and lee slopes, thin on wind-blasted crests.
          const shelter = 0.4 + 2.2 * (1 - this.ridge(ts, tl)) ** 2;
          let p = (0.03 + 0.1 * d) * shelter * smooth((valueNoise2(this.seed + 61, ts * 0.02, tl * 0.02) + 0.2) * 2);
          // A freeride face is open: half the scattered trees, and glades spaced to flow through.
          const open = this.isFreeride(b);
          if (open) p *= treeless ? 0 : 0.5; // (bowls, couloirs, ridge crests and spine walls stand above the trees)
          let oldGrowth = false;
          let cut = false;
          for (const g of glades) {
            if (!treeless && g.trail && ts > g.s && ts < g.s + g.length) {
              // A tree trail: its cut stays clear, close timber stands right at its edges.
              const d = Math.abs(tl - trailAt(g.trail, ts - g.s));
              if (d < TRAIL_CLEAR) cut = true;
              else if (d < TRAIL_LINING) p = Math.max(p, TRAIL_LINING_P);
              continue;
            }
            if (!treeless && ts > g.s && ts < g.s + g.length && Math.abs(tl - g.lateral) < g.width / 2) {
              p = open ? 0.22 + 0.1 * d : 0.45 + 0.3 * d;
              // The pillow world's timber is old growth: close-set, tall firs (pillows stack between them).
              if (tz === 'pillows') { p = 0.55; oldGrowth = true; }
            }
          }
          if (cut) continue;
          if (sandy) {
            p *= FEW_PINES;
            if (tl < bl0 + 14 || pushFromIce(walls, ts, tl, -Infinity, 3, () => 0, AWAY) > 0) continue;
          }
          // Out in the open between the pillow lines, young firs poke a metre or two out of the snow.
          const sapling = rnd(3) > p;
          if (sapling && !(tz === 'pillows' && rnd(6) < 0.06)) continue;
          tl = this.besideLanding(ts, tl, b);
          if (this.nearFeature(ts, tl, 5) || snags.some((f) => Math.hypot(f.s + 2 - ts, f.l - tl) < 8)) continue;
          const scale = sapling ? 0.24 + rnd(4) * 0.26 : oldGrowth ? 1.1 + rnd(4) * 1.0 : 0.7 + rnd(4) * 0.9;
          // Japanese tree powder is birch wood, bare and white, with a dark spruce here and there.
          if (tz === 'japan' && !sandy && rnd(5) < 0.85) {
            const bs = 0.8 + rnd(4) * 0.6;
            list.push({ s: ts, l: tl, r: 0.3 * bs, scale: bs, birch: true }); // (its stems spread from one root)
          } else list.push({ s: ts, l: tl, r: 0.35 * scale, scale });
        }
      }
    }
    // The forest side's own: islands of old firs, round the trees that stood there before.
    if (k >= 1) for (const { timber } of this.section(k, b)) if (timber) {
      const before = list.length;
      for (let i = 0; i < timber.length; i += 3) {
        const s = timber[i]!, l = timber[i + 1]!, scale = timber[i + 2]!;
        if (this.keepOut?.(s, l, 3)) continue;
        let clear = true;
        for (let q = 0; q < before && clear; q++) clear = Math.abs(list[q]!.s - s) > 5 || Math.abs(list[q]!.l - l) > 5;
        if (clear) list.push({ s, l, r: 0.35 * scale, scale });
      }
    }
    // No trunk over a tunnel, in front of its mouths or in line with a jump.
    let kept = 0;
    for (const tr of list) if (!this.tunnels.overTube(tr.s, tr.l, tr.r) && !this.tunnels.inClearing(tr.s, tr.l, tr.r) && !this.inJumpLine(tr, b)) list[kept++] = tr;
    list.length = kept;
    yield;
    // Nor one where riders ride on below it: those step aside, the wood stays as dense.
    let left = 0;
    for (let i = 0; i < kept; i++) {
      const tr = list[i]!;
      if (this.inWayDown(tr, b)) { tr.l = this.besideWay(tr, b, list, kept); if (tr.l !== tr.l) continue; }
      list[left++] = tr;
    }
    list.length = left;
    // (More than the widest far ring shows at once, about 90: a smaller cache is planted over and over.)
    if (this.treeCache.size > 256) this.treeCache.delete(this.treeCache.keys().next().value!);
    this.treeCache.set(key, list);
  }

  /** Obstacle test for physics: does a disc of `radius` at world (x, z) touch a trunk? */
  hitObstacle(x: number, z: number, radius: number): boolean {
    return this.obstacleAt(x, z, radius) !== null;
  }

  /**
   * What a disc of `radius` at world (x, z) touches: a tree trunk, a boulder or resort furniture.
   * Given the rider's height y, only what actually stands that tall counts: you can fly over a
   * boulder below a cliff lip or a small tree, and you can't hit what you can't see.
   */
  private readonly snagCache = new Map<number, Snag>();

  /** Where a snag's trunk stands (s, lateral): beside the kicker's deck, clear of its line. */
  snagFoot(f: Feature): { s: number; l: number } {
    return { s: f.s + f.inRun + f.deck * 0.5, l: f.lateral + f.snag! * (f.width / 2 + 2.5) };
  }

  /**
   * A snag kicker's dead tree in world space: it leaves the snow beside the deck and leans out
   * and down the hill about 40 degrees, its bleached top some 6 m up, framing the air.
   */
  snagFor(f: Feature): Snag | null {
    if (!f.snag) return null;
    const cached = this.snagCache.get(f.id);
    if (cached) return cached;
    const t = this.terrain, sp = this.spline;
    if (!t || !sp) return null;
    const foot = this.snagFoot(f);
    sp.toWorldXZ(foot.s, foot.l, this.w);
    const base = new Vector3(this.w[0]!, t.heightLocal(foot.s, foot.l) - 0.5, this.w[1]!);
    sp.toWorldXZ(foot.s + 3, foot.l + f.snag * 3.5, this.w);
    const tip = new Vector3(this.w[0]!, base.y + 7, this.w[1]!);
    const snag = { base, tip };
    if (this.snagCache.size > 32) this.snagCache.delete(this.snagCache.keys().next().value!);
    this.snagCache.set(f.id, snag);
    return snag;
  }

  obstacleAt(x: number, z: number, radius: number, at?: number): 'tree' | 'rock' | 'obstacle' | null {
    if (!this.spline) return null;
    const y = at === undefined ? -Infinity : at;
    this.spline.project(x, z, this.obstacleHint, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!;
    this.obstacleHint = Math.max(0, s);
    const k = Math.floor(s / this.sectionLength);
    const b0 = this.bandOf(l - 2), b1 = this.bandOf(l + 2);
    for (let q = k - 1; q <= k + 1; q++) for (let b = b0; b <= b1; b++) {
      const list = this.trees(q, b);
      for (let i = 0; i < list.length; i++) {
        const t = list[i]!;
        const ds = t.s - s;
        if (ds > 2 || ds < -2) continue;
        const dl = t.l - l;
        const rr = t.r + radius;
        if (ds * ds + dl * dl < rr * rr && this.below(y, t.s, t.l, 7 * t.scale)) return 'tree';
      }
      const props = this.resort(q, b), built = this.section(q, b);
      for (let i = 0; i < props.length; i++) {
        const p = props[i]!;
        if (p.r === 0) continue;
        const ds = p.s - s, dl = p.l - l, rr = p.r + radius;
        if (ds * ds + dl * dl < rr * rr && this.below(y, p.s, p.l, p.kind === 'hut' ? 4.5 : 12)) return 'obstacle';
      }
      // A snag kicker's dead tree is a tree where it leaves the snow.
      for (let i = 0; i < built.length; i++) {
        const f = built[i]!;
        if (!f.snag) continue;
        const foot = this.snagFoot(f);
        const ds = foot.s - s, dl = foot.l - l, rr = 0.3 + radius;
        if (ds * ds + dl * dl < rr * rr && this.below(y, foot.s, foot.l, 2.5)) return 'tree';
      }
      // The boulder a deadfall line kinks over, under the root end of its trunk.
      for (let i = 0; i < built.length; i++) {
        const f = built[i]!;
        if (!f.prop) continue;
        const pl = f.lateral - (f.skew ?? 0) / 2, ds = f.s - s, dl = pl - l, rr = PROP_RADIUS + radius;
        if (ds * ds + dl * dl < rr * rr && this.below(y, f.s, pl, f.prop)) return this.touch(f.s, pl, PROP_RADIUS, f.prop);
      }
      // A burn stump's trunk is solid up to the underside of its snow cap (the cap is a rail).
      for (let i = 0; i < built.length; i++) {
        const f = built[i]!;
        if (!f.stump) continue;
        const ds = f.s + f.length / 2 - s, dl = f.lateral - l, rr = 0.45 + radius;
        if (ds * ds + dl * dl < rr * rr && this.below(y, f.s + f.length / 2, f.lateral, f.stump * 0.58)) return this.touch(f.s + f.length / 2, f.lateral, 0.45, f.stump * 0.58, null, true);
      }
    }
    // Rocks: rows around the rider only (each row is one terrain chunk long).
    const cl = this.terrain ? this.terrain.chunkLength : 32;
    const c = Math.floor(s / cl), c0 = this.bandOf(l - ROCK_REACH), c1 = this.bandOf(l + ROCK_REACH);
    let ice: Rock | null = null, deep = -Infinity;
    for (let q = c - 1; q <= c + 1; q++) for (let b = c0; b <= c1; b++) {
      const rocks = this.granite(q, b);
      for (let i = 0; i < rocks.length; i++) {
        const r = rocks[i]!;
        const ds = r.s - s;
        if (ds > ROCK_REACH || ds < -ROCK_REACH) continue;
        const dl = r.l - l;
        if (r.ice) {
          // (its corners reach further than its sides; where blocks lie together, the one the body is deepest in is the one to get out of)
          const far = 1.05 * Math.hypot(r.sx, r.scale) + radius;
          if (ds * ds + dl * dl >= far * far || !meetBlock(this.facesOf(r), x, y, z, radius, 0.3, this.met) || !(this.met.deep > deep)) continue;
          ice = r; deep = this.met.deep;
          continue;
        }
        const rr = r.r + radius;
        // The boulder model stands about sy tall and is sunk 0.35 x scale into the snow (stumps are
        // tested above, straight from their features).
        if (ds * ds + dl * dl < rr * rr && this.below(y, r.s, r.l, r.sy - 0.35 * r.scale + 0.3)) return this.touch(r.s, r.l, r.r, r.sy - 0.35 * r.scale);
      }
    }
    return ice && this.touch(ice.s, ice.l, ice.r, ice.sy - 0.35 * ice.scale, this.facesOf(ice));
  }

  private readonly met: BlockMeeting = { y: 0, top: 0, nx: 0, ny: 0, nz: 0, out: 0, deep: 0 };
  private readonly faces = new WeakMap<Rock, BlockFaces>();
  /** A block of ice as it lies in the world; worked out when somebody first comes near it. */
  private facesOf(r: Rock): BlockFaces {
    let f = this.faces.get(r);
    if (!f) {
      const t = this.terrain!, w = this.spline!.toWorldXZ(r.s, r.l, this.w);
      const x = w[0]!, z = w[1]!, y = t.heightLocal(r.s, r.l) - bedded(r, (s, l) => t.heightLocal(s, l));
      this.faces.set(r, (f = blockFaces(r, this.seed, x, y, z)));
    }
    return f;
  }

  /**
   * Is height y beside something `top` metres tall standing at (s, l): under its top, and not deep
   * below the snow it stands on (a rider in a tunnel passes under the rocks and trees on its roof)?
   */
  private below(y: number, s: number, l: number, top: number): boolean {
    if (y === -Infinity || !this.terrain) return true;
    const h = this.terrain.heightLocal(s, l);
    return y < h + top && y > h - 3;
  }

  /** The rock obstacleAt last found, as a body to ride over (world space; reused). */
  readonly touchedRock: RockBody = { x: 0, z: 0, radius: 0, top: 0, ice: false, wood: false, block: null };
  private touch(s: number, l: number, radius: number, height: number, block: BlockFaces | null = null, wood = false): 'rock' {
    const k = this.touchedRock;
    if (this.spline && this.terrain) {
      this.spline.toWorldXZ(s, l, this.w);
      k.x = this.w[0]!; k.z = this.w[1]!;
      k.top = this.terrain.heightLocal(s, l) + height;
    }
    k.radius = radius;
    k.ice = block !== null;
    k.wood = wood;
    k.block = block;
    return 'rock';
  }

  // --- RailProvider ------------------------------------------------------------------------

  /** Height of the snow at a world place near s, and how it lies there (0 and level without a terrain). */
  snowUnder(x: number, z: number, near: number, normal: Vector3): number {
    const t = this.terrain;
    normal.set(0, 1, 0);
    if (!t || !this.spline) return 0;
    this.spline.project(x, z, near, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!;
    t.normalLocal(s, l, normal);
    return t.heightLocal(s, l);
  }

  /** The terrain under a feature already exists (so asking for its rail or snag generates nothing); if not, it is on its way. */
  groundReady(f: Feature): boolean {
    const t = this.terrain;
    if (!t) return true;
    if (f.line) {
      // (a line is built whole: the snow under every trunk of it)
      const ps = this.linePieces(f, this.lineScratch);
      let ready = true;
      for (let i = 0; i < ps.length; i++) ready = this.groundUnder(t, ps[i]!) && ready;
      return ready;
    }
    return this.groundUnder(t, f);
  }

  /** The snow under all of f, end to end (a trunk lies askew: its ends to either side of its middle). All of it is asked for at once. */
  private groundUnder(t: ChunkGenerator, f: Feature): boolean {
    const sk = f.skew ?? 0, n = Math.max(1, Math.ceil(f.length / t.chunkLength));
    let ready = true;
    for (let i = 0; i <= n; i++) ready = t.ask(f.s + (f.length * i) / n, f.lateral + sk * (i / n - 0.5)) && ready;
    return ready;
  }

  private readonly lineScratch: Feature[] = [];

  /** The trunks of the deadfall line f belongs to, in riding order (into `out`). */
  linePieces(f: Feature, out: Feature[]): readonly Feature[] {
    let n = 0;
    // (a line never leaves the section and band its designer laid it in; the id says which)
    const list = this.section(Math.floor(f.s / this.sectionLength), (f.id % 65536) - 32768);
    for (let i = 0; i < list.length; i++) if (list[i]!.line === f.line) out[n++] = list[i]!;
    out.length = n;
    return out;
  }

  /**
   * A deadfall line's rails, built together: trunks that meet share the joint exactly, so the
   * board passes from one to the next, and where the snow bulges up under a trunk the joints
   * either side are raised until it lies clear.
   */
  private buildLine(f: Feature): void {
    const t = this.terrain!, sp = this.spline!;
    const ps = this.linePieces(f, this.lineScratch), n = ps.length;
    const lift = new Float64Array(n * 2);
    const ends: Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const p = ps[i]!, sk = p.skew ?? 0;
      sp.toWorldXZ(p.s, p.lateral - sk / 2, this.w);
      const a = new Vector3(this.w[0]!, t.heightLocal(p.s, p.lateral - sk / 2) + p.topStart, this.w[1]!);
      sp.toWorldXZ(p.s + p.length, p.lateral + sk / 2, this.w);
      const b = new Vector3(this.w[0]!, t.heightLocal(p.s + p.length, p.lateral + sk / 2) + p.topEnd, this.w[1]!);
      let up = 0;
      for (let j = 1; j < 8; j++) {
        const u = j / 8;
        up = Math.max(up, t.heightLocal(p.s + p.length * u, p.lateral + sk * (u - 0.5)) + 0.12 - (a.y + (b.y - a.y) * u));
      }
      lift[i * 2] = lift[i * 2 + 1] = up;
      ends.push(a, b);
    }
    const joined = (i: number): boolean => i + 1 < n && Math.abs(ps[i + 1]!.s - ps[i]!.s - ps[i]!.length) < 0.05;
    // (twice: a joint raised for one trunk lifts its neighbour's end too)
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) if (joined(i)) lift[i * 2 + 1] = lift[i * 2 + 2] = Math.max(lift[i * 2 + 1]!, lift[i * 2 + 2]!);
    // A steel tube is stiff: where the snow rolls over a knuckle it runs on straight, on taller
    // legs, instead of bending down with the snow. Going down the lane, a piece may fall at most
    // TUBE_BEND (rise per metre) steeper than the one before it.
    if (ps[0]!.look === 'tubeOrange' || ps[0]!.look === 'tubePurple') {
      const y = (k: number): number => ends[k]!.y + lift[k]!;
      // (the least each end may be raised: only as far as it takes to clear the snow)
      const clear = lift.slice();
      // (in a dip the joint comes up instead, splitting the turn between the two pieces)
      for (let pass = 0; pass < 20; pass++) for (let i = 0; i + 1 < n; i++) {
        if (!joined(i)) continue;
        const l0 = ps[i]!.length, l1 = ps[i + 1]!.length;
        const s0 = (y(i * 2 + 1) - y(i * 2)) / l0, s1 = (y(i * 2 + 3) - y(i * 2 + 2)) / l1;
        if (s1 - s0 > TUBE_BEND) lift[i * 2 + 1] = lift[i * 2 + 2] = lift[i * 2 + 1]! + (s1 - s0 - TUBE_BEND) / (1 / l0 + 1 / l1) + 0.01;
      }
      for (let i = 0; i + 1 < n; i++) {
        if (!joined(i)) {
          // Across a gap the next tube starts just under the line the rider flies off this one on,
          // so a transfer lands on it at any speed instead of sailing over its start.
          const l0 = ps[i]!.length, gap = ps[i + 1]!.s - ps[i]!.s - l0, slope0 = (y(i * 2 + 1) - y(i * 2)) / l0;
          // (lowered too, where the shape would start it higher: never into the snow, though)
          const fly = y(i * 2 + 1) + slope0 * gap - 0.12;
          lift[i * 2 + 2] = Math.max(clear[i * 2 + 2]!, fly - ends[i * 2 + 2]!.y);
          continue;
        }
        const l0 = ps[i]!.length, l1 = ps[i + 1]!.length;
        const slope0 = (y(i * 2 + 1) - y(i * 2)) / l0, floor = y(i * 2 + 1) + (slope0 - TUBE_BEND) * l1;
        if (y(i * 2 + 3) < floor) {
          lift[i * 2 + 3] = floor - ends[i * 2 + 3]!.y;
          if (joined(i + 1)) lift[i * 2 + 4] = lift[i * 2 + 3]!;
        }
      }
    }
    const rails: Rail[] = [];
    for (let i = 0; i < n; i++) {
      const a = ends[i * 2]!, b = ends[i * 2 + 1]!;
      a.y += lift[i * 2]!; b.y += lift[i * 2 + 1]!;
      if (i > 0 && joined(i - 1)) a.copy(ends[i * 2 - 1]!);
      ps[i]!.lift = lift[i * 2]!;
      const rail = makeRail(ps[i]!.id, 'rail', a, b);
      const look = ps[i]!.look ?? 'trunk';
      rail.surface = look === 'trunk' || look === 'pasture' ? 'wood' : 'metal';
      rail.solid = look === 'tubeOrange' || look === 'tubePurple';
      if (look === 'trunk') rail.thick = TRUNK;
      rail.bare = this.sandy(ps[i]!.lateral);
      rail.fence = look === 'avyFence' || look === 'pasture';
      if (look === 'avyFence' && !(rail.bare && this.inLanding(ps[i]!))) rail.thick = GRATE;
      if (look === 'pasture' && !this.inLanding(ps[i]!)) rail.thick = POSTS;
      if (look === 'cable' && (i === 0 || ps[i]!.topEnd > 5)) {
        let foot = Infinity;
        const flat = Math.hypot(rail.dir.x, rail.dir.z), dx = rail.dir.x / flat, dz = rail.dir.z / flat, at = this.w;
        if (i === 0) for (const along of [-CRIB.long, 0, CRIB.long]) for (const across of [-CRIB.wide, 0, CRIB.wide]) {
          const out = CRIB.beside + across;
          sp.project(a.x + dx * along - dz * out, a.z + dz * along + dx * out, ps[0]!.s, at);
          foot = Math.min(foot, t.heightLocal(at[0]!, at[1]!));
        }
        rail.mast = { end: ps[i]!.topEnd > 5 ? ps[i]!.topEnd : 0, crib: i === 0 ? ps[i]!.topStart : 0, foot };
      }
      rails.push(rail);
      if (this.railCache.size > RAIL_CACHE) this.railCache.delete(this.railCache.keys().next().value!);
      this.railCache.set(rail.id, rail);
    }
    linkRails(f.line!, rails);
  }

  /** World-space rail for a box/rail feature (cached; needs a terrain attached via decorate). */
  railFor(f: Feature): Rail | null {
    if (f.kind !== 'box' && f.kind !== 'rail') return null;
    const cached = this.railCache.get(f.id);
    if (cached) return cached;
    const t = this.terrain, sp = this.spline;
    if (!t || !sp) return null;
    if (f.line) {
      this.buildLine(f);
      return this.railCache.get(f.id) ?? null;
    }
    sp.toWorldXZ(f.s, f.lateral, this.w);
    const a = new Vector3(this.w[0]!, t.heightLocal(f.s, f.lateral) + f.topStart, this.w[1]!);
    sp.toWorldXZ(f.s + f.length, f.lateral, this.w);
    const b = new Vector3(this.w[0]!, t.heightLocal(f.s + f.length, f.lateral) + f.topEnd, this.w[1]!);
    // A fallen tree lies drifted in at its uphill end: the snow runs level onto the trunk, so it can be
    // ridden straight onto. It stays clear of the snow the rest of the way.
    if (f.natural && !f.stump) {
      let up = 0;
      a.y -= f.topStart - 0.1;
      for (let i = 1; i < 8; i++) {
        const u = i / 8;
        sp.toWorldXZ(f.s + f.length * u, f.lateral, this.w);
        up = Math.max(up, (t.heightLocal(f.s + f.length * u, f.lateral) + 0.1 - (a.y + (b.y - a.y) * u)) / (1 - u * 0.5));
      }
      a.y += up; b.y += up * 0.5;
    }
    const rail = makeRail(f.id, f.kind, a, b);
    if (f.natural) { rail.surface = 'wood'; if (!f.stump) rail.thick = TRUNK; } // (a fallen tree; park rails and boxes are steel)
    if (this.railCache.size > RAIL_CACHE) this.railCache.delete(this.railCache.keys().next().value!);
    this.railCache.set(f.id, rail);
    return rail;
  }

  private extraRails: RailProvider | null = null;
  /** Rails that are not features (the pass roads' guardrails): handed out by near() with the features' own. */
  setExtraRails(p: RailProvider | null): void { this.extraRails = p; }
  get extraRailProvider(): RailProvider | null { return this.extraRails; }

  near(x: number, z: number): readonly Rail[] {
    const list = this.nearList;
    list.length = 0;
    if (this.extraRails) {
      const more = this.extraRails.near(x, z);
      for (let i = 0; i < more.length; i++) list.push(more[i]!);
    }
    if (!this.spline) return list;
    this.spline.project(x, z, this.hintS, this.loc);
    this.hintS = Math.max(0, this.loc[0]!);
    const fs = this.featuresIn(this.hintS - 60, this.hintS + 16, this.scratch, this.loc[1]!, this.loc[1]!);
    for (let i = 0; i < fs.length; i++) {
      const r = this.railFor(fs[i]!);
      if (r) list.push(r);
    }
    return list;
  }
}
