import { Vector3 } from 'three';
import type { RiderInputState } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { InputSource } from './InputSource';

/** Dream line grabs in turn, as [edge, foreAft]: Indy, Method, Mute, Tail grab, Melon, Nose grab, Stalefish. */
const GRABS = [[0, 0], [-1, 0], [0.6, 0], [0, -0.8], [-0.55, 0], [0, 0.8], [-0.6, -0.8]];

/** Dream line: metres looked down the hill for trees and rocks, and the room it likes to either side of one. */
const FREE_LOOK = 70, FREE_ROOM = 6;

/**
 * Scripted rider for soak/perf tests and attract mode: rhythmic S-turns that steer into a lane
 * clear of jumps and rails, speed-check by turning harder when too fast, balance rails if it
 * ever locks onto one, and keep the board quiet in the air. Deterministic (reads only sim state).
 */
export class Autopilot implements InputSource {
  readonly name = 'autopilot';
  private readonly loc = new Float64Array(2);
  private readonly ahead: Feature[] = [];
  private hint = 0;
  private t = 0;
  private edge = 0;
  private cachedLane = 0;
  private laneInitialized = false;
  private laneScanAt = -Infinity;
  private laneScanS = -Infinity;
  private laneScanL = Infinity;
  /** Keep one piste band as the home line for a run; following the current lateral band causes runaway drift. */
  private preferredBand: number | null = null;
  private mode: 'carve' | 'check' | 'recover' = 'carve';
  private readonly toeV = new Vector3();
  /** Smooth steering and give a line more room after a near miss or fall. */
  steerRate = 2.5;
  avoidanceMargin = 12;
  /** Cruising speed, m/s. */
  targetSpeed = 14;
  period: number;
  /**
   * Dream line: a freeride rider. Finds its own line between the trees and rocks (no piste), keeps its balance
   * like a pad rider, spins and grabs the airs big enough for it, and spots the landing in good time.
   */
  stylish = false;
  /** A line to keep to, l at every s (a campaign track's middle): ridden straight down at full speed. */
  line: ((s: number) => number) | null = null;
  /** Which grab and which way round comes next; set it to begin a line with another trick. */
  trickN = 0;
  private airBig = 0;
  private spinFor = 0;
  /** Where the dream line began across the hill: it stays near it. */
  private home = NaN;
  private wasAir = false;
  get steeringMode(): string { return this.mode; }
  get laneTargetNow(): number { return this.cachedLane; }

  constructor(
    private readonly physics: SnowboardPhysics,
    private readonly spline: SlopeSpline,
    private readonly features: FeaturePlacer | null = null,
    period = 2.6,
  ) { this.period = period; }

  /**
   * Freeride line: no piste to keep to, so look down the hill from where the rider is and take the
   * clearest of nine lines, close to straight on and not far from where the run began.
   */
  private freeLane(s: number, l: number): number {
    const f = this.features!;
    if (this.home !== this.home) this.home = l;
    const k0 = Math.max(0, Math.floor((s - 2) / f.sectionLength)), k1 = Math.floor((s + FREE_LOOK) / f.sectionLength);
    const c0 = Math.max(0, Math.floor((s - 2) / 32)), c1 = Math.floor((s + FREE_LOOK) / 32);
    const b0 = f.bandOf(l - 40), b1 = f.bandOf(l + 40);
    // A backcountry kicker ahead is what the line is for: the rider lines up on its run-in and
    // rides it square, straight over the lip (its landing is kept clear of trees and rock).
    let kick = NaN;
    for (let b = b0; b <= b1 && kick !== kick; b++) for (let k = k0; k <= k1; k++) {
      const list = f.kickers(k, b);
      for (let j = 0; j < list.length; j++) {
        const g = list[j]!, ds = g.s - s;
        // (from 60 m above its run-in until the lip; reachable without a hard traverse)
        if (ds < FREE_LOOK && s < g.s + g.inRun - 2 && Math.abs(g.lateral - l) < Math.max(6, 0.6 * (ds + 20))) { kick = g.lateral; break; }
      }
    }
    if (kick === kick) { this.home = kick; return kick; }
    let best = l, bestCost = Infinity;
    for (let i = -4; i <= 4; i++) {
      const lane = l + i * 7;
      // Straight on is cheapest; the line already chosen is kept unless another is clearly better.
      let cost = Math.abs(i) * 0.35 + Math.abs(lane - this.home) * 0.012 - (Math.abs(lane - this.cachedLane) < 4 ? 0.6 : 0);
      for (let b = b0; b <= b1; b++) {
        for (let k = k0; k <= k1; k++) {
          const trees = f.trees(k, b);
          for (let j = 0; j < trees.length; j++) {
            const t = trees[j]!, ds = t.s - s, d = Math.abs(t.l - lane) - t.r;
            if (ds > -2 && ds < FREE_LOOK && d < FREE_ROOM) cost += (1 - Math.max(0, d) / FREE_ROOM) * (1.2 - ds / FREE_LOOK) * 3;
          }
        }
        for (let c = c0; c <= c1; c++) {
          const rocks = f.rocks(c, b);
          for (let j = 0; j < rocks.length; j++) {
            const t = rocks[j]!, ds = t.s - s, d = Math.abs(t.l - lane) - t.r;
            if (t.r > 0 && ds > -2 && ds < FREE_LOOK && d < FREE_ROOM) cost += (1 - Math.max(0, d) / FREE_ROOM) * (1.2 - ds / FREE_LOOK) * 3;
          }
        }
      }
      if (cost < bestCost) { bestCost = cost; best = lane; }
    }
    return best;
  }

  private laneTarget(s: number, l: number): number {
    if (!this.features) return 0;
    if (this.stylish) return this.freeLane(s, l);
    this.preferredBand ??= this.features.bandOf(l);
    // Cruise the nearest band's groomed corridor (kept clear of trees), dodging builds on it.
    const look = s + 40;
    let cc = this.features.corridorCenter(look, this.preferredBand);
    let half = this.features.corridorHalf(look);
    // Down in a gorge its floor is the line: aiming for a lane beyond the walls only stands the rider against them.
    for (const f of this.features.featuresIn(s, s + 1, this.ahead, l, l)) {
      if (f.kind === 'couloir' && f.deck > 0 && s > f.s && s < f.s + f.length && Math.abs(l - f.lateral) < f.width / 2 + 4) { cc = f.lateral; half = f.width / 2 - 2; break; }
    }
    let lane = cc;
    // Link a safe jump into the groomed route instead of treating every park build as a hazard.
    // The target moves with the normal carve slew limit, so the rider sets up gradually.
    for (const f of this.features.featuresIn(s + 12, s + 120, this.ahead, cc, cc)) {
      if ((f.kind === 'tabletop' || f.kind === 'hip') && Math.abs(f.lateral - cc) < half + f.width * 0.5 && f.lateral - cc < half && f.lateral - cc > -half) {
        lane = f.lateral;
        break;
      }
    }
    for (const f of this.features.featuresIn(s - 5, s + 150, this.ahead, cc, cc)) {
      if (f.kind === 'roller' || f.kind === 'whoops' || f.kind === 'bank' || f.kind === 'glade' || f.kind === 'catTrack' ||
          f.kind === 'sideHit' || f.kind === 'tabletop' || f.kind === 'stepDown' || f.kind === 'hip' || f.kind === 'windLip' || f.kind === 'spine') continue; // ride lips and shaped features
      const gap = f.width / 2 + this.avoidanceMargin;
      if (Math.abs(f.lateral - lane) >= gap + half) continue;
      const left = f.lateral - gap, right = f.lateral + gap;
      const innerLeft = cc - half + 3, innerRight = cc + half - 3;
      const leftOk = left >= innerLeft, rightOk = right <= innerRight;
      // Take the nearest clear side that remains on this piste; if both sides are pinched, leave
      // the corridor on the side with the wider opening and make the escape early.
      if (leftOk && rightOk) lane = Math.abs(left - lane) <= Math.abs(right - lane) ? left : right;
      else if (leftOk) lane = left;
      else if (rightOk) lane = right;
      else lane = Math.abs(left - cc) <= Math.abs(right - cc) ? left : right;
    }
    // Resort furniture is outside the Feature list but still has a collider (for example a lift
    // tower at the edge of a piste). Read the same deterministic prop cache used by physics.
    const k0 = Math.max(0, Math.floor((s - 5) / this.features.sectionLength));
    const k1 = Math.floor((s + 150) / this.features.sectionLength);
    const b0 = this.features.bandOf(cc - half - 15), b1 = this.features.bandOf(cc + half + 15);
    for (let k = k0; k <= k1; k++) for (let b = b0; b <= b1; b++) {
      for (const prop of this.features.resort(k, b)) {
        if (prop.r <= 0 || prop.s < s - 5 || prop.s > s + 150 || Math.abs(prop.l - lane) >= prop.r + this.avoidanceMargin + half) continue;
        const clearance = prop.r + this.avoidanceMargin;
        const left = prop.l - clearance, right = prop.l + clearance;
        const innerLeft = cc - half + 3, innerRight = cc + half - 3;
        const leftOk = left >= innerLeft, rightOk = right <= innerRight;
        if (leftOk && rightOk) lane = Math.abs(left - lane) <= Math.abs(right - lane) ? left : right;
        else if (leftOk) lane = left;
        else if (rightOk) lane = right;
        else lane = Math.abs(left - cc) <= Math.abs(right - cc) ? left : right;
      }
      // Trees are sparse beside the piste but become real colliders as a carve opens outward.
      for (const tree of this.features.trees(k, b)) {
        if (tree.s < s - 3 || tree.s > s + 150 || Math.abs(tree.l - lane) >= tree.r + this.avoidanceMargin + half) continue;
        const clearance = tree.r + this.avoidanceMargin;
        const left = tree.l - clearance, right = tree.l + clearance;
        const innerLeft = cc - half + 3, innerRight = cc + half - 3;
        const leftOk = left >= innerLeft, rightOk = right <= innerRight;
        if (leftOk && rightOk) lane = Math.abs(left - lane) <= Math.abs(right - lane) ? left : right;
        else if (leftOk) lane = left;
        else if (rightOk) lane = right;
        else lane = Math.abs(left - cc) <= Math.abs(right - cc) ? left : right;
      }
    }
    // The rock-face boulders are also physics colliders. Warm their deterministic 32 m rows ahead
    // and steer around the nearest one before the edge turn runs out of room.
    const c0 = Math.max(0, Math.floor((s - 4) / 32)), c1 = Math.floor((s + 120) / 32);
    for (let c = c0; c <= c1; c++) for (let b = b0; b <= b1; b++) {
      for (const rock of this.features.rocks(c, b)) {
        if (rock.s < s - 5 || rock.s > s + 120 || Math.abs(rock.l - lane) >= rock.r + this.avoidanceMargin + half) continue;
        const clearance = rock.r + this.avoidanceMargin;
        const left = rock.l - clearance, right = rock.l + clearance;
        const innerLeft = cc - half + 3, innerRight = cc + half - 3;
        const leftOk = left >= innerLeft, rightOk = right <= innerRight;
        if (leftOk && rightOk) lane = Math.abs(left - lane) <= Math.abs(right - lane) ? left : right;
        else if (leftOk) lane = left;
        else if (rightOk) lane = right;
        else lane = Math.abs(left - cc) <= Math.abs(right - cc) ? left : right;
      }
    }
    return lane;
  }

  private targetLane(s: number, l: number): number {
    if (this.t - this.laneScanAt > 0.15 || Math.abs(s - this.laneScanS) > 6 || Math.abs(l - this.laneScanL) > 6) {
      const desired = this.laneTarget(s, l);
      if (!this.laneInitialized) {
        this.cachedLane = desired;
        this.laneInitialized = true;
      } else {
        // A newly detected jump or hazard must not teleport the target line across the piste.
        // Slew it at a rider-manageable traverse rate so the carve can set up progressively.
        const maxShift = this.stylish ? 60 : Math.max(0.35, Math.max(0, this.t - this.laneScanAt) * 3.5);
        this.cachedLane += Math.max(-maxShift, Math.min(maxShift, desired - this.cachedLane));
      }
      this.laneScanAt = this.t;
      this.laneScanS = s;
      this.laneScanL = l;
    }
    return this.cachedLane;
  }

  /** A grab on every real air, a spin with it when there is room, and eyes on the landing before the snow comes up. */
  private airStyle(out: RiderInputState): void {
    const s = this.physics.state, ttl = this.physics.timeToLand;
    // How big the air is, read once just after the lip: 0 = a hop, 1 = room for a grab, 2 = room for a spin too.
    if (!this.wasAir) { this.wasAir = true; this.airBig = -1; }
    if (this.airBig < 0 && s.airTime > 0.12) { this.airBig = ttl > 0.95 ? 2 : ttl > 0.5 ? 1 : 0; this.spinFor = ttl > 1.7 ? 4 * Math.PI : 2 * Math.PI; }
    if (this.airBig < 1) return;
    const n = this.trickN;
    if (this.airBig === 2) {
      // Thrown round until the turn asked for is nearly there, then the eyes find the landing and the board runs out onto it.
      if (ttl > 0.6 && Math.abs(s.spinAngle) < this.spinFor - 1.4) { out.spin = n % 2 === 0 ? 1 : -1; out.windup = 0; } else out.spot = 1;
    }
    if (ttl > 0.28) {
      const g = GRABS[n % GRABS.length]!;
      out.grab = 1;
      out.edge = g[0]!;
      out.foreAft = g[1]!;
    }
  }

  sample(dt: number, out: RiderInputState): void {
    this.t += dt;
    const p = this.physics;
    const s = p.state;
    out.foreAft = 0;
    out.pop = 0;
    out.windup = 0;
    out.grab = 0;
    out.thrown = false;
    if (this.stylish) { out.assist = 1; out.spin = 0; out.spot = 0; out.flip = 0; if (s.grounded && this.wasAir) { this.wasAir = false; this.trickN++; } }
    // Stopped on its edge (a speed check that ran out of speed): drop in again.
    if (s.holding) { out.edge = 0; out.compression = 0; out.pop = 1; return; }

    if (s.rail) {
      out.edge = Math.max(-1, Math.min(1, s.rail.lean * 1.6 + s.rail.leanRate * 0.5));
      out.compression = 0.4;
      return;
    }
    if (!s.grounded) {
      // Keep the intended edge through a small lip so the rider can resume the same carve on
      // touchdown. The board does not yaw in the air; this just avoids resetting the line to flat.
      out.edge = this.edge * (s.forward.dot(s.velocity) < 0 ? -1 : 1);
      out.compression = 0.6;
      // Square the board to the direction of travel (or switch, whichever is closer) for landing.
      const cr = s.forward.z * s.velocity.x - s.forward.x * s.velocity.z; // (f x v).y
      const dot = s.forward.x * s.velocity.x + s.forward.z * s.velocity.z;
      const vh = Math.hypot(s.velocity.x, s.velocity.z) || 1;
      out.windup = Math.max(-1, Math.min(1, ((dot >= 0 ? 1 : -1) * cr / vh) * 4));
      if (this.stylish) this.airStyle(out);
      return;
    }

    this.spline.project(s.position.x, s.position.z, this.hint, this.loc);
    this.hint = Math.max(0, this.loc[0]!);
    this.mode = 'carve';

    const line = this.line, lateral = this.loc[1]! - (line ? line(this.hint) : this.targetLane(this.hint, this.loc[1]!));
    const h = this.spline.heading(this.hint, this.loc[1]!);
    // Desired travel direction: fall line swung by the turn rhythm, pulled back toward the lane.
    // Too fast: swing further across the fall line (less gravity, and hard turns wash out).
    const over = Math.max(0, p.speed / this.targetSpeed - 1);
    const rhythm = Math.sin((this.t * 2 * Math.PI) / this.period);
    const swing = line ? 0.04 : Math.min(1.65, 0.55 + over * 1.6) * Math.min(1, p.speed / 6);
    // At excess speed, finish each broad turn slightly uphill to scrub speed, instead of endlessly
    // carving down the fall line. The bias fades out as soon as the target pace returns.
    const uphillBias = line ? Math.atan((line(this.hint + 14) - line(this.hint)) / 14) : Math.min(1.15, over * 1.45) * Math.sign(rhythm);
    const phi = rhythm * swing + uphillBias - Math.max(-0.75, Math.min(0.75, lateral * 0.05));
    const dx = Math.sin(h) * Math.cos(phi) + Math.cos(h) * Math.sin(phi);
    const dz = -Math.cos(h) * Math.cos(phi) + Math.sin(h) * Math.sin(phi);
    const vh = Math.hypot(s.velocity.x, s.velocity.z) || 1;
    const tx = s.velocity.x / vh, tz = s.velocity.z / vh;
    // (travel x desired) . up = tz*dx - tx*dz; desired to the right (toe side) needs a toe edge.
    const turnRight = -(tz * dx - tx * dz);
    // Commit to a real carve (edge high enough to hold the turn) or ride flat; shallow edges just
    // wash out into skids.
    let target = Math.abs(turnRight) < 0.08 ? 0 : Math.sign(turnRight) * Math.min(0.75, 0.4 + 0.5 * Math.abs(turnRight));
    // Never ride a flat base across the hill: hold a little uphill (trailing) edge against the sideslip.
    if (Math.abs(target) < 0.15) {
      p.toeDirection(this.toeV);
      const vl = s.velocity.dot(this.toeV);
      if (Math.abs(vl) > 0.05) target = -Math.sign(vl) * 0.15 * (s.forward.dot(s.velocity) < 0 ? -1 : 1);
    }
    const step = this.steerRate * dt;
    this.edge += Math.max(-step, Math.min(step, target - this.edge));
    // Riding switch (nose backwards) mirrors which edge turns which way.
    const dirSign = s.forward.dot(s.velocity) < 0 ? -1 : 1;
    out.edge = this.edge * dirSign;
    out.compression = 0.3 + 0.3 * Math.abs(this.edge);
  }
}
