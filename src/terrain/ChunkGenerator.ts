import type { Vector3 } from 'three';
import { valueNoise2 } from '../core/Rng';
import type { SurfaceType } from '../physics/SurfaceModel';
import type { Ground, GroundSample } from './Ground';
import type { SlopeSpline } from './SlopeSpline';

export interface ChunkOptions {
  seed: number;
  /** Chunk length along s, metres. */
  chunkLength?: number;
  /** Piste width (lateral -w/2..w/2), metres. */
  width?: number;
  /** Grid spacing, metres. */
  cell?: number;
  /** Called once per freshly generated chunk so features can edit its heightfield. */
  decorate?: (chunk: TerrainChunk, gen: ChunkGenerator) => void;
  /** Per-point snow surface (open-world mix); defaults to the chunk's surface. */
  surfaceAt?: (s: number, l: number) => SurfaceType;
}

/**
 * Heightfield in spline-local (s, lateral) coordinates, stored as offsets from the centerline
 * height. FeaturePlacer (kickers, rails, rollers) will edit these grids directly.
 */
export class TerrainChunk {
  constructor(
    readonly index: number,
    readonly s0: number,
    readonly ns: number,
    readonly nl: number,
    readonly heights: Float32Array,
    public surface: SurfaceType,
  ) {}
}

export class ChunkGenerator implements Ground {
  readonly chunkLength: number;
  readonly width: number;
  readonly cell: number;
  private readonly chunks = new Map<number, TerrainChunk>();
  private readonly seed: number;
  private hintS = 0;
  /** Bumps whenever a chunk is generated (renderers use it to notice new data). */
  version = 0;

  /** Number of cached chunks (for leak checks). */
  get cachedChunks(): number {
    return this.chunks.size;
  }
  private readonly local = new Float64Array(2);

  constructor(readonly spline: SlopeSpline, opts: ChunkOptions) {
    this.seed = opts.seed >>> 0;
    this.chunkLength = opts.chunkLength ?? 32;
    this.width = opts.width ?? 200;
    this.cell = opts.cell ?? 1;
    this.decorate = opts.decorate;
    this.surfaceAt = opts.surfaceAt;
  }

  private readonly surfaceAt: ((s: number, l: number) => SurfaceType) | undefined;

  private readonly decorate: ((chunk: TerrainChunk, gen: ChunkGenerator) => void) | undefined;

  /** Half-width of the rideable descent; beyond it the terrain banks up into the valley walls. */
  get pisteHalfWidth(): number {
    return this.width * 0.45;
  }

  /** Base relief: lateral bowl + low-amplitude rolling noise. Deterministic per seed. */
  private baseOffset(s: number, l: number): number {
    const edge = Math.max(0, Math.abs(l) - this.pisteHalfWidth) / (this.width * 0.05);
    const bowl = edge * edge * 6 + valueNoise2(this.seed + 13, s * 0.05, l * 0.05) * 2 * Math.min(1, edge);
    const roll =
      valueNoise2(this.seed, s * 0.02, l * 0.02) * 1.2 +
      valueNoise2(this.seed + 7, s * 0.08, l * 0.08) * 0.25;
    return bowl + roll;
  }

  getChunk(index: number): TerrainChunk {
    let c = this.chunks.get(index);
    if (c) return c;
    const ns = Math.round(this.chunkLength / this.cell) + 1; // shared edge row -> seamless
    const nl = Math.round(this.width / this.cell) + 1;
    const hts = new Float32Array(ns * nl);
    const s0 = index * this.chunkLength;
    for (let i = 0; i < ns; i++) {
      for (let j = 0; j < nl; j++) {
        hts[i * nl + j] = this.baseOffset(s0 + i * this.cell, -this.width / 2 + j * this.cell);
      }
    }
    c = new TerrainChunk(index, s0, ns, nl, hts, 'groomer');
    this.chunks.set(index, c);
    this.decorate?.(c, this);
    this.version++;
    return c;
  }

  /** Drop chunks well behind the rider. */
  evictBefore(s: number): void {
    const keep = Math.floor(s / this.chunkLength) - 1;
    for (const k of this.chunks.keys()) if (k < keep) this.chunks.delete(k);
  }

  /** Heightfield offset at local (s, l), bilinear. Lateral is clamped to the piste. */
  offsetAt(s: number, l: number): number {
    const c = this.getChunk(Math.floor(Math.max(0, s) / this.chunkLength));
    const half = this.width / 2;
    const fi = (Math.max(0, s) - c.s0) / this.cell;
    const fj = (Math.min(half, Math.max(-half, l)) + half) / this.cell;
    const i = Math.min(c.ns - 2, Math.max(0, Math.floor(fi)));
    const j = Math.min(c.nl - 2, Math.max(0, Math.floor(fj)));
    const ti = fi - i;
    const tj = fj - j;
    const h = c.heights;
    const nl = c.nl;
    const a = h[i * nl + j]!;
    const b = h[i * nl + j + 1]!;
    const d = h[(i + 1) * nl + j]!;
    const e = h[(i + 1) * nl + j + 1]!;
    return (a + (b - a) * tj) * (1 - ti) + (d + (e - d) * tj) * ti;
  }

  heightLocal(s: number, l: number): number {
    return this.spline.y(s) + this.offsetAt(s, l);
  }

  sample(x: number, z: number, out: GroundSample): GroundSample {
    const loc = this.spline.project(x, z, this.hintS, this.local);
    const s = loc[0]!;
    const l = loc[1]!;
    this.hintS = Math.max(0, s);
    out.height = this.heightLocal(s, l);
    this.normalLocal(s, l, out.normal);
    out.surface = this.surfaceAt ? this.surfaceAt(s, l) : this.getChunk(Math.floor(Math.max(0, s) / this.chunkLength)).surface;
    return out;
  }

  /** World-space unit normal from local finite differences. */
  normalLocal(s: number, l: number, out: Vector3): Vector3 {
    const e = 0.25;
    const sp = this.spline;
    // dh per horizontal metre along the fall line (s is arc length, horizontal = s*cos(pitch)).
    const dhdx = (this.heightLocal(s + e, l) - this.heightLocal(s - e, l)) / (2 * e * Math.cos(sp.pitch(s)));
    const dhdl = (this.heightLocal(s, l + e) - this.heightLocal(s, l - e)) / (2 * e);
    const hd = sp.heading(s);
    const tx = Math.sin(hd), tz = -Math.cos(hd); // downhill (horizontal)
    const rx = Math.cos(hd), rz = Math.sin(hd); // lateral (horizontal)
    // n = Tl x Ts, Tl=(rx,dhdl,rz), Ts=(tx,dhdx,tz)
    const nx = dhdl * tz - rz * dhdx;
    const ny = rz * tx - rx * tz;
    const nz = rx * dhdx - dhdl * tx;
    return out.set(nx, ny, nz).normalize();
  }
}
