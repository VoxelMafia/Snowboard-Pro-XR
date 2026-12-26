import * as THREE from 'three';
import { Rng } from '../core/Rng';

const N = 256;

/** Rounded heads, packed close, over a square that repeats: how near each point is to the middle of its head, added to `out` times `amp`. */
function heads(out: Float32Array, freq: number, amp: number, rng: Rng): void {
  const px = new Float32Array(freq * freq), py = new Float32Array(freq * freq);
  for (let i = 0; i < px.length; i++) { px[i] = 0.1 + rng.next() * 0.8; py[i] = 0.1 + rng.next() * 0.8; }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x / N) * freq, v = (y / N) * freq, i = Math.floor(u), j = Math.floor(v);
    // (a soft greatest of the heads around: where two meet there is a fold, not a cut)
    let sum = 0;
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
      const k = ((b + freq) % freq) * freq + ((a + freq) % freq), dx = a + px[k]! - u, dy = b + py[k]! - v;
      sum += Math.exp(-9 * (dx * dx + dy * dy));
    }
    out[y * N + x]! += Math.min(1, Math.sqrt(sum)) * amp;
  }
}

/**
 * The tops of a sea of clouds, one repeating tile read at two sizes (CloudSea): RG = how they tilt, B = how
 * high they stand. Rounded heads on rounded heads, as the tops of stratocumulus are, with folds between.
 */
export function cloudTops(): THREE.DataTexture {
  const rng = new Rng(9176), h = new Float32Array(N * N);
  heads(h, 4, 1, rng); heads(h, 9, 0.55, rng); heads(h, 20, 0.26, rng); heads(h, 44, 0.11, rng);
  let lo = Infinity, hi = -Infinity;
  for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let i = 0; i < h.length; i++) h[i] = (h[i]! - lo) / (hi - lo);
  const px = new Uint8Array(N * N * 4), at = (x: number, y: number): number => h[((y + N) % N) * N + ((x + N) % N)]!, pack = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 127.5 + 127.5)));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = (y * N + x) * 4;
    px[k] = pack((at(x + 1, y) - at(x - 1, y)) * 0.5 * TILT);
    px[k + 1] = pack((at(x, y + 1) - at(x, y - 1)) * 0.5 * TILT);
    px[k + 2] = Math.round(at(x, y) * 255);
    px[k + 3] = 255;
  }
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
/** Tilt in the picture for a height of 1 per pixel. */
const TILT = 8;
