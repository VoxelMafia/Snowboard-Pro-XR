import * as THREE from 'three';
import { Rng } from '../core/Rng';
import { SUN_DIR } from './Environment';
import type { TrailMap } from './TrailMap';

/** Corduroy groomer bump texture: fine ridges across the lateral axis plus grain. Generated once. */
function corduroyTexture(seed: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const rng = new Rng(seed);
  const ridges = 32; // per texture tile across u
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * ridges;
      const ridge = Math.pow(0.5 + 0.5 * Math.cos(u * Math.PI * 2), 3);
      const grain = rng.next() * 0.35;
      const v = Math.round((ridge * 0.75 + grain) * 255);
      const k = (y * size + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = v;
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Desktop gets per-pixel detail normals on powder; Quest keeps sparkle + tint only. */
let snowDetail = true;
/** Board-track height map shared by every snow material; bind before terrain is built. */
let trail: TrailMap['uniforms'] | null = null;
export function bindTrailMap(map: TrailMap): void {
  trail = map.uniforms;
}

export function setSnowDetail(on: boolean): void {
  snowDetail = on;
}

const NOISE_GLSL = /* glsl */ `
  varying float vPiste;
  varying float vRock;
  varying vec3 vSnowWorld;
  varying vec2 vSnowSL;
  uniform vec3 uSnowSun;
  #ifdef SNOW_HOLE
  uniform vec4 uSnowHole;
  #endif
  #ifdef SNOW_TRAILS
  uniform sampler2D uTrailMap;
  uniform vec2 uTrailCenter;
  uniform float uTrailSize;
  float trailH(vec2 w) {
    vec2 uv = (w - uTrailCenter) / uTrailSize + 0.5;
    vec2 t = texture2D(uTrailMap, uv).rg;
    float inside = step(0.0, uv.x) * step(0.0, uv.y) * step(uv.x, 1.0) * step(uv.y, 1.0);
    return (t.g - t.r) * inside;
  }
  #endif
  float snowHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  vec3 snowHash3(vec3 p) { return vec3(snowHash(p), snowHash(p + 19.19), snowHash(p + 47.47)); }
  #define SNOW_DRIFT(p) (snowNoise((p) * vec2(0.24, 0.10)) + 0.5 * snowNoise((p) * vec2(0.6, 0.23) + 3.7) + 0.22 * snowNoise((p) * 1.4 + 9.1))
  float snowNoise(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    float a = snowHash(vec3(i, 0.0)), b = snowHash(vec3(i + vec2(1, 0), 0.0));
    float c = snowHash(vec3(i + vec2(0, 1), 0.0)), d = snowHash(vec3(i + vec2(1, 1), 0.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
`;

/**
 * Snow: MeshStandardMaterial plus
 * - corduroy bump masked per vertex (aPiste = 1 groomed, 0 powder),
 * - wind-ripple detail normals on powder (desktop only),
 * - sun glints: sparse micro-facets that flash when they mirror the sun, only in direct light,
 * - cool blue shade and a faint subsurface lift at grazing angles, so shadows read as snow, not grey.
 */
/** `hole` (sMin, sMax, lMin, lMax in slope coordinates): pixels inside are not drawn. A coarse far ring uses it to cut out the patch the fine near ring covers. */
export function createSnowMaterial(seed: number, hole?: THREE.Vector4): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0,
    bumpMap: corduroyTexture(seed),
    bumpScale: 0.6,
    vertexColors: true,
  });
  const detail = snowDetail;
  const trails = trail !== null;
  mat.customProgramCacheKey = () => `snow-${detail ? 1 : 0}-${trails ? 1 : 0}-${hole ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowSun = { value: SUN_DIR };
    if (hole) {
      shader.uniforms.uSnowHole = { value: hole };
      shader.defines = { ...(shader.defines ?? {}), SNOW_HOLE: '' };
    }
    const tr = trail;
    if (tr) {
      Object.assign(shader.uniforms, tr);
      shader.defines = { ...(shader.defines ?? {}), SNOW_TRAILS: '' };
    }
    if (detail) shader.defines = { ...(shader.defines ?? {}), SNOW_DETAIL: '' };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPiste;\nattribute float aRock;\nvarying float vPiste;\nvarying float vRock;\nvarying vec3 vSnowWorld;\nvarying vec2 vSnowSL;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPiste = aPiste;\nvRock = aRock;\nvSnowSL = uv * 4.0;\nvSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + NOISE_GLSL)
      .replace(
        '#include <bumpmap_pars_fragment>',
        THREE.ShaderChunk.bumpmap_pars_fragment.replace(/bumpScale \* texture2D/g, 'bumpScale * vPiste * texture2D'),
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // Granite where the face is too steep to hold snow: tilted strata, fractured crags, and a
        // ragged snow line with snow left in the cracks.
        #ifdef SNOW_HOLE
        if (vSnowSL.y > uSnowHole.x && vSnowSL.y < uSnowHole.y && vSnowSL.x > uSnowHole.z && vSnowSL.x < uSnowHole.w) discard;
        #endif
        float rockAmt = 0.0;
        float rockCrag = 0.5;
        if (vRock > 0.001) {
          vec3 rp = vSnowWorld;
          float strata = snowNoise(vec2(dot(rp.xz, vec2(0.6, 0.8)) * 0.12 + rp.y * 0.1, rp.y * 0.9 + dot(rp.xz, vec2(-0.8, 0.6)) * 0.2));
          rockCrag = snowNoise(rp.xz * 0.55 + strata * 1.5) * 0.5 + snowNoise(rp.xz * 2.3 + rp.y * 1.1) * 0.3 + snowNoise(rp.xz * 8.1 + rp.y * 6.3) * 0.2;
          rockAmt = smoothstep(0.38, 0.62, vRock + (rockCrag - 0.5) * 0.7);
          vec3 granite = mix(vec3(0.05, 0.047, 0.05), vec3(0.19, 0.175, 0.165), smoothstep(0.2, 0.8, rockCrag)) * (0.45 + 0.9 * strata);
          diffuseColor.rgb = mix(diffuseColor.rgb, granite, rockAmt);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        float trailCut = 0.0;
        #ifdef SNOW_TRAILS
        {
          // Board tracks: groove depth up to ~45 cm in deep powder, a few cm on corduroy.
          float depthM = mix(0.55, 0.05, vPiste);
          float e = uTrailSize / 512.0;
          float h0 = trailH(vSnowWorld.xz);
          float hx = trailH(vSnowWorld.xz + vec2(e, 0.0));
          float hz = trailH(vSnowWorld.xz + vec2(0.0, e));
          vec3 gw = vec3(hx - h0, 0.0, hz - h0) / e * depthM;
          normal = normalize(normal - (viewMatrix * vec4(gw, 0.0)).xyz);
          trailCut = max(-h0, 0.0) * mix(1.0, 0.4, vPiste);
        }
        #endif
        #ifdef SNOW_DETAIL
        {
          // Wind ripples + fine grain on powder, faded out with distance to avoid shimmer.
          vec2 w = vSnowWorld.xz;
          float fade = (1.0 - vPiste) * (1.0 - smoothstep(15.0, 60.0, length(cameraPosition - vSnowWorld)));
          float e = 0.05;
          float r0 = snowNoise(w * vec2(0.9, 3.2)) + 0.35 * snowNoise(w * 9.0);
          float rx = snowNoise((w + vec2(e, 0.0)) * vec2(0.9, 3.2)) + 0.35 * snowNoise((w + vec2(e, 0.0)) * 9.0);
          float rz = snowNoise((w + vec2(0.0, e)) * vec2(0.9, 3.2)) + 0.35 * snowNoise((w + vec2(0.0, e)) * 9.0);
          vec3 gw = vec3(rx - r0, 0.0, rz - r0) / e * 0.10 * fade;
          // Wind drifts: soft dunes a few metres across, laid across the wind. The low sun rakes them.
          float camD = length(cameraPosition - vSnowWorld);
          float e2 = 0.4;
          float d0 = SNOW_DRIFT(w), dx = SNOW_DRIFT(w + vec2(e2, 0.0)), dz = SNOW_DRIFT(w + vec2(0.0, e2));
          gw += vec3(dx - d0, 0.0, dz - d0) / e2 * mix(0.5, 0.07, vPiste) * (1.0 - smoothstep(150.0, 450.0, camD));
          normal = normalize(normal - (viewMatrix * vec4(gw, 0.0)).xyz);
          // Rock relief: facets follow the crag pattern (screen-space, fades with distance).
          normal = normalize(normal - vec3(dFdx(rockCrag), dFdy(rockCrag), 0.0) * rockAmt * 3.5 * (1.0 - smoothstep(40.0, 140.0, camD)));
        }
        #endif`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          vec3 V = normalize(cameraPosition - vSnowWorld);
          vec3 Nw = inverseTransformDirection(normal, viewMatrix);
          // How much direct sun reaches this pixel (falls to 0 in cast shadows).
          float sunlit = smoothstep(0.01, 0.12, dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114)));
          // Shade: cool the ambient-only areas toward sky blue, lift grazing edges (subsurface-ish).
          outgoingLight *= mix(vec3(0.97, 0.98, 1.02), vec3(1.0), sunlit);
          float fres = pow(1.0 - max(dot(Nw, V), 0.0), 4.0);
          outgoingLight += vec3(0.05, 0.09, 0.14) * fres * (1.0 - 0.5 * sunlit);
          // Fluffy powder: light scatters inside the top layer, so it glows gold when you look toward the
          // low sun and has a soft velvet sheen at grazing angles (corduroy is packed and does neither).
          float fluff = (1.0 - vPiste) * (1.0 - rockAmt);
          float toSun = pow(max(dot(-V, uSnowSun), 0.0), 3.0);
          outgoingLight += vec3(1.0, 0.74, 0.42) * toSun * sunlit * (0.10 + 0.22 * fluff) * (0.35 + 0.65 * (1.0 - max(dot(Nw, V), 0.0)));
          outgoingLight += vec3(0.10, 0.11, 0.13) * fluff * pow(1.0 - max(dot(Nw, V), 0.0), 2.0) * sunlit;
          // Inside a groove: compacted, slightly shaded snow (sky occluded by the walls).
          outgoingLight *= mix(vec3(1.0), vec3(0.82, 0.87, 0.96), trailCut);
          // Wind: the prevailing wind blows from +x. Windward faces are scoured to hard, glazed snow
          // (cooler, a sheen at grazing angles); lee faces hold soft wind-loaded powder.
          float windward = smoothstep(0.05, 0.35, dot(Nw.xz, vec2(1.0, 0.15))) * (1.0 - vPiste);
          outgoingLight *= mix(vec3(1.0), vec3(0.93, 0.97, 1.04), windward);
          outgoingLight += vec3(0.10, 0.12, 0.14) * windward * pow(1.0 - max(dot(Nw, V), 0.0), 3.0) * sunlit;
          // Glints: ~6 cm cells, a few percent hold a randomly tilted ice facet.
          vec3 cell = floor(vSnowWorld * 16.0);
          vec3 h = snowHash3(cell);
          float dist = length(cameraPosition - vSnowWorld);
          float density = mix(0.965, 0.90, 1.0 - vPiste); // powder glitters more than corduroy
          vec3 facet = normalize(Nw + (h - 0.5) * 0.9);
          vec3 H = normalize(uSnowSun + V);
          float g = pow(max(dot(facet, H), 0.0), 600.0) * step(density, snowHash(cell + 7.7));
          g *= sunlit * (1.0 - smoothstep(14.0, 60.0, dist)) * (1.0 - rockAmt);
          outgoingLight += vec3(1.0, 0.95, 0.85) * g * 6.0;
        }
        #include <opaque_fragment>`,
      );
  };
  return mat;
}
