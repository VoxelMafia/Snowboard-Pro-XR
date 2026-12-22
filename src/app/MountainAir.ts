import * as THREE from 'three';
import { bindCloudSea } from '../render/SnowMaterial';
import { PALETTE, SUN_DIR, type Environment } from '../render/Environment';
import { FACE_0_L } from '../terrain/MountainShape';

/** The clouds lie this far below the summit until the rider comes down near them, then always this far below the rider. */
const SEA_LEVEL = -2500, SEA_BELOW = 1500;
/** Haze (exponential, per metre) while riding, and high above the snow. */
const HAZE_RIDE = 0.00034, HAZE_AIR = 0.00009;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * The air round the one big mountain (?mountain=1): thin enough to see all of it, a sea of clouds
 * round its foot (the slope never ends, so its foot must not show), and the other peaks of the range
 * lower and further off, standing out of the same clouds.
 */
export class MountainAir {
  private readonly sea: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly at = new THREE.Vector3();
  private readonly level = { value: SEA_LEVEL };
  private readonly orbit: number[] | null;
  /** What the weather's haze is multiplied by. */
  thin = 1;

  /** `orbit` (?orbit=distance,height,degrees): the camera stands out in the air looking at the summit, for pictures. */
  constructor(scene: THREE.Scene, private readonly env: Environment, private readonly camera: THREE.PerspectiveCamera, orbit: string | null) {
    this.orbit = orbit === null ? null : orbit.split(',').map(Number);
    camera.far = 40000;
    if (this.orbit) camera.near = 5;
    camera.updateProjectionMatrix();
    env.lowerRange();
    bindCloudSea(this.level);
    this.sea = makeSea();
    scene.add(this.sea);
  }

  /** `origin`: the floating origin; `ground`: snow height under the viewer, world metres. */
  update(origin: THREE.Vector3, ground: number, time: number): void {
    const cam = this.camera;
    if (this.orbit) {
      const [r = 5000, h = 600, deg = 0, aim = -900] = this.orbit, a = (deg * Math.PI) / 180;
      cam.position.set(FACE_0_L + Math.sin(a) * r, h, -Math.cos(a) * r).sub(origin);
      cam.lookAt(FACE_0_L - origin.x, aim - origin.y, -origin.z);
      cam.updateMatrixWorld();
    }
    const eye = cam.getWorldPosition(this.at), y = eye.y + origin.y;
    // (over ground that is not made yet its height is unknown: as if just above it)
    const high = this.orbit ? 1 : Number.isFinite(ground) ? smooth((y - ground - 60) / 900) : 0;
    this.thin = (HAZE_RIDE + (HAZE_AIR - HAZE_RIDE) * high) / 0.00085;
    const level = Math.min(SEA_LEVEL, y - SEA_BELOW);
    this.level.value = level - origin.y;
    this.sea.position.set(eye.x, level - origin.y, eye.z);
    const u = this.sea.material.uniforms;
    (u.uAt!.value as THREE.Vector2).set(eye.x + origin.x, eye.z + origin.z);
    u.uTime!.value = time;
    this.env.rangeY = level - origin.y + 700;
  }
}

function makeSea(): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const g = new THREE.CircleGeometry(36000, 96, 0, Math.PI * 2);
  g.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    fog: false, transparent: true, depthWrite: false,
    uniforms: {
      uAt: { value: new THREE.Vector2() }, uTime: { value: 0 }, uSunDir: { value: SUN_DIR },
      uHaze: { value: PALETTE.haze }, uSun: { value: PALETTE.sun }, uHorizon: { value: PALETTE.horizon },
    },
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec2 uAt; uniform float uTime; uniform vec3 uSunDir, uHaze, uSun, uHorizon;
      varying vec3 vP;
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 x) {
        vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      float puff(vec2 p) { float s = 0.0, a = 0.5; for (int o = 0; o < 5; o++) { s += vn(p) * a; p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + 3.1; a *= 0.5; } return s; }
      void main() {
        float d = length(vP.xz);
        vec2 p = (vP.xz + uAt) / 1500.0 + vec2(uTime * 0.002, 0.0);
        float n = puff(p), toSun = puff(p + normalize(uSunDir.xz) * 0.09);
        float lit = clamp(0.62 + (n - toSun) * 3.2, 0.0, 1.0);
        vec3 shade = uHaze * vec3(0.72, 0.80, 0.95), bright = mix(vec3(0.95, 0.97, 1.0), uHorizon, 0.35) * 1.05;
        vec3 col = mix(shade, bright, lit * smoothstep(0.2, 0.6, n));
        col = mix(col, uHaze, smoothstep(9000.0, 34000.0, d));
        float body = smoothstep(0.12, 0.42, n);
        gl_FragColor = vec4(col, mix(0.82, 1.0, body) * (1.0 - smoothstep(30000.0, 36000.0, d)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}
