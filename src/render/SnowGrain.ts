import * as THREE from 'three';
import { Rng } from '../core/Rng';

const N = 256;
let shared: THREE.DataTexture | null = null;

/** Value noise that repeats after `freq` cells, sampled over the unit square into `out` (added, times `amp`). */
export function addTilingNoise(out: Float32Array, n: number, freq: number, amp: number, rng: Rng): void {
  const g = new Float32Array(freq * freq);
  for (let i = 0; i < g.length; i++) g[i] = rng.next() - 0.5;
  const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  for (let y = 0; y < n; y++) {
    const v = (y / n) * freq, y0 = Math.floor(v), fy = ease(v - y0), r0 = y0 * freq, r1 = ((y0 + 1) % freq) * freq;
    for (let x = 0; x < n; x++) {
      const u = (x / n) * freq, x0 = Math.floor(u), fx = ease(u - x0), x1 = (x0 + 1) % freq;
      const a = g[r0 + x0]! + (g[r0 + x1]! - g[r0 + x0]!) * fx, b = g[r1 + x0]! + (g[r1 + x1]! - g[r1 + x0]!) * fx;
      out[y * n + x]! += (a + (b - a) * fy) * amp;
    }
  }
}

/**
 * The fine relief of loose snow, one repeating tile read at several sizes (SnowMaterial): RG = how
 * the surface tilts, B = its height. Every octave tilts the snow about as much as the one before, so
 * it looks like snow from any distance. A texture and not noise worked out per pixel: the
 * graphics card averages it over the pixel, so the grain fades into the distance and never crawls.
 */
export function snowGrain(): THREE.DataTexture {
  if (shared) return shared;
  const rng = new Rng(4711), h = new Float32Array(N * N);
  for (let f = 5, k = 0; f <= 80; f *= 2, k++) addTilingNoise(h, N, f, Math.pow(f, -0.95) * (k === 0 ? 0.7 : 1), rng);
  const px = new Uint8Array(N * N * 4);
  const at = (x: number, y: number): number => h[((y + N) % N) * N + ((x + N) % N)]!;
  const pack = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 127.5 + 127.5)));
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const k = (y * N + x) * 4;
      px[k] = pack((at(x + 1, y) - at(x - 1, y)) * N * 0.5 * 0.22);
      px[k + 1] = pack((at(x, y + 1) - at(x, y - 1)) * N * 0.5 * 0.22);
      px[k + 2] = pack(at(x, y) * 3);
      px[k + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return (shared = t);
}

let cells: THREE.DataTexture | null = null;

/** Random numbers for the snow shader's noise: each texel holds the four corners of one cell, so a noise costs one read. Repeats after 256 cells. */
export function snowCells(): THREE.DataTexture {
  if (cells) return cells;
  const rng = new Rng(815), v = new Uint8Array(N * N), px = new Uint8Array(N * N * 4);
  for (let i = 0; i < v.length; i++) v[i] = Math.floor(rng.next() * 256);
  for (let y = 0; y < N; y++) {
    const r0 = y * N, r1 = ((y + 1) % N) * N;
    for (let x = 0; x < N; x++) {
      const k = (r0 + x) * 4, x1 = (x + 1) % N;
      px[k] = v[r0 + x]!; px[k + 1] = v[r0 + x1]!; px[k + 2] = v[r1 + x]!; px[k + 3] = v[r1 + x1]!;
    }
  }
  cells = new THREE.DataTexture(px, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  cells.needsUpdate = true;
  return cells;
}
