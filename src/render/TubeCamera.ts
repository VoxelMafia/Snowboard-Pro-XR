import * as THREE from 'three';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { Tunnel, Tunnels } from '../terrain/Tunnels';

/** The rider is this many metres out of a tube before the camera has left it too (it follows closer). */
const OUT = 14;
/** Snow this far over a tube's floor is its roof, not its open mouth, m. */
const ROOF = 7;
/** The rider stays inside this fraction of the picture's half width. */
const SIDE = 0.55;
/** In a hall the camera's rise or fall changes by no more than this in a second, m/s: a step of it, 8 cm a frame. */
const JERK = 5;
/** The camera keeps so far off a hall's ice (a gallery under the vault has less room), m: closer, the picture's near edge cut a bulging wall open. */
const AIR_HALL = 0.8, AIR_GALLERY = 0.6;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * The chase camera in and at a tunnel. The chase knows only the outer surface, so here it gets the
 * tube's own floor to stand on, is held in the tube's air (never in a wall, the vault or the floor),
 * and keeps the rider in the picture when the walls moved it.
 */
export class TubeCamera {
  private tube: Tunnel | null = null;
  private inside = false;
  private y = 0;
  private hint = 0;
  private slid = 0;
  private near = 0;
  private held = 0;
  private eyeY = NaN;
  private eyeV = NaN;
  private readonly list: Tunnel[] = [];
  private readonly loc = new Float64Array(2);
  private readonly p = new THREE.Vector3();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly height = (s: number, l: number): number => this.terrain.heightLocal(s, l);

  constructor(
    private readonly tunnels: Tunnels,
    private readonly spline: SlopeSpline,
    private readonly terrain: { heightLocal(s: number, l: number): number },
    /** World position of render space's zero. */
    private readonly origin: THREE.Vector3,
  ) {}

  /** Each frame before the chase: where the rider is (y in render space), and whether in a tube. */
  at(s: number, l: number, y: number, inside: boolean): void {
    this.hint = s; this.y = y; this.inside = inside;
    if (inside) {
      const t = this.tunnels.nearest(s, l, this.tunnels.around(s, l, this.list, 4));
      this.tube = t && (t.bore || t.hump > 0 || t.cave) ? t : null;
    } else if (this.tube && (s < this.tube.sa || s > this.tube.sb + OUT || this.onTop(this.tube, s, l, y))) this.tube = null;
  }

  /** Did a rider who was at the mouth climb out and up on the tube's roof? (The camera kept to the floor below them then, sunk in the snow, and hopped metres up at the far end.) */
  private onTop(t: Tunnel, s: number, l: number, y: number): boolean {
    if (s > t.sb) return false;
    const h = this.height(s, l);
    return y + this.origin.y > h - 0.5 && h - this.tunnels.floorAt(t, s, this.height, l) > ROOF;
  }

  /** The ground for the chase at render-space (x, z): a winding tube's floor where one is ridden, else `plain` (in any other tube never over the rider: down in it, not up on its roof). */
  ground(x: number, z: number, plain: number): number {
    const t = this.tube;
    if (!t) return this.inside ? Math.min(plain, this.y + 0.3) : plain;
    this.spline.project(x + this.origin.x, z + this.origin.z, this.hint, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!;
    if (s < t.sa || s > t.sb) return plain;
    return this.tunnels.floorAt(t, s, this.height, l) - this.origin.y;
  }

  /** Each frame after the chase: put `camera` into the tube's air, the rider (board at `rider`) in its picture. */
  keep(camera: THREE.PerspectiveCamera, rider: THREE.Vector3, dt: number): void {
    this.settle(camera.position, dt);
    const was = this.a.copy(camera.position), ease = Math.exp(-2.5 * dt);
    // (a winding tube first: across to the route's line where the camera stands, round the bend behind the rider...)
    this.slid = this.air(was, this.slid * ease, this.across(was));
    camera.position.lerp(this.b, this.slid);
    // (...then in toward the rider's chest. Both let go slowly, so the view never hops back and forth.)
    this.near = this.air(this.a.copy(camera.position), this.near * ease, this.b.set(rider.x, rider.y + 1.1, rider.z));
    camera.position.lerp(this.b, this.near);
    this.aim(camera, rider);
  }

  /**
   * In a hall the floor breaks off, at a window's sill and a gallery's end: the chase looks over such an edge at a few
   * points between it and the rider, and jerked up and down as the edge passed them. Such a jerk is taken up here and let go of softly.
   */
  private settle(p: THREE.Vector3, dt: number): void {
    if (!this.tube?.cave) { this.eyeY = NaN; return; }
    const y = p.y + this.origin.y, step = y + this.held - this.eyeY, most = JERK * dt;
    if (Number.isNaN(this.eyeY) || Math.abs(step) > 3) { this.held = 0; this.eyeV = NaN; this.eyeY = y; return; }
    const next = Number.isNaN(this.eyeV) ? step : Math.max(this.eyeV - most, Math.min(this.eyeV + most, step));
    this.held = (this.held + next - step) * Math.exp(-6 * dt);
    this.eyeV = next; p.y += this.held; this.eyeY = p.y + this.origin.y;
  }

  /** The least way from p toward `to` (0..1, from `least` on) that stands in the air. */
  private air(p: THREE.Vector3, least: number, to: THREE.Vector3): number {
    if (least < 1e-3) least = 0;
    if (!this.snow(this.p.lerpVectors(p, to, least))) return least;
    let lo = least, hi = 1;
    for (let k = least + 0.1; k < 1; k += 0.1) if (!this.snow(this.p.lerpVectors(p, to, k))) { hi = k; break; } else lo = k;
    for (let i = 0; i < 4; i++) { const m = (lo + hi) / 2; if (this.snow(this.p.lerpVectors(p, to, m))) lo = m; else hi = m; }
    return hi;
  }

  /** The point on the ridden route's line beside p, at p's height (p itself where nothing winds). */
  private across(p: THREE.Vector3): THREE.Vector3 {
    this.b.copy(p);
    if (!this.snow(p) && this.slid < 1e-3) return this.b;
    this.spline.project(p.x + this.origin.x, p.z + this.origin.z, this.hint, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!, t = this.tube ?? this.tunnels.nearest(s, l, this.tunnels.around(s, l, this.list, 4));
    if (!t || !(t.bore || t.hump > 0 || t.cave) || s < t.sa || s > t.sb) return this.b;
    const dl = this.tunnels.at(t, this.tunnels.routeNear(t, s, l), s).c - l, hd = this.spline.heading(s, l);
    this.b.x += Math.cos(hd) * dl; this.b.z += Math.sin(hd) * dl;
    return this.b;
  }

  /** Is render-space p in the snow of a tube's walls or vault (with a margin)? */
  private snow(p: THREE.Vector3): boolean {
    this.spline.project(p.x + this.origin.x, p.z + this.origin.z, this.hint, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!, h = this.terrain.heightLocal(s, l), list = this.tunnels.around(s, l, this.list, 4), c = this.tube?.cave;
    return list.length > 0 && this.tunnels.solid(s, l, p.y + this.origin.y - h, h, list) > -(c ? (c.gallery ? AIR_GALLERY : AIR_HALL) : 0.4);
  }

  /** Turn the camera just as far to the side as the rider needs to stay in the picture. */
  private aim(camera: THREE.PerspectiveCamera, rider: THREE.Vector3): void {
    const f = this.a.set(0, 0, -1).applyQuaternion(camera.quaternion), vx = rider.x - camera.position.x, vz = rider.z - camera.position.z;
    // (+ = the rider stands to the left)
    const off = Math.atan2(vx * f.z - vz * f.x, vx * f.x + vz * f.z);
    const lim = Math.atan(SIDE * camera.aspect * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const turn = Math.abs(off) > lim ? off - Math.sign(off) * lim : 0;
    if (turn) camera.quaternion.premultiply(this.q.setFromAxisAngle(UP, turn));
  }
}
