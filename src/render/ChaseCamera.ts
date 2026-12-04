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
  /** Heading smoothing rate, 1/s (lower = lazier swing through turns). */
  headingRate: number;
  /** Position smoothing rate, 1/s. */
  followRate: number;
}

export const DEFAULT_CHASE: ChaseCameraConfig = {
  distance: 3.8, height: 1.6, lookAhead: 8, clearance: 0.9, headingRate: 2.2, followRate: 7,
};

/** Render-space ground height at (x, z). */
export type HeightFn = (x: number, z: number) => number;

const OCCLUSION_SAMPLES = 6;

/**
 * Third-person chase camera. Follows the horizontal direction of travel (velocity), never the board
 * nose, so spins and grabs in the air don't spin the view; heading and position are exponentially
 * smoothed; the horizon is always level. The camera is held above the snow and lifted when terrain
 * (a rise, a cornice, a kicker lip) would block the sight line to the rider.
 */
export class ChaseCamera {
  readonly cfg: ChaseCameraConfig;
  private readonly heading = new THREE.Vector3(0, 0, -1);
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly want = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private lift = 0;
  private primed = false;

  constructor(cfg: Partial<ChaseCameraConfig> = {}) {
    this.cfg = { ...DEFAULT_CHASE, ...cfg };
  }

  /** Snap on next update (run start, teleport, floating-origin shift). */
  reset(): void { this.primed = false; }

  /** Shift the smoothed state with the floating origin. */
  shift(dx: number, dy: number, dz: number): void {
    this.pos.x -= dx; this.pos.y -= dy; this.pos.z -= dz;
    this.look.x -= dx; this.look.y -= dy; this.look.z -= dz;
  }

  /**
   * rider: render-space board position; travel: unit velocity direction; speed m/s.
   * Writes the camera pose.
   */
  update(dt: number, camera: THREE.Camera, rider: THREE.Vector3, travel: THREE.Vector3, speed: number, ground: HeightFn): void {
    const c = this.cfg;
    // Horizontal travel heading; keep the old one when nearly stopped or falling straight down.
    this.tmp.set(travel.x, 0, travel.z);
    const hl = this.tmp.length();
    if (hl > 0.2 && speed > 0.5) {
      this.tmp.multiplyScalar(1 / hl);
      if (!this.primed) this.heading.copy(this.tmp);
      else this.heading.lerp(this.tmp, 1 - Math.exp(-c.headingRate * dt)).normalize();
    }

    // Pull back a little more at speed so the upcoming line stays in frame.
    const dist = c.distance + Math.min(1.8, speed * 0.06);
    this.want.copy(rider).addScaledVector(this.heading, -dist);
    this.want.y = rider.y + c.height;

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
    // Lift rises fast and settles slowly so it doesn't bob over bumps.
    this.lift += (need - this.lift) * (1 - Math.exp(-(need > this.lift ? 12 : 1.5) * dt));
    this.want.y += Math.max(this.lift, need);

    if (!this.primed) {
      this.pos.copy(this.want);
      this.look.copy(rider);
      this.primed = true;
    } else {
      this.pos.lerp(this.want, 1 - Math.exp(-c.followRate * dt));
      // Hard floor: never inside the snow even while catching up.
      this.pos.y = Math.max(this.pos.y, ground(this.pos.x, this.pos.z) + c.clearance * 0.6);
    }

    // Aim ahead along the line of travel, slightly below the horizon, centred near the rider.
    this.tmp.copy(rider).addScaledVector(this.heading, c.lookAhead);
    this.tmp.y = rider.y + 0.6 + (travel.y * c.lookAhead) * 0.5;
    this.look.lerp(this.tmp, 1 - Math.exp(-c.followRate * 1.5 * dt));
    camera.position.copy(this.pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.look);
  }
}
