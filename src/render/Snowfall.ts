import * as THREE from 'three';
import { SKY_LOOK, SUN_DIR } from './Environment';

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
      uniforms: { ...this.uniforms, uBox: { value: box }, uSunDir: { value: SUN_DIR }, uPx: { value: 1 }, uNight: SKY_LOOK.night },
      vertexShader: /* glsl */ `
        uniform float uTime, uBox, uNight;
        uniform vec3 uOrigin, uSunDir;
        varying float vAlpha;
        varying vec3 vTint;
        void main() {
          vec3 s = position;
          // Bluebird alpine diamond dust & wind-whipped ridge spindrift (Reels 04, 08, 14):
          // fine ice crystals drift laterally on mountain gusts rather than heavy vertical snowballs.
          float fall = 0.28 + s.y * 0.36;
          float gust = 1.35 + s.z * 1.15;
          vec3 p = s * uBox;
          p.y -= uTime * fall + cos(uTime * 0.9 + s.x * 31.0) * 0.18;
          p.x += uTime * gust + sin(uTime * 0.8 + s.z * 40.0) * 0.55;
          p.z += cos(uTime * 0.6 + s.x * 36.0) * 0.42 + uTime * 0.32;
          // Wrap into a box centred on the viewer.
          p = mod(p - uOrigin + uBox * 0.5, uBox) + uOrigin - uBox * 0.5;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp((0.018 + s.z * 0.022) * projectionMatrix[1][1] * 380.0 / max(d, 0.1), 0.9, 4.5);
          vec3 viewDir = normalize(p - cameraPosition);
          float back = pow(max(dot(viewDir, uSunDir), 0.0), 5.0);
          float glint = step(0.72, fract(sin(s.x * 91.7 + uTime * (1.8 + s.y * 2.4)) * 43758.5));
          vAlpha = smoothstep(0.4, 1.8, d) * (1.0 - smoothstep(uBox * 0.28, uBox * 0.5, d)) * (0.28 + 0.55 * back + 0.32 * glint);
          vTint = mix(vec3(0.88, 0.93, 1.0), vec3(1.65, 1.35, 1.0), back);
          // Night: the flakes are the glow: tiny cool lights, each breathing at its own pace like glow-worms.
          if (uNight > 0.0) {
            float breath = 0.5 + 0.5 * sin(uTime * (0.5 + s.x * 1.3) + s.z * 50.0);
            float lit = smoothstep(0.05, 0.8, breath);
            float fadeD = smoothstep(0.4, 1.8, d) * (1.0 - smoothstep(uBox * 0.3, uBox * 0.5, d));
            vAlpha = mix(vAlpha, fadeD * (0.3 + 0.95 * lit), uNight);
            vTint = mix(vTint, mix(vec3(0.25, 1.9, 1.5), vec3(0.45, 1.3, 2.2), s.y) * (0.6 + 1.6 * lit), uNight);
            gl_PointSize = max(gl_PointSize * (1.0 + 0.5 * uNight), 1.7 * uNight);
          }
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
