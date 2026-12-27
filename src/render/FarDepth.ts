import * as THREE from 'three';

/**
 * The far range sorts its own ridges with depths of its own. The depth buffer begins a hand before the eye, so
 * where the range stands (4 to 15 km off) it tells depths only 15 to 270 m apart: rock towers, snow faces and
 * ridges behind each other took turns in front with every small turn of the view, and whole patches of snow
 * flickered. Here the range is drawn as if depth began OWN_NEAR metres off (centimetres apart, all the way out),
 * and right after that its pixels are laid back to one depth, behind all snow and before the sky.
 */
const OWN_NEAR = 100, OWN_FAR = 60000;
/** That one depth: about seven of a 24-bit buffer's steps before its end, where sky, aurora and clouds are drawn. */
const BACK = 1 - 8e-7;
/** Phones mark in this stencil bit where the range is to be seen (the powder patch uses the low ones). */
const MARK = 0x80;

/** For the end of the range's vertex shader. */
export const OWN_DEPTH_GLSL = `gl_Position.z = gl_Position.w * ${((OWN_FAR + OWN_NEAR) / (OWN_FAR - OWN_NEAR)).toFixed(7)} - ${((2 * OWN_FAR * OWN_NEAR) / (OWN_FAR - OWN_NEAR)).toFixed(4)};`;

function flat(range: THREE.Mesh, order: number, name: string): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(range.geometry, new THREE.ShaderMaterial({
    // (the place on the screen worked out just as the range does it: every sample it covers has to be met)
    vertexShader: `invariant gl_Position;
      void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w * ${BACK.toFixed(8)}; }`,
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    side: (range.material as THREE.Material).side, fog: false, colorWrite: false, depthFunc: THREE.AlwaysDepth,
  }));
  m.name = name;
  m.frustumCulled = false;
  m.renderOrder = order;
  m.onBeforeRender = range.onBeforeRender; // (it draws the same part of the ring: drawInView)
  range.add(m);
  return m;
}

/** Lays the range's pixels back once it is drawn. `range`: its material's vertex shader ends with OWN_DEPTH_GLSL. */
export function layBack(range: THREE.Mesh): void {
  flat(range, range.renderOrder + 0.1, 'range-back');
}

/**
 * The range drawn after everything solid (phones): first it marks where nothing solid hides it, and only there
 * it is drawn, sorted and laid back.
 */
export function afterSolids(range: THREE.Mesh, order: number): void {
  range.renderOrder = order;
  const back = range.getObjectByName('range-back') as THREE.Mesh, mark = flat(range, order - 0.1, 'range-mark');
  back.renderOrder = order + 0.1;
  const m = mark.material, on = { stencilWrite: true, stencilRef: MARK, stencilFuncMask: MARK, stencilWriteMask: MARK };
  Object.assign(m, on, { depthFunc: THREE.LessEqualDepth, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
  Object.assign(range.material, on, { stencilFunc: THREE.EqualStencilFunc });
  Object.assign(back.material, on, { stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.ZeroStencilOp });
}
