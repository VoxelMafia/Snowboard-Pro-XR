import * as THREE from 'three';
import { inFarDepths } from './FarDepth';

/**
 * Northern lights over the mountains after dark (see knowledge-dream-world.md): curtains that are
 * green in the body (oxygen, 557.7 nm), red-violet along the top, and pink at the lower hem,
 * rippling slowly. One additive mesh that rides with the camera like the sky, on the side of the
 * sky away from the sun. Invisible by day and at sundown: the sundown light stays as it is.
 */

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // On the far plane, like the sky: the curtain's top and its far folds lie beyond the camera's far
  // distance and were cut off there in hard straight lines. Anything nearer still hides it.
  gl_Position.z = gl_Position.w;
}`;
const FRAG = /* glsl */ `
uniform float time;
uniform float strength;
varying vec2 vUv;
float hash(float n) { return fract(sin(n) * 43758.5453); }
float noise(float x) { float i = floor(x), f = fract(x); return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f)); }
void main() {
  float x = vUv.x, y = vUv.y;
  // Folds of the curtain: slow large waves, faster fine rays.
  float fold = noise(x * 6.0 + time * 0.05) * 0.6 + noise(x * 17.0 - time * 0.11) * 0.4;
  float rays = 0.35 + 0.65 * noise(x * 160.0 + time * 0.3) * noise(x * 53.0 - time * 0.2);
  // The hem wanders up and down with the folds; light is brightest just above it and fades upward.
  float hem = 0.12 + 0.18 * fold;
  float h = (y - hem) / (1.0 - hem);
  if (h < 0.0) discard;
  // (and dies away before the top of the mesh, which would otherwise show as a straight line)
  float body = exp(-h * 3.2) * smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.6, 1.0, h));
  vec3 green = vec3(0.25, 1.0, 0.55);
  vec3 top = vec3(0.75, 0.2, 0.65);
  vec3 pink = vec3(0.9, 0.45, 0.7);
  vec3 col = mix(green, top, smoothstep(0.25, 0.85, h));
  col = mix(pink, col, smoothstep(0.02, 0.2, h));
  // (smoothstep needs its edges in rising order: GLSL leaves a falling pair undefined, and some
  // GPUs cut the curtain's end off hard)
  float edge = smoothstep(0.0, 0.08, x) * (1.0 - smoothstep(0.92, 1.0, x));
  float a = body * rays * edge * (0.5 + 0.5 * fold) * strength;
  gl_FragColor = vec4(col * a, 1.0);
}`;

export class Aurora {
  readonly mesh: THREE.Mesh;
  private readonly mat: THREE.ShaderMaterial;

  constructor(sunDir: THREE.Vector3) {
    // An arc of curtain round all the sky but the sun's side, 260 degrees, 5200 m out (behind the far range, inside the far plane), 200..2600 m up, opposite the sun.
    const R = 5200, segs = 128, span = (260 * Math.PI) / 180;
    const base = Math.atan2(-sunDir.z, -sunDir.x);
    const pos = new Float32Array((segs + 1) * 2 * 3), uv = new Float32Array((segs + 1) * 2 * 2), idx: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs, ang = base - span / 2 + span * t;
      // A gentle S in plan so the curtain folds toward and away from the viewer.
      const r = R + Math.sin(t * Math.PI * 6.5) * 400;
      const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
      pos.set([x, 200, z, x, 2600, z], i * 6);
      uv.set([t, 0, t, 1], i * 4);
      if (i < segs) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { time: { value: 0 }, strength: { value: 0 } },
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    inFarDepths(this.mesh);
    this.mesh.visible = false;
  }

  /** `night` 0 day .. 1 night; `at` the camera's position in render space. */
  frame(time: number, night: number, at: THREE.Vector3): void {
    // Only once it is properly dark: dusk keeps its own colours.
    const k = THREE.MathUtils.smoothstep(night, 0.55, 0.9);
    this.mesh.visible = k > 0.001;
    if (!this.mesh.visible) return;
    this.mat.uniforms.time!.value = time;
    this.mat.uniforms.strength!.value = 0.9 * k;
    this.mesh.position.copy(at);
  }
}
