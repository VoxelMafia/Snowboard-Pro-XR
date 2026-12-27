import { hash2 } from '../core/Rng';
import { SUN_DIR } from '../render/Sun';
import type { Feature, FeaturePlacer } from './FeaturePlacer';

/** Bare ice in the tiles' rock channel, negative: past -1 the snow shader begins to see open water. */
export const ICE_FULL = 0.9;

/**
 * Real ice on the cliffs you ride. The ground is a height grid: a cliff face under a metre deep
 * comes out of it as a ramp one or two cells long with ice painted down it. These are closed blocks
 * of glacier ice standing in front of that ramp along the lip: a vertical, broken wall with cracks
 * between the blocks, each block its own depth and lean.
 *
 * They are written into spare vertices at the end of the tile's own buffers (TileBaker), so a
 * cliff costs no extra draw call and nothing is touched while riding. Look only: the ground the
 * board rides and the boulders it can hit are unchanged.
 */
export interface CragBuffers {
  pos: Float32Array; normal: Float32Array; uv: Float32Array; piste: Float32Array;
  rock: Float32Array; relief: Float32Array; color: Float32Array;
}

export interface CragTile {
  seed: number;
  /** Grid cell of the mesh the blocks stand in front of, metres. */
  cell: number;
  s0: number; l0: number; tileLength: number; tileWidth: number;
  /** Anchor the tile's vertices are relative to, and the mesh's sink. */
  ox: number; oy: number; oz: number; yBias: number;
  /** First spare vertex and how many there are. */
  base: number; cap: number;
  /** The way to the sun there (default: today's slope's). */
  sun?: { x: number; y: number; z: number };
  /** Is the cliff there black rock (the canyon side), not ice? */
  sandy?: boolean;
}

/** Vertices one block takes: 12 triangles with the face broken at mid height, 8 without. */
export const cragBlockVerts = (fine: boolean): number => (fine ? 36 : 24);

const P = new Float64Array(8 * 3); // a block's corners, tile-relative
const W = new Float64Array(2), W2 = new Float64Array(2);
const N = new Float64Array(4 * 3); // the snow's normal at a brow's corners (0 to 3)
const S = new Float64Array(4 * 2); // and where in the snow they lie (s, l)

/** Writes the blocks of every cliff whose face lies in the tile. Returns the vertices written. */
export function cliffCrags(
  fp: FeaturePlacer, height: (s: number, l: number) => number, toWorldXZ: (s: number, l: number, out: Float64Array) => void,
  t: CragTile, out: CragBuffers,
): number {
  const fine = t.cell < 1.9, sun = t.sun ?? SUN_DIR;
  const per = cragBlockVerts(fine);
  const bw = fine ? 3 : 3.8;
  // The drawn ramp can reach this far past the lip: the wall has to stand in front of it.
  const ramp = 0.8 + t.cell * 0.9;
  let n = 0;

  const corner = (i: number, s: number, l: number, y: number): void => {
    toWorldXZ(s, l, W);
    P[i * 3] = W[0]! - t.ox; P[i * 3 + 1] = y - t.oy - t.yBias; P[i * 3 + 2] = W[1]! - t.oz;
  };
  let cx = 0, cy = 0, cz = 0, half = 1; // block centre, to turn normals outward, and half its height
  /** `ice`: how bare the triangle's corners are; one at the brow (0 to 3) is mostly under the snow that hangs over it. */
  const tri = (a: number, b: number, c: number, ice: number, s: number, l: number, snow = false): void => {
    const ax = P[a * 3]!, ay = P[a * 3 + 1]!, az = P[a * 3 + 2]!;
    const ux = P[b * 3]! - ax, uy = P[b * 3 + 1]! - ay, uz = P[b * 3 + 2]! - az;
    const vx = P[c * 3]! - ax, vy = P[c * 3 + 1]! - ay, vz = P[c * 3 + 2]! - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const mx = ax + (ux + vx) / 3 - cx, my = ay + (uy + vy) / 3 - cy, mz = az + (uz + vz) / 3 - cz;
    if (nx * mx + ny * my + nz * mz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    for (let q = 0; q < 3; q++) {
      const i = q === 0 ? a : q === 1 ? b : c, k = t.base + n;
      if (snow) { nx = N[i * 3]!; ny = N[i * 3 + 1]!; nz = N[i * 3 + 2]!; s = S[i * 2]!; l = S[i * 2 + 1]!; }
      // The same low-sun bake the snow around it gets (TileBaker).
      const lit = Math.min(1, Math.max(0, (nx * sun.x + ny * sun.y + nz * sun.z + 0.22) / 0.36)), sm = lit * lit * (3 - 2 * lit);
      out.pos[k * 3] = P[i * 3]!; out.pos[k * 3 + 1] = P[i * 3 + 1]!; out.pos[k * 3 + 2] = P[i * 3 + 2]!;
      out.normal[k * 3] = nx; out.normal[k * 3 + 1] = ny; out.normal[k * 3 + 2] = nz;
      out.uv[k * 2] = l / 4; out.uv[k * 2 + 1] = s / 4;
      out.piste[k] = 0;
      out.rock[k] = (t.sandy ? 1.2 : -ICE_FULL) * ice * (i < 4 ? 0.25 : 1);
      // How much ice the light comes through: little at the brow, which glows, a lot at the foot.
      out.relief[k * 2] = (cy - P[i * 3 + 1]!) / half * 0.8; out.relief[k * 2 + 1] = 0;
      out.color[k * 3] = 0.92 * (0.73 + 0.27 * sm); out.color[k * 3 + 1] = 0.94 * (0.81 + 0.19 * sm); out.color[k * 3 + 2] = 0.96;
      n++;
    }
  };

  /**
   * The snow at a brow's corner: the slope's own at the lip, bent over by `down` (metres a metre). Every block takes it from
   * the same ground, so the snow rolls over the edge in one piece: each lit flat as it lies, they were a row of plates.
   */
  const snowAt = (i: number, face: number, s: number, l: number, down: number): void => {
    toWorldXZ(face - 0.3, l, W); toWorldXZ(face - 1.9, l, W2);
    const ax = W[0]! - W2[0]!, az = W[1]! - W2[1]!, ay = height(face - 0.3, l) - height(face - 1.9, l) - down * 1.6;
    toWorldXZ(face - 0.3, l + 1.6, W); toWorldXZ(face - 0.3, l - 1.6, W2);
    const bx = W[0]! - W2[0]!, bz = W[1]! - W2[1]!, by = height(face - 0.3, l + 1.6) - height(face - 0.3, l - 1.6);
    let nx = by * az - bz * ay, ny = bz * ax - bx * az, nz = bx * ay - by * ax;
    const len = (Math.hypot(nx, ny, nz) || 1) * (ny < 0 ? -1 : 1);
    nx /= len; ny /= len; nz /= len;
    N[i * 3] = nx; N[i * 3 + 1] = ny; N[i * 3 + 2] = nz;
    S[i * 2] = s; S[i * 2 + 1] = l;
  };

  const k0 = Math.floor((t.s0 - 120) / fp.sectionLength), k1 = Math.floor((t.s0 + t.tileLength) / fp.sectionLength);
  for (let k = Math.max(0, k0); k <= k1; k++) {
    for (let b = fp.bandOf(t.l0); b <= fp.bandOf(t.l0 + t.tileWidth); b++) {
      const list: readonly Feature[] = fp.section(k, b);
      for (let fi = 0; fi < list.length; fi++) {
        const f = list[fi]!;
        if ((f.kind !== 'cliff' && f.kind !== 'rockBand') || f.height < 2.5 || f.ice) continue;
        const face = f.s + f.inRun;
        if (face < t.s0 || face >= t.s0 + t.tileLength) continue;
        const reach = f.width / 2 + (f.kind === 'cliff' ? 4 : 8);
        const b0 = Math.max(Math.ceil((f.lateral - reach) / bw), Math.ceil(t.l0 / bw - 0.5));
        const b1 = Math.min(Math.floor((f.lateral + reach) / bw) - 1, Math.ceil((t.l0 + t.tileWidth) / bw - 0.5) - 1);
        for (let bi = b0; bi <= b1; bi++) {
          if (n + per > t.cap) return n;
          // Seams between blocks: each line has its own place and its own tilt, shared by the two
          // blocks it parts, so the wall has no gaps and no two blocks are the same width.
          const hL = hash2(t.seed ^ 0x2b7d, f.id * 8191 + bi + 100000), hR = hash2(t.seed ^ 0x2b7d, f.id * 8191 + bi + 100001);
          const lL = bi * bw + ((hL & 255) / 255 - 0.5) * bw * 0.6, lR = (bi + 1) * bw + ((hR & 255) / 255 - 0.5) * bw * 0.6;
          const fL = lL + (((hL >>> 8) & 255) / 255 - 0.5) * 1.1, fR = lR + (((hR >>> 8) & 255) / 255 - 0.5) * 1.1;
          const lc = (lL + lR) / 2;
          const h = hash2(t.seed ^ 0x6c1f, f.id * 8191 + bi + 100000);
          const r1 = (h & 255) / 255, r2 = ((h >>> 8) & 255) / 255, r3 = ((h >>> 16) & 255) / 255, r4 = ((h >>> 24) & 255) / 255;
          // How far the block stands out: most sit back, one in four is a pillar well proud of the
          // wall. Each side has its own depth (the step between neighbours is a crack).
          const uf = ramp + 0.1 + 0.7 * r1 + (r4 > 0.75 ? 1.1 : 0);
          const ufL = uf + (r2 - 0.5) * 0.7, ufR = uf + (r3 - 0.5) * 0.7;
          // The brow slopes away under the line a rider flies off the lip.
          const slope = 0.5 + 0.4 * r4;
          // (Sunk well under the lip: the drawn snow is a chord between grid points and dips below the true curve.)
          const lipL = height(face - 0.3, lL) - 0.5, lipR = height(face - 0.3, lR) - 0.5;
          const topL = lipL - slope * ufL, topR = lipR - slope * ufR;
          const lean = (r2 - 0.55) * 0.9;
          const footL = height(face + ufL + lean, fL) - 0.7, footR = height(face + ufR + lean, fR) - 0.7;
          // Too little wall left where the drop fades out at the cliff's ends and in a band's gaps.
          if (topL - footL < 1.9 || topR - footR < 1.9) continue;
          const sm = face + uf * 0.5;
          corner(0, face - 0.3, lL, lipL); corner(1, face - 0.3, lR, lipR);        // back top
          corner(2, face + ufL, lL, topL); corner(3, face + ufR, lR, topR);         // front top
          corner(4, face + ufL + lean, fL, footL); corner(5, face + ufR + lean, fR, footR); // front foot
          corner(6, face - 0.3, fL, footL); corner(7, face - 0.3, fR, footR);       // back foot (in the hill)
          toWorldXZ(face + uf * 0.4, lc, W);
          cx = W[0]! - t.ox; cz = W[1]! - t.oz; cy = (lipL + footL) / 2 - t.oy - t.yBias; half = Math.max(1, Math.abs(lipL - footL) / 2 + 0.5);
          // Brow: ice where it is steep, a snow shelf where it is not.
          const snow = slope <= 0.8, brow = snow ? 0.12 : 1;
          if (snow) { snowAt(0, face, face - 0.3, lL, 0); snowAt(1, face, face - 0.3, lR, 0); snowAt(2, face, face + ufL, lL, 0.5); snowAt(3, face, face + ufR, lR, 0.5); }
          tri(0, 1, 3, brow, sm, lc, snow); tri(0, 3, 2, brow, sm, lc, snow);
          if (!fine) {
            tri(2, 3, 5, 1, sm, lc); tri(2, 5, 4, 1, sm, lc);
            tri(0, 2, 4, 1, sm, lL); tri(0, 4, 6, 1, sm, lL);
            tri(1, 3, 5, 1, sm, lR); tri(1, 5, 7, 1, sm, lR);
            continue;
          }
          // Fine blocks break the face at a slanting line part way down: a bulge or an undercut,
          // never a flat sheet. (The mid corners reuse slots 6 and 7 once the sides are drawn.)
          const midL = 0.25 + 0.5 * r3, midR = 0.25 + 0.5 * r1, bulge = (r2 - 0.4) * 1.3;
          tri(0, 2, 4, 1, sm, lL); tri(0, 4, 6, 1, sm, lL);
          tri(1, 3, 5, 1, sm, lR); tri(1, 5, 7, 1, sm, lR);
          corner(6, face + ufL + lean * midL + bulge, lL + (fL - lL) * midL, topL + (footL - topL) * midL);
          corner(7, face + ufR + lean * midR + bulge, lR + (fR - lR) * midR, topR + (footR - topR) * midR);
          tri(2, 3, 7, 1, sm, lc); tri(2, 7, 6, 1, sm, lc);
          tri(6, 7, 5, 1, sm, lc); tri(6, 5, 4, 1, sm, lc);
          // Close the sides out to the bulge.
          tri(2, 6, 4, 1, sm, lL); tri(3, 7, 5, 1, sm, lR);
        }
      }
    }
  }
  return n;
}
