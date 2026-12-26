import { Vector3 } from 'three';

/** Direction to the sun (its own file so the mountain thread can bake light without the sky). */
export const SUN_DIR = new Vector3(0.6, 0.25, -0.76).normalize();
/** The way to the sun as today's slope has it, whatever side is ridden: what the far range is lit by (it is turned with the sun). */
export const SUN_HOME = SUN_DIR.clone();
/**
 * On these sides of the giant mountain (MountainShape's faces) the sun stands over the way down, as it does over
 * today's slope, this many radians further round to the right. Left where it was it stood behind both of them,
 * and all their snow lay in the mountain's own shade.
 */
const BEFORE: Readonly<Record<number, number>> = { 2: 0.15, 3: -0.12 };
/** How far the sun is turned for a side that falls toward `heading`, radians clockwise from above (0: today's slope and the glacier). */
export function sunTurn(face: number, heading: number): number {
  const more = BEFORE[face];
  return more === undefined ? 0 : heading + more;
}
/** `from` turned like that. */
export function turnSun(from: Vector3, turn: number, out: Vector3): Vector3 {
  const c = Math.cos(turn), s = Math.sin(turn);
  return out.set(from.x * c - from.z * s, from.y, from.x * s + from.z * c);
}
/** What the sun's shadow map spans along the light, metres. */
export const SUN_NEAR = 1, SUN_FAR = 400;
