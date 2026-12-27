import * as THREE from 'three';
import { drawInView } from './RoundView';

/**
 * The far range sorts its own ridges with depths of its own. The depth buffer begins a hand before the eye, so
 * where the range stands (4 to 15 km off) it tells depths only 15 to 270 m apart: rock towers, snow faces and
 * ridges behind each other took turns in front with every small turn of the view, and whole patches of snow
 * flickered. Here the range is drawn as if depth began OWN_NEAR metres off (well under a metre apart, all the way
 * out), and right after that its pixels are laid back to the depths of the scene, for all that is drawn later.
 */
const OWN_NEAR = 100, OWN_FAR = 60000;
/** Phones mark in this stencil bit where the range is to be seen (the powder patch uses the lowest). */
const MARK = 0x80;

/** For the end of the range's vertex shader. */
export const OWN_DEPTH_GLSL = `gl_Position.z = gl_Position.w * ${((OWN_FAR + OWN_NEAR) / (OWN_FAR - OWN_NEAR)).toFixed(7)} - ${((2 * OWN_FAR * OWN_NEAR) / (OWN_FAR - OWN_NEAR)).toFixed(4)};`;

/** The range's shape once more, only its depth in the scene and no colour. */
function depthOnly(range: THREE.Mesh, geometry: THREE.BufferGeometry, order: number, name: string): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    // (the place on the screen worked out just as the range does it: every sample it covers has to be met)
    vertexShader: `invariant gl_Position;
      void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    side: (range.material as THREE.Material).side, fog: false, colorWrite: false,
  }));
  m.name = name;
  m.frustumCulled = false;
  m.renderOrder = order;
  range.add(m);
  return m;
}

/**
 * Lays the range's pixels back once it is drawn (`range`: its material's vertex shader ends with OWN_DEPTH_GLSL).
 * Not sorted by depth, which is what fails out there, but by the order it is drawn in: the nearest last.
 */
export function layBack(range: THREE.Mesh): void {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', range.geometry.getAttribute('position'));
  // (the list as it was before drawInView wrote it down twice)
  g.setIndex(new THREE.BufferAttribute((range.geometry.index!.array as Uint32Array).slice(0, range.geometry.index!.count / 2), 1));
  const back = depthOnly(range, g, range.renderOrder + 0.1, 'range-back');
  back.material.depthFunc = THREE.AlwaysDepth;
  drawInView(back, true);
}

/**
 * The range drawn after everything solid (phones): first it marks where nothing solid hides it, and only there
 * it is drawn, sorted and laid back.
 */
export function afterSolids(range: THREE.Mesh, order: number): void {
  range.renderOrder = order;
  const back = range.getObjectByName('range-back') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  const mark = depthOnly(range, back.geometry, order - 0.1, 'range-mark'), on = { stencilWrite: true, stencilRef: MARK, stencilFuncMask: MARK, stencilWriteMask: MARK };
  mark.onBeforeRender = back.onBeforeRender;
  back.renderOrder = order + 0.1;
  Object.assign(mark.material, on, { stencilZPass: THREE.ReplaceStencilOp });
  Object.assign(range.material, on, { stencilFunc: THREE.EqualStencilFunc });
  Object.assign(back.material, on, { stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.ZeroStencilOp });
}
