import * as THREE from 'three';
import { SUN_DIR } from './Sun';

/**
 * Ripple trails on open water: every rider (you, the ghosts, friends) who skims a pond leaves a wake.
 *
 * How (see project memory /water-wake.md): a skimming board is a moving point source. Each ring it
 * drops spreads out and fades; rings dropped one after another overlap into the V of a Kelvin wake
 * (arms ~19.5 deg off the line), with white churn right behind the tail. So the wake is a fixed pool
 * of ring quads, one instanced draw call, oldest overwritten. A quad is only as big as its ring is
 * now (cheap fill on Quest). Nothing is allocated per frame.
 *
 * Per frame and rider: `feed` while the board is on the ground (it checks for water itself, and
 * only every few decimetres), then `update` once.
 */
export class WaterWake {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private readonly ring: THREE.InstancedBufferAttribute; // world x, y, z, birth time
  private readonly dir: THREE.InstancedBufferAttribute; // travel dir x, z, strength 0..1, speed
  private readonly uniforms = { uTime: { value: 0 }, uLife: { value: 3.2 }, uSun: { value: SUN_DIR.clone() } };
  private head = 0;
  private time = 0;
  private lastBirth = -1e9;
  /** Per rider: last ring x, z, time (NaN = none yet / off the water). */
  private readonly last: Float64Array;

  /**
   * `waterAt(x, z)` = is world (x, z) open water; `heightAt(x, z)` = ground (water surface) height
   * there, world metres; `count` = rings in the pool; `riders` = slots for `feed`.
   */
  constructor(
    private readonly waterAt: (x: number, z: number) => boolean,
    private readonly heightAt: (x: number, z: number) => number,
    private readonly count: number,
    riders: number,
  ) {
    this.last = new Float64Array(riders * 3).fill(NaN);
    const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 2);
    g.setAttribute('position', quad.getAttribute('position')).setIndex(quad.index);
    this.ring = new THREE.InstancedBufferAttribute(new Float32Array(count * 4).fill(-1e9), 4).setUsage(THREE.DynamicDrawUsage);
    this.dir = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aRing', this.ring);
    g.setAttribute('aDir', this.dir);
    g.instanceCount = count;
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aRing, aDir;
        uniform float uTime, uLife;
        varying vec2 vP;
        varying vec3 vWorld;
        varying float vR, vAge, vStr, vLam;
        void main() {
          float age = uTime - aRing.w;
          vAge = age / uLife;
          vStr = aDir.z;
          // Dispersion: the packet runs out at ~0.6-0.9 m/s and its wavelength stretches as it ages.
          float run = 0.55 + 0.35 * aDir.z;
          vR = 0.15 + run * age;
          vLam = 0.16 + 0.10 * age;
          float size = vR + vLam * 3.0;
          if (vAge < 0.0 || vAge >= 1.0) size = 0.0; // dead or unborn: a zero-size quad
          vec2 f = normalize(aDir.xy + vec2(1e-5, 0.0));
          vec2 r = vec2(f.y, -f.x);
          // vP: the offset from the ring's centre in world x, z (the quad is only laid along the travel line).
          vec2 off = r * (position.x * size) + f * (position.y * size);
          vP = off;
          vec2 xz = aRing.xz + off;
          vec4 w = modelMatrix * vec4(xz.x, aRing.y, xz.y, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun;
        varying vec2 vP;
        varying vec3 vWorld;
        varying float vR, vAge, vStr, vLam;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main() {
          float d = max(length(vP), 1e-3);
          float young = 1.0 - smoothstep(0.0, 0.22, vAge);
          // Cheap early out (Quest fill): far from this ring's packet and past its churn, nothing to draw.
          if (abs(d - vR) > vLam * 2.6 && (young <= 0.0 || d > 0.45)) discard;
          // A real ring is a short wave packet (2-3 crests under a Gaussian), not a painted line.
          float x = (d - vR) / vLam;
          float env = exp(-x * x * 0.55);
          float fade = (1.0 - vAge) * (1.0 - vAge) * (0.3 + 0.7 * vStr);
          float k = 6.2832 / vLam;
          float amp = 0.045 * fade * env;
          // Radial slope of h = amp * cos(k (d - R)): only the slope is drawn, as light, like real water.
          float slope = -amp * k * sin(k * (d - vR)) * 0.35;
          vec3 n = normalize(vec3(-(vP.x / d) * slope, 1.0, -(vP.y / d) * slope));
          vec3 v = normalize(cameraPosition - vWorld);
          // Fresnel sky reflection: tilted facets toward the horizon catch the bright warm sky, others the deep pond.
          vec3 rf = reflect(-v, n);
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
          vec3 sky = mix(vec3(1.0, 0.86, 0.66), vec3(0.42, 0.58, 0.78), smoothstep(0.0, 0.5, rf.y));
          float flat0 = 0.02 + 0.98 * pow(1.0 - max(v.y, 0.0), 5.0);
          // Sun glint: tiny sharp highlights dancing on the crests.
          float glint = pow(max(dot(rf, uSun), 0.0), 220.0) * 6.0 * env * fade;
          vec3 col = sky * fres + vec3(1.0, 0.9, 0.7) * glint;
          float a = clamp(abs(fres - flat0) * 3.5 + abs(slope) * 0.6 + glint, 0.0, 0.8);
          // Churn: broken white foam right behind the tail, short lived, torn up by noise.
          float foamShape = 1.0 - smoothstep(0.05, 0.4, d * 1.1);
          float foam = young * foamShape * vStr * step(0.45, hash(floor(vWorld.xz * 22.0)) * 0.6 + foamShape * 0.5);
          col = mix(col, vec3(0.92, 0.95, 0.97), foam);
          a = max(a, foam * 0.75);
          if (a < 0.004) discard;
          gl_FragColor = vec4(col, a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 2;
  }

  /** Rider k's board is on the ground at world (x, z), travelling toward (dirX, dirZ). */
  feed(k: number, x: number, z: number, dirX: number, dirZ: number): void {
    const o = k * 3, last = this.last;
    const lx = last[o]!, lz = last[o + 1]!;
    if (lx === lx) { // has a last ring
      const dx = x - lx, dz = z - lz, d = Math.hypot(dx, dz), dt = this.time - last[o + 2]!;
      if (d > 8) { last[o] = NaN; return; } // moved, not ridden
      const speed = dt > 1e-3 ? d / dt : 0;
      // A ring every ~0.35 m, sparser at speed so the pool lasts (about 14 rings a second at 20 m/s).
      if (d < Math.max(0.35, speed * 0.07)) return;
      if (!this.waterAt(x, z)) { last[o] = NaN; return; }
      const l = Math.hypot(dirX, dirZ) > 1e-4 ? Math.hypot(dirX, dirZ) : 1;
      this.drop(x, z, d > 1e-4 ? dx / d : dirX / l, d > 1e-4 ? dz / d : dirZ / l, Math.min(1, speed / 14), speed);
    } else if (!this.waterAt(x, z)) return;
    last[o] = x; last[o + 1] = z; last[o + 2] = this.time;
  }

  /** Rider k left the ground or the water. */
  lift(k: number): void { this.last[k * 3] = NaN; }

  /** A splash ring (a landing or a crash into the water). */
  splash(x: number, z: number, strength: number): void {
    if (this.waterAt(x, z)) this.drop(x, z, 1, 0, Math.min(1, strength), 0);
  }

  private drop(x: number, z: number, fx: number, fz: number, strength: number, speed: number): void {
    const i = this.head;
    this.head = (i + 1) % this.count;
    this.ring.setXYZW(i, x, this.heightAt(x, z) + 0.03, z, this.time);
    this.dir.setXYZW(i, fx, fz, strength, speed);
    this.ring.needsUpdate = this.dir.needsUpdate = true;
    this.lastBirth = this.time;
  }

  /** Once per frame (real time). `origin` = the floating origin. */
  update(dt: number, origin: { readonly x: number; readonly y: number; readonly z: number }): void {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    this.mesh.visible = this.time - this.lastBirth < this.uniforms.uLife.value;
    this.mesh.position.set(-origin.x, -origin.y, -origin.z);
  }
}
