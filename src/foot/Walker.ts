import { Vector3 } from 'three';
import type { Ground, GroundSample } from '../terrain/Ground';

/** What a rider on foot needs from the mountain. */
export interface WalkWorld {
  ground: Ground;
  /** Something solid (tree, rock) within `radius` of (x, z) at height `at`. */
  obstacleAt(x: number, z: number, radius: number, at?: number): unknown;
}

/** Boots in snow, m/s on the level, and the share of it going backwards. */
const SPEED = 3.4, BACK = 0.6;
/** Sprinting, times the walk. */
const RUN = 1.7;
/** Half a body, metres: how close a tree or a rock lets you. */
const BODY = 0.35;
/** A face steeper than this (rise over run) is not walked up. */
const WALL = 1.3;

/**
 * The rider off the board: walking over the snow, round trees and rocks, slower up a slope and
 * quicker down it. Pure state; nothing is allocated after construction.
 */
export class Walker {
  active = false;
  x = 0; y = 0; z = 0;
  /** Facing, as a yaw (Stance.yawOf) and as a level unit vector. */
  yaw = 0;
  fx = 0; fz = -1;
  /** Speed over the snow now, m/s. */
  speed = 0;
  /** How far through the current pair of steps, radians. */
  stride = 0;
  /** A boot came down this step: -1 left, 1 right, 0 none. */
  footfall = 0;
  /** Sprinting (stick pushed right out, or Shift): a heavier, faster stride. */
  running = false;
  /** How fast they fall, m/s. */
  private fall = 0;
  private readonly gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer', heightOnly: true };

  /** Off the board at (x, z), facing `yaw`; `y` = how high the rider stood (on a roof, in a tunnel). */
  begin(x: number, z: number, yaw: number, world: WalkWorld, y?: number): void {
    this.active = true;
    this.x = x; this.z = z;
    this.fall = 0;
    this.gs.probeY = y === undefined ? undefined : y + 1;
    this.y = world.ground.sample(x, z, this.gs).height;
    this.speed = this.stride = 0;
    this.face(yaw);
  }

  face(yaw: number): void {
    this.yaw = yaw;
    this.fx = -Math.sin(yaw);
    this.fz = -Math.cos(yaw);
  }

  /** One step of time: `fwd` and `strafe` are -1..1 (strafe + = to the right), `yaw` where the walker faces. */
  step(dt: number, fwd: number, strafe: number, yaw: number, world: WalkWorld, run = false): void {
    this.face(yaw);
    this.footfall = 0;
    this.running = run && fwd > 0.5;
    const m = Math.hypot(fwd, strafe);
    this.gs.probeY = this.y + 1;
    if (dt > 0) this.stand(dt, world);
    if (m < 0.05 || dt <= 0) { this.speed += (0 - this.speed) * Math.min(1, dt * 10); return; }
    const k = m > 1 ? 1 / m : 1;
    let dx = (this.fx * fwd - this.fz * strafe) * k, dz = (this.fz * fwd + this.fx * strafe) * k;
    const push = Math.hypot(dx, dz);
    dx /= push; dz /= push;
    let pace = SPEED * push * (fwd < 0 ? BACK + (1 - BACK) * Math.min(1, Math.abs(strafe)) : 1);
    // The slope just ahead: slower up it, a little quicker down, and no walking up a wall.
    const rise = (world.ground.sample(this.x + dx * 0.5, this.z + dz * 0.5, this.gs).height - this.y) / 0.5;
    if (rise > WALL) { this.speed += (0 - this.speed) * Math.min(1, dt * 10); return; }
    if (this.running) pace *= RUN;
    pace *= rise > 0 ? Math.max(0.3, 1 - rise * 1.1) : Math.min(1.25, 1 - rise * 0.4);
    const nx = this.x + dx * pace * dt, nz = this.z + dz * pace * dt;
    // Round what stands in the way: along whichever side is free.
    let tx = this.x, tz = this.z;
    if (!world.obstacleAt(nx, nz, BODY, this.y + 0.9)) { tx = nx; tz = nz; }
    else if (!world.obstacleAt(nx, this.z, BODY, this.y + 0.9)) tx = nx;
    else if (!world.obstacleAt(this.x, nz, BODY, this.y + 0.9)) tz = nz;
    const went = Math.hypot(tx - this.x, tz - this.z);
    this.x = tx; this.z = tz;
    this.speed += (went / dt - this.speed) * Math.min(1, dt * 10);
    // A boot comes down as its leg is furthest forward (RiderModel walk: the nose-side foot at pi/2).
    const half = Math.floor((this.stride - Math.PI / 2) / Math.PI);
    this.stride += went * (this.running ? 3.4 : 6); // (a foot on the snow goes back as fast as the body goes on: no skating)
    if (Math.floor((this.stride - Math.PI / 2) / Math.PI) !== half) this.footfall = half % 2 === 0 ? -1 : 1;
  }

  /** Down to what is underfoot: at once down a slope, falling where it breaks off (a deck's edge, a roof). */
  private stand(dt: number, world: WalkWorld): void {
    const h = world.ground.sample(this.x, this.z, this.gs).height;
    if (this.y - h < 0.4) { this.y = h; this.fall = 0; return; }
    this.fall += 9.81 * dt;
    this.y = Math.max(h, this.y - this.fall * dt);
  }

  /** The knees giving with every step, 0..1 (for the drawn body). */
  get bob(): number {
    return Math.min(1, this.speed / 2) * 0.16 * Math.abs(Math.sin(this.stride));
  }
}
