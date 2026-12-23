import * as THREE from 'three';

/**
 * Trees make way for the view from behind: whatever part of a crown comes between the lens and the rider's
 * chest, or round the lens itself, is left out of the picture, with a grainy edge. So the camera can glide on
 * through a wood instead of cutting from gap to gap, and the rider is never lost behind branches. The shadow stays.
 */
/** Clear this far round the lens, and round the rider's chest, m; the grainy edge outside it, m. */
const AT_LENS = 1.15, AT_RIDER = 0.6, EDGE = 0.5;

/** Shared by every tree material: the lens (w = 1 while it counts), and the rider's chest, render space. */
const lens = { value: new THREE.Vector4(0, 0, 0, 0) }, rider = { value: new THREE.Vector3() };

/** Do trees make way at all? Set before the trees are built: not on a standalone headset, whose chip pays for every pixel left out. */
let able = true;
export function treesMakeWay(on: boolean): void { able = on; }

/** Look from `eye` at a rider standing at `board` (render space); null: nothing makes way (own eyes, headset). */
export function lookThrough(eye: THREE.Vector3 | null, board?: THREE.Vector3): void {
  if (!eye || !board) { lens.value.w = 0; return; }
  lens.value.set(eye.x, eye.y, eye.z, 1);
  rider.value.set(board.x, board.y + 1, board.z);
}

/** Let `mat` make way too. (Its own onBeforeCompile runs first.) */
export function makesWay<T extends THREE.Material>(mat: T): T {
  if (!able) return mat;
  const before = mat.onBeforeCompile.bind(mat), key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => `${key()}-makes-way`;
  mat.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms['uLens'] = lens;
    shader.uniforms['uChest'] = rider;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStands;')
      .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
        #ifdef USE_INSTANCING
        vStands = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
        vStands = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStands;\nuniform vec4 uLens;\nuniform vec3 uChest;')
      .replace('#include <clipping_planes_fragment>', /* glsl */ `#include <clipping_planes_fragment>
        if (uLens.w > 0.0) {
          vec3 sight = uChest - uLens.xyz, off = vStands - uLens.xyz;
          float along = clamp(dot(off, sight) / max(dot(sight, sight), 0.01), 0.0, 1.0);
          float open = (length(off - sight * along) - mix(${AT_LENS.toFixed(2)}, ${AT_RIDER.toFixed(2)}, along)) / ${EDGE.toFixed(2)};
          if (open < fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))))) discard;
        }`);
  };
  return mat;
}
