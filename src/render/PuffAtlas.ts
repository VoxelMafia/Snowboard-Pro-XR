import * as THREE from 'three';
import { Rng } from '../core/Rng';
import { addTilingNoise } from './SnowGrain';

const TILE = 128;
/** Puffs in the picture, across and down. */
export const PUFFS = 2;
let shared: THREE.DataTexture | null = null;

/**
 * Four puffs of thrown snow with their light worked out beforehand, the way film and game smoke is
 * drawn ("six-way lighting"): each pixel knows how much light reaches it from every side of the
 * picture, so a flat sprite shades like a cloud under any sun. A = how much snow is there,
 * R = light left on average over the four sides, G = how much more comes from the right than from
 * the left, B = the same for above and below (both 0.5 = even). Light from the front and from
 * behind follows from the density alone. Worked out once, some 20 ms.
 */
export function puffAtlas(): THREE.DataTexture {
  if (shared) return shared;
  const n = TILE * PUFFS, px = new Uint8Array(n * n * 4), rng = new Rng(90125);
  const lumps = new Float32Array(TILE * TILE), bend = new Float32Array(TILE * TILE), grain = new Float32Array(TILE * TILE), d = new Float32Array(TILE * TILE);
  const light = [0, 1, 2, 3].map(() => new Float32Array(TILE * TILE));
  for (let v = 0; v < PUFFS * PUFFS; v++) {
    lumps.fill(0); bend.fill(0); grain.fill(0);
    for (let f = 3, a = 1; f <= 48; f *= 2, a *= 0.56) addTilingNoise(lumps, TILE, f, a, rng);
    addTilingNoise(bend, TILE, 3, 1, rng);
    addTilingNoise(grain, TILE, 64, 1, rng);
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const i = y * TILE + x, u = (x + 0.5) / TILE * 2 - 1, w = (y + 0.5) / TILE * 2 - 1;
      const r = Math.hypot(u, w) * (1 + bend[i]! * 0.5);
      const body = 1 - r * 1.22; // falls to nothing inside the tile
      const edge = Math.min(1, Math.max(0, (1 - Math.hypot(u, w)) * 5));
      d[i] = Math.min(1, Math.max(0, body * (1.15 + lumps[i]! * 1.5 + grain[i]! * 0.3) + lumps[i]! * 0.35)) * edge;
    }
    // Light from each side: what the snow on the way has not yet taken.
    const k = 5.5 / TILE;
    for (let a = 0; a < TILE; a++) {
      let l = 0, r = 0, b = 0, t = 0;
      for (let c = 0; c < TILE; c++) {
        const iL = a * TILE + c, iR = a * TILE + TILE - 1 - c, iB = c * TILE + a, iT = (TILE - 1 - c) * TILE + a;
        l += d[iL]!; r += d[iR]!; b += d[iB]!; t += d[iT]!;
        light[0]![iL] = Math.exp(-l * k); light[1]![iR] = Math.exp(-r * k); light[2]![iB] = Math.exp(-b * k); light[3]![iT] = Math.exp(-t * k);
      }
    }
    const ox = (v % PUFFS) * TILE, oy = Math.floor(v / PUFFS) * TILE;
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const i = y * TILE + x, to = ((oy + y) * n + ox + x) * 4;
      const l = light[0]![i]!, r = light[1]![i]!, b = light[2]![i]!, t = light[3]![i]!;
      px[to] = Math.round((l + r + b + t) * 63.75);
      px[to + 1] = Math.round(127.5 + (r - l) * 127.5);
      px[to + 2] = Math.round(127.5 + (t - b) * 127.5);
      px[to + 3] = Math.round(d[i]! * 255);
    }
  }
  const tex = new THREE.DataTexture(px, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return (shared = tex);
}
