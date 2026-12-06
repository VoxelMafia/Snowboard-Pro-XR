import type * as THREE from 'three';

/**
 * Deep-winter snow load for any vertex-coloured standard material: upward-facing surfaces hold
 * pillowy settled powder with an organic wind-drifted edge (smooth multi-scale 3D noise instead of
 * blocky cells) and a faint cool shadow along the snow lip. Works with instancing.
 */
/**
 * dome: the snow line follows the rounded overall shape of the object (direction from its middle)
 * as much as its facets, so a faceted boulder carries one soft pillow of snow instead of a few
 * white triangles.
 */
export function addSnowCap<T extends THREE.MeshStandardMaterial>(mat: T, threshold: number, key: string, dome = false): T {
  mat.customProgramCacheKey = () => `snowcap-v3-${key}-${threshold}-${dome}`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vCapUp;\nvarying vec3 vCapPos;')
      .replace(
        '#include <project_vertex>',
        /* glsl */ `#include <project_vertex>
        {
          vec4 capW = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
          capW = instanceMatrix * capW;
          #endif
          vCapPos = (modelMatrix * capW).xyz;
          // transformedNormal is in view space; rotate it back to world to find "up".
          vCapUp = normalize((vec4(transformedNormal, 0.0) * viewMatrix).xyz).y;
          ${dome ? `{
            vec4 capD = vec4(normalize(position - vec3(0.0, 0.25, 0.0)), 0.0);
            #ifdef USE_INSTANCING
            capD = instanceMatrix * capD;
            #endif
            vCapUp = mix(vCapUp, normalize((modelMatrix * capD).xyz).y, 0.7);
          }` : ''}
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying float vCapUp;
        varying vec3 vCapPos;
        float capHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        float capNoise3(vec3 x) {
          vec3 i = floor(x), f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(capHash(i), capHash(i + vec3(1, 0, 0)), f.x), mix(capHash(i + vec3(0, 1, 0)), capHash(i + vec3(1, 1, 0)), f.x), f.y),
            mix(mix(capHash(i + vec3(0, 0, 1)), capHash(i + vec3(1, 0, 1)), f.x), mix(capHash(i + vec3(0, 1, 1)), capHash(i + vec3(1, 1, 1)), f.x), f.y),
            f.z
          );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          float capN = capNoise3(vCapPos * 2.1) * 0.65 + capNoise3(vCapPos * 6.7) * 0.35;
          float up = gl_FrontFacing ? vCapUp : -vCapUp;
          float edge = up + (capN - 0.5) * 0.30;
          float cap = smoothstep(${threshold.toFixed(2)}, ${(threshold + 0.20).toFixed(2)}, edge);
          // Subtle cool shadow rim right under the overhanging snow lip.
          float lipShade = smoothstep(${(threshold - 0.08).toFixed(2)}, ${threshold.toFixed(2)}, edge) * (1.0 - cap);
          diffuseColor.rgb *= 1.0 - lipShade * 0.18;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 1.0), cap);
        }`,
      );
  };
  return mat;
}
