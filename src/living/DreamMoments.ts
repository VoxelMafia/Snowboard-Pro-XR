import * as THREE from 'three';

/**
 * Small moments that make a run feel like a dream: a long hang in the air lets loose a slow ring of
 * coloured glitter that drifts away behind the rider, and after dark a shooting star now and then
 * streaks low over the range. One point batch for both, a fixed pool, nothing allocated per frame.
 */

const VERT = /* glsl */ `
attribute vec3 tint;
attribute vec2 sa;
uniform float scale;
varying vec3 vTint;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.5, sa.x * scale / max(0.5, -mv.z));
  vTint = tint;
  vA = sa.y;
}`;
const FRAG = /* glsl */ `
varying vec3 vTint;
varying float vA;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d) * 4.0;
  if (r > 1.0) discard;
  gl_FragColor = vec4(vTint, vA * (1.0 - r * r));
}`;

const HUES = [0xff4fa8, 0xffc23a, 0x6ad8ff, 0xb07bff, 0x7dffb0];

export class DreamMoments {
  readonly group = new THREE.Group();
  private readonly points: THREE.Points;
  private readonly mat: THREE.ShaderMaterial;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly tint: Float32Array;
  private readonly sa: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly size: Float32Array;
  private next = 0;
  private air = 0;
  private burst = false;
  private starIn = 6;
  private pending = false;
  private readonly c = new THREE.Color();
  private seed = 5;

  constructor(private readonly cap: number) {
    this.pos = new Float32Array(cap * 3).fill(-1e5);
    this.vel = new Float32Array(cap * 3);
    this.tint = new Float32Array(cap * 3);
    this.sa = new Float32Array(cap * 2);
    this.age = new Float32Array(cap).fill(1e9);
    this.life = new Float32Array(cap).fill(1);
    this.size = new Float32Array(cap);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 3));
    g.setAttribute('sa', new THREE.BufferAttribute(this.sa, 2));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      uniforms: { scale: { value: 600 } },
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.group.add(this.points);
  }

  /** A ring of glitter at the rider on the next frame, whatever they are doing (a big moment elsewhere, screenshots). */
  celebrate(): void {
    this.pending = true;
  }

  setView(heightPx: number, fovDeg: number): void {
    this.mat.uniforms.scale!.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, hex: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.age[i] = 0; this.life[i] = life; this.size[i] = size;
    this.c.setHex(hex);
    this.tint[i * 3] = this.c.r; this.tint[i * 3 + 1] = this.c.g; this.tint[i * 3 + 2] = this.c.b;
  }

  /**
   * Once per frame. Positions in render space (the caller's origin already taken off).
   * `flying`: in the air on a run; `night` 0..1; (cx, cy, cz) the camera.
   */
  frame(dt: number, x: number, y: number, z: number, vx: number, vz: number, flying: boolean, night: number, cx: number, cy: number, cz: number): void {
    this.air = flying ? this.air + dt : 0;
    if (!flying) this.burst = false;
    // A long hang: one slow ring of glitter, left hanging in the air behind.
    if ((this.air > 0.9 && !this.burst) || this.pending) {
      this.burst = true;
      this.pending = false;
      for (let k = 0; k < 48; k++) {
        const a = (k / 48) * Math.PI * 2, r = 2 + this.rnd() * 1.5;
        this.spawn(x, y + 0.6, z, vx * 0.92 + Math.cos(a) * r, (this.rnd() - 0.3) * 1.5, vz * 0.92 + Math.sin(a) * r, 0.35 + this.rnd() * 0.25, 2.5 + this.rnd() * 1.5, HUES[k % HUES.length]!);
      }
    }
    // After dark, now and then: a shooting star low over the range ahead of the camera.
    if (night > 0.6 && (this.starIn -= dt) <= 0) {
      this.starIn = 9 + this.rnd() * 14;
      const a = this.rnd() * Math.PI * 2, d = 1500;
      const sx = cx + Math.cos(a) * d, sz = cz + Math.sin(a) * d, sy = cy + 500 + this.rnd() * 300;
      const vxs = -Math.sin(a) * 700, vzs = Math.cos(a) * 700;
      for (let k = 0; k < 14; k++) this.spawn(sx - vxs * k * 0.004, sy + k * 1.4, sz - vzs * k * 0.004, vxs, -90, vzs, 14 - k * 0.8, 0.7, 0xeaf4ff);
    }
    for (let i = 0; i < this.cap; i++) {
      const t = (this.age[i]! += dt) / this.life[i]!;
      if (t >= 1) { this.sa[i * 2 + 1] = 0; continue; }
      const p = i * 3;
      const drag = 1 - 0.35 * dt;
      this.vel[p] = this.vel[p]! * drag; this.vel[p + 2] = this.vel[p + 2]! * drag;
      this.pos[p] = this.pos[p]! + this.vel[p]! * dt;
      this.pos[p + 1] = this.pos[p + 1]! + this.vel[p + 1]! * dt;
      this.pos[p + 2] = this.pos[p + 2]! + this.vel[p + 2]! * dt;
      this.sa[i * 2] = this.size[i]!;
      // Twinkle as it fades.
      this.sa[i * 2 + 1] = Math.min(1, (1 - t) * 1.6) * (0.8 + 0.2 * Math.sin(this.age[i]! * 18 + i));
    }
    const g = this.points.geometry;
    g.attributes.position!.needsUpdate = true;
    g.attributes.tint!.needsUpdate = true;
    g.attributes.sa!.needsUpdate = true;
  }
}
