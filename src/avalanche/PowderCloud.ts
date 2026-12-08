import * as THREE from 'three';

/**
 * The powder cloud of a running slide: a wall of big soft puffs boiling up 10-20 m off the debris
 * front and drifting down the slope. A fixed pool of camera-facing billboards on one instanced
 * draw; the billboarding is done in the vertex shader, so nothing is rebuilt per frame except
 * three small attribute arrays. World-space positions (put it under the fx group at -origin).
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
    g.instanceCount = cap;
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 aCenter;
        attribute float aSize, aAlpha;
        varying vec2 vUv;
        varying float vA;
        varying float vLow;
        void main() {
          vUv = uv;
          vA = aAlpha;
          vLow = uv.y;
          vec4 mv = modelViewMatrix * vec4(aCenter, 1.0);
          mv.xy += position.xy * aSize;
          gl_Position = aAlpha > 0.0 ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying float vA;
        varying float vLow;
        void main() {
          vec2 q = vUv - 0.5;
          float r = length(q);
          // Soft cauliflower edge: a falloff wobbled by angle so puffs don't read as discs.
          float a = atan(q.y, q.x);
          float edge = 0.46 + 0.015 * sin(a * 5.0 + vA * 3.0) + 0.01 * sin(a * 9.0 + 1.3);
          float m = exp(-r * r * 9.0) * smoothstep(edge, edge * 0.5, r) * vA;
          if (m < 0.01) discard;
          // Sunlit tops, a touch of blue shade underneath.
          vec3 col = mix(vec3(0.84, 0.89, 0.96), vec3(1.0), smoothstep(0.2, 0.8, vLow));
          gl_FragColor = vec4(col, m * 0.85);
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

  /** One puff at world (x, y, z), thrown along (dx, dz) at `speed`, rising. */
  puff(x: number, y: number, z: number, dx: number, dz: number, speed: number, r: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    const k = i * 3;
    this.center[k] = x; this.center[k + 1] = y + 1; this.center[k + 2] = z;
    this.vel[k] = dx * speed * (0.45 + 0.3 * r) + (r - 0.5) * 3;
    this.vel[k + 1] = 4.5 + r * 4; // with the drag this lifts it 10-20 m
    this.vel[k + 2] = dz * speed * (0.45 + 0.3 * r) + (0.5 - r) * 3;
    this.age[i] = 0;
    this.life[i] = 6 + r * 4;
    this.grow[i] = 9 + r * 9;
    this.size[i] = 4;
  }

  update(dt: number): void {
    const drag = Math.exp(-0.45 * dt);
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
      this.size[i] = 4 + this.grow[i]! * Math.min(1, u * 2.2);
      this.alpha[i] = Math.min(1, u * 6) * (1 - u) * (1 - u);
    }
    this.live = live;
    this.aCenter.needsUpdate = true;
    this.aSize.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
  }
}
