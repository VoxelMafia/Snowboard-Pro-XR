import * as THREE from 'three';
import { SUN_DIR } from '../render/Environment';

/**
 * The powder cloud of a running slide: a boiling wall of cauliflower billows 30-60 m tall rolling
 * off the debris front and drifting down the slope. A fixed pool of camera-facing billboards on
 * one instanced draw; billboarding and the sun lighting happen in the shaders (each puff is lit
 * as a ball: bright and warm on the low sun's side, blue-grey in its own shadow), so per frame
 * only three small attribute arrays change. World-space positions (under the fx group at -origin).
 */
export class PowderCloud {
  readonly mesh: THREE.Mesh;
  private readonly center: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly vel: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly grow: Float32Array;
  private readonly aCenter: THREE.InstancedBufferAttribute;
  private readonly aSize: THREE.InstancedBufferAttribute;
  private readonly aAlpha: THREE.InstancedBufferAttribute;
  /** 1 for the dense, near-opaque base billows, 0 for the column above. */
  private readonly core: Float32Array;
  private readonly aCore: THREE.InstancedBufferAttribute;
  private next = 0;
  private live = 0;

  constructor(readonly cap: number) {
    const plane = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute('position', plane.getAttribute('position'));
    g.setAttribute('uv', plane.getAttribute('uv'));
    this.center = new Float32Array(cap * 3);
    this.size = new Float32Array(cap);
    this.alpha = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3);
    this.age = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.grow = new Float32Array(cap);
    this.aCenter = new THREE.InstancedBufferAttribute(this.center, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.InstancedBufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.InstancedBufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aCenter', this.aCenter);
    g.setAttribute('aSize', this.aSize);
    g.setAttribute('aAlpha', this.aAlpha);
    this.core = new Float32Array(cap);
    this.aCore = new THREE.InstancedBufferAttribute(this.core, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aCore', this.aCore);
    g.instanceCount = cap;
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uSun: { value: SUN_DIR } },
      vertexShader: /* glsl */ `
        attribute vec3 aCenter;
        attribute float aSize, aAlpha, aCore;
        uniform vec3 uSun;
        varying vec2 vUv;
        varying float vA;
        varying vec3 vSun;
        varying float vSeed;
        varying float vCore;
        varying vec3 vUp;
        void main() {
          vUv = uv;
          vCore = aCore;
          vUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          vA = aAlpha;
          vSeed = fract(aCenter.x * 0.137 + aCenter.z * 0.071);
          vSun = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
          vec4 mv = modelViewMatrix * vec4(aCenter, 1.0);
          mv.xy += position.xy * aSize;
          gl_Position = aAlpha > 0.0 ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying float vA;
        varying vec3 vSun;
        varying float vSeed;
        varying float vCore;
        varying vec3 vUp;
        void main() {
          vec2 q = (vUv - 0.5) * 2.0;
          // Cauliflower outline: a few lobes, different per puff.
          float ang = atan(q.y, q.x);
          float lobes = 0.86 + 0.06 * sin(ang * 4.0 + vSeed * 20.0) + 0.04 * sin(ang * 7.0 + vSeed * 9.0);
          float r = length(q) / lobes;
          if (r > 1.0) discard;
          // Lit as a ball by the low sun: warm and bright on its side, blue-grey in the shadow.
          vec3 n = vec3(q / lobes, sqrt(max(0.0, 1.0 - r * r)));
          // Plus sky from above: every billow has a lit top and a shaded underside.
          float lit = clamp(dot(n, vSun) * 0.5 + dot(n, vUp) * 0.3 + 0.4, 0.0, 1.0);
          vec3 col = mix(vec3(0.56, 0.62, 0.74), vec3(1.08, 0.98, 0.86), lit);
          // Denser in the middle and in the lower half (the base of the cloud carries the most snow).
          float soft = (1.0 - r * r) * (1.0 - r * r);
          // The base billows are a dense, near-opaque core with a crisp edge.
          float m = mix(soft, smoothstep(1.0, 0.75, r), vCore) * vA * (0.75 + 0.25 * smoothstep(0.6, -0.6, q.y));
          if (m < 0.01) discard;
          gl_FragColor = vec4(col, m);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  get count(): number { return this.live; }

  clear(): void {
    this.alpha.fill(0);
    this.life.fill(0);
    this.live = 0;
    this.aAlpha.needsUpdate = true;
  }

  /** One billow at world (x, y, z), thrown along (dx, dz) at `speed`, boiling upward. `r` 0..1 varies it. */
  puff(x: number, y: number, z: number, dx: number, dz: number, speed: number, r: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    const k = i * 3;
    this.center[k] = x; this.center[k + 1] = y + 3; this.center[k + 2] = z;
    this.vel[k] = dx * speed * (0.55 + 0.35 * r) + (r - 0.5) * 4;
    // With the drag below the tall half climbs 25-50 m before it hangs.
    // Half hug the snout as a dense rolling base, half boil up into the tall column.
    this.vel[k + 1] = r < 0.5 ? 1.5 + r * 8 : 8 + (r - 0.5) * 18;
    this.vel[k + 2] = dz * speed * (0.55 + 0.35 * r) + (0.5 - r) * 4;
    this.age[i] = 0;
    this.life[i] = 8 + r * 5;
    this.grow[i] = 9 + r * 12;
    this.size[i] = 4;
    this.core[i] = r < 0.35 ? 1 : 0;
  }

  update(dt: number): void {
    const drag = Math.exp(-0.32 * dt);
    let live = 0;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i]! <= 0) { this.alpha[i] = 0; continue; }
      const a = (this.age[i] = this.age[i]! + dt);
      const u = a / this.life[i]!;
      if (u >= 1) { this.life[i] = 0; this.alpha[i] = 0; continue; }
      live++;
      const k = i * 3;
      this.vel[k] = this.vel[k]! * drag;
      this.vel[k + 1] = this.vel[k + 1]! * drag;
      this.vel[k + 2] = this.vel[k + 2]! * drag;
      this.center[k] = this.center[k]! + this.vel[k]! * dt;
      this.center[k + 1] = this.center[k + 1]! + this.vel[k + 1]! * dt;
      this.center[k + 2] = this.center[k + 2]! + this.vel[k + 2]! * dt;
      // Billows out fast, then hangs and thins.
      this.size[i] = 4 + this.grow[i]! * Math.min(1, u * 1.8);
      this.alpha[i] = Math.min(1, u * 5) * (1 - u) * (1 - u) * 0.9;
    }
    this.live = live;
    this.aCenter.needsUpdate = true;
    this.aSize.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.aCore.needsUpdate = true;
  }

  /** 0..1 how deep the world point is inside the cloud (to whiten the view when it overtakes). */
  density(x: number, y: number, z: number): number {
    let d = 0;
    for (let i = 0; i < this.cap; i++) {
      const al = this.alpha[i]!;
      if (al <= 0) continue;
      const k = i * 3, r = this.size[i]! * 0.42;
      const dx = x - this.center[k]!, dy = y - this.center[k + 1]!, dz = z - this.center[k + 2]!;
      const q = (dx * dx + dy * dy + dz * dz) / (r * r);
      if (q < 1) d += al * (1 - q) * 2.5;
    }
    return Math.min(1, d * 0.8);
  }
}
