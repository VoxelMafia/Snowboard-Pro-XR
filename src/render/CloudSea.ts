import * as THREE from 'three';
import { PALETTE } from './Palette';
import { SUN_DIR } from './Sun';

/**
 * The sea of clouds round the foot of the one big mountain (app/MountainAir): a flat sheet, always far
 * below the eye. Snow and far range paint themselves into it by their own height (`intoClouds`, called by
 * the shared tone-mapping chunk in Environment), and the sheet itself fills only the empty air behind them.
 * Compared by depth instead, its edge jumped with every metre ridden: a depth buffer that begins 5 cm
 * before the eye tells depths 5 to 10 km away only 30 to 120 m apart.
 */
export const seaUniforms = {
  /** Its height, scene metres. */
  uSeaY: { value: 0 },
  /** World x and z of the scene's origin: the clouds stay where they are when that moves. */
  uSeaFrom: { value: new THREE.Vector2() },
  uSeaTime: { value: 0 },
  uSeaSun: { value: SUN_DIR }, uSeaHaze: { value: PALETTE.haze }, uSeaBright: { value: PALETTE.horizon },
};

/** `at`: the name of the varying that holds the fragment's scene position. */
export const seaDefines = (at: string): Record<string, string> => ({ SEA_AT: at });

export const SEA_GLSL = /* glsl */ `
  uniform float uSeaY, uSeaTime; uniform vec2 uSeaFrom; uniform vec3 uSeaSun, uSeaHaze, uSeaBright;
  float seaHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float seaNoise(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(seaHash(i), seaHash(i + vec2(1, 0)), f.x), mix(seaHash(i + vec2(0, 1)), seaHash(i + vec2(1, 1)), f.x), f.y);
  }
  float seaPuff(vec2 p) { float s = 0.0, a = 0.5; for (int o = 0; o < 5; o++) { s += seaNoise(p) * a; p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + 3.1; a *= 0.5; } return s; }
  // The clouds at a point of the sheet (scene x and z), d metres away; n: how thick they are there.
  vec3 cloudSea(vec2 at, float d, out float n) {
    vec2 p = (at + uSeaFrom) / 1500.0 + vec2(uSeaTime * 0.002, 0.0);
    n = seaPuff(p);
    float lit = clamp(0.62 + (n - seaPuff(p + normalize(uSeaSun.xz) * 0.09)) * 3.2, 0.0, 1.0);
    vec3 shade = uSeaHaze * vec3(0.72, 0.80, 0.95), bright = mix(vec3(0.95, 0.97, 1.0), uSeaBright, 0.35) * 1.05;
    vec3 col = mix(shade, bright, lit * smoothstep(0.2, 0.6, n));
    col = mix(col, uSeaHaze, smoothstep(9000.0, 34000.0, d));
    return mix(uSeaHaze, col, mix(0.82, 1.0, smoothstep(0.12, 0.42, n)));
  }
  // Ground at scene position \`at\`, coloured col: under the sheet it is the cloud in front of it, and close above it still in their tops.
  vec3 intoClouds(vec3 col, vec3 at) {
    float up = at.y - uSeaY;
    if (up > 300.0) return col;
    vec3 ray = at - cameraPosition;
    vec2 hit = ray.xz * ((uSeaY - cameraPosition.y) / min(ray.y, -1.0));
    float n;
    vec3 sea = cloudSea(cameraPosition.xz + hit, length(hit), n);
    // (Their ragged edge goes by where the ground is: by the point of the sheet behind it, looked at flat, it was ruled lines.)
    return mix(sea, col, smoothstep(0.0, mix(110.0, 300.0, seaNoise((at.xz + uSeaFrom) / 600.0)), up));
  }`;

export function makeSea(): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const g = new THREE.CircleGeometry(36000, 96);
  g.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    fog: false, transparent: true, depthWrite: false, uniforms: seaUniforms,
    // (as far away as depth goes: whatever stands there is in front of it)
    vertexShader: /* glsl */ `
      varying vec3 vAt;
      void main() { vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; gl_Position.z = gl_Position.w; }`,
    fragmentShader: /* glsl */ `
      varying vec3 vAt;
      ${SEA_GLSL}
      void main() {
        float n, d = length(vAt.xz - cameraPosition.xz);
        gl_FragColor = vec4(cloudSea(vAt.xz, d, n), 1.0 - smoothstep(30000.0, 36000.0, d));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}
