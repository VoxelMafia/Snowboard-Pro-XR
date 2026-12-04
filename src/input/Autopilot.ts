import { Vector3 } from 'three';
import type { RiderInputState } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { InputSource } from './InputSource';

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
  private mode: 'carve' | 'check' | 'recover' = 'carve';
  private checkSign = -1;
  private modeTime = 0;
  private readonly toeV = new Vector3();
  /** Cruising speed, m/s. */
  targetSpeed = 14;

  constructor(
    private readonly physics: SnowboardPhysics,
    private readonly spline: SlopeSpline,
    private readonly features: FeaturePlacer | null = null,
    readonly period = 2.6,
  ) {}

  private laneTarget(s: number, l: number): number {
    if (!this.features) return 0;
    // Cruise the nearest band's groomed corridor (kept clear of trees), dodging builds on it.
    const look = s + 25;
    const cc = this.features.corridorCenter(look, this.features.bandOf(l));
    const half = this.features.corridorHalf(look);
    let lane = cc;
    for (const f of this.features.featuresIn(s - 5, s + 70, this.ahead, cc, cc)) {
      if (f.kind === 'roller' || f.kind === 'whoops' || f.kind === 'bank' || f.kind === 'glade' || f.kind === 'catTrack') continue; // ride it
      const gap = f.width / 2 + 4;
      if (Math.abs(f.lateral - cc) < gap + half) {
        // Pass on whichever side of the build leaves more groomer.
        const left = f.lateral - gap, right = f.lateral + gap;
        lane = Math.abs(left - cc) < Math.abs(right - cc) ? left : right;
      }
    }
    return lane;
  }

  /** True if a build sits in the rider's own line (within its width plus a turn's margin) over [s0, s1]. */
  private inLine(s0: number, s1: number): boolean {
    if (!this.features) return false;
    const l = this.loc[1]!;
    for (const f of this.features.featuresIn(s0, s1, this.ahead, l, l)) {
      if (f.kind !== 'glade' && Math.abs(f.lateral - l) < f.width / 2 + 12) return true;
    }
    return false;
  }

  sample(dt: number, out: RiderInputState): void {
    this.t += dt;
    const p = this.physics;
    const s = p.state;
    out.foreAft = 0;
    out.pop = 0;
    out.windup = 0;
    out.grab = 0;

    if (s.rail) {
      out.edge = Math.max(-1, Math.min(1, s.rail.lean * 1.6 + s.rail.leanRate * 0.5));
      out.compression = 0.4;
      return;
    }
    if (!s.grounded) {
      // Stay flat-based and absorb the landing.
      this.edge += (0 - this.edge) * Math.min(1, dt * 6);
      out.edge = this.edge;
      out.compression = 0.6;
      // Square the board to the direction of travel (or switch, whichever is closer) for landing.
      const cr = s.forward.z * s.velocity.x - s.forward.x * s.velocity.z; // (f x v).y
      const dot = s.forward.x * s.velocity.x + s.forward.z * s.velocity.z;
      const vh = Math.hypot(s.velocity.x, s.velocity.z) || 1;
      out.windup = Math.max(-1, Math.min(1, ((dot >= 0 ? 1 : -1) * cr / vh) * 4));
      return;
    }

    // Speed check: pivot the board sideways onto the uphill edge (a hockey-stop skid), then pivot
    // back and only release the edge once the slide has stopped (releasing mid-slide catches).
    this.spline.project(s.position.x, s.position.z, this.hint, this.loc);
    this.hint = Math.max(0, this.loc[0]!);
    // (Wind-up released at a take-off becomes a spin, so never pivot-check with terrain just ahead.)
    const clear = !this.inLine(this.hint - 2, this.hint + 22);
    // Arrive at features at cruising speed: start checking earlier when one is coming up.
    const soon = this.inLine(this.hint + 22, this.hint + 110);
    if (this.mode === 'carve' && clear && p.speed > this.targetSpeed * (soon ? 1.0 : 1.25)) {
      this.mode = 'check';
      this.modeTime = 0;
      this.checkSign = Math.sign(s.edgeAngle) || -1; // physical (board-frame) edge
    }
    if (this.mode === 'check' && (p.speed < this.targetSpeed * (soon ? 0.8 : 1) || !clear)) { this.mode = 'recover'; this.modeTime = 0; }
    if (this.mode !== 'carve') this.modeTime += dt;
    if (this.mode === 'check' && this.modeTime > 1.5) { this.mode = 'recover'; this.modeTime = 0; }
    if (this.mode === 'recover' && (p.lastSlip < 0.1 || this.modeTime > 1.5)) {
      this.mode = 'carve';
      this.edge = this.checkSign * 0.4 * (s.forward.dot(s.velocity) < 0 ? -1 : 1); // back to travel frame
    }
    if (this.mode !== 'carve') {
      const sg = this.checkSign;
      out.edge = sg * 0.55;
      // Pivot so the slide goes onto the held (uphill) edge; riding switch mirrors the direction.
      const sw = s.forward.dot(s.velocity) < 0 ? -1 : 1;
      out.windup = this.mode === 'check' ? (p.lastSlip < 0.7 ? sg * sw : 0) : clear ? -sg * sw * 0.8 : 0; // recovery: let the edge scrub the slide out
      out.compression = 0.6;
      return;
    }

    const lateral = this.loc[1]! - this.laneTarget(this.hint, this.loc[1]!);
    const h = this.spline.heading(this.hint);
    // Desired travel direction: fall line swung by the turn rhythm, pulled back toward the lane.
    // Too fast: swing further across the fall line (less gravity, and hard turns wash out).
    const over = Math.max(0, p.speed / this.targetSpeed - 1);
    const swing = Math.min(1.15, 0.35 + over * 1.6) * Math.min(1, p.speed / 9); // straight-line to build speed
    const phi = Math.sin((this.t * 2 * Math.PI) / this.period) * swing - Math.max(-0.5, Math.min(0.5, lateral * 0.03));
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
    const step = 2.5 * dt;
    this.edge += Math.max(-step, Math.min(step, target - this.edge));
    // Riding switch (nose backwards) mirrors which edge turns which way.
    const dirSign = s.forward.dot(s.velocity) < 0 ? -1 : 1;
    out.edge = this.edge * dirSign;
    out.compression = 0.3 + 0.3 * Math.abs(this.edge);
  }
}
