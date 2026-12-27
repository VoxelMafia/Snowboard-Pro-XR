import * as THREE from 'three';

/**
 * A stretch of the depth buffer for the far range alone. A depth buffer that begins at the player's eyes tells depths
 * 8 km away only 76 m apart (z * z / (near * 2^24)): ridges and rock towers there came through each other, others with
 * every turn of the head, and their snow flickered. So the last 1/256 of all depths is kept for the range, which counts
 * its own in it from a near of some hundred metres on: 1.7 m apart at 8 km in the same buffer, and nothing drawn twice.
 * Everything else shares what lies before it, so all ground hides the range; sky, clouds and aurora lie at its very end.
 * (Not three's logarithmic or reversed depth: the one writes depth in every pixel, the other is not on every device.)
 */
const FROM = 1 - 1 / 256;

/**
 * Vertex shader, after gl_Position of anything in the range, whose inner edge is `r0` metres of the mesh's own from the
 * viewer: its depth, counted from a near of 0.15 of that (nothing of it comes closer than that within 81 degrees of the view).
 */
export const farDepth = (r0: number): string => `gl_Position.z = gl_Position.w - ${(r0 * 0.3).toFixed(1)} * length(modelMatrix[0].xyz);`;

type Seen = Pick<THREE.Object3D, 'onBeforeRender' | 'onAfterRender'>;

/**
 * Drawn into the far stretch of the depths: the range itself, and whatever lies "at the far plane" (z = w). It is open
 * before the object's own onBeforeRender too: the sun's glare draws there, to see whether anything hides the sun.
 */
export function inFarDepths<T extends Seen>(o: T): T {
  const before = o.onBeforeRender;
  o.onBeforeRender = function (this: unknown, ...a): void { a[0].getContext().depthRange(FROM, 1); before.apply(this as never, a); };
  o.onAfterRender = (r): void => r.getContext().depthRange(0, FROM);
  return o;
}

/** Keeps the far stretch free in every picture of the scene: from after its shadow maps, which use all depths, to its end. */
export function keepFarDepths(scene: THREE.Scene): void {
  let ready: THREE.WebGLRenderer | null = null;
  scene.onBeforeRender = (r): void => {
    if (ready === r) return;
    ready = r;
    // (three calls nothing of ours between the shadow maps and the first object, so it is hung on to the former)
    const maps = r.shadowMap as unknown as { render(lights: unknown, of: THREE.Object3D, camera: THREE.Camera): void }, render = maps.render;
    maps.render = function (lights, of, camera): void {
      render.call(maps, lights, of, camera);
      if (of === scene) r.getContext().depthRange(0, FROM);
    };
  };
  scene.onAfterRender = (r): void => r.getContext().depthRange(0, 1);
}
