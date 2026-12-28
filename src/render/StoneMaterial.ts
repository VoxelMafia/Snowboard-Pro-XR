import * as THREE from 'three';
import { BEDS, BEDS_HIGH, TOPS } from '../terrain/Strata';
import { ICE_SKY, WALL_SNOW_GLSL } from './IceMaterial';
import { snowCells, snowGrain } from './SnowGrain';

/** The canyon side's laterals, m (FaceCharacter, MountainShape.faceOf): between them the terrain's rock is black rock. */
export const SANDY = [59800, 99800] as const;

/** How high over the lowest bed the world's origin lies, m: the beds stay where they are when the origin moves (IceWallView.setOrigin). */
export const STRATA_LEVEL = { value: 0 };

const num = (v: number): string => v.toFixed(3);
const colour = new THREE.Color();

/**
 * The canyon side's beds of black rock (terrain/Strata) at height y, m over the lowest: their colour (rgb), and how hard the
 * bed is (a). px: size of a pixel, m, over which two beds blend. From so far that the beds are finer than that, their mean.
 */
export const STRATA_GLSL = /* glsl */ `
  const vec4 BED[${BEDS.length}] = vec4[${BEDS.length}](${BEDS.map(([, hard, c]) => { colour.set(c); return `vec4(${num(colour.r)}, ${num(colour.g)}, ${num(colour.b)}, ${num(hard)})`; }).join(', ')});
  const float BED_TOP[${BEDS.length}] = float[${BEDS.length}](${TOPS.map(num).join(', ')});
  const vec4 BED_MEAN = vec4(${(() => { const m = [0, 0, 0, 0]; for (const [h, hard, c] of BEDS) { colour.set(c); [colour.r, colour.g, colour.b, hard].forEach((v, i) => { m[i]! += (v * h) / BEDS_HIGH; }); } return m.map(num).join(', '); })()});
  vec4 strata(float y, float px) {
    y = mod(y, ${num(BEDS_HIGH)});
    int i = 0;
    for (int q = 0; q < ${BEDS.length - 1}; q++) i += y > BED_TOP[q] ? 1 : 0;
    float blur = max(px, 0.05), up = 0.5 - 0.5 * smoothstep(0.0, blur, BED_TOP[i] - y), down = 0.5 - 0.5 * smoothstep(0.0, blur, y - (i == 0 ? 0.0 : BED_TOP[i - 1]));
    vec4 c = mix(mix(BED[i], BED[(i + 1) % ${BEDS.length}], up), BED[(i + ${BEDS.length - 1}) % ${BEDS.length}], down);
    return mix(c, BED_MEAN, smoothstep(1.5, 5.0, px));
  }`;

/**
 * Black rock for the canyon side's walls (IceWallView, on the same buffers as the ice): beds of colour at one height
 * through all walls, dark streaks where water ran down, snow on every ledge. aIceB = down in a joint, snow, the block's own number (0: drift), height over the foot.
 */
export function makeStoneMaterial(opts: { desktop: boolean }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  mat.name = 'black rock';
  mat.customProgramCacheKey = () => `black-rock-v1-${opts.desktop ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uIceSun: ICE_SKY.uIceSun, uCells: { value: snowCells() }, uGrain: { value: snowGrain() }, uStrata: STRATA_LEVEL });
    const varyings = /* glsl */ `
      varying vec4 vStoneB;
      varying vec3 vStoneP;
      varying vec3 vStoneW;
      varying vec3 vStoneN;
      varying float vStoneU;`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aIceB;\nattribute vec2 aIceU;${varyings}`)
      .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
        vStoneB = aIceB; vStoneU = aIceU.x; vStoneP = transformed;
        vStoneN = mat3(modelMatrix) * objectNormal;
        vStoneW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        ${varyings}
        uniform highp sampler2D uCells;
        uniform sampler2D uGrain;
        uniform vec3 uIceSun;
        uniform float uStrata;
        float stoneNoise(vec2 x) {
          vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          vec4 n = texelFetch(uCells, ivec2(i) & 255, 0);
          return mix(mix(n.x, n.y, f.x), mix(n.z, n.w, f.x), f.y);
        }
        ${STRATA_GLSL}
        ${WALL_SNOW_GLSL}`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec4 stoneB = clamp(vStoneB, 0.0, 1.0);
        vec3 stoneN = normalize(vStoneN), stoneV = normalize(cameraPosition - vStoneW);
        float stonePx = max(length(dFdx(vStoneP)), length(dFdy(vStoneP)));
        bool stoneFlat = vStoneU < -100.0;
        vec2 stoneUv = stoneFlat ? vStoneP.xz : vec2(vStoneU, vStoneP.y);
        vec3 stoneT = stoneFlat ? vec3(1.0, 0.0, 0.0) : normalize(vec3(-stoneN.z, 1e-4, stoneN.x));
        vec3 stoneG = texture2D(uGrain, stoneUv * vec2(0.17, 0.29)).rgb - 0.5;
        #ifndef STONE_LITE
        stoneG += (texture2D(uGrain, stoneUv * vec2(0.71, 0.93) + 0.37).rgb - 0.5) * 0.7;
        #endif
        float stoneOld = stoneNoise(vStoneP.xz * 0.16 + vStoneP.y * 0.05 + 7.0);
        // (the beds wave a little along a wall)
        float stoneY = vStoneW.y + uStrata + (stoneNoise(vStoneP.xz * 0.11) - 0.5) * 0.7 + stoneG.z * 0.12;
        vec4 bed = strata(stoneY, stonePx);
        // Thin layers in each bed.
        // Upright cracks, where the frost has got in: the face between them stands out a little.
        float split = stoneNoise(vec2(stoneUv.x * 0.9 + (stoneNoise(stoneUv * vec2(0.5, 0.22) + 3.0) - 0.5) * 1.6, floor(stoneY / 3.7) * 7.3)), crack = stoneFlat ? 0.0 : (1.0 - smoothstep(0.0, 0.05 + stonePx, abs(split - 0.5))) * (1.0 - smoothstep(0.1, 0.4, stonePx));
        float thin = stoneNoise(vec2(stoneY * 3.1, dot(vStoneP.xz, vec2(0.05, 0.04)))) - 0.5, thinOn = 1.0 - smoothstep(0.08, 0.25, stonePx);
        #ifndef STONE_LITE
        thin = thin * 0.7 + (stoneNoise(vec2(stoneY * 9.0, dot(vStoneP.xz, vec2(0.11, 0.07)) + 5.0)) - 0.5) * 0.6 * (1.0 - smoothstep(0.03, 0.09, stonePx));
        #endif
        vec3 stoneCol = bed.rgb * (1.0 + thin * 0.55 * thinOn) * (1.0 + stoneG.z * 0.7);
        stoneCol *= (0.84 + 0.32 * stoneOld) * (1.0 - 0.55 * crack);
        // Water has run down the face: wet black streaks, a pale bloom of lime and lichen beside them.
        float run = stoneNoise(vec2(stoneUv.x * 1.15, vStoneP.y * 0.07)) * 0.65 + stoneNoise(vec2(stoneUv.x * 3.4 + 9.0, vStoneP.y * 0.13)) * 0.35;
        float steep = 1.0 - smoothstep(0.25, 0.6, abs(stoneN.y));
        if (!stoneFlat) {
          stoneCol = mix(stoneCol, stoneCol * vec3(0.46, 0.46, 0.50), smoothstep(0.58, 0.82, run) * 0.75 * steep);
          stoneCol = mix(stoneCol, stoneCol * 1.15 + vec3(0.020, 0.019, 0.018), smoothstep(0.36, 0.18, run) * 0.55 * steep);
        }
        // Down in the joints hardly any light is left; under the ledges less.
        stoneCol *= mix(1.0, 0.24, stoneB.x) * (0.80 + 0.24 * bed.a);
        // Snow: what lies on it (cushion, drift), what stays on ledges, what is blown against the foot.
        // (On stone steeper than 50 degrees none stays: it lay on single triangles of a broken face, with hard edges.)
        float stoneSnow = max(stoneB.y, smoothstep(0.58, 0.72, stoneN.y + stoneG.z * 0.4 + (stoneOld - 0.5) * 0.2));
        stoneSnow = max(stoneSnow, smoothstep(1.0, 0.1, stoneB.w * 25.5 + (stoneNoise(stoneUv * 0.7 + 5.0) - 0.4) * 1.8) * 0.8);
        diffuseColor.rgb = mix(stoneCol, vec3(0.94, 0.96, 1.0), stoneSnow);`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        {
          vec2 t = stoneG.xy * vec2(0.9, 1.1) + vec2((split - 0.5) * 0.5, thin * 1.3 * thinOn);
          t *= mix(1.0, 0.3, stoneSnow);
          stoneN = normalize(stoneN - stoneT * t.x - (stoneFlat ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0)) * t.y);
          normal = normalize((viewMatrix * vec4(stoneN, 0.0)).xyz);
        }`)
      .replace('#include <opaque_fragment>', /* glsl */ `{
          float sunlit = smoothstep(0.01, 0.12, dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114)));
          float ndv = clamp(dot(stoneN, stoneV), 0.0, 1.0);
          vec3 snow = wallSnow(outgoingLight, sunlit, ndv, stoneV);
          // In the shade the snow under it lights the rock, not the blue sky alone: black stone keeps its shape there.
          vec3 rock = outgoingLight * mix(vec3(1.0), vec3(2.9, 2.75, 2.6) * (1.0 - 0.2 * stoneN.y), 1.0 - sunlit);
          // (and its fine glassy grain mirrors a little sky, more where one looks along the face)
          rock += vec3(0.020, 0.024, 0.034) * (0.35 + 1.8 * pow(1.0 - ndv, 3.0)) * (1.0 + stoneG.z * 1.6) * (1.0 - 0.8 * stoneB.x);
          // (By how much of the light is the snow's, not of the ground: black rock gives hardly any. By the ground the snow had a blue fringe.)
          outgoingLight = mix(rock, snow, min(1.0, stoneSnow * 0.96 / max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 1e-4)));
        }
        #include <opaque_fragment>`);
    if (!opts.desktop) shader.defines = { ...(shader.defines ?? {}), STONE_LITE: '' };
  };
  return mat;
}
