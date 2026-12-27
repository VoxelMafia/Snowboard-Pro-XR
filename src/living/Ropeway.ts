import * as THREE from 'three';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { Rail } from '../physics/Rails';
import type { Detail } from '../render/Shapes';
import type { Shape } from '../lifts/Carriers';
import { LiftMesh } from '../lifts/LiftKit';
import { RopeView } from '../lifts/Rope';
import { SnowRamp, SnowTrack } from '../lifts/SnowTrack';
import { bound, edgeRail, ropeRails, wallRails, type Deck, type DeckSource, type LiftRailSource } from './LiftRails';

/**
 * A detachable ropeway up the fall line beside the rider's line: a top and a bottom terminal, towers
 * between, and carriers (gondola cabins, chairs) going round a loop. On the line they run fast and
 * swing a little; at a terminal they slow down, come off the rope and crawl along the rail round the
 * bull wheel, doors or bars open, and are brought up to speed again on the way out (see
 * knowledge-ropeways.md). Gondola.ts and ChairLift.ts say what the terminals, towers and carriers look
 * like and where riders come and go; this class lays the line out and moves it.
 *
 * Nothing is taken away where it can be seen: a line is only set out again once its bottom terminal
 * is well behind the rider, and the new one far ahead, beyond what can be seen.
 *
 * Cost: every part is drawn instanced and in three builds (fine, light, far) by its distance from the
 * rider; wheels, doors, bars and riders move on the graphics card (LiftKit). Per frame only the
 * carriers' places are written, and nothing is allocated.
 */

type Slope = { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array };
type Rect = readonly [x0: number, x1: number, z0: number, z1: number];

/** Middle of a deck's edge as built (x, z), which way is out (x, z), and how wide a ramp has room there, m. */
export type RampEdge = readonly [x: number, z: number, outX: number, outZ: number, wide: number];

export interface RopewaySpec {
  /** Line length down the fall line, terminal to terminal, and towers between. */
  len: number;
  towers: number;
  /** Carrier grip height over the terminal floor, and over the snow at a tower. */
  gripStation: number;
  gripTower: number;
  /** Half the distance between the down rope and the up rope. */
  half: number;
  /** Carrier speed on the rope and through a terminal, m/s. */
  fast: number;
  slow: number;
  /** Carriers on the loop (the headset gets half). */
  carriers: number;
  /** Lowest a grip may hang over the snow mid-span, and how far a carrier reaches down from its grip, m. */
  clear: number;
  hang: number;
  /** In a terminal: where the carriers enter (local z of the mouth) and the bull wheel's centre. */
  mouthZ: number;
  wheelZ: number;
  /** Doors open only in the terminal's slow run (a cabin), or already as it comes near (a chair's bar). */
  opensOut: boolean;
  /** Terminal footprint, as built (riders' side on -x): solid from the snow, and its floor a deck. */
  foot: Rect;
  /** What of the snow under it the floor is levelled by. */
  level: Rect;
  /** Mirror a terminal so the riders' side faces the groomed corridor (the gondola can; a chairlift's sides are fixed by its ropes). */
  mirror: boolean;
  /** Where riders come and go: a snow ramp from the deck's edge to the slope, top then bottom. The first of these edges with an easy way down (or up), or else the easiest. */
  rampTop: readonly RampEdge[];
  rampBottom: readonly RampEdge[];
  /** Steel copings to grind on each terminal (local x, y, z0, z1: a piece along z). */
  copings: readonly (readonly [number, number, number, number])[];
  /** Buildings on each terminal's deck (local x, z, width, depth), top then bottom: solid to a rider on the deck. */
  solidsTop: readonly (readonly [number, number, number, number])[];
  solidsBottom: readonly (readonly [number, number, number, number])[];
  /** Half the length of a tower foot's solid cross, m. */
  towerFoot: number;
  /** Lateral distance from the groomed corridor, m. */
  lane: readonly [number, number];
  /** The first line's top is this far ahead of the start: at least, and up to this much more. */
  first: readonly [number, number];
  /** Rail line ids of its ropes start here. */
  ropeLine: number;
  /** How brightly its terminals are lit inside at night, 0..1. */
  lit: number;
  /** How it looks, at each distance. */
  terminal(top: boolean, how: Detail, mirrored: boolean): Shape;
  tower(how: Detail): THREE.BufferGeometry;
  carrier(how: Detail): Shape;
  colors: readonly number[];
}

/** Whose eyes it is drawn for: the rider's place (world), how dark it is, the picture's height and angle. */
export interface LiftView { x: number; y: number; z: number; night: number; height: number; fov: number }

/** The trees where a line may run: whether those of a stretch are known yet, and each of them (slope coordinates, `tall` m). */
export interface Woods {
  ready(s0: number, s1: number, l0: number, l1: number): boolean;
  each(s0: number, s1: number, l0: number, l1: number, tree: (s: number, l: number, tall: number) => void): void;
}

/** Points along a span of rope, and how deep it hangs for its length. */
const SPAN = 16, SAG = 0.03;
const MAXP = 460;
/** Carriers are slowed from this far outside the mouth to this far inside it, m. */
const SLOW_OUT = 5, SLOW_IN = 3;
/** Most a tower is built higher than usual, to carry the rope over a rise or old trees, m. */
const TALLER = 16;
/** A deck can be stood on up to this far from its edge, m. */
const RIM = 0.6;
/** Friends riding a lift at once: each gets a carrier. */
const GUESTS = 7;
/** The longest ramp, m. */
const RAMP = 24;
/** The drawn builds, near to far, and how far each reaches (m): towers and carriers, then terminals. */
const DESKTOP: readonly Detail[] = ['fine', 'light', 'far'], HEADSET: readonly Detail[] = ['light', 'far'];
const REACH = { desktop: [55, 230, 1e9], headset: [42, 1e9] }, REACH_TERMINAL = { desktop: [80, 280, 1e9], headset: [75, 1e9] };

export class Ropeway implements LiftRailSource, DeckSource {
  /** The two terminal decks and then their ramps, to ride on (DeckGround). */
  readonly decks: Deck[] = [0, 1, 2, 3].map(() => ({ x: 0, y: -1e9, z: 0, yaw: 0, hw: 0, hd: 0, tilt: 0 }));
  readonly group = new THREE.Group();
  /** What can be ridden: ropes, copings, solid deck edges and tower feet (LiftRails). */
  readonly rails: Rail[] = [];
  boundX = 0;
  boundZ = 1e9;
  boundR = 0;
  private readonly hows: readonly Detail[];
  private readonly reach: readonly number[];
  private readonly reachTerminal: readonly number[];
  /** Per terminal its two meshes; per terminal, plain or mirrored, and build, what they wear. */
  private readonly terminals: { solid: LiftMesh; glass: LiftMesh; wear: { solid: THREE.BufferGeometry; glass: THREE.BufferGeometry | null }[][]; shown: number; flip: boolean }[] = [];
  private readonly towers: LiftMesh[] = [];
  private readonly carriers: { solid: LiftMesh; glass: LiftMesh | null }[] = [];
  private readonly n: number;
  private readonly rope = new RopeView(MAXP + 1);
  private readonly track = new SnowTrack(2);
  private readonly ramps = new SnowRamp(2);
  /** The carrier loop: points (world), speed, time from the first, heading, and how open doors and bars are. */
  private readonly px = new Float64Array(MAXP);
  private readonly py = new Float64Array(MAXP);
  private readonly pz = new Float64Array(MAXP);
  private readonly pv = new Float64Array(MAXP);
  private readonly pt = new Float64Array(MAXP);
  private readonly ph = new Float64Array(MAXP);
  private readonly po = new Float64Array(MAXP);
  /** The same with the ropes' pieces told from the rails in the terminals (LiftRails.ropeRails). */
  private readonly onRope = new Float64Array(MAXP);
  private np = 0;
  private loopTime = 1;
  private clock = 0;
  /** When a carrier is at the back of the top wheel and of the bottom wheel. */
  private readonly turnAt = [0, 0];
  /** When one can be got onto at the bottom (just round the wheel) and got off at the top (just before it). */
  private onAt = 0;
  private offAt = 0;
  private topS = -1e9;
  private gl = 0;
  /** Everything is drawn from here (world), so that no place is so far from zero that it trembles. */
  private readonly base = new THREE.Vector3();
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' as GroundSample['surface'], heightOnly: true };
  private readonly xz = new Float64Array(2);
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  /** Terminal frames, 0 top and 1 bottom: origin on the floor at the mouth line's centre, yaw facing out along the line. */
  private readonly st = [{ x: 0, y: 0, z: 0, yaw: 0 }, { x: 0, y: 0, z: 0, yaw: 0 }];
  /** Riders' side of each terminal in local x: -1 as built, +1 mirrored. */
  private readonly riderSide = [-1, -1];
  private readonly towerX: Float64Array;
  /** Rope height at each tower (world), and how much higher than usual it is built. */
  private readonly towerY: Float64Array;
  private readonly towerZ: Float64Array;
  private readonly towerYaw: Float64Array;
  private readonly taller: Float64Array;
  private readonly towerBuild: Int8Array;
  /** The snow under both ropes, 17 points a span. */
  private readonly under: Float64Array;
  /** Where the grips have to pass over a treetop: rope (span x 2, + 1 for the up rope), how far along it, and how high (world). */
  private readonly over: { rope: number; t: number; y: number }[] = [];
  /** The trees, once somebody knows them (main.ts). */
  woods: Woods | null = null;
  /** Per carrier: who sits in it (0 = nobody), the half of the loop it is in, its sway. */
  private readonly load: Float32Array;
  private readonly half: Int8Array;
  private readonly sway: Float32Array;
  private luck = 0.37;
  private warm = 0;
  private readonly atStart: LiftView = { x: 0, y: 0, z: 0, night: 0, height: 1080, fov: 60 };

  constructor(
    private readonly spec: RopewaySpec,
    private readonly ground: Ground,
    private readonly slope: Slope,
    private readonly corridor: (s: number) => number,
    light: boolean,
    private readonly demo = false,
    private seed = 31,
  ) {
    const hows = (this.hows = light ? HEADSET : DESKTOP);
    this.reach = light ? REACH.headset : REACH.desktop;
    this.reachTerminal = light ? REACH_TERMINAL.headset : REACH_TERMINAL.desktop;
    const none = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    for (const top of [true, false]) {
      const builds = (spec.mirror ? [false, true] : [false]).map((mirrored) => hows.map((how) => spec.terminal(top, how, mirrored)));
      const solid = new LiftMesh(builds[0]![0]!.solid, 1, false, !light), glass = new LiftMesh(builds[0]![0]!.glass ?? none, 1, true);
      const wear = builds.map((b) => b.map((s) => ({ solid: solid.worn(s.solid), glass: s.glass ? glass.worn(s.glass) : null })));
      this.terminals.push({ solid, glass, wear, shown: -1, flip: false });
      this.group.add(solid.mesh, glass.mesh);
    }
    this.n = light ? Math.ceil(spec.carriers / 2) : spec.carriers;
    for (const [k, how] of hows.entries()) {
      // (only what stands near throws a shadow: the shadow picture reaches no further)
      const near = !light && k === 0, t = new LiftMesh(spec.tower(how), spec.towers, false, near), shape = spec.carrier(how);
      this.towers.push(t);
      const c = { solid: new LiftMesh(shape.solid, this.n + GUESTS, false, near), glass: shape.glass ? new LiftMesh(shape.glass, this.n + GUESTS, true) : null };
      this.carriers.push(c);
      this.group.add(t.mesh, c.solid.mesh); if (c.glass) this.group.add(c.glass.mesh);
    }
    this.towerX = new Float64Array(spec.towers); this.towerY = new Float64Array(spec.towers); this.towerZ = new Float64Array(spec.towers);
    this.towerYaw = new Float64Array(spec.towers); this.taller = new Float64Array(spec.towers); this.towerBuild = new Int8Array(spec.towers).fill(-1);
    this.under = new Float64Array((spec.towers + 1) * 2 * (SPAN + 1));
    this.load = new Float32Array(this.n); this.half = new Int8Array(this.n); this.sway = new Float32Array(this.n);
    const hue = new THREE.Color();
    this.tints = new Float32Array(this.n * 3);
    for (let i = 0; i < this.n; i++) hue.setHex(spec.colors[i % spec.colors.length]!).toArray(this.tints, i * 3);
    this.group.add(this.rope.mesh, this.track.mesh, this.ramps.mesh);
  }
  private readonly tints: Float32Array;

  /** The snow there is built (heights come from the terrain workers a moment after start). */
  private ready(s: number, l: number): boolean {
    return this.ground.ask ? this.ground.ask(s, l) : true;
  }

  /**
   * Is the snow along the line (s to s + len at l) and round both ends made yet? What is not is asked
   * for in the background. Laying a line out on snow not yet made used to make it on the spot: a
   * second or more frozen while the menu was up or the ride began.
   */
  private lineReady(s: number, l: number, len: number): boolean {
    const g = this.ground;
    if (!g.ask) return true;
    let ok = true;
    for (let d = -32; d <= len + 32; d += 16) if (!g.ask(s + d, l)) ok = false;
    for (let e = 0; e < 2; e++) {
      const at = s + e * len;
      for (let a = -32; a <= 32; a += 16) if (!g.ask(at + a, l - 32) || !g.ask(at + a, l + 32)) ok = false;
    }
    return ok;
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  private height(x: number, z: number): number {
    return this.ground.sample(x, z, this.gs).height;
  }

  /** Height difference over a terminal's footprint at (s, l), m. */
  private steepness(s: number, l: number): number {
    let hi = -1e9, lo = 1e9;
    for (let a = -1; a <= 1; a += 2) for (let b = -1; b <= 1; b += 2) {
      this.slope.toWorldXZ(s + a * 8, l + b * 12, this.xz);
      const h = this.height(this.xz[0]!, this.xz[1]!);
      hi = Math.max(hi, h); lo = Math.min(lo, h);
    }
    return hi - lo;
  }

  /** World point of terminal i's local (x, y, z) into this.p. */
  private local(i: number, x: number, y: number, z: number): THREE.Vector3 {
    const f = this.st[i]!, c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    // local +z points along (sin yaw, cos yaw); local +x along (cos yaw, -sin yaw)
    return this.p.set(f.x + x * c + z * s, f.y + y, f.z - x * s + z * c);
  }

  private addPoint(x: number, y: number, z: number, speed: number, open: number, rope: boolean): void {
    const n = this.np;
    if (n >= MAXP) return;
    this.px[n] = x; this.py[n] = y; this.pz[n] = z; this.pv[n] = speed; this.po[n] = open;
    const d = n === 0 ? 0 : Math.hypot(x - this.px[n - 1]!, y - this.py[n - 1]!, z - this.pz[n - 1]!);
    this.pt[n] = n === 0 ? 0 : this.pt[n - 1]! + (2 * d) / (speed + this.pv[n - 1]!);
    this.onRope[n] = n === 0 ? 0 : this.onRope[n - 1]! + (rope || this.ropeEnd ? d / 10 : 1);
    this.np = n + 1; this.ropeEnd = false;
  }

  /** A carrier's speed `d` metres outside the slow run. */
  private speed(d: number): number {
    const { fast, slow } = this.spec;
    return Math.sqrt(slow * slow + (fast * fast - slow * slow) * THREE.MathUtils.clamp(d / (SLOW_OUT + SLOW_IN), 0, 1));
  }

  /** How open doors or bars are, `d` metres along from the terminal's mouth (inward negative). */
  private open(d: number): number {
    return THREE.MathUtils.clamp(this.spec.opensOut ? (16 - d) / 10 : (-SLOW_IN - d) / 1.7, 0, 1);
  }

  /** Terminal i: in at the mouth on the -x rail, round the bull wheel, out on the +x rail. */
  private terminalLoop(i: number): void {
    const { half, gripStation: g, mouthZ, wheelZ } = this.spec, deep = mouthZ - wheelZ, N = 12, R = 16;
    const at = (x: number, z: number, d: number): void => { this.local(i, x, g, z); this.addPoint(this.p.x, this.p.y, this.p.z, this.speed(d + SLOW_IN), this.open(d), false); };
    for (let k = 0; k <= N; k++) at(-half, mouthZ - (k / N) * deep, -(k / N) * deep);
    if (i === 0) this.offAt = this.pt[this.np - 1]! - 1;
    for (let k = 1; k < R; k++) {
      const a = (k / R) * Math.PI;
      at(-half * Math.cos(a), wheelZ - half * Math.sin(a), -deep);
      if (k === R / 2) this.turnAt[i] = this.pt[this.np - 1]!;
    }
    if (i === 1) this.onAt = this.pt[this.np - 1]!;
    for (let k = 0; k <= N; k++) at(half, wheelZ + (k / N) * deep, -(1 - k / N) * deep);
  }

  /** The two ends of span j (0 from the top terminal, `towers` to the bottom one) of the down (0) or up (1) rope, into `ends`. */
  private readonly ends = new Float64Array(6);
  private spanEnds(j: number, up: number): Float64Array {
    const { half, gripStation, mouthZ, towers } = this.spec, e = this.ends, sgn = up ? -1 : 1;
    for (let k = 0; k < 2; k++) {
      const t = j - 1 + k;
      if (t < 0) { this.local(0, sgn * half, gripStation, mouthZ); e[0] = this.p.x; e[1] = this.p.y; e[2] = this.p.z; continue; }
      if (t >= towers) { this.local(1, -sgn * half, gripStation, mouthZ); e[3] = this.p.x; e[4] = this.p.y; e[5] = this.p.z; continue; }
      const yaw = this.towerYaw[t]!;
      e[k * 3] = this.towerX[t]! + sgn * half * Math.cos(yaw); e[k * 3 + 1] = this.towerY[t]!; e[k * 3 + 2] = this.towerZ[t]! - sgn * half * Math.sin(yaw);
    }
    return e;
  }

  /** The least height of the rope over the snow, `d` metres from the nearer terminal's mouth. */
  private least(d: number): number {
    const low = this.spec.hang + 0.45;
    return low + (Math.max(low, this.spec.clear) - low) * Math.min(1, d / 30);
  }

  /** Which treetops the carriers have to pass over (raise). */
  private passTrees(): void {
    const { len, half, hang, towers } = this.spec, reach = half + 4;
    this.over.length = 0;
    this.woods?.each(this.topS, this.topS + len, this.gl - reach, this.gl + reach, (s, l, tall) => {
      this.slope.toWorldXZ(s, l, this.xz);
      const x = this.xz[0]!, z = this.xz[1]!, need = this.height(x, z) + tall + hang + 0.5, wide = 1.3 + tall * 0.17;
      for (let j = 0; j <= towers; j++) for (let up = 0; up < 2; up++) {
        const e = this.spanEnds(j, up), dx = e[3]! - e[0]!, dz = e[5]! - e[2]!, d = Math.hypot(dx, dz), t = ((x - e[0]!) * dx + (z - e[2]!) * dz) / (d * d);
        if (t < 0 || t > 1 || Math.abs((x - e[0]!) * dz - (z - e[2]!) * dx) / d > wide) continue;
        this.over.push({ rope: j * 2 + up, t: THREE.MathUtils.clamp(t, 0.03, 0.97), y: need });
      }
    });
  }

  /** Trees standing in the terminals of a line at (s, l), at its towers' feet, or before a terminal, where the rope is still low. */
  private inTheWay(s: number, l: number): number {
    const { len, half, foot, towers } = this.spec, wide = Math.max(-foot[0], foot[1]) + 1.5;
    let n = 0;
    this.woods?.each(s - 14, s + len + 14, l - wide, l + wide, (ts, tl, tall) => {
      const u = ts - s, end = Math.min(u, len - u), off = Math.abs(tl - l), k = (u / len) * (towers + 1);
      if (end < 12 || (off < half + 1.3 + tall * 0.17 && end < 12 + tall * 8) || (off < 2.5 && Math.abs(k - Math.round(k)) * len < 2.5 * (towers + 1))) n++;
    });
    return n;
  }

  /**
   * Towers tall enough: where the rope would hang too low over the snow the towers beside it are built
   * higher, as on a real line, so that the rope stays one clean curve from tower to tower.
   */
  private raise(): void {
    const { towers } = this.spec, T = towers;
    this.taller.fill(0);
    for (let j = 0; j <= T; j++) for (let up = 0; up < 2; up++) {
      const e = this.spanEnds(j, up), ax = e[0]!, az = e[2]!, bx = e[3]!, bz = e[5]!;
      for (let k = 0; k <= SPAN; k++) this.under[(j * 2 + up) * (SPAN + 1) + k] = this.height(ax + ((bx - ax) * k) / SPAN, az + ((bz - az) * k) / SPAN);
    }
    this.passTrees();
    for (let round = 0; round < 40; round++) {
      let worstAll = 0;
      for (let j = 0; j <= T; j++) for (let up = 0; up < 2; up++) {
        const e = this.spanEnds(j, up), d = Math.hypot(e[3]! - e[0]!, e[5]! - e[2]!), sag = d * SAG;
        let worst = 0.02, at = 0;
        for (let k = 1; k < SPAN; k++) {
          const t = k / SPAN, near = Math.min(j === 0 ? t * d : 1e9, j === T ? (1 - t) * d : 1e9);
          const lack = this.under[(j * 2 + up) * (SPAN + 1) + k]! + this.least(near) - (e[1]! + (e[4]! - e[1]!) * t - sag * 4 * t * (1 - t));
          if (lack > worst) { worst = lack; at = t; }
        }
        for (const o of this.over) {
          if (o.rope !== j * 2 + up) continue;
          const lack = o.y - (e[1]! + (e[4]! - e[1]!) * o.t - sag * 4 * o.t * (1 - o.t));
          if (lack > worst) { worst = lack; at = o.t; }
        }
        if (at === 0) continue;
        // Shared between the two towers by how near it is to each; a terminal cannot be raised.
        const a = j > 0 ? 1 - at : 0, b = j < T ? at : 0, w = a * a + b * b;
        if (w < 1e-6) continue;
        for (const [t, share] of [[j - 1, a], [j, b]] as const) {
          if (share === 0) continue;
          const more = Math.min(TALLER - this.taller[t]!, (worst * share) / w);
          if (more > 0.001) { this.taller[t]! += more; this.towerY[t]! += more; worstAll = Math.max(worstAll, more); }
        }
      }
      if (worstAll < 0.01) break;
    }
  }

  /**
   * The rope from terminal `from`'s mouth to the other's over the towers. Leaving a terminal on its
   * +x rail: the top's +x is the towers' +x (the down rope); the bottom's +x is their -x (the up rope).
   */
  private lineRun(from: number): void {
    const { towers, hang } = this.spec, up = from;
    let total = 0, gone = 0;
    for (let j = 0; j <= towers; j++) { const e = this.spanEnds(j, up); total += Math.hypot(e[3]! - e[0]!, e[5]! - e[2]!); }
    for (let i = 0; i <= towers; i++) {
      const j = up ? towers - i : i, e = this.spanEnds(j, up), d = Math.hypot(e[3]! - e[0]!, e[5]! - e[2]!), sag = d * SAG;
      for (let k = 1; k <= SPAN; k++) {
        const kk = up ? SPAN - k : k, t = kk / SPAN;
        let y = e[1]! + (e[4]! - e[1]!) * t - sag * 4 * t * (1 - t);
        if (k < SPAN) y = Math.max(y, this.under[(j * 2 + up) * (SPAN + 1) + kk]! + hang + 0.25);
        const here = gone + (d * k) / SPAN, near = Math.min(here, total - here);
        // (the last point is the next terminal's first: it is laid there)
        if (i === towers && k === SPAN) { this.ropeEnd = true; continue; }
        // A chair's bar goes down on its way up from the bottom and up again before the top.
        this.addPoint(e[0]! + (e[3]! - e[0]!) * t, y, e[2]! + (e[5]! - e[2]!) * t, this.speed(near + SLOW_IN), this.open(near), true);
      }
      gone += d;
    }
  }
  /** The next point ends a rope, though a terminal lays it. */
  private ropeEnd = false;

  /** Lay out a line whose top terminal stands at `topS` and bottom terminal len further down, at lateral `l`. */
  private place(topS: number, l: number): void {
    const sp = this.spec;
    this.topS = topS;
    this.gl = l;
    const botS = topS + sp.len;
    // Terminal frames: each faces the other along the line.
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? topS : botS, f = this.st[i]!;
      this.slope.toWorldXZ(s, l, this.xz);
      f.x = this.xz[0]!; f.z = this.xz[1]!;
      this.slope.toWorldXZ(i === 0 ? s + 20 : s - 20, l, this.xz);
      f.yaw = Math.atan2(this.xz[0]! - f.x, this.xz[1]! - f.z);
      f.y = 0;
    }
    // Riders' side: toward the groomed corridor, where riders come from and go to (if it may be mirrored).
    const toward = this.corridor(topS) >= l ? 1 : -1;
    this.slope.toWorldXZ(topS, l + 1, this.xz);
    const latX = this.xz[0]! - this.st[0]!.x, latZ = this.xz[1]! - this.st[0]!.z;
    for (let i = 0; i < 2; i++) {
      const f = this.st[i]!, minusX = -(Math.cos(f.yaw) * latX - Math.sin(f.yaw) * latZ) >= 0 ? 1 : -1, flip = sp.mirror && minusX !== toward;
      this.riderSide[i] = flip ? 1 : -1;
      // Its floor is level with the highest snow under it: riders come in level from uphill, no snow
      // stands in the hall, and carriers leave the valley over the rising slope, not into it. Downhill
      // it stands on its foundation.
      const [x0, x1, z0, z1] = sp.level;
      let hi = -1e9;
      for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) {
        this.local(i, (x0 + ((x1 - x0) * a) / 4) * -this.riderSide[i]!, 0, z0 + ((z1 - z0) * b) / 4);
        hi = Math.max(hi, this.height(this.p.x, this.p.z));
      }
      f.y = hi + 0.1;
      const t = this.terminals[i]!;
      t.flip = flip; t.shown = -1;
    }
    this.base.set(this.st[0]!.x, this.st[0]!.y, this.st[0]!.z);
    for (let i = 0; i < 2; i++) {
      // Its foundation goes down to the lowest snow round it.
      const f = this.st[i]!, [x0, x1, z0, z1] = sp.foot;
      let lo = f.y;
      for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) { this.local(i, -this.riderSide[i]! * (x0 - 2.5 + ((x1 - x0 + 5) * a) / 4), 0, z0 - 2.5 + ((z1 - z0 + 5) * b) / 4); lo = Math.min(lo, this.height(this.p.x, this.p.z)); }
      this.e.set(0, f.yaw, 0); this.q.setFromEuler(this.e);
      this.m4.compose(this.p.set(f.x, f.y, f.z).sub(this.base), this.q, this.one);
      const t = this.terminals[i]!;
      for (const m of [t.solid, t.glass]) { m.put(0, this.m4, f.y - lo + 1, 0, 0, sp.lit); m.mesh.boundingSphere!.set(this.p, 30); m.show(1); }
    }
    for (let k = 0; k < sp.towers; k++) {
      const s = topS + ((k + 1) / (sp.towers + 1)) * sp.len;
      this.slope.toWorldXZ(s, l, this.xz);
      const x = this.xz[0]!, z = this.xz[1]!;
      this.slope.toWorldXZ(s + 5, l, this.xz);
      this.towerX[k] = x; this.towerZ[k] = z; this.towerY[k] = this.height(x, z) + sp.gripTower;
      this.towerYaw[k] = Math.atan2(this.xz[0]! - x, this.xz[1]! - z);
      this.towerBuild[k] = -1;
    }
    this.raise();
    // The loop: round the top wheel, down to the bottom, round its wheel, back up.
    this.np = 0;
    this.terminalLoop(0);
    this.lineRun(0);
    this.terminalLoop(1);
    this.lineRun(1);
    this.local(0, -sp.half, sp.gripStation, sp.mouthZ);
    this.addPoint(this.p.x, this.p.y, this.p.z, this.speed(SLOW_IN), this.open(0), true);
    this.loopTime = this.pt[this.np - 1]!;
    this.headings();
    for (let i = 0; i < 2; i++) this.setRamp(i);
    this.buildRails();
    const r = this.boundR + 30, mid = this.p.set(this.boundX, (this.st[0]!.y + this.st[1]!.y) / 2, this.boundZ).sub(this.base);
    const tall = Math.hypot(r, (this.st[0]!.y - this.st[1]!.y) / 2 + 20);
    for (const t of this.towers) t.mesh.boundingSphere!.set(mid, tall);
    for (const c of this.carriers) { c.solid.mesh.boundingSphere!.set(mid, tall); c.glass?.mesh.boundingSphere!.set(mid, tall); }
    this.rope.lay(this.px, this.py, this.pz, this.np - 1, this.base, mid, tall);
    for (let i = 0; i < 2; i++) this.layTrack(i);
    this.track.done(this.base, mid, tall);
    this.ramps.done(this.base, mid, tall);
    // Riders go up, few come down again.
    for (let i = 0; i < this.n; i++) { const t = (this.clock + (i / this.n) * this.loopTime) % this.loopTime; this.half[i] = this.halfAt(t); this.load[i] = this.riders(this.half[i]!); this.sway[i] = 0; }
  }

  /** Which way a carrier looks at each point: along the loop, turned evenly between points. */
  private headings(): void {
    const n = this.np - 1; // (the last point is the first again)
    let was = 0;
    for (let k = 0; k <= n; k++) {
      const a = (k + n - 1) % n, b = (k + 1) % n;
      let h = Math.atan2(this.px[b]! - this.px[a]!, this.pz[b]! - this.pz[a]!);
      if (k > 0) h = was + Math.atan2(Math.sin(h - was), Math.cos(h - was));
      this.ph[k] = was = h;
    }
  }

  /** 1 on the way up (from the bottom wheel to the top one), else 0. */
  private halfAt(t: number): number { return t > this.turnAt[1]! || t < this.turnAt[0]! ? 1 : 0; }
  private riders(up: number): number {
    this.luck = (this.luck * 9.31 + 0.217) % 1;
    return this.luck < (up ? 0.12 : 0.86) ? 0 : 0.05 + 0.95 * ((this.luck * 57.3) % 1);
  }

  private readonly corners: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  /** Solid walls round terminal i's rectangle, as built or mirrored; `onDeck` ones stand on the floor. */
  private walls(i: number, x0: number, x1: number, z0: number, z1: number, floorY: number, onDeck = false, open?: (x: number, z: number) => boolean): void {
    if (this.riderSide[i]! > 0) { const x = x0; x0 = -x1; x1 = -x; }
    const cx = [x0, x1, x1, x0], cz = [z0, z0, z1, z1];
    for (let k = 0; k < 4; k++) { this.local(i, cx[k]!, 0, cz[k]!); this.corners[k * 2] = this.p.x; this.corners[k * 2 + 1] = this.p.z; }
    wallRails(this.rails, this.corners, floorY, onDeck ? () => floorY : (x, z) => this.height(x, z), open);
  }

  /** The rideable pieces of this line, rebuilt only when it is set out again. */
  private buildRails(): void {
    const sp = this.spec, out = this.rails, a = new THREE.Vector3(), b = new THREE.Vector3();
    out.length = 0;
    ropeRails(this.px, this.py, this.pz, this.onRope, this.np, 9, out, sp.ropeLine);
    const [fx0, fx1, fz0, fz1] = sp.foot;
    for (let i = 0; i < 2; i++) {
      for (const [x, y, z0, z1] of sp.copings) {
        a.copy(this.local(i, x, y, z0)); b.copy(this.local(i, x, y, z1));
        out.push(edgeRail(a, b, false));
      }
      // The terminal's walls from the snow, and the buildings on its deck.
      const ramp = this.decks[2 + i]!, cr = Math.cos(ramp.yaw), sr = Math.sin(ramp.yaw);
      this.walls(i, fx0, fx1, fz0, fz1, this.st[i]!.y, false, (x, z) => Math.abs((x - ramp.x) * cr - (z - ramp.z) * sr) < ramp.hw + 1 && Math.abs((x - ramp.x) * sr + (z - ramp.z) * cr) < ramp.hd);
      this.rampWalls(ramp);
      const dk = this.decks[i]!;
      this.local(i, (-this.riderSide[i]! * (fx0 + fx1)) / 2, 0, (fz0 + fz1) / 2);
      dk.x = this.p.x; dk.z = this.p.z; dk.y = this.st[i]!.y; dk.yaw = this.st[i]!.yaw; dk.hw = (fx1 - fx0) / 2 - RIM; dk.hd = (fz1 - fz0) / 2 - RIM; // (inside the walls: a rider held at a wall never stands on it)
      for (const [x, z, w, d] of i === 0 ? sp.solidsTop : sp.solidsBottom) this.walls(i, x - w / 2, x + w / 2, z - d / 2, z + d / 2, this.st[i]!.y, true);
    }
    // Tower feet: two short crossed solid pieces at hip height, so a rider glances off the mast.
    for (let k = 0; k < sp.towers; k++) {
      const x = this.towerX[k]!, z = this.towerZ[k]!, y = this.height(x, z) + 1, r = sp.towerFoot;
      a.set(x - r, y, z); b.set(x + r, y, z); out.push(edgeRail(a, b, true));
      a.set(x, y, z - r); b.set(x, y, z + r); out.push(edgeRail(a, b, true));
    }
    bound(out, this);
  }

  /** Where terminal i's ramp leaves its deck, how far it reaches and how steeply: to where the snow is met at an easy grade. */
  private setRamp(i: number): void {
    const f = this.st[i]!, d = this.decks[2 + i]!, m = -this.riderSide[i]!;
    let best = 1e9;
    for (const [edgeX, edgeZ, ox, oz, wide] of i === 0 ? this.spec.rampTop : this.spec.rampBottom) {
      // (from where the deck to stand on ends, a little inside its rounded edge)
      const ex = edgeX - ox * (RIM + 0.05), ez = edgeZ - oz * (RIM + 0.05);
      let long = 3, grade = 0;
      for (; long < RAMP; long++) {
        let snow = 0;
        for (let k = -1; k <= 1; k++) { this.local(i, m * (ex + ox * long + (oz * k * wide) / 2), 0, ez + oz * long + (ox * k * wide) / 2); snow += this.height(this.p.x, this.p.z) / 3; }
        grade = (f.y - snow) / long;
        if (Math.abs(grade) < 0.3) break;
      }
      if (Math.abs(grade) >= best) continue;
      best = Math.abs(grade);
      this.local(i, m * (ex + (ox * long) / 2), 0, ez + (oz * long) / 2);
      // (the ramp's own +x leads away from the terminal)
      const c = Math.cos(f.yaw), s = Math.sin(f.yaw), wx = m * ox * c + oz * s, wz = -m * ox * s + oz * c;
      d.x = this.p.x; d.z = this.p.z; d.yaw = Math.atan2(-wz, wx); d.hw = long / 2; d.hd = wide / 2;
      d.y = f.y - (grade * long) / 2; d.tilt = -grade;
      if (best < 0.32) return;
    }
  }

  /** The ramp's two sides, solid where it stands over the snow. */
  private rampWalls(d: Deck): void {
    const c = Math.cos(d.yaw), s = Math.sin(d.yaw), n = Math.max(1, Math.round(d.hw / 1.25)), a = new THREE.Vector3(), b = new THREE.Vector3();
    const at = (x: number, z: number, o: THREE.Vector3): number => {
      o.set(d.x + x * c + z * s, 0, d.z - x * s + z * c);
      const floor = d.y + x * d.tilt!, snow = this.height(o.x, o.z);
      o.y = Math.min(floor, snow) + 1;
      return floor - snow;
    };
    for (const z of [-d.hd, d.hd]) for (let k = 0; k < n; k++) {
      const g0 = at(-d.hw + (2 * d.hw * k) / n, z, a), g1 = at(-d.hw + (2 * d.hw * (k + 1)) / n, z, b);
      if (g0 > 0.5 || g1 > 0.5) this.rails.push(edgeRail(a, b, true));
    }
  }

  /** The ramp's snow, and from its foot a groomed track: from the top out and down onto the run, into the bottom from the slope above. */
  private layTrack(i: number): void {
    const d = this.decks[2 + i]!, ground = (x: number, z: number): number => this.height(x, z);
    this.ramps.lay(i, d, ground);
    const x0 = d.x + (d.hw - 1) * Math.cos(d.yaw), z0 = d.z - (d.hw - 1) * Math.sin(d.yaw), s = i === 0 ? this.topS : this.topS + this.spec.len;
    this.slope.toWorldXZ(s + (i === 0 ? 45 : -45), this.gl + (this.corridor(s) >= this.gl ? 1 : -1) * 30, this.xz);
    this.track.lay(i, x0, z0, this.xz[0]!, this.xz[1]!, ground);
  }

  /** Which build a thing `d` metres off is drawn in; one already shown stays a little longer, so that none flickers. */
  private build(reach: readonly number[], d: number, was: number): number {
    let k = 0;
    while (d > reach[k]! * (was >= 0 && was <= k ? 1.06 : 1)) k++;
    return k;
  }

  /** Every build of every part is drawn once, as nothing, while the line is still far: none is sent to the graphics card first in mid-ride. Then none is drawn until the line has its place. */
  private warmUp(): void {
    const t = this.warm++, deep = this.hows.length;
    if (t > deep * 2) {
      if (t > deep * 2 + 1) return;
      for (const m of this.towers) m.show(0);
      for (const c of [...this.terminals, ...this.carriers]) { c.solid.show(0); c.glass?.show(0); }
      return;
    }
    for (const s of this.terminals) {
      const wear = s.wear[t >= deep ? s.wear.length - 1 : 0]![t % deep]!;
      s.solid.mesh.geometry = wear.solid; if (wear.glass) s.glass.mesh.geometry = wear.glass;
    }
  }

  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3, view: LiftView = this.atStart): void {
    const sp = this.spec;
    // Set out again only once the bottom terminal is well behind; the new one far ahead, out of sight.
    const fresh = this.topS < -1e8, soonest = this.demo ? 40 : fresh ? sp.first[0] : 1000;
    if (this.topS + sp.len < riderS - 200 && this.ready(riderS + soonest, riderL)) {
      const seed0 = this.seed, more = this.demo ? 0 : fresh ? sp.first[1] : 300;
      const s = riderS + soonest + (more > 0 ? this.rnd() * more : 0);
      // Of a few candidate lines, the one whose terminals stand on the gentlest snow.
      let best = 1e9, bs = s, bl = 0, waiting = false;
      // (in a thick wood it looks further, until no tree stands in the way)
      for (let c = 0; c < (this.demo ? 1 : 6) || (!this.demo && !waiting && best >= 40 && c < 20); c++) {
        const cs = s + c * 40, side = this.rnd() < 0.5 ? -1 : 1;
        const cl = this.demo ? riderL + (sp.mirror ? 45 : -45) : this.corridor(cs) + side * (sp.lane[0] + this.rnd() * (sp.lane[1] - sp.lane[0]));
        const wide = Math.max(-sp.foot[0], sp.foot[1]) + 1.5, known = !this.woods || this.woods.ready(cs - 14, cs + sp.len + 14, cl - wide, cl + wide);
        if (!this.lineReady(cs, cl, sp.len) || !known) { waiting = true; continue; }
        // (a tree in the hall weighs more than any slope)
        const d = this.steepness(cs, cl) + this.steepness(cs + sp.len, cl) + 40 * this.inTheWay(cs, cl);
        if (d < best) { best = d; bs = cs; bl = cl; }
      }
      // (the same candidates again next frame, once their snow is made)
      if (waiting) this.seed = seed0;
      else this.place(bs, bl);
    }
    this.group.position.subVectors(this.base, origin);
    if (this.np < 2) { this.warmUp(); return; }
    this.rope.see(view.height, view.fov, view.night);
    for (let i = 0; i < 2; i++) {
      const t = this.terminals[i]!, f = this.st[i]!, k = this.build(this.reachTerminal, Math.hypot(view.x - f.x, view.y - f.y, view.z - f.z), t.shown);
      if (k === t.shown) continue;
      const wear = t.wear[t.flip ? 1 : 0]![k]!;
      t.shown = k;
      t.solid.mesh.geometry = wear.solid; t.solid.mesh.castShadow = this.hows[0] === 'fine' && k === 0;
      t.glass.mesh.visible = wear.glass !== null; if (wear.glass) t.glass.mesh.geometry = wear.glass;
    }
    this.sortTowers(view);
    this.moveCarriers(dt, view);
  }

  private sortTowers(view: LiftView): void {
    const sp = this.spec;
    let changed = false;
    for (let k = 0; k < sp.towers; k++) {
      const b = this.build(this.reach, Math.hypot(view.x - this.towerX[k]!, view.y - this.towerY[k]! + sp.gripTower / 2, view.z - this.towerZ[k]!), this.towerBuild[k]!);
      if (b !== this.towerBuild[k]) { this.towerBuild[k] = b; changed = true; }
    }
    if (!changed) return;
    for (let b = 0; b < this.towers.length; b++) {
      const m = this.towers[b]!;
      let n = 0;
      for (let k = 0; k < sp.towers; k++) {
        if (this.towerBuild[k] !== b) continue;
        this.e.set(0, this.towerYaw[k]!, 0); this.q.setFromEuler(this.e);
        this.p.set(this.towerX[k]!, this.towerY[k]! - this.taller[k]! - sp.gripTower - 0.3, this.towerZ[k]!).sub(this.base);
        m.put(n++, this.m4.compose(this.p, this.q, this.one), this.taller[k]!, 0, k + 1);
      }
      m.show(n);
    }
  }

  // --- Riding it (src/lifts/LiftRide) ---
  /** The carrier the player sits in, -1 = none: its other riders stay away. */
  ridden = -1;
  private ticked = false;
  /** Where locate() found a carrier's grip (world), how it hangs, how fast it goes, and how open it is. */
  readonly carrierAt = new THREE.Vector3();
  readonly carrierQ = new THREE.Quaternion();
  readonly carrierV = new THREE.Vector3();
  private carrierOpen = 0;

  /** Stands somebody here on the valley terminal's deck? */
  onValleyDeck(p: THREE.Vector3): boolean {
    const d = this.decks[1]!, x = p.x - d.x, z = p.z - d.z, c = Math.cos(d.yaw), s = Math.sin(d.yaw);
    return this.np > 2 && Math.abs(p.y - d.y) < 0.6 && Math.abs(x * c - z * s) < d.hw && Math.abs(x * s + z * c) < d.hd;
  }
  /** Seconds until carrier i is at the loop's time t. */
  private until(i: number, t: number): number {
    const at = (this.clock + (i / this.n) * this.loopTime) % this.loopTime;
    return (t - at + this.loopTime) % this.loopTime;
  }
  /** Time passes until the next carrier can be got onto: this one. */
  takeNext(): number {
    let best = 0;
    for (let i = 1; i < this.n; i++) if (this.until(i, this.onAt) < this.until(best, this.onAt)) best = i;
    this.clock = (this.clock + this.until(best, this.onAt)) % this.loopTime;
    this.load[best] = 0; this.half[best] = 1; this.sway[best] = 0;
    return (this.ridden = best);
  }
  /** Is it time to get off carrier i? */
  atTop(i: number): boolean { const past = this.loopTime - this.until(i, this.offAt); return past < 3; }
  /** Where the way off the top deck begins (world x, z), and which way it leads. */
  wayOff(out: THREE.Vector4): void {
    const d = this.decks[2]!, x = Math.cos(d.yaw), z = -Math.sin(d.yaw);
    out.set(d.x - x * (d.hw + 1.2), d.z - z * (d.hw + 1.2), x, z);
  }
  /** The lift runs on by dt now, ahead of being drawn (whoever rides it is placed first). */
  tick(dt: number): void { this.clock = (this.clock + dt) % this.loopTime; this.ticked = true; }

  /** Friends' carriers this frame: grip (world) and heading. */
  guests = 0;
  private readonly guestAt = new Float64Array(GUESTS * 4);
  guest(x: number, y: number, z: number, yaw: number): void {
    if (this.guests >= GUESTS) return;
    this.guestAt.set([x, y, z, yaw], this.guests++ * 4);
  }

  private readonly shown = new Int32Array(3);
  /** Carrier i as it hangs now, into carrierAt and the rest; dt for its swing. */
  locate(i: number, dt: number): void {
    const sp = this.spec, t = (this.clock + (i / this.n) * this.loopTime) % this.loopTime;
    // The segment holding t: a binary search over the loop, no allocation.
    let a = 0, b = this.np - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (this.pt[m]! <= t) a = m; else b = m; }
    const T = this.pt[b]! - this.pt[a]!, v0 = this.pv[a]!, v1 = this.pv[b]!, w = T > 0 ? Math.min(1, (t - this.pt[a]!) / T) : 0;
    // (evenly faster or slower between the two points)
    const u = (w * (v0 + 0.5 * (v1 - v0) * w)) / (0.5 * (v0 + v1)), v = v0 + (v1 - v0) * w;
    const dx = this.px[b]! - this.px[a]!, dy = this.py[b]! - this.py[a]!, dz = this.pz[b]! - this.pz[a]!;
    this.carrierAt.set(this.px[a]! + dx * u, this.py[a]! + dy * u, this.pz[a]! + dz * u);
    this.carrierV.set(dx, dy, dz).setLength(v);
    // On the rope a carrier swings a little, and forward and back as it is slowed and pulled away.
    const free = (v - sp.slow) / (sp.fast - sp.slow), push = T > 0 ? (v1 - v0) / T : 0;
    this.sway[i]! += (push * 0.035 - this.sway[i]!) * Math.min(1, dt * 1.6);
    this.e.set(this.sway[i]! + free * Math.sin(this.clock * 0.9 + i * 1.7) * 0.018, this.ph[a]! + (this.ph[b]! - this.ph[a]!) * u, free * Math.sin(this.clock * 1.3 + i) * 0.028);
    this.carrierQ.setFromEuler(this.e);
    this.carrierOpen = this.po[a]! + (this.po[b]! - this.po[a]!) * u;
  }

  /** One more carrier in the build for its distance. */
  private putCarrier(view: LiftView, p: THREE.Vector3, q: THREE.Quaternion, open: number, load: number, i: number): void {
    const k = this.build(this.reach, Math.hypot(view.x - p.x, view.y - p.y + this.spec.hang / 2, view.z - p.z), -1), c = this.carriers[k]!, at = this.shown[k]!++;
    const eased = open * open * (3 - 2 * open), tint = (i % this.n) * 3;
    this.m4.compose(this.p.copy(p).sub(this.base), q, this.one);
    c.solid.put(at, this.m4, eased, load, i % 32); c.solid.paint(at, this.tints, tint);
    if (c.glass) { c.glass.put(at, this.m4, eased, load, i % 32); c.glass.paint(at, this.tints, tint); }
  }
  private moveCarriers(dt: number, view: LiftView): void {
    if (!this.ticked) this.tick(dt);
    this.ticked = false;
    const n = this.n, p = this.carrierAt, g = this.guestAt;
    this.shown.fill(0);
    for (let k = 0; k < this.guests; k++) this.putCarrier(view, p.set(g[k * 4]!, g[k * 4 + 1]!, g[k * 4 + 2]!), this.q.setFromEuler(this.e.set(0, g[k * 4 + 3]!, 0)), 0, 0, k * 5 + 3);
    for (let i = 0; i < n; i++) {
      this.locate(i, i === this.ridden ? 0 : dt);
      // Off and on at the wheels, but only while nobody is near enough to see a seat fill or empty.
      const up = this.halfAt((this.clock + (i / n) * this.loopTime) % this.loopTime);
      if (up !== this.half[i]) { this.half[i] = up; if (i !== this.ridden && Math.hypot(view.x - p.x, view.y - p.y, view.z - p.z) > 160) this.load[i] = this.riders(up); }
      // (a friend's stands where this one would)
      let taken = false;
      for (let k = 0; k < this.guests; k++) if (i !== this.ridden && Math.hypot(g[k * 4]! - p.x, g[k * 4 + 1]! - p.y, g[k * 4 + 2]! - p.z) < 3) taken = true;
      if (!taken) this.putCarrier(view, p, this.carrierQ, this.carrierOpen, this.load[i]!, i);
    }
    for (let k = 0; k < this.carriers.length; k++) { const c = this.carriers[k]!; c.solid.show(this.shown[k]!); c.glass?.show(this.shown[k]!); }
  }
}
