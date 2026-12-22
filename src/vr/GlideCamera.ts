/**
 * The calm view's camera: it floats behind the rider and only ever glides. What makes people queasy
 * is the view speeding up, turning and bobbing while the body sits still, so:
 *  - it follows with a soft spring that has no lag at a steady speed: a brake or a fall reaches the
 *    view as a slow easing, never as a jerk, and it always stops short of the rider;
 *  - its height comes from the mountain, averaged over a stretch of slope, not from the rider: jumps,
 *    bumps and falls are seen, not felt;
 *  - it leans on the fall line, so carving turns swing the rider across the view, not the view (glideYaw).
 * World coordinates throughout. Allocates nothing.
 */
export class GlideCamera {
  /** Eye position. */
  x = NaN; y = NaN; z = NaN;
  private readonly ax = new Glide(); private readonly ay = new Glide(); private readonly az = new Glide();
  /** Metres behind the rider, and the least the eye is above the rider's snow. */
  back = 8;
  up = 2.7;
  /** Stiffness of the spring, 1/s: along the ground, and (softer) up and down. */
  follow = 1.5;
  followY = 1;

  /** Start afresh at the right place on the next update (a cut, behind a blink). */
  snap(): void { this.x = NaN; }

  /**
   * bx, bz: the rider. yaw: where the view looks (yawOf convention). eye: height of the player's eyes
   * over their own floor, so the platform under them clears the snow. vx, vz: the rider's velocity, for a start on the move.
   */
  update(dt: number, bx: number, bz: number, vx: number, vz: number, yaw: number, eye: number, ground: (x: number, z: number) => number): void {
    const sx = Math.sin(yaw), sz = Math.cos(yaw); // backwards along the view
    const tx = bx + sx * this.back, tz = bz + sz * this.back;
    const fresh = Number.isNaN(this.x), h = Math.min(dt, 0.05), w = this.follow;
    this.x = fresh ? this.ax.start(tx, vx) : this.ax.to(tx, w, h);
    this.z = fresh ? this.az.start(tz, vz) : this.az.to(tz, w, h);
    const here = mean(this.x, this.z, sx, sz, ground), rider = mean(bx, bz, sx, sz, ground);
    // A steep step in the slope is seen coming: the view is already rising when it gets there.
    let top = -Infinity;
    for (let d = -LOOK; d <= 0; d += STEP) top = Math.max(top, ground(this.x + sx * d, this.z + sz * d));
    const ty = Math.max(here + eye + LIFT, rider + this.up, top + CLEAR);
    // The last word, for what nobody saw coming: never inside the snow.
    this.y = Math.max(fresh ? this.ay.start(ty, 0) : this.ay.to(ty, this.followY, h), ground(this.x, this.z) + 0.4);
  }
}

/** Seconds over which a push on the view builds up. */
const ONSET = 0.15;
/**
 * One axis of the glide: a critically damped spring on the way to a moving target, matching its speed as
 * well as its place (so no lag at a steady speed), whose push itself builds up softly.
 */
class Glide {
  private p = 0; private v = 0; private a = 0; private e = 0;
  start(p: number, v: number): number { this.v = v; this.a = this.e = 0; return this.p = p; }
  to(target: number, w: number, h: number): number {
    if (h <= 0) return this.p;
    const e = target - this.p;
    this.a += (w * w * e + 2 * w * (e - this.e) / h - this.a) * Math.min(1, h / ONSET);
    this.e = e;
    this.v += this.a * h;
    return this.p += this.v * h;
  }
}

/** Half the stretch of slope the height is averaged over, metres, and its steps. */
const HALF = 20, STEP = 4;
/** How high the floor under the player floats over that average: hollows and rolls pass beneath it. */
const LIFT = 1.2;
/** Metres ahead that the slope is watched for rises, and the room the eye wants over them. */
const LOOK = 4, CLEAR = 0.8;
function mean(x: number, z: number, sx: number, sz: number, ground: (x: number, z: number) => number): number {
  let sum = 0, weight = 0;
  for (let d = -HALF; d <= HALF; d += STEP) {
    const w = 1 - Math.abs(d) / (HALF + STEP); // tent: no step as a bump enters or leaves the stretch
    sum += w * ground(x + sx * d, z + sz * d);
    weight += w;
  }
  return sum / weight;
}

/** Where the calm view wants to look: down the mountain, with only a share of the way the rider is turning. */
export function glideYaw(fall: number, travel: number): number {
  const off = Math.atan2(Math.sin(travel - fall), Math.cos(travel - fall));
  return fall + 0.35 * off;
}
