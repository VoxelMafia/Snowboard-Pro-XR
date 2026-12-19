import * as THREE from 'three';
import type { Ground, GroundSample } from '../terrain/Ground';

/**
 * Coloured smoke flares burning on spots beside the line, the way film crews mark a ridge
 * (see knowledge-dream-world.md): pink, orange, violet, teal smoke rising and leaning with the wind.
 * One point batch for all smoke, a fixed pool, nothing allocated per frame.
 */

type Slope = { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array };

const SPOTS = 4;
const COLORS = [0xff2d8a, 0xff7a1a, 0x9a5bff, 0x18d8c8, 0xffd21a, 0xff3b3b];

const VERT = /* glsl */ `
attribute vec3 tint;
attribute vec2 sa; // size m, alpha
uniform float scale;
varying vec3 vTint;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = sa.x * scale / max(0.5, -mv.z);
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
  float a = vA * (1.0 - r) * (1.0 - r);
  gl_FragColor = vec4(vTint, a);
}`;

export class Flares {
  readonly group = new THREE.Group();
  private readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly tint: Float32Array;
  private readonly sa: Float32Array;
  private readonly vel: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly spotX = new Float64Array(SPOTS);
  private readonly spotY = new Float64Array(SPOTS);
  private readonly spotZ = new Float64Array(SPOTS);
  private readonly spotS = new Float64Array(SPOTS).fill(-1e9);
  private readonly spotC = new Uint8Array(SPOTS);
  private readonly emitIn = new Float32Array(SPOTS);
  private next = 0;
  private readonly color = new THREE.Color();
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' as GroundSample['surface'], heightOnly: true };
  private readonly xz = new Float64Array(2);
  private readonly mat: THREE.ShaderMaterial;
  private seed = 11;

  constructor(
    private readonly ground: Ground,
    private readonly slope: Slope,
    private readonly corridor: (s: number) => number,
    private readonly cap: number,
    private readonly demo = false,
  ) {
    this.pos = new Float32Array(cap * 3).fill(-1e5);
    this.tint = new Float32Array(cap * 3);
    this.sa = new Float32Array(cap * 2);
    this.vel = new Float32Array(cap * 3);
    this.age = new Float32Array(cap).fill(1e9);
    this.life = new Float32Array(cap).fill(1);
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

  /** Point size per metre at one metre away: the drawing buffer's height over the view's tan(fov/2)*2. */
  setView(heightPx: number, fovDeg: number): void {
    this.mat.uniforms.scale!.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  private place(k: number, riderS: number, riderL: number): void {
    const s = riderS + (this.demo ? 50 + k * 30 : 200 + this.rnd() * 600);
    const side = this.rnd() < 0.5 ? -1 : 1;
    const l = this.demo ? riderL + side * (12 + k * 6) : this.corridor(s) + side * (30 + this.rnd() * 60);
    this.slope.toWorldXZ(s, l, this.xz);
    this.spotS[k] = s;
    this.spotX[k] = this.xz[0]!; this.spotZ[k] = this.xz[1]!;
    this.spotY[k] = this.ground.sample(this.xz[0]!, this.xz[1]!, this.gs).height + 0.4;
    this.spotC[k] = Math.floor(this.rnd() * COLORS.length);
  }

  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3): void {
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    // The wind: one steady drift across the mountain, the same everywhere.
    const wx = 2.2, wz = 0.8;
    for (let k = 0; k < SPOTS; k++) {
      if (this.spotS[k]! < riderS - 120 || this.spotS[k]! > riderS + 1200) this.place(k, riderS, riderL);
      if ((this.emitIn[k]! -= dt) > 0) continue;
      this.emitIn[k] = 0.07;
      const i = this.next;
      this.next = (this.next + 1) % this.cap;
      this.pos[i * 3] = this.spotX[k]!; this.pos[i * 3 + 1] = this.spotY[k]!; this.pos[i * 3 + 2] = this.spotZ[k]!;
      this.vel[i * 3] = (this.rnd() - 0.5) * 0.8; this.vel[i * 3 + 1] = 2 + this.rnd() * 1.2; this.vel[i * 3 + 2] = (this.rnd() - 0.5) * 0.8;
      this.age[i] = 0; this.life[i] = 3.5 + this.rnd() * 2;
      this.color.setHex(COLORS[this.spotC[k]!]!);
      this.tint[i * 3] = this.color.r; this.tint[i * 3 + 1] = this.color.g; this.tint[i * 3 + 2] = this.color.b;
    }
    for (let i = 0; i < this.cap; i++) {
      const a = (this.age[i]! += dt);
      const t = a / this.life[i]!;
      if (t >= 1) { this.sa[i * 2 + 1] = 0; continue; }
      const p = i * 3;
      // Rises, slows, and the wind takes it more the higher it gets.
      this.vel[p + 1]! *= 1 - 0.5 * dt;
      this.pos[p] = this.pos[p]! + (this.vel[p]! + wx * t) * dt;
      this.pos[p + 1] = this.pos[p + 1]! + this.vel[p + 1]! * dt;
      this.pos[p + 2] = this.pos[p + 2]! + (this.vel[p + 2]! + wz * t) * dt;
      this.sa[i * 2] = 0.8 + 5 * t;
      this.sa[i * 2 + 1] = 0.75 * Math.min(1, a * 4) * (1 - t);
    }
    const g = this.points.geometry;
    g.attributes.position!.needsUpdate = true;
    g.attributes.tint!.needsUpdate = true;
    g.attributes.sa!.needsUpdate = true;
  }
}
