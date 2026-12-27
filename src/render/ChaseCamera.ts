import * as THREE from 'three';

export interface ChaseCameraConfig {
  /** Distance behind the rider along the (horizontal) line of travel, m. */
  distance: number;
  /** Height above the rider, m. */
  height: number;
  /** How far ahead of the rider the camera aims, m (frames the upcoming terrain). */
  lookAhead: number;
  /** Minimum clearance above the snow at the camera and along the sight line, m. */
  clearance: number;
  /** Heading smoothing rate for the camera position, 1/s (lower = lazier swing through turns). */
  headingRate: number;
  /** Aim heading rate, 1/s: faster than the position so the view leads into turns. */
  aimRate: number;
  /** Position smoothing rate, 1/s. */
  followRate: number;
  /** Vertical follow rate for the rider anchor, 1/s (filters bumps and chatter). */
  verticalRate: number;
  /** How much of the rider's steady climb or fall the anchor goes along with (0..1), so on a steep face it does not hang above them. */
  verticalLead: number;
  /** Vertical field of view at rest and the extra degrees at full speed / in the air. */
  fov: number;
  fovSpeed: number;
  fovAir: number;
  /** Extra distance behind the rider at full speed (about 80 km/h), m. */
  speedPull: number;
  /** Carve lean: the most the horizon banks into a turn, rad, and how far the camera sinks with it, m. */
  lean: number;
  leanDrop: number;
  /** How far the camera drops on a hard landing, m. */
  landDrop: number;
  /** Extra distance in the air, m. */
  airPull: number;
  /** The aim's height over the rider: lower puts the rider higher in the picture, m. */
  aimUp: number;
  /** The board never aimed further below the middle of the picture than this, rad: on a steep face the view tips down with the rider. */
  boardLow: number;
  /** Measure the distance along the slope (1) or level (0): on a steep face the snow lifts the camera, and a level distance grows with it. */
  alongSlope: number;
  /** How hard bumps and landings shake the picture (1 = in full). */
  shake: number;
  /** Turn the view by angle, so it comes round cleanly even when the ride starts the other way (false = as it always was). */
  wheel: boolean;
  /** Big airs: the camera climbs over the rider until the landing shows above them in the picture, this far from them, m (0 = never). */
  airReach: number;
  /** Trees make way for the view (SeeThrough): the camera glides on through a wood (false = it stays out of every crown, cutting from gap to gap if it must). */
  throughTrees: boolean;
}

export const DEFAULT_CHASE: ChaseCameraConfig = {
  distance: 3.3, height: 1.6, lookAhead: 13, clearance: 0.9,
  headingRate: 2.4, aimRate: 4.5, followRate: 8, verticalRate: 5, verticalLead: 0,
  fov: 66, fovSpeed: 13, fovAir: 5,
  speedPull: 1.5, lean: 0.11, leanDrop: 0.3, landDrop: 0.8,
  airPull: 1, aimUp: 2.3, boardLow: Math.PI, alongSlope: 0, shake: 1, wheel: false, airReach: 0, throughTrees: false,
};

/**
 * The close, calm camera: the rider stays large at any speed because neither the distance nor the
 * lens grows much, the horizon stays all but level, bumps are filtered harder. In a big air it
 * climbs to a bird's-eye view, rider and landing in one picture, and is back behind the rider
 * for the touchdown.
 */
export const CLOSE_CHASE: ChaseCameraConfig = {
  distance: 3.1, height: 1.6, lookAhead: 13, clearance: 0.9,
  headingRate: 2.4, aimRate: 4.5, followRate: 8, verticalRate: 3.5, verticalLead: 0.7,
  fov: 64, fovSpeed: 5, fovAir: 3,
  speedPull: 0.4, lean: 0.03, leanDrop: 0.15, landDrop: 0.45,
  airPull: 0.6, aimUp: 1, boardLow: 0.37, alongSlope: 1, shake: 0.4, wheel: true, airReach: 5.6, throughTrees: true,
};

/** Strong turns come round twice as fast: the camera swings after them quicker, the rider still well ahead of it. */
export const STRONG_CHASE: Partial<ChaseCameraConfig> = { headingRate: 3.4, aimRate: 6.5 };

/** Is render-space point (x, y, z) inside something solid that isn't the snow (a boulder, an outcrop)? */
export type BlockedFn = (x: number, y: number, z: number) => boolean;

/** The walls of ice and rock, in render space. */
export interface CameraWalls {
  /** Is p in one? */
  on(p: THREE.Vector3): boolean;
  /** How far p must go to stand `radius` clear of them (0: it does), and in `out` the way, a level unit vector. */
  off(p: THREE.Vector3, radius: number, out: THREE.Vector3): number;
}

/** Render-space ground height at (x, z). */
export type HeightFn = (x: number, z: number) => number;

const OCCLUSION_SAMPLES = 6;
/** Points tested for tree crowns between the rider's chest and the camera. */
const TREE_SAMPLES = 6;
const UP = new THREE.Vector3(0, 1, 0);
/** Trees: how far ahead in time the camera looks for a crown in its own way, s. */
const TREE_LEAD = 0.35;
/** A crown crossing the sight line for less than this is left alone; longer than the second, the camera cuts to a clear spot. */
const HIDDEN_BRIEF = 0.1, HIDDEN_LONG = 1.2;
/** Sliding along branches may carry the camera this far from the rider, m; pushed further, it cuts to a clear spot. */
const SLIDE_REACH = 14;
/**
 * Walls of ice and rock, on the sight line from the rider to the lens: looked for every this many metres from the first
 * distance on; the lens is given back its room at this rate, 1/s; a wall that only flicks past between the two is let pass for so long, s;
 * and a wall beside the lens keeps this far off it, m.
 */
const WALL_STEP = 0.4, WALL_FROM = 0.5, WALL_BACK = 2.5, WALL_BRIEF = 0.25, WALL_ASIDE = 1.1;
/** The highest snow under the lens and close round it. */
const snowRound = (ground: (x: number, z: number) => number, x: number, z: number, r = 0.8): number =>
  Math.max(ground(x, z), ground(x + r, z), ground(x - r, z), ground(x, z + r), ground(x, z - r));
/** Ways out of a crown, tried nearest first: up, in, to the sides, and between (x = across, y = up, z = toward the rider). */
const ESCAPES: readonly (readonly [number, number, number])[] = [
  [0, 1, 0], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 0.7, 0.7], [0.7, 0.7, 0], [-0.7, 0.7, 0], [0.7, 0, 0.7], [-0.7, 0, 0.7], [0, 0.7, -0.7],
];
/** The view never turns faster than this, rad/s (a hard carve needs about a third of it). */
const MAX_TURN = (300 * Math.PI) / 180;
/** Hard limit of the framing: the board stays above, the head below, this fraction of the half frame. */
const FRAME_EDGE = 0.8;
/** Steepest look down, rad: past straight down the view would flip round. */
const MAX_DOWN = (80 * Math.PI) / 180;
/** Air view: flights shorter than the first (s) leave the camera alone, from the second on it climbs all the way. */
const AIR_SMALL = 0.8, AIR_BIG = 1.9;
/** Air view: the lens looks this much more steeply at the rider than the rider at the landing, and never steeper than the second, rad. */
const AIR_OVER = (27 * Math.PI) / 180, AIR_STEEP = (68 * Math.PI) / 180;
/** Air view: how much of a trick shot's swing, closeness and aim is left at the top of it. */
const TRICK_LEFT = 0.4;
/** Turning the view by angle: past WHEEL_KEEP it keeps its way round, WHEEL_MAX is the fastest turn (rad/s), WHEEL_AHEAD how far the aim leads. */
const WHEEL_KEEP = 2.4, WHEEL_MAX = 2.1, WHEEL_AHEAD = 0.6;
const smooth = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/**
 * Third-person chase camera. Follows the horizontal direction of travel (velocity), never the board
 * nose, so spins and grabs in the air don't spin the view; heading and position are exponentially
 * smoothed. On the snow it leans into carves, pulls back with speed and drops with a landing. The camera is held above the snow and lifted when terrain
 * (a rise, a cornice, a kicker lip) would block the sight line to the rider.
 */
export class ChaseCamera {
  readonly cfg: ChaseCameraConfig;
  private readonly heading = new THREE.Vector3(0, 0, -1);
  private readonly aim = new THREE.Vector3(0, 0, -1);
  private readonly anchor = new THREE.Vector3();
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  /** Smoothed camera and aim offsets from the rider: the follow eases without trailing behind at speed. */
  private readonly rel = new THREE.Vector3();
  private readonly lookRel = new THREE.Vector3();
  private readonly back = new THREE.Vector3();
  private orbit = 0;
  private orbitSide = 1;
  private trickS = 0;
  private readonly want = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private lift = 0;
  private floorLift = 0;
  private shakeTime = 0;
  private readonly side = new THREE.Vector3();
  private airBlend = 0;
  private speedS = 0;
  private primed = false;
  /** The view as last shown; unset after a snap. */
  private readonly view = new THREE.Quaternion();
  private viewSet = false;
  /** Signed turn rate of the line of travel, rad/s (+ = turning right), and the smoothed lean it gives, -1..1. */
  private readonly lastTravel = new THREE.Vector3();
  private turnS = 0;
  private leanS = 0;
  /** Landing: fall speed tracked in the air, the hit it leaves at touchdown (0..1, decaying) and its eased copy. */
  private wasAir = false;
  private lastY = 0;
  private fallS = 0;
  private land = 0;
  private landS = 0;
  /** VR: no banking, no landing drop (the horizon and the height stay put in a headset). */
  flat = false;
  /** Field of view this frame, degrees. */
  fov: number;
  /** Under a roof or after a fall there is no air view. */
  noAirView = false;
  /** A filmed shot (the dream line) frames the rider its own way: no air view, its distance and aim as they are set. */
  film = false;
  /** How far up the air view is, 0..1. */
  get airView(): number { return this.birdS; }
  private airTime = 0;
  private birdSize = 0;
  /** Seconds until the rider comes down (forecast). */
  private landIn = 0;
  private birdS = 0;
  /** Where the rider comes down, and how steeply they look down at it, rad. */
  private readonly landing = new THREE.Vector3();
  private fallLine = 0;
  /** Which way round the view is turning, + = to the right. */
  private wheelSide = 1;
  /** How steeply the snow climbs behind the rider, rise over run. */
  private gradeS = 0;
  private sinkS = 0;
  /** Where the mouse points, away from the line of travel, rad (+ = left): the camera turns round the rider until that is ahead. */
  gaze = 0;
  private gazeS = 0;
  /** Swing the camera round the rider by this much, rad (the dream line's side and quarter shots). */
  orbitBias = 0;
  /**
   * Inside a tree's crown? (render space) The camera glides round crowns in its way: see roundTrees.
   */
  crowns: BlockedFn | null = null;
  /** The walls of ice and rock, higher than the camera can rise: see roundWalls. */
  walls: CameraWalls | null = null;
  /** How far a wall beside the lens has moved it aside. */
  private readonly shove = new THREE.Vector3();
  private readonly face = new THREE.Vector3();
  /** How far from the rider's chest a wall lets the lens be, m, and for how long one has stood between the two, s. */
  private arm = Infinity;
  private walled = 0;
  /** Where the camera is, off its free spot, to keep clear of trees, and where that is easing to. */
  private readonly dodge = new THREE.Vector3();
  private readonly goal = new THREE.Vector3();
  private readonly lead = new THREE.Vector3();
  private hidden = 0;
  private readonly chest = new THREE.Vector3();
  private readonly probe = new THREE.Vector3();
  private readonly lensOut = new THREE.Vector3();
  private lensFound = false;
  /** This frame's snow height, for the tree tests. */
  private snow: HeightFn | null = null;

  constructor(cfg: Partial<ChaseCameraConfig> = {}) {
    this.cfg = { ...DEFAULT_CHASE, ...cfg };
    this.fov = this.cfg.fov;
  }

  /** Camera spot p clear of tree crowns, and the sight line from it to the rider's chest too? */
  private clear(p: THREE.Vector3): boolean {
    const f = this.crowns!, c = this.chest;
    const py = this.liftedY(p);
    const reach = Math.hypot(p.x - c.x, py - c.y, p.z - c.z);
    for (let i = TREE_SAMPLES; i >= 1; i--) {
      const t = i / TREE_SAMPLES;
      if (t * reach < 0.9 && i < TREE_SAMPLES) break; // (the rider's own skirt of branches, right at them)
      if (f(c.x + (p.x - c.x) * t, c.y + (py - c.y) * t, c.z + (p.z - c.z) * t)) return false;
    }
    return true;
  }

  /** Where the lens at p really ends up: the hard floor below lifts it clear of the snow. */
  private liftedY(p: THREE.Vector3): number {
    return this.snow ? Math.max(p.y, this.snow(p.x, p.z) + this.cfg.clearance * 0.6) : p.y;
  }

  /**
   * The first clear camera spot: as wanted, then nearer the rider, then higher. Written to probe.
   * When none is (the rider has crashed deep into a crown, so every sight line runs through its
   * branches), the first of them where at least the lens is out of the branches, else further out.
   */
  private pick(): THREE.Vector3 {
    const q = this.probe, c = this.chest;
    this.lensFound = false;
    if (this.tryAt(q.copy(this.pos))) return q;
    for (let k = 1; k <= 4; k++) {
      const t = 1 - k * 0.18;
      q.copy(this.pos).sub(c).multiplyScalar(t).add(c);
      if (q.distanceTo(c) >= 1.6 && this.tryAt(q)) return q;
    }
    for (let up = 1.5; up <= 9; up += 1.5) {
      // Up and a little in, so the rider stays in frame looking down past the branches.
      q.copy(this.pos).sub(c).multiplyScalar(0.8).add(c);
      q.y += up;
      if (this.tryAt(q)) return q;
    }
    // Under an old-growth fir 7 m wide at the foot: further out, past its skirt.
    for (let k = 1; k <= 3 && !this.lensFound; k++) {
      q.copy(this.pos).sub(c).multiplyScalar(1 + k * 0.45).add(c);
      if (this.tryAt(q)) return q;
    }
    // Deep in a wood: any gap round the rider, nearest and lowest first, starting from where the camera is.
    if (!this.lensFound) {
      const a0 = Math.atan2(this.pos.z - c.z, this.pos.x - c.x);
      for (let r = 3; r <= 9 && !this.lensFound; r += 3) {
        for (let up = 1; up <= 7 && !this.lensFound; up += 3) {
          for (let j = 0; j < 8 && !this.lensFound; j++) {
            const a = a0 + (j & 1 ? 1 : -1) * Math.ceil(j / 2) * (Math.PI / 4);
            q.set(c.x + Math.cos(a) * r, c.y + up, c.z + Math.sin(a) * r);
            if (this.tryAt(q)) return q;
          }
        }
      }
    }
    return this.lensFound ? q.copy(this.lensOut) : q; // (high over the crowns: the best there is)
  }

  /** Is q clear? If not, the first such spot with the lens itself out of the branches is kept. */
  private tryAt(q: THREE.Vector3): boolean {
    if (this.clear(q)) return true;
    if (!this.lensFound && !this.crowns!(q.x, this.liftedY(q), q.z)) { this.lensOut.copy(q); this.lensFound = true; }
    return false;
  }

  /**
   * Trees: the lens is never inside a crown, and the rider is not hidden behind one for long. It
   * used to jump at once to the first clear spot, and between spots from frame to frame: cuts of up
   * to 47 degrees, a dozen in a minute among trees. Now it looks ahead for a crown in its way and
   * eases to a clear spot in time, keeps that spot while it stays clear, lets a crown that only
   * flicks across the sight line pass, and slides along the branches where they still reach it.
   */
  private roundTrees(dt: number, lead: THREE.Vector3): void {
    const at = this.tmp, d = this.dodge, g = this.goal;
    const free = this.clear(at.copy(this.pos));
    // The same question a moment ahead, at the free spot and at the one the camera is easing to.
    this.pos.add(lead); this.chest.add(lead);
    const freeSoon = !this.inCrown(at.copy(this.pos));
    const goalSoon = !this.inCrown(at.copy(this.pos).add(g));
    this.pos.sub(lead); this.chest.sub(lead);
    this.hidden = this.clear(at.copy(this.pos).add(d)) ? 0 : this.hidden + dt;
    if (free && freeSoon) g.set(0, 0, 0);
    else if (!goalSoon || (this.hidden > HIDDEN_BRIEF && !this.clear(at.copy(this.pos).add(g)))) {
      if (!freeSoon) { this.pos.add(lead); this.chest.add(lead); }
      g.copy(this.pick()).sub(this.pos);
      if (!freeSoon) { this.pos.sub(lead); this.chest.sub(lead); }
    }
    if (this.hidden > HIDDEN_LONG) { g.copy(this.pick()).sub(this.pos); d.copy(g); this.hidden = 0; }
    else d.lerp(g, 1 - Math.exp(-(g.lengthSq() > 0 ? 5 : 1.8) * dt));
    this.pos.add(d);
    this.keepOut();
  }

  /**
   * Walls of ice and rock: where one stands between the rider and the lens, the lens comes in along the sight line, at once,
   * and goes back out slowly; one beside it moves it aside. (Rising, as over a boulder, does not clear a wall 15 m high: the
   * picture showed its inside.)
   */
  private roundWalls(dt: number): void {
    const c = this.chest, p = this.pos, len = p.distanceTo(c);
    if (len > WALL_FROM) {
      const want = this.arm < len ? this.arm + (len - this.arm) * (1 - Math.exp(-WALL_BACK * dt)) : len;
      let free = WALL_FROM, d = WALL_FROM;
      while (d < want) {
        d = Math.min(want, d + WALL_STEP);
        if (this.wallOn(d / len)) break;
        free = d;
      }
      if (free >= want) { this.walled = 0; this.arm = len - want < 0.02 ? Infinity : want; }
      else if (!this.wallOn(want / len) && (this.walled += dt) < WALL_BRIEF) this.arm = want;
      else {
        // (to the wall's face within a few centimetres, or the lens would hop from step to step along it)
        for (let i = 0; i < 4; i++) { const mid = (free + d) / 2; if (this.wallOn(mid / len)) d = mid; else free = mid; }
        this.arm = free;
      }
      if (this.arm < len) p.sub(c).multiplyScalar(this.arm / len).add(c);
    }
    p.add(this.shove.multiplyScalar(Math.exp(-WALL_BACK * dt)));
    const deep = this.walls!.off(p, WALL_ASIDE, this.face);
    if (deep > 0) { this.shove.addScaledVector(this.face, deep); p.addScaledVector(this.face, deep); }
  }

  /** Is there a wall this part of the way from the rider's chest to the lens? */
  private wallOn(t: number): boolean { return this.walls!.on(this.probe.lerpVectors(this.chest, this.pos, t)); }

  /** Slide the lens out of the branches if it is in them. */
  private keepOut(): void {
    if (!this.inCrown(this.pos)) return;
    const from = this.tmp.copy(this.pos).sub(this.dodge);
    const slid = this.escape(this.pos);
    if (!slid) { this.pos.copy(from); this.pos.copy(this.pick()); }
    this.dodge.copy(this.pos).sub(from);
    // (after a cut, stay there: easing on toward the old goal went back into the branches and cut again)
    if (!slid) { this.goal.copy(this.dodge); this.hidden = 0; }
  }

  private inCrown(p: THREE.Vector3): boolean { return this.crowns!(p.x, this.liftedY(p), p.z); }

  /** Move p to the nearest spot out of the branches, neither into the rider nor far from them. False if there is none. */
  private escape(p: THREE.Vector3): boolean {
    const q = this.probe, c = this.chest, x0 = p.x, y0 = this.liftedY(p), z0 = p.z;
    let ix = c.x - x0, iz = c.z - z0;
    const l = Math.hypot(ix, iz) || 1;
    ix /= l; iz /= l;
    for (let r = 0.15; r < 12; r += r < 1.5 ? 0.15 : 0.5) for (const [a, u, i] of ESCAPES) {
      q.set(x0 + (ix * i - iz * a) * r, y0 + u * r, z0 + (iz * i + ix * a) * r);
      const away = q.distanceTo(c);
      if (away >= 1.6 && away <= SLIDE_REACH && !this.inCrown(q)) { p.copy(q); p.y = this.liftedY(q); return true; }
    }
    return false;
  }

  /**
   * Turn the camera's heading and its aim toward the unit direction `to`, by angle: both the same way round, the aim
   * never far ahead of the heading. (Mixing directions instead stalls at a half turn, and there the two could part
   * left and right, so the view dived over the rider's head and spun.)
   */
  private wheel(to: THREE.Vector3, dt: number): void {
    const c = this.cfg, h = this.heading, a = this.aim;
    let left = Math.atan2(h.x * to.z - h.z * to.x, h.x * to.x + h.z * to.z);
    // Near a half turn it keeps the way round it has begun.
    if (Math.abs(left) > WHEEL_KEEP && left * this.wheelSide < 0) left += this.wheelSide * 2 * Math.PI;
    else this.wheelSide = Math.sign(left) || 1;
    const ahead = Math.atan2(h.x * a.z - h.z * a.x, h.x * a.x + h.z * a.z);
    const step = Math.max(-WHEEL_MAX * dt, Math.min(WHEEL_MAX * dt, left * (1 - Math.exp(-c.headingRate * dt))));
    const lead = Math.max(-WHEEL_AHEAD, Math.min(WHEEL_AHEAD, left - step - (left - ahead) * Math.exp(-c.aimRate * dt)));
    // (UP turns the other way: + is to the right here)
    h.applyAxisAngle(UP, -step).setY(0).normalize();
    a.copy(h).applyAxisAngle(UP, -lead);
  }

  /** Snap on next update (run start, teleport, view switch). */
  reset(): void { this.primed = this.viewSet = false; this.dodge.set(0, 0, 0); this.goal.set(0, 0, 0); this.hidden = this.walled = 0; this.arm = Infinity; this.shove.set(0, 0, 0); }

  /** Shift the smoothed state with the floating origin. */
  shift(dx: number, dy: number, dz: number): void {
    for (const v of [this.pos, this.look, this.anchor]) { v.x -= dx; v.y -= dy; v.z -= dz; }
  }

  /**
   * rider: render-space board position; travel: unit velocity direction; speed m/s; air: airborne.
   * facing: which way the rider faces while standing (the start hold), so the camera waits behind their back.
   * trick: 0..1 while a grab is held, trickSide: the side the grab shows best from (toe or heel side of
   * the board). The camera swings round to that side, comes in and drops, so the trick reads against the sky.
   * Writes the camera pose (and fov, if the camera is a PerspectiveCamera).
   */
  update(dt: number, camera: THREE.Camera, rider: THREE.Vector3, travel: THREE.Vector3, speed: number, ground: HeightFn, air = false, shake = 0, blocked?: BlockedFn, facing?: THREE.Vector3, trick = 0, trickSide?: THREE.Vector3): void {
    const c = this.cfg;
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);
    if (!this.primed) { this.anchor.copy(rider); this.speedS = speed; this.airBlend = air ? 1 : 0; }
    this.speedS += (speed - this.speedS) * ease(2);
    // After a hard landing the airborne framing lets go quickly, so the camera comes down with the rider.
    this.airBlend += ((air ? 1 : 0) - this.airBlend) * ease(air ? 3 : 1.5 + 6 * this.land);

    // Landing: the harder the rider comes down, the further the camera drops with them, then rises again.
    if (!this.primed) { this.lastY = rider.y; this.wasAir = air; this.fallS = 0; this.land = this.landS = 0; this.turnS = this.leanS = 0; this.lastTravel.set(0, 0, 0); this.airTime = this.birdSize = this.birdS = this.gazeS = 0; this.sinkS = travel.y * speed; }
    if (dt > 0) this.fallS += (Math.max(0, (this.lastY - rider.y) / dt) - this.fallS) * ease(8);
    this.lastY = rider.y;
    if (this.wasAir && !air) this.land = Math.max(this.land, Math.min(1, Math.max(0.15, (this.fallS - 1) / 6)));
    this.wasAir = air;
    this.land *= Math.exp(-2.4 * dt);
    this.landS += (this.land - this.landS) * ease(this.land > this.landS ? 30 : 5);
    const landed = this.flat ? 0 : this.landS;
    const bird = this.airBig(dt, air, rider, travel, speed, ground);

    // Anchor: tight horizontally, damped vertically so bumps and chatter don't shake the view.
    this.anchor.x = rider.x; this.anchor.z = rider.z;
    // (a flight has no chatter to filter: the anchor flies along with the rider at once, so a kicker's pop does not throw them up the picture)
    this.sinkS += (travel.y * speed - this.sinkS) * ease(air ? 16 : 5);
    this.anchor.y += this.sinkS * (c.verticalLead > 0 && air ? 1 : c.verticalLead) * dt + (rider.y - this.anchor.y) * ease(c.verticalRate * (1 - 0.5 * this.airBlend) * (1 + 3 * this.land));
    // Never let the lagging anchor drift more than 1.5 m from the rider (big drops, kickers).
    this.anchor.y = Math.max(rider.y - 1.5, Math.min(rider.y + 1.5, this.anchor.y));

    // Horizontal travel heading; keep the old one when nearly stopped or falling straight down.
    this.tmp.set(travel.x, 0, travel.z);
    const hl = this.tmp.length();
    if (hl > 0.2 && speed > 0.5) {
      this.tmp.multiplyScalar(1 / hl);
      // How fast the line turns (+ = to the right), for the carve lean below.
      if (this.primed && dt > 0 && this.lastTravel.lengthSq() > 0.5) {
        const turn = Math.asin(Math.max(-1, Math.min(1, this.lastTravel.x * this.tmp.z - this.lastTravel.z * this.tmp.x))) / dt;
        this.turnS += (turn - this.turnS) * ease(5);
      }
      this.lastTravel.copy(this.tmp);
      if (!this.primed) { this.heading.copy(this.tmp); this.aim.copy(this.tmp); }
      // (from a stop the view comes round as the ride gets going)
      else if (c.wheel) this.wheel(this.tmp, dt * Math.min(1, speed / 3));
      else {
        this.heading.lerp(this.tmp, ease(c.headingRate)).normalize();
        // The aim swings ahead of the body into the turn, then the position follows.
        this.aim.lerp(this.tmp, ease(c.aimRate)).normalize();
      }
    } else if (facing && speed <= 0.5) {
      this.tmp.set(facing.x, 0, facing.z);
      if (this.tmp.lengthSq() > 0.04) {
        this.tmp.normalize();
        if (!this.primed) { this.heading.copy(this.tmp); this.aim.copy(this.tmp); }
        else if (c.wheel) this.wheel(this.tmp, dt);
        else { this.heading.lerp(this.tmp, ease(c.headingRate)).normalize(); this.aim.lerp(this.tmp, ease(c.aimRate)).normalize(); }
      }
    }

    // Pull back and up at speed and in the air so more of the line (and the landing) is in frame.
    const sp = Math.min(1, this.speedS / 25);
    // Trick shot: the side is picked as the grab starts and held, so a spin can't flip the camera across.
    if (trick > 0.5 && this.trickS < 0.02 && trickSide) this.orbitSide = trickSide.z * this.heading.x - trickSide.x * this.heading.z >= 0 ? 1 : -1;
    this.trickS += ((air ? Math.min(1, trick) : 0) - this.trickS) * ease(trick > this.trickS && air ? 3.5 : 2);
    // (from the air view's height the swing is smaller: the landing stays in the picture)
    const trickShot = this.trickS * (1 - (1 - TRICK_LEFT) * bird);
    this.orbit = this.orbitSide * trickShot * 0.6 + this.orbitBias;
    this.gazeS += ((air ? 0 : this.gaze) - this.gazeS) * ease(10);
    if (this.gaze === 0 && Math.abs(this.gazeS) < 1e-4) this.gazeS = 0;
    // Carve lean: the sideways pull of the turn (speed x turn rate, in g) banks the camera into it
    // and sinks it toward the snow, like the rider. None in the air, where the line is a straight arc.
    const pull = air || this.flat ? 0 : Math.max(-1, Math.min(1, this.turnS * this.speedS / 9.81 / 0.9));
    this.leanS += (pull - this.leanS) * ease(air ? 2 : 4);
    let dist = c.distance + sp * c.speedPull + this.airBlend * c.airPull - trickShot * 0.9;
    if (c.alongSlope > 0 && !this.film) {
      this.back.copy(this.heading).applyAxisAngle(UP, this.gazeS); // (behind the way the mouse looks, where the camera stands)
      const rise = air ? 0 : ground(rider.x - this.back.x * dist, rider.z - this.back.z * dist) - rider.y;
      const grade = Math.min(1.5, Math.max(0, rise / dist)) * c.alongSlope;
      this.gradeS = this.primed ? this.gradeS + (grade - this.gradeS) * ease(3) : grade;
      dist /= Math.sqrt(1 + this.gradeS * this.gradeS);
    }
    // Standing still the camera drops to just over the rider's shoulder (the snow clearance below
    // still applies), so the rider, the board and the peaks across the valley all fit the frame.
    const calm = 1 - Math.min(1, this.speedS / 4);
    const height = c.height * (1 - 0.5 * calm) + sp * -0.1 + this.airBlend * 0.5 - trickShot * 0.9
      - Math.abs(this.leanS) * c.leanDrop - landed * c.landDrop;
    this.back.copy(this.heading).applyAxisAngle(UP, this.orbit + this.gazeS);
    this.want.copy(this.anchor).addScaledVector(this.back, -dist);
    this.want.y = this.anchor.y + height;
    if (bird > 0.001) this.climb(rider, bird, dt);

    // Terrain: keep clear of the snow under the camera...
    const gy = ground(this.want.x, this.want.z) + c.clearance;
    let need = Math.max(0, gy - this.want.y);
    // ...and lift until the sight line from the camera to the rider's chest clears the ground.
    const chestY = rider.y + 1.1;
    for (let i = 1; i < OCCLUSION_SAMPLES; i++) {
      const t = i / OCCLUSION_SAMPLES;
      const x = this.want.x + (rider.x - this.want.x) * t;
      const z = this.want.z + (rider.z - this.want.z) * t;
      const lineY = this.want.y + (chestY - this.want.y) * t;
      const h = ground(x, z) + c.clearance * 0.5;
      // Raising the camera by L raises the line here by L * (1 - t).
      if (h > lineY) need = Math.max(need, (h - lineY) / (1 - t));
    }
    // Rocks are not part of the ground height: rise in steps until neither the camera nor the
    // sight line (up to two thirds of the way to the rider) passes through one.
    if (blocked) {
      let extra = 0;
      for (; extra < 6; extra += 1.2) {
        const y0 = this.want.y + need + extra;
        let hit = blocked(this.want.x, y0, this.want.z);
        for (let i = 1; !hit && i <= 4; i++) {
          const t = i / OCCLUSION_SAMPLES;
          hit = blocked(this.want.x + (rider.x - this.want.x) * t, y0 + (chestY - y0) * t, this.want.z + (rider.z - this.want.z) * t);
        }
        if (!hit) break;
      }
      need += extra;
    }
    // Lift rises fast and settles slowly so it doesn't bob over bumps.
    this.lift += (need - this.lift) * ease(need > this.lift ? 12 : 1.5);
    this.want.y += Math.max(this.lift, need);

    // Aim: down the line ahead, following the snow surface there (steeps look down the fall line,
    // jumps look at the landing), weighted so the rider sits in the lower third of the frame.
    const ahead = c.lookAhead + sp * 6;
    this.tmp.copy(this.aim).applyAxisAngle(UP, this.gazeS).multiplyScalar(ahead).add(this.anchor);
    const groundAhead = ground(this.tmp.x, this.tmp.z);
    const surfaceY = Math.max(this.anchor.y - ahead * 0.7, Math.min(groundAhead + 1.2, this.anchor.y + 3));
    this.tmp.y = surfaceY * 0.5 + (this.anchor.y + c.aimUp) * 0.5;
    // Standing still (the summit before the drop) there is no line to read yet: look out level
    // across the valley with the rider standing in the foreground, and tip down into the line as the
    // board picks up speed.
    this.tmp.y += (this.want.y - ahead * 0.21 - this.tmp.y) * calm;
    if (c.boardLow < 1 && !this.film) {
      const far = Math.hypot(this.tmp.x - this.want.x, this.tmp.z - this.want.z);
      const board = Math.atan2(rider.y - this.want.y, Math.hypot(rider.x - this.want.x, rider.z - this.want.z));
      this.tmp.y = Math.min(this.tmp.y, this.want.y + far * Math.tan(board + c.boardLow));
    }
    // Trick shot: pull the aim in onto the rider.
    if (trickShot > 0.001) this.tmp.lerp(this.back.copy(this.anchor).setY(this.anchor.y + 1.0), trickShot * 0.75);
    // Air view: tip the view down to the middle between the rider and where they come down.
    if (bird > 0.001) this.tipToLanding(rider, bird);

    if (!this.primed) {
      this.rel.subVectors(this.want, this.anchor);
      this.lookRel.subVectors(this.tmp, this.anchor);
      this.primed = true;
    } else {
      this.rel.lerp(this.want.sub(this.anchor), ease(c.followRate));
      this.lookRel.lerp(this.tmp.sub(this.anchor), ease(c.followRate * 0.8));
    }
    this.pos.addVectors(this.anchor, this.rel);
    this.look.addVectors(this.anchor, this.lookRel);
    this.chest.set(rider.x, chestY, rider.z);
    const round = this.crowns && (this.flat || !c.throughTrees); // (nothing makes way in a headset)
    if (round) {
      this.snow = ground;
      this.roundTrees(dt, this.lead.copy(travel).multiplyScalar(speed * TREE_LEAD));
    } else this.dodge.set(0, 0, 0);
    // Hard floor, from where the camera really is after easing (on a steep face a swing across
    // the slope carries it into the wall uphill): clear of the snow under and around the lens, and
    // with the sight line to the chest above the snow. Rises at once, settles back slowly.
    const px = this.pos.x, pz = this.pos.z;
    let floor = snowRound(ground, px, pz) + c.clearance * 0.6;
    for (let i = 1; i < OCCLUSION_SAMPLES; i++) {
      const t = i / OCCLUSION_SAMPLES;
      const h = ground(px + (rider.x - px) * t, pz + (rider.z - pz) * t) + c.clearance * 0.4;
      const lineY = this.pos.y + (chestY - this.pos.y) * t;
      if (h > lineY) floor = Math.max(floor, this.pos.y + (h - lineY) / (1 - t));
    }
    const under = Math.max(0, floor - this.pos.y);
    this.floorLift += (under - this.floorLift) * ease(under > this.floorLift ? 20 : 2);
    this.pos.y += Math.max(under, this.floorLift);
    if (round) this.keepOut(); // (raised by the snow, it may have come up into a tree)
    if (this.walls) {
      this.roundWalls(dt);
      // (moved aside from a wall on a steep slope, the lens would go into the snow beside it and see through it from below)
      if (this.pos.x !== px || this.pos.z !== pz) this.pos.y = Math.max(this.pos.y, snowRound(ground, this.pos.x, this.pos.z) + c.clearance * 0.4);
    }

    // A wider lens while standing: on a steep summit the camera sits well above the rider, and
    // board, rider and skyline only fit together at a wide angle.
    this.fov = c.fov + sp * c.fovSpeed + this.airBlend * c.fovAir + calm * 12 + landed * 3;
    this.keepInFrame(rider, this.fov);

    camera.position.copy(this.pos);
    // The horizon banks into the carve (the up vector tips toward the inside of the turn).
    const bank = this.leanS * c.lean;
    camera.up.set(-this.heading.z * bank, 1, this.heading.x * bank);
    // Every landing thuds a little, even a soft one the physics does not report as a jolt.
    shake = Math.max(shake, landed * 0.45) * c.shake;
    // Landing shake: a short, mostly vertical thud; the horizon stays level (no roll).
    this.shakeTime += dt;
    if (shake > 0.001) {
      const st = this.shakeTime;
      const sy = (Math.sin(st * 47) * 0.6 + Math.sin(st * 83 + 1.3) * 0.4) * shake * 0.09;
      const sx = Math.sin(st * 61 + 0.7) * shake * 0.035;
      camera.position.y += sy;
      this.tmp.copy(this.look);
      this.tmp.y += sy * 0.6;
      this.tmp.addScaledVector(this.side.set(-this.heading.z, 0, this.heading.x), sx);
      camera.lookAt(this.tmp);
    } else {
      camera.lookAt(this.look);
    }
    // Whatever moved the camera, the view swings there instead of jumping.
    if (this.viewSet) camera.quaternion.copy(this.view.rotateTowards(camera.quaternion, MAX_TURN * dt));
    else { this.view.copy(camera.quaternion); this.viewSet = true; }

    if (camera instanceof THREE.PerspectiveCamera && Math.abs(camera.fov - this.fov) > 0.05) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
  }

  /**
   * How far up the air view is this frame, 0..1. The bigger the flight, the higher it goes: a hop
   * leaves the camera where it is. It climbs from the lip to
   * the middle of the flight and glides back down behind the rider for the touchdown.
   */
  private airBig(dt: number, air: boolean, rider: THREE.Vector3, travel: THREE.Vector3, speed: number, ground: HeightFn): number {
    if (this.cfg.airReach <= 0 || this.flat) return 0;
    this.airTime = air ? this.airTime + dt : 0;
    const on = air && !this.noAirView && !this.film;
    if (on) this.foresee(dt, rider, travel, speed, ground);
    const flight = this.airTime + this.landIn;
    const size = on ? smooth((flight - AIR_SMALL) / (AIR_BIG - AIR_SMALL)) : 0;
    this.birdSize += (size - this.birdSize) * (1 - Math.exp(-6 * dt));
    const want = on ? this.birdSize * smooth((2.4 * this.airTime) / flight) * smooth((2 * this.landIn) / flight) : 0;
    this.birdS += (want - this.birdS) * (1 - Math.exp(-(on ? 12 : 6) * dt));
    return this.birdS;
  }

  /**
   * Where and when the rider comes down: along the arc they fly until it meets the snow. It starts from
   * the last frame's answer, so after the lip a few looks at the snow a frame are enough.
   */
  private foresee(dt: number, rider: THREE.Vector3, travel: THREE.Vector3, speed: number, ground: HeightFn): void {
    const vx = travel.x * speed, vy = travel.y * speed, vz = travel.z * speed, step = 0.1;
    const over = (t: number): number => rider.y + (vy - 4.905 * t) * t - ground(rider.x + vx * t, rider.z + vz * t);
    let t = this.airTime > dt * 1.5 ? Math.max(0, this.landIn - dt) : step, h = over(t);
    if (h > 0) {
      let was = h;
      while (h > 0 && t < 6) { was = h; t += step; h = over(t); }
      if (h <= 0) t -= (step * h) / (h - was);
    } else {
      let was = h;
      while (h <= 0 && t > 0) { was = h; t -= step; h = t > 0 ? over(t) : 1; }
      t = t > 0 ? t + (step * h) / (h - was) : 0;
    }
    this.landIn = t;
    this.landing.set(rider.x + vx * t, 0, rider.z + vz * t);
    this.landing.y = ground(this.landing.x, this.landing.z);
  }

  /** Move the wanted camera spot by k up round the rider, until the landing stands clear above them in the picture. */
  private climb(rider: THREE.Vector3, k: number, dt: number): void {
    const at = this.landing, w = this.want;
    const down = Math.atan2(rider.y - at.y, Math.max(1, Math.hypot(at.x - rider.x, at.z - rider.z)));
    // (from the first frames on, then eased: the forecast of the landing jumps where the snow is uneven)
    this.fallLine += (down - this.fallLine) * (k < 0.02 ? 1 : 1 - Math.exp(-5 * dt));
    const cy = this.anchor.y + 1.1, x = w.x - this.anchor.x, z = w.z - this.anchor.z, r = Math.hypot(x, z), reach = Math.hypot(r, w.y - cy), from = Math.atan2(w.y - cy, r);
    const steep = from + (Math.max(from, Math.min(AIR_STEEP, this.fallLine + AIR_OVER)) - from) * k, far = reach + (this.cfg.airReach - reach) * k;
    const out = (far * Math.cos(steep)) / Math.max(0.1, r);
    w.set(this.anchor.x + x * out, cy + far * Math.sin(steep), this.anchor.z + z * out);
  }

  /** Tip the aim (in tmp) by k toward the middle of the angle between the rider's board and the landing. */
  private tipToLanding(rider: THREE.Vector3, k: number): void {
    const eye = this.want, at = this.landing;
    const board = Math.atan2(rider.y - eye.y, Math.hypot(rider.x - eye.x, rider.z - eye.z));
    const land = Math.atan2(at.y - eye.y, Math.hypot(at.x - eye.x, at.z - eye.z));
    const far = Math.hypot(this.tmp.x - eye.x, this.tmp.z - eye.z), now = Math.atan2(this.tmp.y - eye.y, far);
    this.tmp.y = eye.y + far * Math.tan(now + ((board + land) / 2 - now) * k);
  }

  /**
   * Hard limit, as in a camera composer: the rider never leaves the picture. On a steep face, off a
   * drop or in a crash the aim down the line runs ahead of where the rider is, and the rider sank
   * below the bottom edge (about one moment in ten on steep runs). The aim now tips just enough to
   * keep the board above the bottom edge and the head below the top; inside those limits the
   * framing is untouched. `rider` is the board, in render space.
   */
  private keepInFrame(rider: THREE.Vector3, fovDeg: number): void {
    const f = this.fwd.subVectors(this.look, this.pos);
    const len = f.length();
    if (len < 1e-6) return;
    f.divideScalar(len);
    const right = this.right.crossVectors(f, UP);
    if (right.lengthSq() < 1e-8) return;
    right.normalize();
    const up = this.upV.crossVectors(right, f);
    const lim = Math.atan(FRAME_EDGE * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
    // Angles of the board and the head above the line of sight (negative = below).
    let vx = rider.x - this.pos.x, vy = rider.y - this.pos.y, vz = rider.z - this.pos.z;
    // A tree pushed the camera round in front of the rider: look back at them.
    if (vx * f.x + vz * f.z < 0) { this.look.set(rider.x, rider.y + 1, rider.z); return; }
    // (also past a right angle, the rider straight below the lens: giving up there swung the view 45 degrees in a frame)
    let z = vx * f.x + vy * f.y + vz * f.z;
    const feet = Math.atan2(vx * up.x + vy * up.y + vz * up.z, z);
    vy += 1.8;
    z = vx * f.x + vy * f.y + vz * f.z;
    const head = Math.atan2(vx * up.x + vy * up.y + vz * up.z, z);
    let turn = 0;
    if (feet < -lim) turn = feet + lim;
    else if (head > lim) turn = head - lim;
    else return;
    // (too close to fit both: the rider in the middle)
    if (head - turn > lim || feet - turn < -lim) turn = (feet + head) * 0.5;
    // (the rider straight below the lens: stop short of looking straight down, they still fit the frame)
    if (turn < 0) turn = Math.min(0, Math.max(turn, -MAX_DOWN - Math.asin(Math.max(-1, Math.min(1, f.y)))));
    const cs = Math.cos(turn), sn = Math.sin(turn);
    this.look.set(
      this.pos.x + (f.x * cs + up.x * sn) * len,
      this.pos.y + (f.y * cs + up.y * sn) * len,
      this.pos.z + (f.z * cs + up.z * sn) * len,
    );
  }
  private readonly fwd = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly upV = new THREE.Vector3();
}
