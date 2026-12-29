import * as THREE from 'three';
import { STEP, TOP, smoothAt, turn, type RunLine } from '../progress/BestRun';
import { NameTags } from './NameTags';
import { CrewCut, GRAB_POSES, POSE_COUNT, Puppet, bakeCrew, crewSitter, blendPoses, wrapForSpin, crewUniforms, dressInMetal, drawOutfits, poseIndex, type CrewUniforms } from './CrewModel';
import type { RiderTracks } from './RiderTracks';
import type { GroundSample } from '../terrain/Ground';

/** Every kept run rides along as a ghost; ghost k (k-th best) leaves its tracks in slot k. */
export const GHOSTS = TOP;
const STAND = poseIndex('stand'), LOOK = poseIndex('look'), STRAP = poseIndex('strap'), CROUCH = poseIndex('crouch');
const RIDE = poseIndex('ride'), TOE = poseIndex('toe'), HEEL = poseIndex('heel'), AIR = poseIndex('air');
const FIFTY = poseIndex('fifty'), SLIDE = poseIndex('slide');
/** For a run kept before grabs were: the grab each one holds through its jumps. */
const OLD_GRABS = [poseIndex('method'), poseIndex('indy'), poseIndex('nose')];

/**
 * How many are drawn at once: the nearest in sight. The closest few get the main rider's full body,
 * the rest a coarser cut of it (see bakeCrew: weld of the hard parts, weld of the clothes).
 */
const DRAWN = {
  desktop: { near: 3, far: 5, detail: 1, body: [0.02, 0.025], coarse: [0.09, 0.1] },
  headset: { near: 2, far: 4, detail: 0.65, body: [0.09, 0.1], coarse: [0.3, 0.2] },
} as const;
/** Further than this (m) nobody is drawn; nearer than CLOSE they count as in sight whichever way the camera looks. */
const SIGHT = 260, CLOSE = 14;
/** Half the angle of view counted as in sight, as its cosine (about 65 degrees each side). */
const VIEW_COS = 0.42;
/** One already drawn stays a little longer: further, wider round and nearer still counts (so nobody flickers at the edge). */
const STAY = { sight: 300, close: 18, view: 0.2 };
/** Fading in or out takes 1 / FADE_RATE seconds. */
const FADE_RATE = 4;
/** Lines of sight checked against the terrain per frame (round the ghosts in turn), and the points sampled on each. */
const SIGHT_CHECKS = 4, SIGHT_POINTS = 6;
/** A ghost already drawn counts as this much nearer: it gives up its body only to one less than half as far. */
const KEEP = 0.5;

/** Where each one waits at the start, metres (down the hill, across it) from the rider. The crew of three right beside them, the rest along the edge, side to side. */
const WAIT: readonly (readonly [number, number])[] = Array.from({ length: GHOSTS }, (_, k) => {
  if (k < 3) return ([[0.3, -3], [0.2, 3], [0.4, 6]] as const)[k]!;
  const j = k - 3, side = j % 2 ? 1 : -1;
  return [0.25 + 0.1 * (j % 3), side * (6 + 3 * Math.ceil((j + 1) / 2))] as const;
});
/**
 * How each one drops in: seconds after the rider, the length and height of the hop off the start
 * edge, full turns spun in it, and how far the knees come up. One after another, each their own way.
 */
const ENTRY = Array.from({ length: GHOSTS }, (_, k) => k < 3
  ? [{ wait: 0.6, hop: 0.85, height: 0.9, spin: 1, tuck: 1 }, { wait: 0.3, hop: 0.55, height: 0.4, spin: 0, tuck: 0.5 }, { wait: 0, hop: 0.4, height: 0.12, spin: 0, tuck: 0.25 }][k]!
  : { wait: 0.9 + 0.3 * (k - 3), hop: 0.45 + 0.1 * (k % 3), height: 0.1 + 0.12 * (k % 4), spin: 0, tuck: 0.2 + 0.1 * (k % 3) });
/**
 * How far ahead of the rider each likes to ride (m): its own time inside [lo, hi], waiting once it is
 * WAIT_REACH past hi, hurrying when it falls behind lo. The best ones close by, the others spread
 * down the hill ahead, where the rider looks.
 */
const BAND = Array.from({ length: GHOSTS }, (_, k) => ({ lo: 6 + 3 * k, hi: 50 + 9 * k }));
const WAIT_REACH = 80;
/** Someone else's run riding along, under its name: a friend's, or one of the medals' (`metal`: 1 bronze, 2 silver, 3 gold). `strict`: in its real time, whoever is ahead. */
export interface Guest { readonly run: RunLine; readonly name: string; readonly strict: boolean; readonly metal?: 1 | 2 | 3 }
/** At most so many at once; and how much nearer than they are they count when bodies are given out. */
const GUESTS = 3, DEAR = 0.4;
/** The rider's own best among guests. */
const OWN = 'Your best';
/** Seconds over which a ghost rides from its waiting place onto its line. */
const JOIN = 4;
/** Standing across the hill, toes down it. */
const ACROSS = -Math.PI / 2;

/**
 * Ghosts of the best runs, riding their lines again beside the player: every kept run rides along
 * (GHOSTS of them), but only the few nearest in sight are drawn, the closest with the main rider's
 * own body and the next ones with a coarser cut of it, each in their own outfit. The rest are a few
 * numbers each. Nothing is allocated per frame. The height of the ride is stored with the line, so
 * only the first seconds and the lines of sight ask the terrain.
 *
 * At the start they are the rider's crew: they wait beside them on the edge, bounce on their legs,
 * bend down to the bindings in turn, and drop in one after another as the rider goes.
 *
 * Every ghost replays its run in its own time, but stays where it can be seen: it waits rather than
 * vanish down the hill, hurries when it falls behind, and once left behind out of sight it picks its
 * line up again ahead of the rider. On a rail it slides as it
 * slid: board along (50-50) or across (slide), turning with every butter and hop it made.
 */
export class GhostRiders {
  readonly group = new THREE.Group();
  /** Where they leave their tracks: ghost k rides in slot k (k < GHOSTS). */
  tracks: Pick<RiderTracks, 'ride' | 'lift' | 'forget'> | null = null;
  /** The camera they must be in sight of (in the floating-origin frame); without one, everyone near counts. */
  view: THREE.Object3D | null = null;
  private readonly near: CrewCut;
  private readonly far: CrewCut;
  /** Everybody's clothes, drawn fresh for every drop: ghost k wears slice k. */
  private readonly wardrobe = crewUniforms(GHOSTS);
  private readonly outfit: THREE.Color[][];
  /** How far each one has faded in, 0..1, and whether it is drawn this frame (2 = only fading out). */
  private readonly fade = new Float32Array(GHOSTS);
  private readonly drawn = new Uint8Array(GHOSTS);
  /** Line of sight from the camera clear of the terrain, as last checked; where the round of checks is. */
  private readonly clear = new Uint8Array(GHOSTS).fill(1);
  private checkAt = 0;
  /** How near each one is this frame (m, KEEP-ed for those drawn; Infinity = not to be drawn), and where it is (world). */
  private readonly near2 = new Float32Array(GHOSTS);
  private readonly wpos = new Float64Array(GHOSTS * 3);
  /** Share of every pose for every ghost, eased, and where it is heading (one ghost at a time). */
  private readonly share = new Float32Array(GHOSTS * POSE_COUNT);
  private readonly want = new Float32Array(POSE_COUNT);
  /** Of the one just placed: its board lies on the snow, on this edge. */
  private cuts = false;
  private edge = 0;
  /** Seconds since each one left the snow. */
  private readonly flown = new Float32Array(GHOSTS);
  private readonly runs: (RunLine | null)[] = new Array<RunLine | null>(GHOSTS).fill(null);
  /** Each ghost's own clock (s into its run), the point it has reached and how far on to the next. */
  private readonly clock = new Float64Array(GHOSTS);
  private readonly point = new Int32Array(GHOSTS);
  private readonly frac = new Float32Array(GHOSTS);
  private readonly xz = new Float64Array(2);
  private readonly m = new THREE.Matrix4();
  private readonly pos = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly toe = new THREE.Vector3();
  /** Which way each one's board pointed leaving the snow. */
  private readonly leftYaw = new Float32Array(GHOSTS);
  /** The way each one faced a frame ago, and how fast they are turning (rad/s, + counter-clockwise from above). */
  private readonly lastYaw = new Float32Array(GHOSTS);
  private readonly spin = new Float32Array(GHOSTS);
  private readonly back = new THREE.Vector3();

  /** Who rides in strict time, which name each one has over its head (-1 none), who is a guest, and the place each one takes at the start and down the hill. */
  private readonly strict = new Uint8Array(GHOSTS);
  private readonly named = new Int8Array(GHOSTS).fill(-1);
  private readonly guest = new Uint8Array(GHOSTS);
  private readonly seat = new Uint8Array(GHOSTS);
  private readonly tag = new NameTags(GUESTS + 1);

  /** Seconds since the rider dropped in, and since the ghosts took their places. */
  private ride = 0;
  private idle = 0;
  private startS = 0;
  private startL = 0;
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
  /** The snow at (s, l) where a kicker was built up since the runs were kept, NaN elsewhere; and how far each ghost is lifted off its old line there. */
  builtSnow: ((s: number, l: number) => number) | null = null;
  private readonly raise = new Float64Array(GHOSTS);
  /** Is the snow a run was ridden on at (s, l), at height y, gone since: a hall opens there now? Its ghost is out of sight until it has snow under it again. */
  open: ((s: number, l: number, y: number) => boolean) | null = null;
  /** Eased slope normal of each ghost. */
  private readonly ups = new Float64Array(GHOSTS * 3);
  private readonly kind: (typeof DRAWN)[keyof typeof DRAWN];
  /** The floor of the tunnel at (s, l) round height y, NaN where there is none. */
  floor: ((s: number, l: number, y: number) => number) | null = null;

  constructor(
    private readonly spline: { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array; y(s: number): number },
    private readonly ground: { sample(x: number, z: number, out: GroundSample): unknown },
    desktop = true,
  ) {
    this.kind = desktop ? DRAWN.desktop : DRAWN.headset;
    this.near = new CrewCut(this.kind.near, desktop);
    this.far = new CrewCut(this.kind.far, false);
    this.group.add(this.near.mesh, this.far.mesh, this.tag.mesh);
    const per = this.wardrobe.uPalette.value.length / GHOSTS;
    this.outfit = Array.from({ length: GHOSTS }, (_, k) => this.wardrobe.uPalette.value.slice(k * per, (k + 1) * per));
  }

  /** The full body and its riders (FriendRiders borrows the body once `dressed`). */
  get mesh(): THREE.InstancedMesh { return this.near.mesh; }
  get look(): CrewUniforms { return this.near.look; }
  get dressed(): boolean { return this.near.dressed; }
  /** The coarser body, for whoever is further off. */
  get coarse(): CrewCut { return this.far; }

  /** Poses friends on foot, once both bodies are built. */
  puppet: Puppet | null = null;

  /** Build their bodies from the main rider's own model, the full one first. Until then they stay out of sight. */
  async dress(): Promise<void> {
    const { detail, body: [w, c], coarse: [cw, cc] } = this.kind;
    const sitter = await crewSitter(detail);
    this.near.wear(await bakeCrew(this.near.look, sitter, w, c), this.near.look);
    this.far.wear(await bakeCrew(this.far.look, sitter, cw, cc), this.far.look);
    this.puppet = new Puppet(sitter);
  }

  /** A new drop at (s, l): these runs (best first) wait there and ride along, and after them the guests. */
  show(runs: readonly RunLine[], s: number, l: number, guests: readonly Guest[] = []): void {
    const come = Math.min(GUESTS, guests.length), own = Math.min(runs.length, GHOSTS - come);
    this.tag.n = 0;
    this.tag.flush();
    drawOutfits(this.wardrobe);
    if (come > 0 && own > 0) this.tag.write(GUESTS, OWN);
    this.ride = 0;
    this.idle = 0;
    this.startS = s;
    this.startL = l;
    for (let k = 0; k < GHOSTS; k++) {
      const g = k >= own && k < own + come ? guests[k - own]! : null, r = g ? g.run : k < own ? runs[k] : null;
      this.runs[k] = r?.timed ? r : null;
      this.guest[k] = g ? 1 : 0;
      this.strict[k] = g?.strict ? 1 : 0;
      this.named[k] = g ? k - own : k === 0 && come > 0 ? GUESTS : -1;
      // The rider's best and the guests right beside the rider, the others after them.
      this.seat[k] = g ? k - own + Math.min(1, own) : k === 0 || k >= own ? k : k + come;
      if (g) { this.tag.write(k - own, g.name); if (g.metal) dressInMetal(this.wardrobe, k, g.metal); }
      this.clock[k] = 0;
      this.point[k] = 0;
      this.frac[k] = 0;
      this.fade[k] = 0;
      this.drawn[k] = 0;
      this.clear[k] = 1;
      this.tracks?.forget(k);
    }
    this.share.fill(0);
    this.near.n = this.far.n = 0;
    this.near.flush();
    this.far.flush();
  }

  /** Fall-line position of ghost k, metres (for tests and tools). */
  at(k: number): number {
    const r = this.runs[k];
    return r ? r.s0 + this.point[k]! * STEP : NaN;
  }

  /** They still stand at the start: the rider has not dropped in. */
  get waiting(): boolean { return this.ride === 0; }

  /** How solidly ghost k is drawn now, 0..1. */
  shown(k: number): number { return this.fade[k]!; }

  /**
   * Where the best run's line in the snow ends (fall-line metres): just behind the best ghost, who is
   * riding it, and nowhere while there is no ghost to ride it.
   */
  lineEnd(): number {
    return this.runs[0] && this.dressed ? this.at(0) - 1 : -Infinity;
  }

  /**
   * Once per frame. `frame` is real time, `dt` ride time (0 while standing or paused), `on` = they
   * are on the mountain (waiting at the start or riding), `dropped` = the rider has dropped in.
   */
  update(frame: number, dt: number, riderS: number, origin: THREE.Vector3, on: boolean, dropped: boolean): void {
    this.idle += frame;
    if (dropped) this.ride += dt;
    // The camera, in the world: where they must be in sight from, and which way it looks.
    const e = this.view?.matrixWorld.elements;
    const ex = (e ? e[12]! : 0) + origin.x, ey = (e ? e[13]! : 0) + origin.y, ez = (e ? e[14]! : 0) + origin.z;
    let lx = e ? -e[8]! : 0, lz = e ? -e[10]! : 0;
    const ll = Math.hypot(lx, lz);
    if (ll > 1e-3) { lx /= ll; lz /= ll; } else lx = lz = 0;
    for (let k = 0; k < GHOSTS; k++) {
      this.near2[k] = Infinity;
      const run = this.runs[k];
      if (!run || !on) continue;
      this.advance(k, run, dt, riderS);
      const i = this.point[k]!, f = this.frac[k]!, n = run.n;
      if (i >= n - 2 && f >= 1) continue; // its run is over
      // Roughly where it is: enough to tell how near, and whether it can be seen.
      const j = Math.min(1, Math.max(0, (this.ride - this.waits(k)) / JOIN)), away = 1 - j * j * (3 - 2 * j);
      const s = run.s0 + (i + f) * STEP, o = k * 3;
      this.spline.toWorldXZ(s + away * (this.startS + WAIT[this.seat[k]!]![0] - run.s0), smoothAt(run.l, n, i, f) + away * (this.startL + WAIT[this.seat[k]!]![1] - run.l[0]!), this.xz);
      const x = this.wpos[o] = this.xz[0]!, z = this.wpos[o + 2] = this.xz[1]!;
      let y = this.spline.y(s) + run.y[i]! + (run.y[i + 1]! - run.y[i]!) * f;
      // Still at (or riding over from) its waiting place: standing on the snow there, not at its line's height.
      if (away > 0) { this.gs.probeY = y + 1; this.ground.sample(x, z, this.gs); y += (this.gs.height - y) * away; }
      else if (this.open && run.down[i]! > 0.5 && this.open(s, smoothAt(run.l, n, i, f), y)) continue;
      this.wpos[o + 1] = y;
      const dx = x - ex, dz = z - ez, d = Math.hypot(dx, y - ey, dz);
      const ahead = lx === 0 && lz === 0 ? 1 : (dx * lx + dz * lz) / Math.max(1e-3, Math.hypot(dx, dz));
      const stay = this.drawn[k] === 1;
      if (d > (stay ? STAY.sight : SIGHT) || (d > (stay ? STAY.close : CLOSE) && ahead < (stay ? STAY.view : VIEW_COS)) || !this.clear[k]) continue;
      this.near2[k] = d * (stay ? KEEP : 1) * (this.guest[k] ? DEAR : 1);
    }
    if (this.view) this.lookAround(ex, ey, ez);
    this.pick(frame);
    // Draw them, nearest first: the closest few in the full body, the next in the coarser cut.
    const { near, far } = this;
    near.n = far.n = this.tag.n = 0;
    for (let r = 0; r < GHOSTS; r++) {
      const k = this.nth(r);
      if (k < 0) break;
      const cut = near.n < near.max && near.dressed ? near : far;
      if (!cut.dressed || cut.n >= cut.max) { this.fade[k] = 0; this.drawn[k] = 0; continue; }
      const fresh = this.fade[k]! < 0.05;
      this.place(k, this.runs[k]!, this.point[k]!, this.frac[k]!, frame, this.ride - this.waits(k));
      if (this.named[k]! >= 0) this.tag.add(this.named[k]!, this.pos.x, this.pos.y + 2.05, this.pos.z, this.fade[k]!);
      const at = cut.add(this.m, this.fade[k]!, this.outfit[k]!);
      blendPoses(this.share, k, this.want, fresh ? 1 : Math.min(1, frame * 8), cut.pose, cut.weight, at);
      if (this.cuts && this.fade[k]! > 0.5) this.tracks?.ride(k, this.pos.x, this.pos.z, this.fwd.x, this.fwd.z, this.edge, this.pos.y);
      else this.tracks?.lift(k);
    }
    // Only one that can be seen cuts the snow: no line drawn by somebody nobody saw.
    for (let k = 0; k < GHOSTS; k++) if (!this.drawn[k]) this.tracks?.lift(k);
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    near.flush();
    far.flush();
    this.tag.flush();
  }

  /** Seconds after the rider ghost k drops in: whoever rides in strict time goes with them. */
  private waits(k: number): number { return this.strict[k] ? 0 : ENTRY[this.seat[k]!]!.wait; }

  /** Ghost k's own clock on: its own time near the rider, waiting when far ahead, hurrying when behind. */
  private advance(k: number, run: RunLine, dt: number, riderS: number): void {
    const { t, n } = run, band = BAND[this.seat[k]!]!;
    let i = this.point[k]!;
    const lead = run.s0 + i * STEP - riderS;
    const rate = this.strict[k] ? 1 : lead > band.hi ? Math.max(0, 1 - (lead - band.hi) / WAIT_REACH) : lead < band.lo ? Math.min(2.5, 1 + (band.lo - lead) / 30) : 1;
    const riding = this.ride - this.waits(k);
    let T = this.clock[k]! + (riding > 0 ? Math.min(dt, riding) * rate : 0);
    // Left behind and out of sight (a faster rider): pick the line up again down the hill ahead, where it can be seen coming into view.
    if (!this.strict[k] && lead < (this.drawn[k] ? -150 : -40)) {
      i = Math.min(n - 2, Math.max(0, Math.floor((riderS + band.lo + 30 - run.s0) / STEP)));
      T = t[i]!;
      this.fade[k] = 0;
      this.tracks?.lift(k);
    }
    while (i < n - 2 && t[i + 1]! <= T) i++;
    this.clock[k] = T;
    this.point[k] = i;
    this.frac[k] = Math.min(1, Math.max(0, (T - t[i]!) / Math.max(1e-3, t[i + 1]! - t[i]!)));
  }

  /** Check a few lines of sight against the terrain: a ghost behind a crest is not drawn. */
  private lookAround(ex: number, ey: number, ez: number): void {
    for (let c = 0; c < SIGHT_CHECKS; c++) {
      const k = this.checkAt = (this.checkAt + 1) % GHOSTS, o = k * 3;
      if (!this.runs[k]) continue;
      // Eye to chest; a hidden one must come a little clearer before it shows again.
      const tx = this.wpos[o]!, ty = this.wpos[o + 1]! + 1.1, tz = this.wpos[o + 2]!, margin = this.clear[k] ? 1.2 : 0.2;
      let seen = 1;
      for (let p = 1; p <= SIGHT_POINTS && seen; p++) {
        const f = p / (SIGHT_POINTS + 1);
        // Asked at the sight line's own height: inside a tunnel that is the tube (its floor), not the snow on top.
        const ly = ey + (ty - ey) * f;
        this.gs.probeY = ly;
        this.ground.sample(ex + (tx - ex) * f, ez + (tz - ez) * f, this.gs);
        if (this.gs.height > ly + margin) seen = 0;
      }
      this.clear[k] = seen;
    }
  }

  /** Which are drawn: the nearest in sight, as many as there are bodies. Those let go fade out while there is room. */
  private pick(frame: number): void {
    const room = this.kind.near + this.kind.far;
    let taken = 0;
    for (let k = 0; k < GHOSTS; k++) this.drawn[k] = 0;
    for (; taken < room; taken++) {
      let best = -1;
      for (let k = 0; k < GHOSTS; k++) if (!this.drawn[k] && this.near2[k]! < Infinity && (best < 0 || this.near2[k]! < this.near2[best]!)) best = k;
      if (best < 0) break;
      this.drawn[best] = 1;
    }
    const step = Math.min(1, frame * FADE_RATE);
    for (let k = 0; k < GHOSTS; k++) {
      const want = this.drawn[k] ? 1 : 0, was = this.fade[k]!;
      if (!want && was > 0.01 && taken < room) { this.drawn[k] = 2; taken++; }
      const to = was + (want - was) * step;
      this.fade[k] = this.drawn[k] ? (Math.abs(want - to) < 0.02 ? want : to) : 0;
    }
  }

  /** The r-th one drawn, nearest first (those only fading out after the rest), or -1. */
  private nth(r: number): number {
    // GHOSTS is small: counting those before beats keeping a sorted list.
    for (let k = 0; k < GHOSTS; k++) {
      if (!this.drawn[k]) continue;
      let before = 0;
      const mine = this.order(k);
      for (let o = 0; o < GHOSTS; o++) if (o !== k && this.drawn[o] && this.order(o) < mine) before++;
      if (before === r) return k;
    }
    return -1;
  }

  private order(k: number): number { return (this.drawn[k] === 2 ? 1e6 : 0) + Math.min(1e5, this.near2[k]!) + k * 1e-6; }

  private place(k: number, r: RunLine, i: number, f: number, dt: number, riding: number): void {
    const { pos, fwd, up, toe, back, xz } = this, n = r.n, fade = this.fade[k]!;
    const mixAt = (v: Float32Array): number => v[i]! + (v[i + 1]! - v[i]!) * f;
    // Still `away` (1) at its waiting place, then riding over onto its line (0).
    const j = Math.min(1, Math.max(0, riding / JOIN)), away = 1 - j * j * (3 - 2 * j);
    const railing = r.rail[i]! > 0 || r.rail[i + 1]! > 0;
    let s = r.s0 + (i + f) * STEP, l = smoothAt(r.l, n, i, f);
    // On and off a rail the height steps: straight between the points, no curve to dip into the rail.
    const lineY = this.spline.y(s) + (railing ? mixAt(r.y) : smoothAt(r.y, n, i, f));
    s += away * (this.startS + WAIT[this.seat[k]!]![0] - r.s0);
    l += away * (this.startL + WAIT[this.seat[k]!]![1] - r.l[0]!);
    this.spline.toWorldXZ(s, l, xz);
    pos.set(xz[0]!, lineY, xz[1]!);
    // A kicker that was built bigger since: it rides up the lip that is there and onto its landing, never through the snow.
    const built = !railing && this.builtSnow ? this.builtSnow(s, l) : NaN;
    const down = r.down[i]! > 0.5 || r.down[i + 1]! > 0.5;
    if (fade < 0.05) this.raise[k] = 0;
    this.raise[k]! += ((built === built && (down || built > lineY) ? built - lineY : 0) - this.raise[k]!) * Math.min(1, dt * 7);
    if (built === built) this.raise[k] = Math.max(this.raise[k]!, built - lineY);
    if (!railing) pos.y = lineY + this.raise[k]!;
    if (away > 0) {
      this.gs.probeY = pos.y + 1; // the floor it rides, a tunnel's included
      this.ground.sample(pos.x, pos.z, this.gs);
      // (still beside its own line: the snow there may lie higher than the line does)
      pos.y = Math.max(this.gs.height, pos.y + (this.gs.height - pos.y) * away);
    }
    // Which way it travels, from this point to the next: the snow (or the rail) under it is square to that.
    const s0 = r.s0 + i * STEP;
    this.spline.toWorldXZ(s0, r.l[i]!, xz);
    const x0 = xz[0]!, z0 = xz[1]!;
    this.spline.toWorldXZ(s0 + STEP, r.l[i + 1]!, xz);
    const dx = xz[0]! - x0, dz = xz[1]! - z0, run = Math.hypot(dx, dz) || 1;
    let dy = this.spline.y(s0 + STEP) + r.y[i + 1]! - this.spline.y(s0) - r.y[i]!;
    if (built === built && down) { const a = this.builtSnow!(s0, r.l[i]!), b = this.builtSnow!(s0 + STEP, r.l[i + 1]!); if (a === a && b === b) dy = b - a; }
    const slid = r.rail[f < 0.5 ? i : i + 1]!, onRail = away === 0 && slid > 0;
    const air = away === 0 && !onRail && r.down[i]! < 0.5 && r.down[i + 1]! < 0.5;
    // A tunnel's floor may have been reshaped a little since the run was kept: it rides the floor that is there.
    if (away === 0 && !onRail && !air && this.floor) {
      const y = this.floor(s, l, pos.y);
      if (Math.abs(y - pos.y) < 2.5) pos.y = Math.min(y + 0.15, Math.max(y - 0.15, pos.y));
    }
    const ease = Math.min(1, dt * (air ? 4 : 12));
    // Eased, so that take-offs, landings and steps between points never snap.
    const slope = air ? 0.35 : 1;
    let ux = (-dy * dx / run) * slope, uy = run, uz = (-dy * dz / run) * slope;
    const ul = Math.hypot(ux, uy, uz);
    ux /= ul; uy /= ul; uz /= ul;
    if (away > 0) { ux += (this.gs.normal.x - ux) * away; uy += (this.gs.normal.y - uy) * away; uz += (this.gs.normal.z - uz) * away; }
    const e = k * 3;
    if (fade < 0.05) { this.ups[e] = ux; this.ups[e + 1] = uy; this.ups[e + 2] = uz; }
    this.ups[e]! += (ux - this.ups[e]!) * ease;
    this.ups[e + 1]! += (uy - this.ups[e + 1]!) * ease;
    this.ups[e + 2]! += (uz - this.ups[e + 2]!) * ease;
    up.set(this.ups[e]!, this.ups[e + 1]!, this.ups[e + 2]!).normalize();
    let yaw = mixAt(r.yaw), edge = mixAt(r.edge);
    const pose = this.want.fill(0);
    const en = ENTRY[this.seat[k]!]!, h = riding / en.hop;
    let spun = false;
    if (h < 1) {
      if (h < 0) {
        // Waiting: a loose bounce, a look round, and every few seconds down to the bindings.
        const t = this.idle + k * 2.1, c = (t % 6.3) / 6.3;
        const bend = c < 0.3 ? Math.sin((c / 0.3) * Math.PI) : 0;
        const down = Math.sqrt(Math.max(0, bend)), bounce = 0.08 + 0.07 * Math.sin(t * 2.3), side = 0.5 + 0.5 * Math.sin(t * 0.55);
        pose[STRAP] = down;
        pose[CROUCH] = (1 - down) * bounce;
        pose[LOOK] = (1 - down) * (1 - bounce) * side;
        pose[STAND] = (1 - down) * (1 - bounce) * (1 - side);
        // The last beat before the drop: down into the legs.
        if (this.ride > 0 && riding > -0.35) pose[CROUCH]! += 3 * (1 + riding / 0.35);
        yaw = ACROSS + 0.07 * Math.sin(t * 0.8);
      } else {
        // The hop off the edge, turning the nose down the hill (and round once more).
        const turnIn = h * h * (3 - 2 * h);
        yaw = ACROSS + (turn(ACROSS, yaw) + en.spin * TAU) * turnIn;
        pos.y += en.height * 4 * h * (1 - h);
        const tuck = en.tuck * Math.sin(h * Math.PI);
        pose[CROUCH] = tuck * 0.5;
        pose[AIR] = tuck * 0.5;
        pose[RIDE] = 1 - tuck;
        spun = true;
      }
      // Standing on the heel edge.
      edge = -0.25 * (1 - Math.max(0, h));
      this.flown[k] = 0;
    } else if (onRail) {
      // On the rail: flat on the base, standing as it slid, board along it or across it.
      pose[slid > 1.5 ? SLIDE : FIFTY] = 1;
      edge = 0;
      this.flown[k] = 0;
    } else if (air) {
      const flown = (this.flown[k]! += dt);
      if (r.grabs) {
        // The grab the run held, from the moment it was taken to the moment it was let go.
        const held = r.grab[f < 0.5 ? i : i + 1]!;
        if (held > 0) pose[GRAB_POSES[held - 1]!] = 1; else pose[AIR] = 1;
      } else {
        // Kept before grabs were: one of its own once there is time, and the hand off the board before the landing (on snow or rail).
        const landing = r.down[Math.min(n - 1, i + 4)]! > 0.5 || r.rail[Math.min(n - 1, i + 2)]! > 0;
        const g = flown > 0.2 && !landing ? 1 : 0;
        pose[OLD_GRABS[k % OLD_GRABS.length]!] = g;
        pose[AIR] = 1 - g;
      }
      spun = true;
    } else {
      // Landed: down into the legs for a moment. Else into the turn with the edge.
      const soak = this.flown[k]! > 0.3 ? 0.8 : 0, turned = Math.min(1, Math.abs(edge) / 0.6);
      this.flown[k] = Math.max(0, Math.min(0.6, this.flown[k]!) - dt);
      pose[CROUCH] = soak;
      pose[edge > 0 ? TOE : HEEL] = (1 - soak) * turned;
      pose[RIDE] = (1 - soak) * (1 - turned);
    }
    // Turning in the air they pull in tight, as the rider does: no stiff figure on a turntable.
    const fresh = fade < 0.05, turned = fresh || dt <= 0 ? 0 : -turn(this.lastYaw[k]!, yaw) / dt;
    this.lastYaw[k] = yaw;
    this.spin[k] = fresh ? 0 : this.spin[k]! + (turned - this.spin[k]!) * Math.min(1, dt * 10);
    if (spun) wrapForSpin(pose, this.spin[k]!);
    fwd.set(Math.sin(yaw), 0, -Math.cos(yaw));
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    this.cuts = h >= 1 && !air && !onRail;
    this.edge = edge;
    // On edge the whole rider leans into the turn: + puts the toe side down.
    up.applyAxisAngle(fwd, edge * 0.8);
    toe.crossVectors(fwd, up);
    this.m.makeBasis(toe, up, back.copy(fwd).negate()).setPosition(pos);
    // The flip turns about the line across the take-off, however far the spin has gone.
    const flip = mixAt(r.flip);
    if (!air || fresh) this.leftYaw[k] = yaw;
    const a = this.leftYaw[k]!;
    FLIP_AXIS.set(Math.sin(a), 0, -Math.cos(a)).cross(up).normalize();
    if (Math.abs(flip % TAU) > 1e-3) {
      const hx = pos.x + up.x * 0.9, hy = pos.y + up.y * 0.9, hz = pos.z + up.z * 0.9;
      this.m.premultiply(FLIP.makeTranslation(-hx, -hy, -hz)).premultiply(FLIP.makeRotationAxis(FLIP_AXIS, flip)).premultiply(FLIP.makeTranslation(hx, hy, hz));
    }
  }
}
const TAU = Math.PI * 2;
const FLIP = new THREE.Matrix4(), FLIP_AXIS = new THREE.Vector3();
