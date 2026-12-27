import { hash2, Rng } from '../core/Rng';

/**
 * The tumbled serac block as plain numbers: how it is cut and how it lies in the snow. The picture (render/Models,
 * TileBaker) and what the rider meets (FeaturePlacer) both come from here, so the ice is solid to its corners and
 * nowhere past them.
 */

/** Before it is cut the block is a cube of half size 1; its unit shape is that times SIZE, FOOT higher. */
export const SIZE = [0.95, 0.62, 0.8] as const, FOOT = 0.34;
/** The seed its one shape is cut with. */
export const SERAC_SEED = 11;

/** A flat cut: what lies beyond n * v = d is gone. */
export interface Cut { nx: number; ny: number; nz: number; d: number }

/** A slanted top and three snapped-off corners, each a clean fracture plane. */
export function seracCuts(rng: Rng): Cut[] {
  const cuts: Cut[] = [{ nx: (rng.next() - 0.5) * 0.5, ny: 1, nz: (rng.next() - 0.5) * 0.5, d: 0.82 }];
  for (let i = 0; i < 3; i++) {
    const sx = rng.next() < 0.5 ? -1 : 1, sz = rng.next() < 0.5 ? -1 : 1, sy = i === 2 ? -1 : 1;
    cuts.push({ nx: sx * (0.7 + rng.next() * 0.6), ny: sy * (0.6 + rng.next() * 0.6), nz: sz * (0.7 + rng.next() * 0.6), d: 1.25 + rng.next() * 0.25 });
  }
  for (const c of cuts) {
    const len = Math.hypot(c.nx, c.ny, c.nz);
    c.nx /= len; c.ny /= len; c.nz /= len;
  }
  return cuts;
}

/** What of a rock says how it lies (FeaturePlacer.Rock). */
interface Lying { s: number; l: number; scale: number; sx: number; sy: number; yaw: number; ice?: boolean | undefined }

/** Chance for one rock, the same for all who ask. */
export function rockHash(seed: number, r: Lying): number { return hash2(seed ^ 0x51c3, Math.round(r.s * 10) * 4099 + Math.round(r.l * 10)); }

/**
 * How deep a rock is bedded in the snow, m: on a steep face the downhill side of one set at the surface hangs in
 * the air, so it sinks by half the drop of the ground across its own width.
 */
export function bedded(r: Lying, height: (s: number, l: number) => number): number {
  const fall = Math.max(Math.abs(height(r.s + r.scale, r.l) - height(r.s - r.scale, r.l)), Math.abs(height(r.s, r.l + r.scale) - height(r.s, r.l - r.scale))) * 0.5;
  return r.scale * Math.min(0.8, 0.35 + (0.5 * fall) / Math.max(0.2, r.scale));
}

/** How a rock is tipped about x and z: outcrops cleave at natural bedding angles, ice blocks tumbled down and lie further askew. */
export function tipX(h: number, ice: boolean): number { return (((h >>> 4) & 63) / 63 - 0.5) * (ice ? 0.6 : 0.24); }
export function tipZ(h: number, ice: boolean): number { return (((h >>> 10) & 63) / 63 - 0.5) * (ice ? 0.6 : 0.24); }

/** A face that looks up at least this much is ridden on, any steeper one is a wall (also in SnowboardPhysics.touchRock). */
export const STANDS = 0.35;
/** A body over its feet: where its middle is and its head, m. */
const MIDDLE = 0.4, HEAD = 1.2;

/** The faces of a block as it lies in the world, four numbers each: the way out of it (x, y, z) and how far out it is. */
export type BlockFaces = Float64Array;

/** Block `r` as it is drawn, its middle over (x, z) and its unit shape's zero at height y (TileBaker). */
export function blockFaces(r: Lying, seed: number, x: number, y: number, z: number): BlockFaces {
  const h = rockHash(seed, r), a = tipX(h, true), b = r.yaw, c = tipZ(h, true);
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
  // (about z, then y, then x: the order of THREE.Euler)
  const m = [cb * cc, -cb * sc, sb, ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb, sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb];
  const kx = r.sx * SIZE[0], ky = r.sy * SIZE[1], kz = r.scale * SIZE[2], up = r.sy * FOOT;
  const mx = x + m[1]! * up, my = y + m[4]! * up, mz = z + m[7]! * up;
  const o = new Float64Array(CUTS.length * 4);
  CUTS.forEach((cut, i) => {
    const u = cut.nx / kx, v = cut.ny / ky, w = cut.nz / kz, len = Math.hypot(u, v, w);
    const nx = (m[0]! * u + m[1]! * v + m[2]! * w) / len, ny = (m[3]! * u + m[4]! * v + m[5]! * w) / len, nz = (m[6]! * u + m[7]! * v + m[8]! * w) / len;
    o[i * 4] = nx; o[i * 4 + 1] = ny; o[i * 4 + 2] = nz; o[i * 4 + 3] = cut.d / len + nx * mx + ny * my + nz * mz;
  });
  return o;
}
const CUTS: readonly Cut[] = [
  { nx: 1, ny: 0, nz: 0, d: 1 }, { nx: -1, ny: 0, nz: 0, d: 1 }, { nx: 0, ny: 0, nz: 1, d: 1 }, { nx: 0, ny: 0, nz: -1, d: 1 }, { nx: 0, ny: -1, nz: 0, d: 1 },
  ...seracCuts(new Rng(SERAC_SEED)),
];

/** Where a body meets a block. */
export interface BlockMeeting {
  /** The ice over (x, z): its height, and how high its top is there (more, beside a steep face). */
  y: number; top: number;
  /** The face the body is least deep in: the way out of it, and how far that is sideways, m. */
  nx: number; ny: number; nz: number; out: number;
  /** ... and how deep it is in behind that face, m. */
  deep: number;
}

/** Is a body of that radius, feet at (x, y, z), in the block (y -Infinity: at any height)? `over`: so far above it still counts, m. */
export function meetBlock(f: BlockFaces, x: number, y: number, z: number, radius: number, over: number, o: BlockMeeting): boolean {
  const any = y === -Infinity;
  let hi = Infinity, lo = -Infinity, top = Infinity, least = Infinity;
  for (let i = 0; i < f.length; i += 4) {
    const nx = f[i]!, ny = f[i + 1]!, nz = f[i + 2]!, flat = ny > STANDS, side = Math.sqrt(Math.max(0, 1 - ny * ny));
    const left = f[i + 3]! + (flat ? 0 : radius * side) - nx * x - nz * z;
    if (ny > 1e-6) { hi = Math.min(hi, left / ny); if (flat) top = Math.min(top, left / ny); }
    else if (ny < -1e-6) lo = Math.max(lo, left / ny);
    else if (left <= 0) return false;
    if (lo >= hi || (!any && (y > hi + over || y + HEAD < lo))) return false;
    if (any || ny < -STANDS) continue; // (nobody is let out through its underside)
    const deep = left - ny * (flat ? y : y + MIDDLE);
    if (deep < least) { least = deep; o.nx = side > 1e-6 ? nx / side : 0; o.ny = Math.max(0, ny); o.nz = side > 1e-6 ? nz / side : 0; o.out = Math.max(0, deep) / Math.max(0.3, side); }
  }
  o.y = hi; o.top = top; o.deep = any ? 0 : least;
  return true;
}
