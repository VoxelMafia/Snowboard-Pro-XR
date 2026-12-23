import * as THREE from 'three';
import { Rng } from '../core/Rng';

const N = 32;
let shared: THREE.Data3DTexture | null = null;

/**
 * Lumps of snow in the air: a block of noise that repeats in all three directions. RGB = which way it
 * gets thinner (the way a lump faces, 0.5 = none), A = how much snow is there.
 */
function airLumps(): THREE.Data3DTexture {
  if (shared) return shared;
  const h = new Float32Array(N * N * N), rng = new Rng(2207), ease = (t: number): number => t * t * (3 - 2 * t);
  for (let f = 4, amp = 1; f <= 16; f *= 2, amp *= 0.55) {
    const g = new Float32Array(f * f * f);
    for (let i = 0; i < g.length; i++) g[i] = rng.next() - 0.5;
    for (let z = 0, i = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
      const u = x * f / N, v = y * f / N, w = z * f / N, x0 = Math.floor(u), y0 = Math.floor(v), z0 = Math.floor(w);
      const a = ease(u - x0), b = ease(v - y0), c = ease(w - z0), x1 = (x0 + 1) % f, y1 = (y0 + 1) % f, z1 = (z0 + 1) % f;
      const row = (yy: number, zz: number): number => { const k = (zz * f + yy) * f, l = g[k + x0]!; return l + (g[k + x1]! - l) * a; };
      const near = row(y0, z0) + (row(y1, z0) - row(y0, z0)) * b, far = row(y0, z1) + (row(y1, z1) - row(y0, z1)) * b;
      h[i]! += (near + (far - near) * c) * amp;
    }
  }
  const px = new Uint8Array(N * N * N * 4), at = (x: number, y: number, z: number): number => h[(((z + N) % N) * N + ((y + N) % N)) * N + ((x + N) % N)]!;
  const pack = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 127.5 + 127.5)));
  for (let z = 0, k = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, k += 4) {
    px[k] = pack((at(x - 1, y, z) - at(x + 1, y, z)) * 1.6);
    px[k + 1] = pack((at(x, y - 1, z) - at(x, y + 1, z)) * 1.6);
    px[k + 2] = pack((at(x, y, z - 1) - at(x, y, z + 1)) * 1.6);
    px[k + 3] = pack(at(x, y, z) * 1.5);
  }
  const t = new THREE.Data3DTexture(px, N, N, N);
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return (shared = t);
}

/**
 * What everything thrown off the board has in common (SnowSpray's puffs, SnowSheet's wall): one field of
 * lumps standing in the air. Puffs that tear and shade each on its own are a heap of discs; torn and lit
 * along the same folds, neighbours grow together into one body of snow.
 */
export const airUniforms = (): Record<string, THREE.IUniform> => ({ uLumps: { value: airLumps() } });
export const AIR_GLSL = /* glsl */ `
uniform highp sampler3D uLumps;
/** The lumps at a place (render space, m): xyz = which way they face there, w = -1 (gap) .. 1 (thick). */
vec4 airLump(vec3 at) {
  vec4 big = texture(uLumps, at * 0.31), fine = texture(uLumps, at.zxy * 1.27 + 0.37);
  return vec4((big.xyz - 0.5) * 2.0 + (fine.yzx - 0.5) * 1.3, (big.w - 0.5) * 1.35 + (fine.w - 0.5) * 0.95);
}
`;
