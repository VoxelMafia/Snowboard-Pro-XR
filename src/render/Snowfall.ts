import * as THREE from 'three';
import { SUN_DIR } from './Environment';

/**
 * Light ambient snowfall in a box that wraps around the viewer: one Points draw call, all motion
 * on the GPU (fall + sway, wrapped with mod), flakes catch warm light when backlit by the sun.
 */
export class Snowfall {
  readonly points: THREE.Points;
  private readonly uniforms: { uTime: { value: number }; uOrigin: { value: THREE.Vector3 } };

  constructor(scene: THREE.Scene, count: number, private readonly box = 36) {
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    this.uniforms = { uTime: { value: 0 }, uOrigin: { value: new THREE.Vector3() } };
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: { ...this.uniforms, uBox: { value: box }, uSunDir: { value: SUN_DIR }, uPx: { value: 1 } },
      vertexShader: /* glsl */ `
        uniform float uTime, uBox;
        uniform vec3 uOrigin, uSunDir;
        varying float vAlpha;
        varying vec3 vTint;
        void main() {
          vec3 s = position;
          float speed = 0.6 + s.y * 0.6;
          vec3 p = s * uBox;
          p.y -= uTime * speed;
          p.x += sin(uTime * 0.7 + s.z * 40.0) * 0.4 + uTime * 0.25;
          p.z += cos(uTime * 0.5 + s.x * 40.0) * 0.3;
          // Wrap into a box centred on the viewer.
          p = mod(p - uOrigin + uBox * 0.5, uBox) + uOrigin - uBox * 0.5;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp((0.035 + s.z * 0.03) * projectionMatrix[1][1] * 400.0 / max(d, 0.1), 1.0, 9.0);
          vAlpha = smoothstep(0.3, 1.5, d) * (1.0 - smoothstep(uBox * 0.3, uBox * 0.5, d));
          vec3 viewDir = normalize(p - cameraPosition);
          float back = pow(max(dot(viewDir, uSunDir), 0.0), 6.0);
          vTint = mix(vec3(0.85, 0.9, 1.0), vec3(1.4, 1.2, 0.95), back);
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        varying vec3 vTint;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.15, r) * vAlpha * 0.8;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vTint, a);
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
  }

  update(viewer: THREE.Vector3, time: number): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uOrigin.value.copy(viewer);
  }
}
