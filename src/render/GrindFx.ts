import * as THREE from 'three';
import type { RailSurface } from '../physics/Rails';

/**
 * What a board throws off a rail while it slides: off steel, a stream of short-lived sparks
 * spitting back and down off the contact (hot yellow cooling to orange); off wood, flakes of snow
 * and bark dust that drift and fall. Speed sets how much. One point cloud, preallocated, one
 * draw call; nothing allocated while riding.
 */
export class GrindFx {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly hot: Uint8Array;
  private next = 0;
  private owed = 0;
  private seed = 1;

  constructor(scene: THREE.Scene, private readonly count = 160) {
    this.pos = new Float32Array(count * 3);
    this.col = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.hot = new Uint8Array(count);
    for (let i = 0; i < count; i++) this.pos[i * 3 + 1] = -1e5;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.PointsMaterial({ size: 0.06, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: true });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /**
   * The board slides at `at` (render space) along `dir` at `speed` m/s on `surface`. `load` 0..1:
   * a boardslide or a press grinds harder than a light 50-50.
   */
  grind(at: THREE.Vector3, dir: THREE.Vector3, speed: number, surface: RailSurface, load: number, dt: number): void {
    const metal = surface === 'metal';
    // (sparks: up to 260 a second at speed; wood: a gentler trickle)
    this.owed += dt * Math.min(1, Math.abs(speed) / 14) * (metal ? 260 : 70) * (0.55 + 0.45 * load);
    const back = speed >= 0 ? -1 : 1;
    while (this.owed >= 1) {
      this.owed -= 1;
      const i = this.next;
      this.next = (this.next + 1) % this.count;
      const k = i * 3;
      this.pos[k] = at.x + (this.rnd() - 0.5) * 0.25;
      this.pos[k + 1] = at.y + 0.02;
      this.pos[k + 2] = at.z + (this.rnd() - 0.5) * 0.25;
      const fling = metal ? 2 + this.rnd() * 4 : 0.6 + this.rnd() * 1.2;
      const spread = metal ? 1.6 : 0.8;
      this.vel[k] = dir.x * back * fling + (this.rnd() - 0.5) * spread;
      this.vel[k + 1] = (metal ? 0.6 : 0.9) + this.rnd() * (metal ? 1.8 : 0.8);
      this.vel[k + 2] = dir.z * back * fling + (this.rnd() - 0.5) * spread;
      this.life[i] = metal ? 0.18 + this.rnd() * 0.22 : 0.5 + this.rnd() * 0.5;
      this.hot[i] = metal ? 1 : 0;
    }
  }

  shift(dx: number, dy: number, dz: number): void {
    const p = this.pos;
    for (let k = 0; k < p.length; k += 3) { p[k] = p[k]! - dx; p[k + 1] = p[k + 1]! - dy; p[k + 2] = p[k + 2]! - dz; }
  }

  update(dt: number): void {
    let any = false;
    for (let i = 0; i < this.count; i++) {
      const k = i * 3;
      if (this.life[i]! <= 0) { if (this.pos[k + 1]! > -1e4) { this.pos[k + 1] = -1e5; this.col[k] = this.col[k + 1] = this.col[k + 2] = 0; any = true; } continue; }
      any = true;
      this.life[i] = this.life[i]! - dt;
      const hot = this.hot[i] === 1;
      const v = this.vel, p = this.pos;
      const drag = Math.exp(-(hot ? 1.5 : 3) * dt);
      v[k] = v[k]! * drag; v[k + 1] = v[k + 1]! - (hot ? 9.8 : 2.5) * dt; v[k + 2] = v[k + 2]! * drag;
      p[k] = p[k]! + v[k]! * dt; p[k + 1] = p[k + 1]! + v[k + 1]! * dt; p[k + 2] = p[k + 2]! + v[k + 2]! * dt;
      const t = Math.max(0, this.life[i]!) / (hot ? 0.4 : 1);
      if (hot) { this.col[k] = 1.6 * t + 0.4; this.col[k + 1] = 1.1 * t * t + 0.12; this.col[k + 2] = 0.35 * t * t * t; } // yellow-white to dull orange
      else { const w = 0.55 * Math.min(1, t * 2); this.col[k] = w; this.col[k + 1] = w; this.col[k + 2] = w * 1.04; }
    }
    if (any) {
      (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.points.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  clear(): void {
    this.life.fill(0);
  }
}
