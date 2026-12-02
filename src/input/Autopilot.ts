import type { RiderInputState } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { InputSource } from './InputSource';

/**
 * Scripted rider for soak/perf tests and the attract mode: rhythmic S-turns that steer back
 * toward the piste centre. Deterministic (no randomness, reads only sim state).
 */
export class Autopilot implements InputSource {
  readonly name = 'autopilot';
  private readonly loc = new Float64Array(2);
  private hint = 0;
  private t = 0;
  private edge = 0;

  constructor(
    private readonly physics: SnowboardPhysics,
    private readonly spline: SlopeSpline,
    readonly amplitude = 0.3,
    readonly period = 2.6,
  ) {}

  sample(dt: number, out: RiderInputState): void {
    this.t += dt;
    const s = this.physics.state;
    this.spline.project(s.position.x, s.position.z, this.hint, this.loc);
    this.hint = Math.max(0, this.loc[0]!);
    const lateral = this.loc[1]!;
    // Heading relative to the fall line: + when drifting toward +lateral.
    const h = this.spline.heading(this.hint);
    const fx = s.forward.x, fz = s.forward.z;
    const across = fx * Math.cos(h) + fz * Math.sin(h);
    const rhythm = Math.sin((this.t * 2 * Math.PI) / this.period) * this.amplitude;
    // Toe edge turns toward +lateral (toe = forward x up), so steer with the opposite sign.
    const target = Math.max(-0.6, Math.min(0.6, rhythm - lateral * 0.04 - across * 0.35));
    const step = 2.5 * dt;
    this.edge += Math.max(-step, Math.min(step, target - this.edge));
    out.edge = this.edge;
    out.foreAft = 0;
    out.compression = 0.3 + 0.3 * Math.abs(this.edge);
    out.pop = 0;
    out.windup = 0;
  }
}
