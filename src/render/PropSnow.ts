import * as THREE from 'three';
import { ICE_SKY, WALL_SNOW_GLSL } from './IceMaterial';
import { snowGrain } from './SnowGrain';

/** The colour that says "this is snow" on a painted prop. */
export const PROP_SNOW = 0xf2f5fa;

/**
 * Makes everything painted PROP_SNOW on a vertex-coloured material look like the snow of the slope it lies on: the
 * slope's own grain at its own places (SnowMaterial: change both together), dull, and white in the shade too.
 * Plain white paint came out as smooth blue plastic there, lit by nothing but the sky.
 */
export function snowOnProps<T extends THREE.MeshStandardMaterial>(mat: T): T {
  const c = new THREE.Color(PROP_SNOW);
  mat.customProgramCacheKey = () => 'prop-snow-v1';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uGrain: { value: snowGrain() }, uIceSun: ICE_SKY.uIceSun });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPropAt;\nvarying float vPropSnow;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vPropAt = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vPropSnow = step(distance(color.rgb, vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})), 0.01);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vPropAt;\nvarying float vPropSnow;\nuniform sampler2D uGrain;\nuniform vec3 uIceSun;\n${WALL_SNOW_GLSL}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.94, vPropSnow);')
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        {
          vec2 w = vPropAt.xz;
          const mat2 A = mat2(0.80, 0.60, -0.60, 0.80), B = mat2(0.94, -0.34, 0.34, 0.94);
          vec2 g = (texture2D(uGrain, w / 0.7).xy - 0.502) * 0.21 * (1.0 - smoothstep(6.0, 22.0, length(vViewPosition)));
          g += (texture2D(uGrain, A * w / 3.7).xy - 0.502) * A * 0.15 + (texture2D(uGrain, B * w / 23.0).xy - 0.502) * B * 0.20;
          normal = normalize(normal - (viewMatrix * vec4(g.x, 0.0, g.y, 0.0)).xyz * vPropSnow);
        }`)
      .replace('#include <opaque_fragment>', /* glsl */ `{
          vec3 eye = normalize(cameraPosition - vPropAt);
          float sunlit = smoothstep(0.01, 0.12, dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114)));
          outgoingLight = mix(outgoingLight, wallSnow(outgoingLight, sunlit, clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), eye), vPropSnow);
        }
        #include <opaque_fragment>`);
  };
  return mat;
}
