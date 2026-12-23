import type * as THREE from 'three';
import { airUniforms } from './SnowAir';

/** How much snow lies on the board and the shins, 0..1; read by every board and pair of pants. */
const SNOWED = { value: 0 };

/**
 * Snow gathers on a board that runs through powder (within a few seconds), is blown off on firm snow and
 * in the air, and a landing shakes half of it off. powder: how loose the snow under the board is, 0..1.
 */
export function snowOn(dt: number, powder: number, speed: number, airborne: boolean, landed: number): void {
  const want = airborne ? 0.3 : 0.25 + 0.75 * powder;
  const rate = want > SNOWED.value ? 0.35 * Math.min(1, speed / 6) : 0.12 * Math.min(1, speed / 10);
  SNOWED.value += (want - SNOWED.value) * Math.min(1, rate * dt);
  if (landed > 1) SNOWED.value *= 1 - 0.5 * Math.min(1, landed / 8);
}

export const snowedUniforms = (): Record<string, THREE.IUniform> => ({ ...airUniforms(), uSnowed: SNOWED });

/** `snowed(p, gather)`: is there snow at p (m)? gather 0..1: how well it holds there. Soft crumbly edges, 0 = bare. */
export const SNOWED_GLSL = /* glsl */ `
uniform float uSnowed;
float snowed(vec3 p, float gather) {
  float n = texture(uLumps, p * 3.1).w * 0.62 + texture(uLumps, p.zxy * 11.0 + 0.3).w * 0.38;
  float edge = 0.86 - 0.52 * uSnowed * gather, soft = max(0.07, 1.5 * fwidth(n)); // (no glitter from afar)
  return smoothstep(edge, edge + soft, n) * step(0.001, gather);
}`;
