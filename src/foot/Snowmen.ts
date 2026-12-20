import * as THREE from 'three';
import type { BallTargets } from './Snowballs';

/** Snowmen standing around you while you walk: something to throw at with nobody else on the mountain. */
export const SNOWMEN = 3;
/** `who` of snowman `i` in BallTargets: SNOWMAN - i. */
export const SNOWMAN = -10;
/** Seconds a knocked snowman lies there before a new one stands somewhere else. */
const BACK_IN = 3.5;
/** Seconds a single hit is remembered: two within it topple a snowman. */
const STING = 6;
/** The three balls of a snowman: radius and the height of its centre, metres. */
const PARTS = [[0.42, 0.38], [0.31, 1.0], [0.22, 1.5]] as const;

/**
 * Three practice snowmen, a fixed set drawn as one instanced mesh. A headshot sends the head
 * flying, two hits on the body tip it over; a while later another stands up elsewhere. World space
 * in, render space out; nothing is allocated per frame.
 */
export class Snowmen {
  readonly mesh: THREE.InstancedMesh;
  readonly noses: THREE.InstancedMesh;
  private readonly x = new Float64Array(SNOWMEN); private readonly y = new Float64Array(SNOWMEN); private readonly z = new Float64Array(SNOWMEN);
  private readonly hits = new Uint8Array(SNOWMEN);
  private readonly hitAt = new Float32Array(SNOWMEN);
  /** Seconds since it was knocked; < 0 = standing. */
  private readonly down = new Float32Array(SNOWMEN).fill(-1);
  /** How it falls: the level direction and how far over it is, 0..1. */
  private readonly fx = new Float32Array(SNOWMEN); private readonly fz = new Float32Array(SNOWMEN);
  private readonly tip = new Float32Array(SNOWMEN);
  /** The head in flight after a headshot (offset from the feet, and its velocity), and a wobble after a hit. */
  private readonly flying = new Uint8Array(SNOWMEN);
  private readonly hx = new Float32Array(SNOWMEN); private readonly hy = new Float32Array(SNOWMEN); private readonly hz = new Float32Array(SNOWMEN);
  private readonly hvx = new Float32Array(SNOWMEN); private readonly hvy = new Float32Array(SNOWMEN); private readonly hvz = new Float32Array(SNOWMEN);
  private readonly wobble = new Float32Array(SNOWMEN);
  private readonly facing = new Float32Array(SNOWMEN);
  private on = false;
  private clock = 0;
  private seed = 1;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(private readonly heightAt: (x: number, z: number) => number, private readonly blocked: (x: number, z: number) => boolean) {
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshStandardMaterial({ color: 0xf6f9ff, roughness: 0.9 }), SNOWMEN * 3);
    this.noses = new THREE.InstancedMesh(new THREE.ConeGeometry(0.05, 0.24, 8).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.6 }), SNOWMEN);
    for (const mesh of [this.mesh, this.noses]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.count = 0;
      mesh.visible = false; // (an empty instanced mesh is still drawn: three.js has no instances to cull it by)
    }
  }

  /** Stand them up around (x, z), ahead of the look (fx, fz). */
  begin(x: number, z: number, fx: number, fz: number): void {
    this.on = true;
    for (let i = 0; i < SNOWMEN; i++) this.place(i, x, z, fx, fz, 11 + i * 6, (i - 1) * 0.55);
  }

  end(): void {
    this.on = false;
    this.mesh.count = this.noses.count = 0;
    this.mesh.visible = this.noses.visible = false;
  }

  /** Who can be hit: every snowman still standing. */
  fill(t: BallTargets): void {
    if (!this.on) return;
    for (let i = 0; i < SNOWMEN; i++) if (this.down[i]! < 0) t.add(SNOWMAN - i, this.x[i]!, this.y[i]!, this.z[i]!, 0, 0, 0);
  }

  /** Snowman `i` hit by a ball flying (vx, vz). Returns 'head', 'down' (second hit) or 'hit'. */
  struck(i: number, vx: number, vz: number, head: boolean): 'head' | 'down' | 'hit' {
    const m = Math.hypot(vx, vz) || 1;
    this.fx[i] = vx / m; this.fz[i] = vz / m;
    if (this.clock - this.hitAt[i]! > STING) this.hits[i] = 0;
    this.hitAt[i] = this.clock;
    if (head) {
      // The head goes, carried on by the ball, spinning off with a hop.
      this.flying[i] = 1;
      this.hx[i] = 0; this.hy[i] = PARTS[2][1]; this.hz[i] = 0;
      this.hvx[i] = this.fx[i]! * 5; this.hvy[i] = 4.5; this.hvz[i] = this.fz[i]! * 5;
      this.down[i] = 0;
      return 'head';
    }
    this.wobble[i] = 1;
    if (++this.hits[i]! >= 2) { this.down[i] = 0; return 'down'; }
    return 'hit';
  }

  /** Once a frame: falls, flying heads, new snowmen; drawn in render space. `wx, wz` = the walker, (fx, fz) their look. */
  frame(dt: number, origin: THREE.Vector3, wx: number, wz: number, fx: number, fz: number): void {
    if (!this.on) return;
    this.clock += dt;
    let n = 0;
    for (let i = 0; i < SNOWMEN; i++) {
      const gone = this.down[i]!;
      if (gone >= 0) {
        this.down[i] = gone + dt;
        if (!this.flying[i]) this.tip[i] = Math.min(1, this.tip[i]! + dt * (1.5 + 4 * this.tip[i]!)); // slow, then all at once
        if (this.down[i]! > BACK_IN) this.place(i, wx, wz, fx, fz, 10 + this.rand() * 16, (this.rand() - 0.5) * 2.2);
      }
      // Too far behind the walker: it comes round again in front.
      const dx = this.x[i]! - wx, dz = this.z[i]! - wz;
      if (dx * dx + dz * dz > 70 * 70) this.place(i, wx, wz, fx, fz, 12 + this.rand() * 12, (this.rand() - 0.5) * 1.6);
      this.wobble[i] = Math.max(0, this.wobble[i]! - dt * 2.5);
      if (this.flying[i]) {
        this.hvy[i] = this.hvy[i]! - 9.81 * dt;
        this.hx[i] = this.hx[i]! + this.hvx[i]! * dt; this.hy[i] = this.hy[i]! + this.hvy[i]! * dt; this.hz[i] = this.hz[i]! + this.hvz[i]! * dt;
        const ground = this.heightAt(this.x[i]! + this.hx[i]!, this.z[i]! + this.hz[i]!) - this.y[i]! + PARTS[2][0];
        if (this.hy[i]! < ground) { this.hy[i] = ground; this.hvx[i] = this.hvx[i]! * 0.6; this.hvz[i] = this.hvz[i]! * 0.6; this.hvy[i] = Math.abs(this.hvy[i]!) * 0.3; }
      }
      // Tipping over the snow at its feet, and a wobble about the same axis.
      const lean = this.tip[i]! * Math.PI * 0.5 + Math.sin(this.clock * 22) * 0.12 * this.wobble[i]!;
      this.axis.set(this.fz[i]!, 0, -this.fx[i]!);
      this.q.setFromAxisAngle(this.axis, lean);
      for (let k = 0; k < 3; k++) {
        const r = PARTS[k]![0], h = PARTS[k]![1];
        if (k === 2 && this.flying[i]) this.p.set(this.hx[i]!, this.hy[i]!, this.hz[i]!);
        else this.p.set(0, h, 0).applyQuaternion(this.q);
        this.p.x += this.x[i]! - origin.x; this.p.y += this.y[i]! - origin.y; this.p.z += this.z[i]! - origin.z;
        this.m.compose(this.p, this.q, this.s.set(r, r * 0.95, r));
        this.mesh.setMatrixAt(n++, this.m);
        if (k === 2) {
          // The carrot on the head, facing the walker as it stood.
          const yaw = this.facing[i]!;
          this.p.x += Math.sin(yaw) * r; this.p.z += Math.cos(yaw) * r;
          this.m.makeRotationY(yaw).setPosition(this.p);
          this.noses.setMatrixAt(i, this.m);
        }
      }
    }
    this.mesh.count = n;
    this.noses.count = SNOWMEN;
    this.mesh.visible = n > 0;
    this.noses.visible = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.noses.instanceMatrix.needsUpdate = true;
  }

  /** A new snowman `dist` metres from (x, z), `turn` radians off the look (fx, fz); clear of rocks and trees. */
  private place(i: number, x: number, z: number, fx: number, fz: number, dist: number, turn: number): void {
    for (let tries = 0; tries < 6; tries++) {
      const c = Math.cos(turn), s = Math.sin(turn);
      const dx = fx * c - fz * s, dz = fz * c + fx * s;
      const px = x + dx * dist, pz = z + dz * dist;
      if (this.blocked(px, pz) && tries < 5) { turn += 0.4; continue; }
      this.x[i] = px; this.z[i] = pz; this.y[i] = this.heightAt(px, pz) - 0.08;
      this.facing[i] = Math.atan2(-dx, -dz);
      break;
    }
    this.down[i] = -1; this.tip[i] = 0; this.hits[i] = 0; this.flying[i] = 0; this.wobble[i] = 0;
  }

  private rand(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }
}
