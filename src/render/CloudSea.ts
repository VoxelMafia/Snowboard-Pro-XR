import * as THREE from 'three';
import { PALETTE } from './Palette';
import { SUN_DIR } from './Sun';
import { cloudTops } from './CloudTops';
import { inFarDepths } from './FarDepth';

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
  /** The light that falls on them (sun or moon), 1 at full sun. */
  uSeaLight: { value: new THREE.Color(1, 0.775, 0.578) },
  /** Their tops, one repeating tile (CloudTops). Made when first drawn into. */
  uSeaTops: { value: null as THREE.Texture | null },
  /** Falling snow between the eye and them (0..1) and the day's light: the sky's own (SKY_LOOK). */
  uSeaVeil: { value: 0 }, uSeaDim: { value: 1 },
};

/** `at`: the name of the varying that holds the fragment's scene position. */
export const seaDefines = (at: string): Record<string, string> => ({ SEA_AT: at });

/** How tall the clouds stand over the sheet, metres. */
const TALL = 260;

export const SEA_GLSL = /* glsl */ `
  #define SEA_TALL ${TALL.toFixed(1)}
  #define SEA_STEPS 6
  #define SEA_LOD 0.00022
  #define SEA_TILT_A 1.1
  #define SEA_TILT_B 1.2
  uniform float uSeaY, uSeaTime, uSeaVeil, uSeaDim; uniform vec2 uSeaFrom; uniform vec3 uSeaSun, uSeaHaze, uSeaBright, uSeaLight; uniform sampler2D uSeaTops;
  float seaHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float seaNoise(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(seaHash(i), seaHash(i + vec2(1, 0)), f.x), mix(seaHash(i + vec2(0, 1)), seaHash(i + vec2(1, 1)), f.x), f.y);
  }
  // Tops of the clouds at world x and z: tilt (xy, metres per metre) and height (z, 0..1): big banks, and billows on them turned another way.
  const mat2 SEA_TURN = mat2(0.8, 0.6, -0.6, 0.8);
  vec3 seaTops(vec2 w, float lod) {
    vec3 a = textureLod(uSeaTops, w / 7600.0, lod).xyz, b = textureLod(uSeaTops, SEA_TURN * w / 2300.0, lod + 1.7).xyz;
    return vec3((a.xy * 2.0 - 1.0) * SEA_TILT_A + (b.xy * 2.0 - 1.0) * SEA_TURN * SEA_TILT_B, a.z * 0.74 + b.z * 0.26);
  }
  // The clouds seen through a point of the sheet (scene x and z), d metres away. They stand up to SEA_TALL over
  // it: the eye's ray is followed down through their tops, so that near banks cover the hollows behind them.
  vec3 cloudSea(vec2 at, float d) {
    vec2 w = at + uSeaFrom + vec2(uSeaTime * 3.0, 0.0), way = (at - cameraPosition.xz) / max(d, 1.0);
    float over = max(cameraPosition.y - uSeaY, 1.0), run = min(d / over * SEA_TALL, 2400.0), lod = clamp(log2(d * SEA_LOD), 0.0, 6.0);
    // (run: how far before the point the ray comes in over the tops, metres. Far off that is a cloud's own length and more: there they lie flat.)
    float z = 1.0, was = 1.0, gap = 0.0, before = 1.0;
    for (int k = 0; k < SEA_STEPS; k++) {
      z -= 1.0 / float(SEA_STEPS);
      gap = z - textureLod(uSeaTops, (w - way * run * z) / 7600.0, lod).z;
      if (gap < 0.0) break;
      before = gap; was = z;
    }
    if (gap < 0.0) z = mix(z, was, gap / (gap - before));
    vec2 p = w - way * run * z;
    vec3 top = seaTops(p, lod);
    // Low light: crests that face it shine, their far sides and the hollows lie in shade.
    vec2 toSun = normalize(uSeaSun.xz);
    float rise = uSeaSun.y / max(length(uSeaSun.xz), 0.05);
    float crest = textureLod(uSeaTops, (p + toSun * 420.0) / 7600.0, lod + 1.0).z;
    float open = 1.0 - smoothstep(-0.05, 0.4, crest - top.z - 420.0 * min(rise, 1.0) / SEA_TALL);
    float lit = clamp(dot(normalize(vec3(-top.x, 1.0, -top.y)), uSeaSun) * 1.15 + 0.12, 0.0, 1.0) * mix(0.25, 1.0, open);
    // Against the light it comes through the thin crests, warm and brighter than the light itself.
    float into = max(dot(normalize(vec3(way * d, -over).xzy), uSeaSun), 0.0);
    float through = pow(into, 5.0) * smoothstep(0.35, 0.85, top.z);
    vec3 col = uSeaHaze * mix(vec3(0.30, 0.40, 0.68), vec3(0.72, 0.78, 0.92), smoothstep(0.05, 0.85, top.z));
    col += uSeaLight * (lit * mix(0.95, 0.55, smoothstep(0.25, 0.8, uSeaSun.y)) + through * 0.9);
    col = mix(col, mix(uSeaHaze, uSeaBright, 0.35 * pow(into, 3.0)), smoothstep(7000.0, 32000.0, d) * 0.85);
    // Snow falls before them as before the sky (Environment: the same white), more of it the farther off they are.
    return mix(col, mix(uSeaHaze, vec3(0.97, 0.98, 1.0), 0.45) * (0.5 + 0.55 * uSeaDim), uSeaVeil * mix(0.55, 0.95, smoothstep(2000.0, 14000.0, d)));
  }
  // Ground at scene position \`at\`, coloured col: under the sheet it is the cloud in front of it, and close above it still in their tops.
  vec3 intoClouds(vec3 col, vec3 at) {
    float up = at.y - uSeaY;
    if (up > 300.0) return col;
    vec3 ray = at - cameraPosition;
    vec2 hit = ray.xz * ((uSeaY - cameraPosition.y) / min(ray.y, -1.0));
    vec3 sea = cloudSea(cameraPosition.xz + hit, length(hit));
    // (Their ragged edge goes by where the ground is: by the point of the sheet behind it, looked at flat, it was ruled lines.)
    return mix(sea, col, smoothstep(0.0, mix(110.0, 300.0, seaNoise((at.xz + uSeaFrom) / 600.0)), up));
  }`;

export function makeSea(): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  seaUniforms.uSeaTops.value ??= cloudTops();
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
        float d = length(vAt.xz - cameraPosition.xz);
        gl_FragColor = vec4(cloudSea(vAt.xz, d), 1.0 - smoothstep(30000.0, 36000.0, d));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  // (after sky, range and aurora, before all else that lets light through: drawn after a rotor or flying snow it wiped them out)
  m.renderOrder = -0.5;
  return inFarDepths(m);
}
