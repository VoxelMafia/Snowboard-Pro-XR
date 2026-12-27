import * as THREE from 'three';

/**
 * The numbers of the bones each point hangs on, for the graphics card. Shaders read them as floats, so they are handed over
 * as floats: from whole numbers a browser on Direct3D has to make the shader a second time, at the first draw and on every
 * visit, and the picture stands still for it (0.04 to 0.17 s each). Half floats hold every whole number up to 2048.
 * (Read them back with getX and the like: three's getComponent gives the raw bits.)
 */
export function boneNumbers(of: ArrayLike<number>): THREE.Float16BufferAttribute {
  const half = new Uint16Array(of.length);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(of[i]!);
  return new THREE.Float16BufferAttribute(half, 4);
}
