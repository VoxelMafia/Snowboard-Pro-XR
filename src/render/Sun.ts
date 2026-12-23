import { Vector3 } from 'three';

/** Direction to the sun (its own file so the mountain thread can bake light without the sky). */
export const SUN_DIR = new Vector3(0.6, 0.25, -0.76).normalize();
/** What the sun's shadow map spans along the light, metres. */
export const SUN_NEAR = 1, SUN_FAR = 400;
