import * as THREE from 'three';
import { SKY_LOOK, SUN_DIR } from './Environment';

/**
 * Light ambient snowfall in a box that wraps around the viewer: one Points draw call, all motion
 * on the GPU (fall + sway, wrapped with mod), flakes catch warm light when backlit by the sun.
 */
export class Snowfall {
  readonly points: THREE.Points;
  private readonly uniforms: { uTime: { value: number }; uOrigin: { value: THREE.Vector3 }; uSnow: { value: number }; uUnder: { value: number }; uRider: { value: THREE.Vector3 }; uRiderDir: { value: THREE.Vector3 } };

  constructor(scene: THREE.Scene, count: number, box = 36) {
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    this.uniforms = { uTime: { value: 0 }, uOrigin: { value: new THREE.Vector3() }, uSnow: { value: 0.15 }, uUnder: { value: 0 }, uRider: { value: new THREE.Vector3(0, -1e5, 0) }, uRiderDir: { value: new THREE.Vector3(0, 0, -1) } };
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: { ...this.uniforms, uBox: { value: box }, uSunDir: { value: SUN_DIR }, uPx: { value: 1 }, uNight: SKY_LOOK.night },
      vertexShader: /* glsl */ `
        uniform float uTime, uBox, uNight, uSnow, uUnder;
        uniform vec3 uOrigin, uSunDir, uRider, uRiderDir;
        varying float vAlpha;
        varying vec3 vTint;
        void main() {
          vec3 s = position;
          // How hard it snows (living/Weather): only the first uSnow share of the flakes fall at all, and
          // heavier snow falls a little faster in bigger, softer flakes. Idle flakes cost no pixels.
          float rank = fract(s.x * 7.13 + s.y * 3.71 + s.z * 1.93);
          // At night only every other glow-worm is out: a looser field.
          // Under a roof of ice no snow falls: it thins out over the first metres behind the mouth, where the wind still carries it in.
          if (rank > mix((0.06 + 0.94 * uSnow) * (1.0 - uUnder), 0.5, uNight)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vAlpha = 0.0; vTint = vec3(0.0); return; }
          // Bluebird alpine diamond dust & wind-whipped ridge spindrift (Reels 04, 08, 14):
          // fine ice crystals drift laterally on mountain gusts rather than heavy vertical snowballs.
          float fall = (0.28 + s.y * 0.36) * (1.0 + 1.6 * uSnow);
          float gust = 1.35 + s.z * 1.15;
          vec3 p = s * uBox;
          p.y -= uTime * fall + cos(uTime * 0.9 + s.x * 31.0) * 0.18;
          p.x += uTime * gust + sin(uTime * 0.8 + s.z * 40.0) * 0.55;
          p.z += cos(uTime * 0.6 + s.x * 36.0) * 0.42 + uTime * 0.32;
          // Wrap into a box centred on the viewer.
          p = mod(p - uOrigin + uBox * 0.5, uBox) + uOrigin - uBox * 0.5;
          if (uNight > 0.0) {
            // Night: the glow-worms do not fall. They hover in a tall band over the slope, from just above
            // the snow to high in the air, each wandering slowly on its own loop.
            vec3 q = s * vec3(uBox, uBox * 1.4, uBox);
            q += vec3(sin(uTime * 0.21 + s.z * 40.0), sin(uTime * 0.17 + s.x * 33.0) * 0.6, cos(uTime * 0.19 + s.y * 37.0)) * 1.4;
            q.xz = mod(q.xz - uOrigin.xz + uBox * 0.5, uBox) + uOrigin.xz - uBox * 0.5;
            q.y = mod(q.y - uOrigin.y + 3.0, uBox * 1.4) + uOrigin.y - 3.0;
            p = mix(p, q, uNight);
            // They part for the rider: anything in a tube along the line ahead is pushed out to its wall.
            vec3 v = p - uRider;
            float t = clamp(dot(v, uRiderDir), -3.0, 16.0);
            vec3 c = uRider + uRiderDir * t, r = p - c;
            float rl = length(r), R = 2.4;
            if (rl < R) p = c + (rl > 1e-3 ? r / rl : vec3(0.0, 1.0, 0.0)) * mix(rl, R, uNight);
          }
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp((0.018 + s.z * 0.022) * (1.0 + 2.2 * uSnow * s.y) * projectionMatrix[1][1] * 380.0 / max(d, 0.1), 0.9 + 0.8 * uSnow, 4.5 + 4.0 * uSnow);
          vec3 viewDir = normalize(p - cameraPosition);
          float back = pow(max(dot(viewDir, uSunDir), 0.0), 5.0);
          // Diamond dust: every crystal tumbles at its own pace, and for a quarter of a second in each turn a face
          // of it throws the sun at the eye. Brightest towards the sun; gone when it snows, the sun is away then.
          float flash = pow(0.5 + 0.5 * cos(uTime * (1.3 + s.y * 2.2) + s.x * 91.7), 60.0) * (1.0 - uSnow) * (1.0 - uNight);
          float toSun = 0.15 + 0.85 * pow(max(dot(viewDir, uSunDir), 0.0), 2.5);
          gl_PointSize *= 1.0 + 1.1 * flash * toSun;
          vAlpha = smoothstep(0.4, 1.8, d) * (1.0 - smoothstep(uBox * 0.28, uBox * 0.5, d)) * (0.32 + 0.55 * back + 1.6 * flash * toSun) * (1.0 + 1.3 * uSnow);
          vTint = mix(vec3(0.88, 0.93, 1.0), vec3(1.65, 1.35, 1.0), back) + vec3(3.2, 2.6, 1.9) * flash * toSun;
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

  /** How hard it snows, 0 (a few drifting crystals) .. 1 (a thick, quiet powder dump). */
  set snow(v: number) { this.uniforms.uSnow.value = v; }

  /** How far under a roof of ice the rider is, 0 (in the open) .. 1 (deep in a tunnel or hall): there it does not snow. */
  set under(v: number) { this.uniforms.uUnder.value = v; }

  /** Where the rider is and which way they are going (unit): the night glow-worms keep that line free. */
  rider(at: THREE.Vector3, dir: THREE.Vector3): void {
    this.uniforms.uRider.value.copy(at);
    this.uniforms.uRiderDir.value.copy(dir);
  }

  update(viewer: THREE.Vector3, time: number): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uOrigin.value.copy(viewer);
  }
}
