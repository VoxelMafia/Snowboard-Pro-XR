// Two pieces of the terrain's own ice for the ice preview: a tunnel with walls, vault and mouths, and a
// serac face, with the vertex attributes TunnelMesher and TileBaker write (and none of their code).
import * as THREE from 'three';
import { valueNoise2 } from '../../src/core/Rng';
import type { SlopeSpline } from '../../src/terrain/SlopeSpline';

const s01 = (t: number): number => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
type Height = (s: number, l: number) => number;

function mesh(n: number, idx: number[], pos: Float32Array, nor: Float32Array | null, uv: Float32Array, rock: Float32Array, relief: Float32Array, color: Float32Array, mat: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry(), put = (k: string, a: Float32Array, w: number): void => void g.setAttribute(k, new THREE.BufferAttribute(a, w));
  put('position', pos, 3); put('uv', uv, 2); put('aRock', rock, 1); put('aRelief', relief, 2); put('color', color, 3); put('aPiste', new Float32Array(n), 1);
  if (nor) put('normal', nor, 3);
  g.setIndex(idx);
  if (!nor) g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

/** A tunnel along s from S0 to S1 at l = L: 7 m high, 9 m wide, its roof thin (1.2 m) in the middle. */
export const TUBE = { S0: 330, S1: 440, L: -75, R: 3.6, W: 4.6 } as const;
const deep = (s: number): number => 11.5 * s01((s - TUBE.S0) / 26) * s01((TUBE.S1 - s) / 26) - 3.2 * s01(1 - Math.abs(s - 385) / 9);
export const tubeFloor = (s: number): number => -deep(s);

/** Where the slope is open for the mouths, as SnowMaterial's holes take them (s0, s1, l0, l1). */
export function tubeHoles(): THREE.Vector4[] {
  const out: THREE.Vector4[] = [];
  for (let s = TUBE.S0; s < TUBE.S1; s += 2) {
    const d = deep(s + 1) - 0.25;
    if (d <= 0 || d >= 2 * TUBE.R) continue;
    const w = Math.sqrt(1 - (1 - d / TUBE.R) ** 2) * TUBE.W;
    out.push(new THREE.Vector4(s, s + 2, TUBE.L - w, TUBE.L + w));
  }
  return out;
}

export function tube(spline: SlopeSpline, height: Height, mat: THREE.Material): THREE.Mesh {
  const { S0, S1, L, R, W } = TUBE, step = 0.8, ns = Math.round((S1 - S0) / step), na = 40, n = (ns + 1) * (na + 1);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), rock = new Float32Array(n), relief = new Float32Array(n * 2), color = new Float32Array(n * 3), over = new Uint8Array(n), idx: number[] = [], w = new Float64Array(2);
  let m0 = S0, m1 = S1;
  while (deep(m0) < 2 * R) m0 += 0.5;
  while (deep(m1) < 2 * R) m1 -= 0.5;
  for (let i = 0, k = 0; i <= ns; i++) for (let j = 0; j <= na; j++, k++) {
    const s = S0 + i * step, a = (j / na) * Math.PI * 2, wide = 1 + 0.07 * valueNoise2(31, s / 6, Math.cos(a) * 2 + Math.sin(a) * 3);
    let x = W * Math.sin(a) * wide, y = (R - R * Math.cos(a)) * wide, nx = -Math.sin(a) / W, ny = Math.cos(a) / R;
    const bowl = 0.06 * x * x;
    if (y < bowl) { y = bowl; nx = -0.12 * x; ny = 1; }
    const nn = Math.hypot(nx, ny), h = height(s, L + x), yr0 = tubeFloor(s) + y, yr = Math.min(0, yr0);
    nx /= nn; ny /= nn; over[k] = yr0 > 0 ? 1 : 0;
    spline.toWorldXZ(s, L + x, w); pos.set([w[0]!, height(s, L) + (yr0 > 0 ? h - height(s, L) : yr0), w[1]!], k * 3);
    spline.toWorldXZ(s, L + x + 1, w); const dx = w[0]! - pos[k * 3]!, dz = w[1]! - pos[k * 3 + 2]!;
    nor.set([dx * nx, ny, dz * nx], k * 3);
    const wall = s01(y / 1.5) * s01((-yr - 0.5) / 2);
    uv.set([(L + x + (Math.atan2(x, Math.max(0.01, y)) * 3.5 - x) * wall) / 4, s / 4], k * 2);
    const under = s01(Math.min(s - m0, m1 - s) / 3), depth = s01((-yr - 0.8) / 2.6) * under, inside = s01((Math.min(s - m0, m1 - s) - 3) / 16) * depth, dim = 1 - 0.72 * inside;
    rock[k] = -0.95 * depth * (1 - s01((ny - 0.2) / 0.3));
    relief.set([(2 + s01((4 + yr) / 3) * (1 - s01((ny + 0.1) / 0.5))) * s01((-yr - 0.3) / 1.2) * under, -inside], k * 2);
    color.set([0.9 * dim * (1 - 0.25 * inside), 0.95 * dim * (1 - 0.1 * inside), dim], k * 3);
    if (i < ns && j < na) idx.push(k, k + na + 1, k + 1, k + 1, k + na + 1, k + na + 2);
  }
  // (what stands over the snow is not there; the way round is turned so that the inside shows)
  const keep: number[] = [], e = new THREE.Vector3(), f = new THREE.Vector3(), p = (v: number): THREE.Vector3 => new THREE.Vector3().fromArray(pos, v * 3);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t]!, b = idx[t + 1]!, c = idx[t + 2]!;
    if (over[a]! + over[b]! + over[c]! === 3) continue;
    e.subVectors(p(b), p(a)); f.subVectors(p(c), p(a)); e.cross(f);
    if (e.x * nor[a * 3]! + e.y * nor[a * 3 + 1]! + e.z * nor[a * 3 + 2]! >= 0) keep.push(a, b, c); else keep.push(a, c, b);
  }
  return mesh(n, keep, pos, nor, uv, rock, relief, color, mat);
}

/** A serac face 13 m high at s = 500, looking down the slope, on the terrain's own coarse grid. */
export const FACE = { S: 500, L: 40 } as const;
export function face(spline: SlopeSpline, height: Height, mat: THREE.Material): THREE.Mesh {
  const cell = 1.2, ns = 60, nl = 84, n = (ns + 1) * (nl + 1), pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), rock = new Float32Array(n), relief = new Float32Array(n * 2), color = new Float32Array(n * 3).fill(0.97), idx: number[] = [], w = new Float64Array(2);
  const rise = (s: number, l: number): number => {
    const u = s - FACE.S - valueNoise2(41, l / 9, 3) * 2.5, side = s01((27 - Math.abs(l - FACE.L)) / 8);
    return 13 * side * s01((u + 34) / 30) * (1 - s01(u / 3.6)) + 0.06;
  };
  for (let i = 0, k = 0; i <= ns; i++) for (let j = 0; j <= nl; j++, k++) {
    const s = FACE.S - 44 + i * cell, l = FACE.L - 50 + j * cell, u = s - FACE.S - valueNoise2(41, l / 9, 3) * 2.5;
    spline.toWorldXZ(s, l, w);
    pos.set([w[0]!, height(s, l) + rise(s, l) - 0.3 * s01((Math.abs(l - FACE.L) - 46) / 4), w[1]!], k * 3); uv.set([l / 4, s / 4], k * 2);
    const ice = u < -1.5 || u > 3.5 ? 0 : s01((27 - Math.abs(l - FACE.L)) / 5) * (0.85 + 0.3 * valueNoise2(141, s * 0.4, l * 0.3)) * (u < 0 ? 1 + u / 1.5 : 1 - s01((u - 1.5) / 2));
    rock[k] = -Math.min(1, ice);
    color[k * 3]! *= 1 - 0.3 * ice; color[k * 3 + 1]! *= 1 - 0.1 * ice;
    if (i < ns && j < nl) idx.push(k, k + 1, k + nl + 1, k + 1, k + nl + 2, k + nl + 1);
  }
  const m = mesh(n, idx, pos, null, uv, rock, relief, color, mat);
  m.castShadow = true;
  return m;
}

/** A frozen tarn 24 m across at (470, -40): snow, its rim of ice, shallow and deep water (aRock 0..-3). */
export function tarn(spline: SlopeSpline, height: Height, mat: THREE.Material): THREE.Mesh {
  const N = 40, cell = 0.8, n = (N + 1) * (N + 1), pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), rock = new Float32Array(n), idx: number[] = [], w = new Float64Array(2), y = height(470, -40) + 3;
  for (let i = 0, k = 0; i <= N; i++) for (let j = 0; j <= N; j++, k++) {
    const ds = (i - N / 2) * cell, dl = (j - N / 2) * cell, r = Math.hypot(ds, dl) / 12, wet = s01((1.15 - r) / 0.5);
    spline.toWorldXZ(470 + ds, -40 + dl, w);
    pos.set([w[0]!, y + 1.6 * s01((r - 0.95) / 0.35), w[1]!], k * 3); uv.set([(dl - 40) / 4, (470 + ds) / 4], k * 2);
    rock[k] = wet <= 0 ? 0 : -(wet < 0.3 ? wet / 0.3 : 1 + ((wet - 0.3) / 0.7) * (1 + s01((0.7 - r) / 0.5)));
    if (i < N && j < N) idx.push(k, k + 1, k + N + 1, k + 1, k + N + 2, k + N + 1);
  }
  return mesh(n, idx, pos, null, uv, rock, new Float32Array(n * 2), new Float32Array(n * 3).fill(0.97), mat);
}
