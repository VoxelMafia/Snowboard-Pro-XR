import type { Feature, LineLook } from '../terrain/FeaturePlacer';
import { BAND } from '../terrain/FeaturePlacer';
import { FLARE, type Tunnel } from '../terrain/Tunnels';
import { faceLine, trackSpline } from './Region';

/**
 * How a track is written down: one piece after the other down the run, every length in metres along
 * the slope, every angle in degrees below the horizon. The builder keeps the height of the snow, how
 * steep it is and how fast a rider comes there, so each jump gets the landing its speed asks for.
 *
 * Landings follow the rule for safe jumps (McNeil, Hubbard): the snow falls away about as steeply as the
 * flight comes down, so a rider meets it as softly as after a small fall, whatever speed they came at.
 */
const G = 9.81, RAD = Math.PI / 180;
/** Metres of snow kept on record above the start and below the finish. */
export const HEAD = 120, TAIL = 460;
/** The start stands on a shelf: this many metres of it above the line (room for eight and the helicopter that drops them). */
const SHELF = 24;
/** From this depth on, metres, nobody rides out of a gap by themselves: they are put back beyond it. */
const DEEP = 2.5;
/** A kicker lies wholly inside one section of the mountain (FeaturePlacer asks no further). */
export const SECTION = 260;
/** Speeds deep snow settles at on a slope of 0, 5, .. 50 degrees, m/s, and how far it takes, m (measured on the game's physics). */
const SETTLE = [0, 6, 10.5, 14.2, 17, 19.4, 21.5, 23.2, 24.8, 26.2, 27.4], SETTLE_M = 71;
/** (On packed snow a board settles half as fast again, and takes longer to.) */
/** A fast rider comes this much faster than the plain one the builder reckons with. */
export const FAST = 1.25;
/** Speeds a landing is laid out for, as shares of the plain rider's, and how hard each may come down, m/s into the snow (5 is a fall of 1.3 m; the legs take 15). */
const SPEEDS = [0.55, 0.7, 0.85, 1, 1.12, FAST], LIMITS = [9, 8, 6, 5, 6, 9];
/** A tunnel's tube if the track says nothing else. */
const BORE = { w: 6.5, h: 7, cup: 1.8 }, FUNNEL = 36;
/** Heights of the landing under trial, one a metre (scratch). */
const LAND = new Float64Array(300);
/** The speed q times a plain rider's v, m/s (nobody comes more than 6 m/s faster: the air holds them back). */
const pace = (v: number, q: number): number => (q > 1 ? Math.min(v * q, v + (q - 1) * 24) : v * q);

export type Scoring = 'points' | 'time' | 'both' | 'race';

export interface TrackDef {
  readonly id: string;
  /** Level, 1.. (its name is in LEVELS). */
  readonly level: number;
  readonly name: string;
  readonly highlight: string;
  readonly scoring: Scoring;
  /** Points for bronze, silver, gold (points and both). */
  readonly points?: readonly [number, number, number];
  /** Seconds for bronze, silver, gold (time, both and race). */
  readonly times?: readonly [number, number, number];
  /** Colour of the gates and the menu card, degrees round the colour circle. */
  readonly hue: number;
  /** Phase of the day the track is ridden at, 0..1 (DayCycle), and how hard it snows, 0..1. */
  readonly day: number;
  readonly snow?: number;
  /** It lies on a glacier: the walls of its gaps are blue ice, not rock. */
  readonly glacier?: boolean;
  /** The side of the mountain it lies on, 1..3 (0 is the free ride's), and how far right of that face's middle, metres (a multiple of 200). */
  readonly face: number;
  readonly off: number;
  /** Metres down the mountain the start lies: further down is steeper (20 degrees at the top, 34 from 3000 on). */
  readonly at: number;
  build(t: TrackBuilder): void;
}

export interface KickOptions {
  /** Height of the lip over the snow, metres, and how far it points up over the horizon, degrees. */
  h: number;
  up: number;
  /** Half the width of the wedge, metres, and where it stands across the track. */
  half?: number;
  dl?: number;
  /** Packed run-in above the ramp, metres. */
  track?: number;
  /** An open gap behind the lip: how wide and how deep, metres. */
  gap?: { len: number; depth: number; from?: number };
  /** A second kicker beside it, as far to the other side of the middle as this one. */
  twin?: boolean;
}

/** One flight of the track as the builder reckons it: lip, speed, how far and how long, how far a fast rider flies, the speed a gap asks for, the hardest landing at any speed (m/s into the snow). */
export interface Hit { s: number; name: string; v: number; far: number; air: number; top: number; gap: number; worst: number }
export interface TunnelOptions {
  /** Half the tube's width, its height, and how far its floor curves up the walls, metres. */
  w?: number;
  h?: number;
  cup?: number;
  /** How high the snow over it lies above its floor, and over how many metres it rises behind the way in and falls to the way out (short: the tunnel ends in a wall). */
  hump?: number;
  rise?: number;
  fall?: number;
  /** Several tubes side by side: where each runs, metres off the middle line, for x 0..1 from the way in to the way out. */
  lanes?: readonly ((x: number) => number)[];
}
interface TunnelPlan { i0: number; i1: number; o: TunnelOptions }

export type ZoneKind = 'highlight' | 'gap' | 'pipe' | 'slide';
/** A stretch of the track that means something to the run (metres down the mountain). */
export interface Zone { kind: ZoneKind; s0: number; s1: number; name: string }
export interface TreeStand { s0: number; s1: number; density: number; clear: number; birch: boolean; big: number }
/** A line of light in the snow from s0 to s1: dl metres off the middle line, or along both rims of the walls; hue in degrees; h metres over the snow. */
export interface Glow { s0: number; s1: number; dl: number | 'rims'; hue: number; h: number }
export interface Shape { i0: number; i1: number; fn: (u: number, d: number) => number }
interface RailPlan { i: number; pieces: number; piece: number; look: LineLook; dl: number; to: number; h: number; straight: boolean; gaps: number }

export interface Track {
  readonly def: TrackDef;
  readonly n: number;
  /** Middle of its column, metres across the mountain. */
  readonly centre: number;
  /** Start line, finish line, metres down the mountain. */
  readonly start: number;
  readonly finish: number;
  /** Tables, one entry a metre from `from` on. */
  readonly from: number;
  readonly count: number;
  /** Ground of the middle line over the mountain's own slope, and that line's lateral off the column's middle. */
  readonly off: Float32Array;
  readonly mid: Float32Array;
  /** Half the floor's width, and how high the walls stand. */
  readonly half: Float32Array;
  readonly left: Float32Array;
  readonly right: Float32Array;
  /** Lean of the floor, rise per metre to the right. */
  readonly bank: Float32Array;
  /** 0..1: walls of a pipe, packed snow, glacier ice, bare rock. */
  readonly pipe: Float32Array;
  readonly pack: Float32Array;
  readonly ice: Float32Array;
  readonly rock: Float32Array;
  /** Depth of the trenches across the track. */
  readonly cut: Float32Array;
  readonly shapes: readonly Shape[];
  /** Lips shaped into the snow to be flown (hop): metres down the mountain, and how far either side of the middle line. */
  readonly lips: readonly { s: number; half: number }[];
  readonly features: readonly Feature[];
  readonly trees: readonly TreeStand[];
  readonly posts: readonly { s: number; dl: number; scale: number }[];
  readonly zones: readonly Zone[];
  readonly glows: readonly Glow[];
  readonly hits: readonly Hit[];
  readonly tunnels: readonly Tunnel[];
  /** Seconds a plain rider needs, as reckoned. */
  readonly par: number;
}

const settle = (deg: number): number => {
  const x = Math.max(0, Math.min(49.99, deg)) / 5, i = Math.floor(x);
  return SETTLE[i]! + (SETTLE[i + 1]! - SETTLE[i]!) * (x - i);
};
const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export class TrackBuilder {
  /** Per metre from the start line on. */
  private readonly y: number[] = [];
  private readonly v2: number[] = [];
  private readonly w: number[] = [];
  private readonly wl: number[] = [];
  private readonly wr: number[] = [];
  private readonly pi: number[] = [];
  private readonly pk: number[] = [];
  private readonly ic: number[] = [];
  private readonly bump: number[] = [];
  private readonly cuts: number[] = [];
  private readonly rk: number[] = [];
  private readonly shapes: Shape[] = [];
  private readonly lips: { s: number; half: number }[] = [];
  private readonly rails: RailPlan[] = [];
  private readonly feats: Feature[] = [];
  private readonly stands: TreeStand[] = [];
  private readonly posts: { s: number; dl: number; scale: number }[] = [];
  private readonly zones: Zone[] = [];
  private readonly glows: Glow[] = [];
  private readonly hits: Hit[] = [];
  private readonly bores: TunnelPlan[] = [];
  private readonly bends: { i0: number; len: number; dl: number }[] = [];
  private readonly sp = trackSpline();
  private g = Math.tan(4 * RAD);
  private lastLanding = 0;
  private end = -1;
  private time = 0;
  /** What the next metres get (smoothed where they change). */
  private readonly now = { w: 17, wl: 5, wr: 5, pi: 0, pk: 0, ic: 0 };

  constructor(private readonly def: TrackDef, private readonly n: number) {
    this.put(this.sp.y(def.at), 1);
  }

  /** Metres down the mountain, where the next piece begins. */
  get s(): number { return this.def.at + this.y.length - 1; }
  /** Metres down the mountain of the lip laid last. */
  get lip(): number { return this.hits[this.hits.length - 1]!.s; }
  /** How fast a plain rider comes here, m/s. */
  get speed(): number { return Math.sqrt(this.v2[this.v2.length - 1]!); }
  /** How far the middle line lies over the mountain's own slope here, metres. */
  get over(): number { return this.y[this.y.length - 1]! - this.sp.y(this.s); }

  private put(y: number, v2: number): void {
    const k = this.now;
    this.y.push(y); this.v2.push(v2);
    this.w.push(k.w); this.wl.push(k.wl); this.wr.push(k.wr); this.pi.push(k.pi); this.pk.push(k.pk); this.ic.push(k.ic);
    this.time += 1 / Math.max(3, Math.sqrt(v2));
  }
  /** Horizontal metres of the next metre of slope. */
  private dx(): number { return Math.cos(this.sp.pitch(this.s)); }
  /** One metre on at grade g, the rider's speed with it. */
  private step(g: number): void {
    const dx = this.dx(), last = this.y.length - 1, ve = settle(Math.atan(g) / RAD) * (this.now.pk > 0.5 ? 1.5 : 1);
    this.g = g;
    this.put(this.y[last]! - g * dx, Math.max(4, ve * ve + (this.v2[last]! - ve * ve) * Math.exp(-dx / (this.now.pk > 0.5 ? 1.6 * SETTLE_M : SETTLE_M))));
  }

  /**
   * Plain snow for `len` metres at `deg` (no angle: whatever brings the track back to the mountain's
   * own slope). The slope changes along an arc of radius r.
   */
  run(len: number, deg?: number, r = 85): this {
    for (let k = 0; k < len; k++) {
      const want = deg === undefined
        ? Math.tan(this.sp.pitch(this.s)) + Math.max(-0.18, Math.min(0.16, this.over / 90))
        : Math.tan(deg * RAD);
      const most = (1 + this.g * this.g) ** 1.5 / r;
      this.step(this.g + Math.max(-most, Math.min(most, want - this.g)));
    }
    return this;
  }

  /** Waves in the snow to pump over: `count` of them, `len` metres each and h high, on the slope as it is. */
  rollers(count: number, len: number, h: number, deg?: number): this {
    const i = this.y.length - 1;
    for (let k = 0; k < count * len; k++) this.bump[i + k] = h * Math.sin((Math.PI * k) / len) ** 2;
    return this.run(count * len, deg);
  }

  /** From here on: half the floor, metres. */
  floor(half: number): this { this.now.w = half; return this; }
  /** From here on: the walls either side (one number: both), metres high. */
  walls(left: number, right = left): this { this.now.wl = left; this.now.wr = right; return this; }
  /** From here on the snow is packed firm, 0..1. */
  packed(k: number): this { this.now.pk = k; return this; }
  /** From here on it is glacier ice, 0..1. */
  icy(k: number): this { this.now.ic = k; return this; }

  /** The line swings dl metres to the side over the next len metres (no snow is laid: ride on with run()). */
  swing(dl: number, len: number): this {
    this.bends.push({ i0: this.y.length - 1, len, dl });
    return this;
  }
  /** A turn: the line swings dl metres over len, leaning into it. */
  turn(dl: number, len: number, deg?: number): this { return this.swing(dl, len).run(len, deg); }

  /** A half pipe, `flat` metres between its rounds, walls h high. */
  pipe(len: number, deg: number, flat: number, h: number, name = 'Pipe'): this {
    const k = this.now, was = { ...k }, s0 = this.s;
    k.pi = 1; k.w = flat / 2; k.wl = k.wr = h;
    this.run(len, deg);
    this.zones.push({ kind: 'pipe', s0: s0 + 12, s1: this.s - 8, name });
    Object.assign(k, was);
    return this;
  }

  /**
   * A tunnel through snow and old ice round all that `ride` lays (turns, runs, rollers; no kicker and no
   * rail): the track's floor is the tube's floor, its banks and all. At most 250 metres always fit, up to 500 where it
   * begins early in a section. A short `fall` and a drop() right behind it is a way out high in a wall.
   */
  tunnel(ride: (t: this) => void, o: TunnelOptions = {}): this {
    const k = this.now, was = { ...k }, i0 = this.y.length - 1;
    k.w = o.w ?? BORE.w; k.wl = k.wr = 3; k.pi = 0;
    // (its way in is a funnel: whoever comes in off the middle is led into the tube, never up over it)
    for (let q = 1; q <= FUNNEL && q <= i0; q++) {
      const i = i0 + 1 - q, f = 1 - smooth(q / FUNNEL);
      this.w[i] = this.w[i]! + (k.w + FLARE - 1.5 - this.w[i]!) * f;
      this.wl[i] = this.wl[i]! + (Math.max(8, this.wl[i]!) - this.wl[i]!) * f;
      this.wr[i] = this.wr[i]! + (Math.max(8, this.wr[i]!) - this.wr[i]!) * f;
    }
    ride(this);
    Object.assign(k, { w: was.w, wl: was.wl, wr: was.wr, pi: was.pi });
    this.bores.push({ i0, i1: this.y.length - 1, o });
    return this;
  }

  /** A shovelled kicker and the landing its speed asks for. */
  kick(o: KickOptions, name = 'Kicker'): this {
    const up = Math.tan(o.up * RAD), track = o.track ?? 14, pow = 2;
    for (;;) {
      const ramp = Math.max(2 * o.h, (o.h * pow) / ((up + this.g) * this.dx()));
      const inRun = Math.ceil(track + ramp), first = this.s, lip = first + inRun, k = Math.floor(first / SECTION);
      // (whole in one section, its lip on a whole metre: a corner of the snow's grid carries its full height)
      if (first <= k * SECTION + 1 || lip + 3 >= (k + 1) * SECTION || first - this.lastLanding < 2) { this.step(this.g); continue; }
      const runIn = inRun - ramp, at = this.y.length - 1;
      for (let i = 0; i < inRun; i++) this.step(this.g);
      const far = this.land(o.h, up, name, o.gap);
      const landing = Math.min(far, (k + 1) * SECTION - lip - 3);
      const sides = o.twin ? [o.dl ?? 0, -(o.dl ?? 0)] : [o.dl ?? 0];
      for (const dl of sides) this.feats.push(this.kicker(at, inRun, runIn, pow, o.h, o.half ?? 4.5, landing, dl));
      return this;
    }
  }

  /** A drop off a rock h metres high, taken as the snow runs onto it. */
  drop(h: number, name = 'Drop', gap?: KickOptions['gap']): this {
    const at = this.y.length - 1;
    this.land(h, -this.g, name, gap, true);
    for (let i = at; i <= at + 2; i++) this.rk[i] = 1;
    return this;
  }

  /**
   * The landing behind a lip h over the snow that points up at `up` (rise per metre): a knuckle, then a
   * face as steep as the flight comes down, long enough for a fast rider. Of all knuckles and faces the
   * one is laid that meets every rider, slow to fast, the softest, and strays least from the mountain.
   */
  private land(h: number, up: number, name: string, gap?: KickOptions['gap'], cliff = false): number {
    const v = this.speed, dx = this.dx(), g0 = this.g, hill = Math.tan(this.sp.pitch(this.s)), lipS = this.s, i0 = this.y.length - 1;
    // (a rider pops: a touch higher than the lip itself points)
    const tan = up + 0.05, cos2 = 1 / (1 + tan * tan), under = cliff ? h : 0, drop0 = cliff ? 0 : h, open = gap ? (gap.from ?? 2) + gap.len : 0;
    const Y = LAND, n = LAND.length;
    let best = Infinity, bk = 0, bl = 0, bf = 0, bs = 0;
    let far = 0, air = 0, flown = 0, top = 0;
    /** A knuckle at grade k for len metres, then falling away, `steeper` more each metre, to grade f. */
    const lay = (k: number, len: number, f: number, steeper: number): void => {
      let y = -drop0, g = g0;
      Y[0] = y;
      for (let i = 1; i < n; i++) {
        if (i * dx < len) g += Math.max(-0.07, Math.min(0.07, k - g)); else g = Math.min(f, g + steeper);
        y -= g * dx;
        Y[i] = i === 1 ? (y -= under) : y;
      }
    };
    /** Rides off the lip at speed w: sets landed (metres out) and returns the speed into the snow. */
    let landed = 0;
    const fly = (w: number): number => {
      for (let i = 2; i < n; i++) {
        const x = i * dx, y = x * tan - (G * x * x) / (2 * w * w * cos2);
        if (y > Y[i]!) continue;
        landed = x;
        const vx = w * Math.sqrt(cos2), vy = vx * tan - (G * x) / vx, slope = (Y[i]! - Y[i - 1]!) / dx;
        return Math.max(0, (slope * vx - vy) / Math.hypot(1, slope));
      }
      landed = n * dx;
      return 30;
    };
    for (const k of [0.05, 0.18, 0.32]) for (let len = Math.max(3, open); len <= Math.max(44, open + 16); len += 5) for (const f of [0.55, 0.65, 0.75, 0.9]) for (const steeper of [0.01, 0.015, 0.025, 0.05]) {
      lay(k, len, f, steeper);
      let worst = 0, sum = 0;
      for (let q = 0; q < SPEEDS.length && worst < best; q++) { const hit = fly(pace(v, SPEEDS[q]!)) / LIMITS[q]!; worst = Math.max(worst, hit); sum += hit * hit; }
      let cost = worst + 0.05 * sum + Math.max(0, -drop0 - hill * landed - Y[Math.min(n - 1, Math.round(landed / dx))]!) / 60;
      if (gap && (fly(v * 0.8), landed) < open + 3) cost += 2;
      if (cost < best) { best = cost; bk = k; bl = len; bf = f; bs = steeper; }
    }
    lay(bk, bl, bf, bs);
    let worst = 0;
    for (const q of SPEEDS) worst = Math.max(worst, fly(pace(v, q)));
    fly(pace(v, FAST)); top = landed;
    fly(v); far = landed; air = far / (v * Math.sqrt(cos2));
    { const vy = v * Math.sqrt(cos2) * tan - G * air, s = (Y[Math.round(far / dx)]! - Y[Math.round(far / dx) - 1]!) / dx; flown = Math.max(4, ((v * Math.sqrt(cos2) + s * vy) / Math.hypot(1, s)) ** 2); }
    const steps = Math.ceil((top + 6) / dx), base = this.y[i0]! + drop0, w2 = this.v2[i0]!;
    for (let i = 1; i <= steps; i++) {
      this.step((Y[i - 1]! - Y[i]!) / dx);
      this.y[this.y.length - 1] = base + Y[i]!;
      // (in the air nothing brakes: the speed is taken up again where a plain rider lands)
      if (i * dx <= far) this.v2[this.v2.length - 1] = i * dx > far - 1.5 ? flown : w2;
    }
    let need = 0;
    if (gap) {
      const a = Math.round(gap.from ?? 2);
      for (let k = 0; k <= gap.len + 1; k++) this.cuts[i0 + a + k] = gap.depth * smooth(Math.min(k + 0.5, gap.len + 1.5 - k) / 2.2);
      if (gap.depth >= DEEP) this.zones.push({ kind: 'gap', s0: lipS + a - 1, s1: lipS + a + gap.len + 3, name });
      for (need = v * 0.4; need < v * 1.5; need += 0.5) if ((fly(need), landed) > a + gap.len + 1) break;
    }
    this.lastLanding = this.s;
    this.hits.push({ s: lipS, name, v, far, air, top, gap: need, worst });
    return top;
  }

  private kicker(at: number, inRun: number, runIn: number, pow: number, h: number, half: number, landing: number, dl: number): Feature {
    return {
      kind: 'stepDown', id: 0, s: this.def.at + at, length: inRun + 1 + landing, lateral: dl, width: half * 2 + 4, height: h, inRun, deck: 1, landing,
      knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: h > 4, natural: true, runIn, rampPow: pow, wedge: half,
    };
  }

  /**
   * A rail line beginning `ahead` metres down from here (nothing is laid: ride on with run()): `len`
   * metres of it, h over the snow, dl from the middle line (to `to`). `straight`: strung straight from
   * end to end, over whatever opens below it. `gaps`: that many breaks to jump.
   */
  rail(len: number, o: { look?: LineLook; h?: number; dl?: number; to?: number; ahead?: number; straight?: boolean; piece?: number; gaps?: number } = {}): this {
    const piece = o.piece ?? 8;
    this.rails.push({
      i: this.y.length - 1 + (o.ahead ?? 0), pieces: Math.max(1, Math.round(len / piece)), piece, look: o.look ?? 'trunk',
      dl: o.dl ?? 0, to: o.to ?? o.dl ?? 0, h: o.h ?? 0.45, straight: o.straight ?? false, gaps: o.gaps ?? 0,
    });
    return this;
  }

  /** Glacier ice over `len` metres of snow that is laid already, from `s` (metres down the mountain) on: the bottom of a gap. */
  freeze(s: number, len: number): this {
    const i = Math.round(s - this.def.at);
    this.ic.fill(1, i, i + len);
    return this;
  }

  /** Cuts a trench `depth` deep and `len` wide across the track, `ahead` metres down from here. */
  trench(ahead: number, len: number, depth: number): this {
    const i = this.y.length - 1 + ahead;
    for (let k = 0; k <= len; k++) this.cuts[i + k] = depth * smooth(Math.min(k + 0.5, len + 0.5 - k) / 3);
    if (depth >= DEEP) this.zones.push({ kind: 'gap', s0: this.def.at + i - 1, s1: this.def.at + i + len + 2, name: 'Trench' });
    return this;
  }

  /** Snow of a shape of its own over len metres: fn(metres into it, metres off the middle line) is added (0 at its ends). */
  shape(len: number, fn: (u: number, d: number) => number, ahead = 0): this {
    const i = this.y.length - 1 + ahead;
    this.shapes.push({ i0: i, i1: i + len, fn });
    return this;
  }

  /**
   * A small lip in snow that is laid already, `back` metres above here: h metres high, a second in the air at full
   * speed. Unlike a kicker it fits into a tunnel and a turn (best where the line goes over from one bend to the next).
   * As high over `half` metres either side, gone 3 metres further out.
   */
  hop(back: number, h = 1.4, half = 9): this {
    const RAMP = 12;
    this.lips.push({ s: this.s - back, half: half + 2 });
    return this.shape(RAMP + 3, (u, d) => {
      const x = u - RAMP, a = Math.max(0, Math.min(1, (half + 3 - Math.abs(d)) / 3));
      return h * a * a * (3 - 2 * a) * (x < 0 ? Math.max(0, u / RAMP) ** 2 : Math.max(0, 1 - x / 1.5));
    }, -back - RAMP);
  }

  /** Such lips on the finished line, each `at` metres below the start. */
  hops(at: readonly number[], h?: number, half = 12): this {
    for (const m of at) this.hop(this.s - this.def.at - m, h, half);
    return this;
  }

  /** Forest beside the track over len metres, from `clear` metres off the middle line outward. */
  trees(len: number, density: number, clear: number, o: { birch?: boolean; big?: number; ahead?: number } = {}): this {
    const s0 = this.s + (o.ahead ?? 0);
    this.stands.push({ s0, s1: s0 + len, density, clear, birch: o.birch ?? false, big: o.big ?? 1 });
    return this;
  }
  /** A line of light over the last `back` metres, for tracks ridden at night: along both rims of the walls, or dl metres off the middle line. */
  glow(back: number, o: { dl?: number | 'rims'; hue?: number; h?: number; ahead?: number } = {}): this {
    this.glows.push({ s0: this.s - back, s1: this.s + (o.ahead ?? 0), dl: o.dl ?? 'rims', hue: o.hue ?? this.def.hue, h: o.h ?? 0.15 });
    return this;
  }
  /** One tree in the track, dl off the middle line, `ahead` metres down. */
  tree(ahead: number, dl: number, scale = 1): this {
    this.posts.push({ s: this.s + ahead, dl, scale });
    return this;
  }

  /** The track's one highlight lies between `back` metres above here and `ahead` metres below. */
  highlight(back: number, ahead = 0): this { return this.zone('highlight', back, ahead, this.def.highlight); }
  /** An avalanche that breaks loose behind the rider here and stops `len` metres further down (SlabRelease.chase). */
  slide(len: number): this { return this.zone('slide', 0, len, ''); }
  zone(kind: ZoneKind, back: number, ahead: number, name: string): this {
    this.zones.push({ kind, s0: this.s - back, s1: this.s + ahead, name });
    return this;
  }

  /** The finish line. Below it the snow runs out to stop on. */
  finish(): this {
    this.end = this.y.length - 1;
    return this;
  }

  /** The track as the mountain and the run read it. */
  done(): Track {
    const { def, n } = this;
    if (this.end < 0) throw new Error(`track ${def.id} has no finish`);
    const par = this.time;
    Object.assign(this.now, { w: 22, wl: 4, wr: 4, pi: 0, ic: 0 });
    // The run-out: gentle to slow down on, then back down onto the mountain, which goes on below it.
    while (this.y.length - 1 < this.end + 110) this.run(1, 14, 120);
    while (this.y.length - 1 < this.end + TAIL) this.run(1, Math.atan(Math.tan(this.sp.pitch(this.s)) + Math.max(-0.2, Math.min(0.45, this.over / 70))) / RAD, 110);
    const N = this.y.length, count = HEAD + N, from = def.at - HEAD;
    const table = (): Float32Array => new Float32Array(count);
    const off = table(), mid = table(), half = table(), left = table(), right = table(), bank = table(), pipe = table(), pack = table(), ice = table(), cut = table(), rock = table();
    // The middle line: its turns laid one on the other.
    const line: number[] = [];
    for (let i = 0; i < N; i++) {
      let c = 0;
      for (const b of this.bends) { const x = Math.max(0, Math.min(1, (i - b.i0) / b.len)); c += b.dl * x * x * x * (10 + x * (6 * x - 15)); }
      line.push(c);
    }
    for (let j = 0; j < count; j++) {
      const i = j - HEAD, k = Math.max(0, i);
      const y = i < 0 ? this.y[0]! - i * (0.05 + 0.25 * smooth((-i - SHELF) / 20)) : this.y[k]! + (this.bump[k] ?? 0);
      off[j] = y - this.sp.y(from + j);
      mid[j] = line[k]!;
      half[j] = this.w[k]!; left[j] = this.wl[k]!; right[j] = this.wr[k]!;
      pipe[j] = this.pi[k]!; pack[j] = this.pk[k]!; ice[j] = this.ic[k]!;
      cut[j] = i < 0 ? 0 : this.cuts[k] ?? 0; rock[j] = i < 0 ? 0 : this.rk[k] ?? 0;
      // (leaning into the turn as a fast rider needs it)
      const c2 = k > 2 && k < N - 3 ? (line[k + 3]! - 2 * line[k]! + line[k - 3]!) / 9 : 0;
      bank[j] = i < 0 ? 0 : Math.max(-0.55, Math.min(0.55, (-1.1 * this.v2[k]! * c2) / G));
    }
    for (const a of [half, left, right]) blur(a, 9);
    for (const a of [pipe, bank]) blur(a, 6);
    for (const a of [pack, ice]) blur(a, 3);
    const centre = faceLine(def.face, def.off), feats: Feature[] = [];
    const id = (l: number): number => 2 ** 46 + (n * 4096 + feats.length) * 65536 + (Math.round(l / BAND) + 32768);
    for (const f of this.feats) {
      f.lateral += centre + mid[Math.round(f.s + f.inRun) - from]!;
      f.id = id(f.lateral);
      feats.push(f);
    }
    this.rails.forEach((r, q) => this.lay(r, q, feats, id, centre, off, mid, cut));
    return {
      def, n, centre, start: def.at, finish: def.at + this.end, from, count, off, mid, half, left, right, bank, pipe, pack, ice, rock, cut,
      shapes: this.shapes, lips: this.lips, features: feats, trees: this.stands, posts: this.posts, zones: this.zones, glows: this.glows, hits: this.hits, par,
      tunnels: this.bores.map((p, q) => this.bored(p, q, centre, mid)),
    };
  }

  /** Tunnel q as the mountain digs it (Tunnel.bore). */
  private bored(p: TunnelPlan, q: number, centre: number, mid: Float32Array): Tunnel {
    const { i0, i1, o } = p, len = i1 - i0, w = o.w ?? BORE.w, ht = o.h ?? BORE.h, sa = this.def.at + i0;
    const lanes = (o.lanes ?? [() => 0]).map((lane) => Float64Array.from({ length: len + 1 }, (_, i) => mid[HEAD + i0 + i]! + lane(i / len)));
    let lo = Infinity, hi = -Infinity;
    for (const a of lanes) for (const x of a) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    const l = (lo + hi) / 2, amp = (hi - lo) / 2;
    // (whoever asks about a place looks at this band only, and at tunnels that begin one section further up or down)
    if (Math.abs(l) + amp + w + FLARE + 24 > BAND / 2) throw new Error(`track ${this.def.id}: the tunnel at ${i0} m swings out of its band`);
    if (sa + len >= (Math.floor(sa / SECTION) + 2) * SECTION) throw new Error(`track ${this.def.id}: the tunnel at ${i0} m is too long to begin there`);
    return {
      id: 2 ** 45 + 2 ** 42 + this.n * 64 + q, sa, sb: sa + len, l: centre + l, amp, waves: 0, hump: o.hump ?? ht + 6, dig: 0, prof: null,
      routes: lanes.map((a, i) => ({ side: i & 1 ? 1 : -1, lifted: false, kick: NaN, path: a.map((x) => x - l) })),
      bore: { w, ht, cup: o.cup ?? BORE.cup, rise: o.rise ?? 30, fall: o.fall ?? 30 },
    };
  }

  /** The pieces of rail line q. */
  private lay(r: RailPlan, q: number, feats: Feature[], id: (l: number) => number, centre: number, off: Float32Array, mid: Float32Array, cut: Float32Array): void {
    const total = r.pieces * r.piece, gapAt = r.gaps > 0 ? Math.round(r.pieces / (r.gaps + 1)) : Infinity;
    const at = (a: Float32Array, i: number): number => a[Math.max(0, Math.min(a.length - 1, Math.round(i) + HEAD))]!;
    const ground = (i: number): number => at(off, i) - at(cut, i) + this.sp.y(this.def.at + i);
    const across = (i: number): number => centre + at(mid, i) + r.dl + (r.to - r.dl) * ((i - r.i) / total);
    const a = ground(r.i) + r.h, b = ground(r.i + total) + r.h;
    const top = (i: number): number => (r.straight ? Math.max(0.1, a + (b - a) * ((i - r.i) / total) - ground(i)) : r.h);
    for (let p = 0; p < r.pieces; p++) {
      if ((p + 1) % gapAt === 0 && p < r.pieces - 1) continue; // (left out: a gap to jump)
      const i0 = r.i + p * r.piece, i1 = i0 + r.piece, l0 = across(i0), l1 = across(i1), l = (l0 + l1) / 2;
      feats.push({
        kind: 'rail', id: id(l), s: this.def.at + i0, length: r.piece, lateral: l, width: 1.2 + Math.abs(l1 - l0), height: 0, inRun: 0, deck: 0, landing: 0,
        knuckleHeight: 0, count: 0, side: 1, topStart: top(i0), topEnd: top(i1), gapA: 0, gapB: 0, huge: false, natural: true,
        line: 2 ** 46 + this.n * 4096 + q + 1, piece: p, pieces: r.pieces, skew: l1 - l0, look: r.look,
      });
    }
  }
}

/** Evens a table out over 2r + 1 metres, twice. */
function blur(a: Float32Array, r: number): void {
  const n = a.length, t = new Float32Array(n);
  for (let pass = 0; pass < 2; pass++) {
    t.set(a);
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += t[Math.max(0, i)]!;
    for (let i = 0; i < n; i++) {
      a[i] = sum / (2 * r + 1);
      sum += t[Math.min(n - 1, i + r + 1)]! - t[Math.max(0, i - r)]!;
    }
  }
}
