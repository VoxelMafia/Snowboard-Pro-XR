import type * as THREE from 'three';

/**
 * Deep-winter snow load for any vertex-coloured standard material: every surface that faces the
 * sky is buried in snow, with a ragged edge so it reads as settled powder rather than paint.
 * `threshold` is how far a face must tilt up before snow holds (0 = any upward face, 1 = flat tops
 * only). Works with instancing; costs one hash and a mix per pixel.
 */
export function addSnowCap<T extends THREE.MeshStandardMaterial>(mat: T, threshold: number, key: string): T {
  mat.customProgramCacheKey = () => `snowcap-${key}-${threshold}`;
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
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vCapUp;\nvarying vec3 vCapPos;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          vec3 capCell = floor(vCapPos * 3.0);
          float capN = fract(sin(dot(capCell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float up = gl_FrontFacing ? vCapUp : -vCapUp;
          float cap = smoothstep(${threshold.toFixed(2)}, ${(threshold + 0.22).toFixed(2)}, up + (capN - 0.5) * 0.22);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 1.0), cap);
        }`,
      );
  };
  return mat;
}
