import * as THREE from 'three';
import { AIR_GLSL, airUniforms } from '../render/SnowAir';

/**
 * Loose snow in the air: soft billows (a sluff's cloud, the puff when a tree lets go) and dense
 * clumps (snow falling off branches, a broken cornice lip). One fixed pool of camera-facing quads
 * on one instanced draw, lit by whatever light the hour has; the air's lumps (SnowAir) tear them, so
 * neighbours are one cloud and no row of balls. Hidden (no draw call, no
 * upload) while nothing is in the air. World-space positions: add `mesh` under a group at -origin.
 * Nothing is allocated after construction.
 */
export class SnowPuffs {
  readonly mesh: THREE.Mesh;
  /** Light and shade the billows are lit with (the hour's sun or moon, and the sky): write them in place. */
  readonly light = new THREE.Color(1.08, 0.98, 0.86);
  readonly shade = new THREE.Color(0.56, 0.62, 0.74);
  /** How much of the sun the slope round the rider gets, 0..1: the snow in the air over a slope turned away from it lies in the shade too. */
  readonly sunny = { value: 1 };
  private readonly center: Float32Array;
  private readonly look: Float32Array; // size, alpha, kind per instance
  private readonly vel: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly size0: Float32Array;
  private readonly grow: Float32Array;
  private readonly fall: Float32Array;
  private readonly dense: Float32Array;
  private readonly aCenter: THREE.InstancedBufferAttribute;
  private readonly aLook: THREE.InstancedBufferAttribute;
  private readonly sun: { value: THREE.Vector3 };
  private next = 0;
  /** Billows and clumps in the air right now. */
  live = 0;

  constructor(readonly cap: number, sunDir: THREE.Vector3) {
    const plane = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute('position', plane.getAttribute('position'));
    g.setAttribute('uv', plane.getAttribute('uv'));
    this.center = new Float32Array(cap * 3);
    this.look = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.age = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.size0 = new Float32Array(cap);
    this.grow = new Float32Array(cap);
    this.fall = new Float32Array(cap);
    this.dense = new Float32Array(cap);
    this.aCenter = new THREE.InstancedBufferAttribute(this.center, 3).setUsage(THREE.DynamicDrawUsage);
    this.aLook = new THREE.InstancedBufferAttribute(this.look, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aCenter', this.aCenter);
    g.setAttribute('aLook', this.aLook);
    g.instanceCount = cap;
    this.sun = { value: sunDir };
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uSun: this.sun, uLight: { value: this.light }, uShade: { value: this.shade }, uSunny: this.sunny, ...airUniforms() },
      vertexShader: /* glsl */ `
        attribute vec3 aCenter, aLook;
        uniform vec3 uSun;
        varying vec2 vUv;
        varying float vA, vSeed, vDense;
        varying vec3 vSun, vUp, vAt, vSunW;
        void main() {
          vUv = uv;
          vDense = aLook.z;
          vSeed = fract(aCenter.x * 0.137 + aCenter.z * 0.071 + aLook.x * 0.31);
          vUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          vSun = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
          vec4 mv = modelViewMatrix * vec4(aCenter, 1.0);
          // Billows lie low and wide on the slope; clumps are round.
          // Thin right at the eye: never a white wall across the view (and no full-screen fill in the headset).
          vA = aLook.y * smoothstep(1.2, 5.0, -mv.z);
          mv.xy += position.xy * aLook.x * vec2(1.0, mix(0.72, 1.0, aLook.z));
          vSunW = uSun;
          vec2 off = position.xy * aLook.x * vec2(1.0, mix(0.72, 1.0, aLook.z));
          vAt = aCenter + vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * off.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * off.y;
          gl_Position = aLook.y > 0.0 ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uLight, uShade;
        uniform float uSunny;
        varying vec2 vUv;
        varying float vA, vSeed, vDense;
        varying vec3 vSun, vUp, vAt, vSunW;
        ${AIR_GLSL}
        void main() {
          vec2 q = (vUv - 0.5) * 2.0;
          float ang = atan(q.y, q.x);
          // A lumpy outline, different on every one.
          float lobes = 0.84 + 0.07 * sin(ang * 3.0 + vSeed * 20.0) + 0.05 * sin(ang * 7.0 + vSeed * 9.0) + 0.03 * sin(ang * 11.0 + vSeed * 31.0);
          float r = length(q) / lobes;
          if (r > 1.0) discard;
          vec4 lump = airLump(vAt);
          vec3 n = vec3(q / lobes, sqrt(max(0.0, 1.0 - r * r)));
          float lit = clamp(dot(n, vSun) * 0.55 + dot(n, vUp) * 0.3 + 0.4 + (1.0 - vDense) * 0.4 * dot(lump.xyz, vSunW), 0.0, 1.0);
          // Each billow shades its own underside, so the cloud has body against white snow.
          vec3 col = mix(uShade, uLight, lit * uSunny) * mix(0.8, 1.0, smoothstep(-0.9, 0.2, q.y));
          float open = 1.0 - r * r, soft = smoothstep(0.0, 0.85, open * (0.85 + 1.5 * lump.w) * open + 0.15 * lump.w * open);
          float m = mix(soft * (0.75 + 0.25 * smoothstep(0.7, -0.5, q.y)), smoothstep(1.0, 0.7, r), smoothstep(0.7, 1.0, vDense)) * vA; // (only a real clump has a hard outline)
          // (A billow is a veil one sees through: solid, a few of them hang behind the rider like cotton wool.)
          m *= mix(0.5, 1.0, smoothstep(0.3, 0.6, vDense));
          if (m < 0.012) discard;
          gl_FragColor = vec4(col, m);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  clear(): void {
    this.life.fill(0);
    this.look.fill(0);
    this.live = 0;
    this.aLook.needsUpdate = true;
    this.mesh.visible = false;
  }

  /**
   * A soft billow at world (x, y, z) moving at (vx, vy, vz) m/s: starts `size` m across, swells by `grow` m,
   * hangs for `life` s. `delay` s before it shows.
   */
  puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, grow: number, life: number, delay = 0): void {
    this.add(x, y, z, vx, vy, vz, size, grow, life, delay, 0.15, 0);
  }

  /** Churning snow in a running stream: small, thick, close to the ground, gone in half a second. */
  flow(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number): void {
    this.add(x, y, z, vx, vy, vz, size, size * 0.5, life, 0, 0.4, 0.6);
  }

  /** A dense clump of snow that falls: `size` m across. */
  clump(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, delay = 0): void {
    this.add(x, y, z, vx, vy, vz, size, 0, life, delay, 1, 1);
  }

  private add(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, grow: number, life: number, delay: number, fall: number, dense: number): void {
    const i = this.next, k = i * 3;
    this.next = (i + 1) % this.cap;
    this.center[k] = x; this.center[k + 1] = y; this.center[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.age[i] = -delay;
    this.life[i] = life;
    this.size0[i] = size;
    this.grow[i] = grow;
    this.fall[i] = fall;
    this.dense[i] = dense;
    this.look[k] = size; this.look[k + 1] = 0; this.look[k + 2] = dense;
    this.live++;
    this.mesh.visible = true;
  }

  update(dt: number): void {
    if (this.live === 0) { this.mesh.visible = false; return; }
    const { center, vel, look, age, life } = this;
    const drag = Math.exp(-1.5 * dt), g = 9.81 * dt;
    let live = 0;
    for (let i = 0; i < this.cap; i++) {
      const L = life[i]!;
      if (L <= 0) continue;
      const k = i * 3, a = (age[i] = age[i]! + dt);
      if (a < 0) { live++; continue; }
      const u = a / L;
      if (u >= 1) { life[i] = 0; look[k + 1] = 0; continue; }
      live++;
      const dense = this.dense[i]!, lump = this.fall[i]! >= 1;
      // Air stops a billow within a second; a clump keeps falling.
      const d = lump ? 1 : drag;
      vel[k] = vel[k]! * d;
      vel[k + 1] = vel[k + 1]! * d - g * this.fall[i]!;
      vel[k + 2] = vel[k + 2]! * d;
      center[k] = center[k]! + vel[k]! * dt;
      center[k + 1] = center[k + 1]! + vel[k + 1]! * dt;
      center[k + 2] = center[k + 2]! + vel[k + 2]! * dt;
      look[k] = this.size0[i]! + this.grow[i]! * (1 - (1 - u) * (1 - u));
      look[k + 1] = lump ? Math.min(1, (1 - u) * 6) : Math.min(1, u * 8) * (1 - u) * (dense > 0.5 ? 1 : (1 - u) * 0.95);
    }
    this.live = live;
    this.aCenter.needsUpdate = true;
    this.aLook.needsUpdate = true;
  }
}
