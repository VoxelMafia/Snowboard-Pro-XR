import { Vector3 } from 'three';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { pipeLip } from './Pipe';
import type { Track } from './TrackBuilder';

/** Lands this far inside the lip, metres; the help begins this far inside it and ends this far outside. */
const INSIDE = 2.5, FROM = 1.5, TO = 10;
/** The most it pushes, m/s^2: 6 left half the riders on the deck, 14 brings nearly all of them back. */
const MOST = 16, G = 9.81;
/** A flight that began in the pipe is still helped this far below its end, metres. */
const AFTER = 60;

/**
 * The help over a halfpipe. A rider leaves a wall that leans out a little with speed to the outside, and
 * would come down on the deck. In the air over the lip they are pushed back, just so much that they meet the
 * wall they left: what a real rider does with the last pump of the legs. Only sideways, never up or down the pipe.
 */
export class PipeAir {
  /** Where in the track the rider last was in a pipe, metres. */
  private last = -Infinity;
  private readonly at = new Float64Array(2);
  private readonly gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };

  constructor(private readonly spline: SlopeSpline, private readonly ground: Ground) {}

  /** After a physics step, for a rider in the air at (s, l): changes the velocity in place. */
  step(dt: number, t: Track, s: number, l: number, y: number, v: Vector3): void {
    const n = Math.round(s - t.from);
    if (n >= 0 && n < t.count && t.pipe[n]! > 0.5) this.last = n;
    else if (n < this.last || n > this.last + AFTER) return;
    const i = this.last;
    const mid = t.centre + t.mid[i]!, side = Math.sign(l - mid), out = Math.abs(l - mid);
    const lip = t.half[i]! + pipeLip(side < 0 ? t.left[i]! : t.right[i]!);
    if (out < lip - FROM || out > lip + TO) return;
    this.spline.toWorldXZ(s, mid + side * (lip - INSIDE), this.at);
    const h = y - this.ground.sample(this.at[0]!, this.at[1]!, this.gs).height;
    if (h <= 0) return;
    // How long until the snow comes up to meet the rider: it falls away under them as they go down the pipe.
    const face = this.spline.heading(s, l), across = v.x * Math.cos(face) + v.z * Math.sin(face), down = v.x * Math.sin(face) - v.z * Math.cos(face);
    const up = v.y + down * Math.tan(this.spline.pitch(s)), time = Math.max(0.15, (up + Math.sqrt(up * up + 2 * G * h)) / G);
    const a = Math.max(-MOST, Math.min(0, (2 * (lip - INSIDE - out - across * side * time)) / (time * time))) * side * dt;
    v.x += a * Math.cos(face);
    v.z += a * Math.sin(face);
  }
}
