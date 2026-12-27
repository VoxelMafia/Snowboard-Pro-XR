import type { HeightFn } from './Tunnels';

/**
 * Surface Nets in coordinates that follow a base height h(s, l): the snow for the tunnels
 * (TunnelMesher), their own floor for the halls under it (halls/HallMesher).
 *
 * The lattice is laid in (s, l, y') with y' = y - h(s, l), its points half a cell off the terrain
 * nodes in s and l and half a level off y' = 0. Surface Nets puts one vertex in each cell the
 * surface crosses and one quad across each crossed lattice edge. Where the field is the plain
 * heightfield (solid = -y'), every vertical edge crosses at y' = 0, so the cell round a terrain node
 * gets its vertex exactly on that node and the quad across a vertical edge is exactly the terrain
 * quad round it. Those vertices are the tile's own grid vertices (not copies), so the patch and the
 * grid are one mesh. Only where the tunnel's air reaches do new vertices go into the spare ones.
 *
 * Every lattice coordinate is global (a multiple of the cell), so two tiles meeting at a row compute
 * the same vertices there, and each face belongs to exactly one tile (the one owning its terrain
 * quad, row or column), as the grid's quads do.
 */
export interface TunnelBuffers {
  pos: Float32Array; normal: Float32Array; uv: Float32Array; piste: Float32Array;
  rock: Float32Array; relief: Float32Array; color: Float32Array;
  /** The kickers' marked edges, four bytes a vertex (terrain/Dye). */
  dye?: Uint8Array;
}

export interface TunnelTile {
  cell: number;
  s0: number; l0: number; ns: number; nl: number;
  ox: number; oy: number; oz: number; yBias: number;
  /** First spare vertex for the tunnel, and how many there are. */
  base: number; cap: number;
}

/** What a tile's patch came to. `qi0..qi1, qj0..qj1` (inclusive) are the grid quads it replaces. */
export interface TunnelPatch {
  verts: number; tris: number;
  qi0: number; qi1: number; qj0: number; qj1: number;
  /** Further boxes of grid quads replaced (qi0, qi1, qj0, qj1 each): the kickers' patches (KickerPatch). */
  more?: number[];
  /** Triangles of the kickers' patches as drawn from far off, written behind all of `tris` (KickerPatch); -1 or absent: none. */
  far?: number;
}

/** The lattice to mesh: the vertical edges a0..a1, b0..b1 (see `a` in SurfaceNets.lay) and the levels m0..m1, y' = (m + 0.5) cells. */
export interface NetBox {
  a0: number; a1: number; b0: number; b1: number; m0: number; m1: number;
  /** The field goes on past the box's first (-1) or last (1) row, where another mesh takes over: the ground above keeps the grid's own vertices there. 0: it ends within. */
  cut: -1 | 0 | 1;
}

/** Three corners' normals that add up to less than this (of 3) disagree. */
const THIN = 1.9;

/**
 * A vertex goes no further than so many cells to reach a sharp edge; the vertex of a cell with both the edge's sides in it so
 * many: a thin lip sticks out that far past the last crossing. (All that far, and two rows of them end up on the edge.)
 */
const EDGE_REACH = 0.75, LIP_REACH = 1.3;
/** From where `edge` is this much the side beyond a sharp edge has its own slope and no more of the edge's rounding, m. */
const EDGE_ROUND = 2;

/** How many sheets of surface one cell can hold. */
const SHEETS = 4;
/**
 * Which sheet of the surface each of a cell's 12 edges is crossed by, for every one of the 256 ways its 8 corners can lie in
 * snow or air (bit set: snow): 0..3, or -1 where the edge is not crossed. A wall thinner than a cell has two sheets in it, and
 * each needs a vertex of its own: with one for both, the wall's sides hung on the same points and stuck out through each other.
 * Corner q lies at (q & 1, q >> 1 & 1, q >> 2) in s, l and height; the edges are numbered as in `lay`.
 */
const SHEET_OF: Int8Array = (() => {
  const out = new Int8Array(256 * 12).fill(-1);
  const ends = Array.from({ length: 12 }, (_, e): readonly [number, number] => {
    const u = e & 1, v = (e >> 1) & 1, from = e < 4 ? u * 2 + v * 4 : e < 8 ? u + v * 4 : u + v * 2;
    return [from, from + (1 << (e >> 2))];
  });
  // Each face's edges: those with both ends on it.
  const faces = Array.from({ length: 6 }, (_, f) => { const on = (q: number): boolean => ((q >> (f >> 1)) & 1) === (f & 1); return ends.flatMap(([a, b], e) => (on(a) && on(b) ? [e] : [])); });
  for (let c = 0; c < 256; c++) {
    const snow = (q: number): boolean => ((c >> q) & 1) === 1, root = Array.from({ length: 12 }, (_, e) => e);
    const top = (e: number): number => (root[e] === e ? e : top(root[e]!));
    const cut = (e: number): boolean => snow(ends[e]![0]) !== snow(ends[e]![1]);
    for (const face of faces) {
      const x = face.filter(cut);
      if (x.length === 2) root[top(x[0]!)] = top(x[1]!);
      // (snow at two corners across from each other: it holds together, and the surface goes round each corner of air)
      if (x.length === 4) for (const e of x) for (const g of x) if (e < g && ends[e]!.some((q) => !snow(q) && ends[g]!.includes(q))) root[top(e)] = top(g);
    }
    const seen: number[] = [];
    for (let e = 0; e < 12; e++) if (cut(e)) { const r = top(e); if (!seen.includes(r)) seen.push(r); out[c * 12 + e] = seen.indexOf(r); }
  }
  return out;
})();

export const smooth01 = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

const W = new Float64Array(2);
const W2 = new Float64Array(2);

export abstract class SurfaceNets {
  private field = new Float32Array(0);
  private pure = new Uint8Array(0);
  private cellVert = new Int32Array(0);
  private readonly tri = new Int32Array(6);
  private readonly P = new Float64Array(3);
  private readonly D = new Float64Array(6);
  private readonly A = new Float64Array(3);
  private readonly B = new Float64Array(3);
  protected readonly N = new Float64Array(3);
  /** Each patch vertex's (s, l, height over the base), by its index past the tile's base. */
  private at = new Float64Array(0);
  /** Each patch vertex on a sharp edge: its second self for the edge's other side (0: none yet), else -1. */
  private twin = new Int32Array(0);

  constructor(protected readonly height: HeightFn, protected readonly toWorldXZ: (s: number, l: number, out: Float64Array) => void) {}

  /** Are there places where the ice is thinner than a cell? There a triangle is laid to be seen from both sides. */
  protected thin = false;
  /**
   * Are there walls only centimetres thin? A corner lands on either side of such a one, so it has one corner a cell for both,
   * and each triangle that folds over is turned round on its own.
   */
  protected blades = false;
  /** The field at (s, l, y') with the base h there: positive in snow and ice, negative in air. */
  protected abstract F(s: number, l: number, yr: number, h: number): number;
  /** Is the field f at y' just the plain base's? Between such points the grid's own vertices stand. */
  protected plain(f: number, yr: number): boolean { return Math.abs(f + yr) < 1e-6; }
  /**
   * Which side of a sharp edge of the field (s, l, y') lies on: 0 on the edge, NaN where there is none. A cell with such an
   * edge in it gets its vertex on that edge, so the edge is drawn as the line it is, whatever way it runs through the cells.
   * Where it is above 0, the side takes its light from its own slope right up to the edge (EDGE_ROUND).
   */
  protected edge(_s: number, _l: number, _yr: number, _h: number): number { return NaN; }
  /** The shading channels of the vertex v at (s, l, y), y' over the base; its normal is in N. */
  protected abstract paint(o: TunnelBuffers, v: number, s: number, l: number, y: number, yr: number): void;

  /** Meshes one box of a tile. Null when there is nothing in it, or it does not fit. */
  protected lay(t: TunnelTile, box: NetBox, out: TunnelBuffers, idx: Float32Array | Uint32Array): TunnelPatch | null {
    const { cell, s0, l0, ns, nl } = t, dz = cell;
    const { a0: A0, a1: A1, b0: B0, b1: B1, m0: M0, m1: M1 } = box;
    // Lattice point a lies at s = (I0 + a - 0.5) * cell: half-way between nodes a - 1 and a.
    const I0 = Math.round(s0 / cell), J0 = Math.round(l0 / cell);
    /** The row of cells at which the box is cut (in lattice samples). */
    const cutRow = box.cut < 0 ? 0 : box.cut > 0 ? A1 - A0 + 1 : -1;
    // Lattice samples: a in A0-1..A1+1, b in B0-1..B1+1. Cells: rows A0-1..A1, cols B0-1..B1.
    const NA = A1 - A0 + 3, NB = B1 - B0 + 3, NM = M1 - M0 + 1;
    const n = NA * NB * NM;
    if (this.field.length < n) { this.field = new Float32Array(n); this.pure = new Uint8Array(n); }
    const nc = (NA - 1) * (NB - 1) * (NM - 1) * SHEETS;
    if (this.cellVert.length < nc) this.cellVert = new Int32Array(nc);
    const field = this.field, pure = this.pure, cellVert = this.cellVert;
    const sOf = (la: number): number => (I0 + A0 - 1 + la - 0.5) * cell;
    const lOf = (lb: number): number => (J0 + B0 - 1 + lb - 0.5) * cell;
    const yOf = (lm: number): number => (M0 + lm + 0.5) * dz;
    let any = false;
    for (let la = 0; la < NA; la++) {
      const s = sOf(la);
      for (let lb = 0; lb < NB; lb++) {
        const l = lOf(lb), h = this.height(s, l);
        for (let lm = 0; lm < NM; lm++) {
          const yr = yOf(lm), f = this.F(s, l, yr, h), k = (la * NB + lb) * NM + lm;
          field[k] = f;
          const p = this.plain(f, yr) ? 1 : 0;
          pure[k] = p;
          if (!p) any = true;
        }
      }
    }
    if (!any) return null;
    cellVert.fill(-2, 0, nc);

    let verts = 0, tris = 0;
    const cap = t.cap, maxIdx = idx.length;
    if (this.at.length < cap * 3) this.at = new Float64Array(cap * 3);
    const vat = this.at;
    if (this.twin.length < cap) this.twin = new Int32Array(cap);
    const twin = this.twin;
    /** Vertex v's (s, l, height over the ground) into C at o: a patch vertex as laid, a grid vertex on its node. */
    const C = new Float64Array(3);
    const coordsAdd = (v: number): void => {
      if (v >= t.base) { C[0]! += vat[(v - t.base) * 3]!; C[1]! += vat[(v - t.base) * 3 + 1]!; C[2]! += vat[(v - t.base) * 3 + 2]!; return; }
      const i = Math.floor(v / nl);
      C[0]! += s0 + i * cell; C[1]! += l0 + (v - i * nl) * cell;
    };
    const NC = this.N;
    let overflow = false;
    const sample = (la: number, lb: number, lm: number): number => field[(la * NB + lb) * NM + lm]!;

    // The vertex of cell (node i, j; level m) for the sheet that crosses its edge `by`, in lattice-sample terms: la = i - A0 + 1, lb = j - B0 + 1.
    const vertexOf = (la: number, lb: number, lm: number, by: number): number => {
      let kind = 0;
      for (let q = 0; q < 8; q++) if (sample(la + (q & 1), lb + ((q >> 1) & 1), lm + (q >> 2)) > 0) kind |= 1 << q;
      const sheet = this.blades ? 0 : SHEET_OF[kind * 12 + by]!, c = ((la * (NB - 1) + lb) * (NM - 1) + lm) * SHEETS + sheet;
      const got = cellVert[c]!;
      if (got !== -2) return got;
      const i = la + A0 - 1, j = lb + B0 - 1;
      // The plain-ground cell round a node: that node's own grid vertex.
      if (M0 + lm === -1 && i >= 0 && i < ns && j >= 0 && j < nl) {
        let allPure = true;
        for (let q = 0; q < 8 && allPure; q++) {
          if (!pure[((la + (q & 1)) * NB + lb + ((q >> 1) & 1)) * NM + lm + (q >> 2)]) allPure = false;
        }
        if (allPure || (la === cutRow && this.ground(la, lb, lm, NB, NM))) { cellVert[c] = i * nl + j; return cellVert[c]!; }
      }
      // Surface Nets: the mean of the cell's edge crossings.
      let cs = 0, cl = 0, cy = 0, cn = 0;
      for (let e = 0; e < 12; e++) {
        const on = SHEET_OF[kind * 12 + e]!;
        if (on < 0 || (on !== sheet && !this.blades)) continue;
        const axis = e >> 2, u = e & 1, v = (e >> 1) & 1;
        let a0: number, b0: number, m0: number, a1: number, b1: number, m1: number;
        if (axis === 0) { a0 = 0; a1 = 1; b0 = b1 = u; m0 = m1 = v; }
        else if (axis === 1) { b0 = 0; b1 = 1; a0 = a1 = u; m0 = m1 = v; }
        else { m0 = 0; m1 = 1; a0 = a1 = u; b0 = b1 = v; }
        const f0 = sample(la + a0, lb + b0, lm + m0), f1 = sample(la + a1, lb + b1, lm + m1);
        const w = f0 / (f0 - f1);
        cs += a0 + (a1 - a0) * w; cl += b0 + (b1 - b0) * w; cy += m0 + (m1 - m0) * w; cn++;
      }
      if (verts >= cap) { overflow = true; cellVert[c] = -1; return -1; }
      const s = sOf(la + cs / cn), l = lOf(lb + cl / cn), yr = yOf(lm + cy / cn);
      const sharp = this.ontoEdge(s, l, yr, cell),
        P = sharp ? this.P : this.project(s, l, yr, cell * 0.5);
      const v = t.base + verts++;
      twin[v - t.base] = sharp ? 0 : -1;
      this.writeVertex(t, out, v, P[0]!, P[1]!, P[2]!);
      vat[(v - t.base) * 3] = P[0]!; vat[(v - t.base) * 3 + 1] = P[1]!; vat[(v - t.base) * 3 + 2] = P[2]!;
      cellVert[c] = v;
      return v;
    };

    const tri = this.tri;
    /**
     * One quad v0 v1 v2 v3 across a crossed lattice edge, facing from snow into air: laid in this order when the edge's first end
     * is in the snow, else turned round. That order alone says which way it faces, however it is bent: so any two triangles
     * agree at the edge they share, and the surface has no hole that a wrongly turned one would leave. (Not so with `blades`.)
     */
    const quad = (v0: number, v1: number, v2: number, v3: number, solidFirst: boolean): void => {
      if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
      if (tris * 3 + 6 > maxIdx) { overflow = true; return; }
      const pos = out.pos, nrm = out.normal;
      const cross = (a0: number, a1: number, b0: number, b1: number, rx: number, ry: number, rz: number): number => {
        const dx = pos[a1 * 3]! - pos[a0 * 3]!, dy = pos[a1 * 3 + 1]! - pos[a0 * 3 + 1]!, dz = pos[a1 * 3 + 2]! - pos[a0 * 3 + 2]!;
        const ex = pos[b1 * 3]! - pos[b0 * 3]!, ey = pos[b1 * 3 + 1]! - pos[b0 * 3 + 1]!, ez = pos[b1 * 3 + 2]! - pos[b0 * 3 + 2]!;
        return (dy * ez - dz * ey) * rx + (dz * ex - dx * ez) * ry + (dx * ey - dy * ex) * rz;
      };
      if (!solidFirst) { const k = v1; v1 = v3; v3 = k; }
      /** Twice the area of triangle p q r. */
      const area = (p: number, q: number, r: number): number => {
        const dx = pos[q * 3]! - pos[p * 3]!, dy = pos[q * 3 + 1]! - pos[p * 3 + 1]!, dz = pos[q * 3 + 2]! - pos[p * 3 + 2]!;
        const ex = pos[r * 3]! - pos[p * 3]!, ey = pos[r * 3 + 1]! - pos[p * 3 + 1]!, ez = pos[r * 3 + 2]! - pos[p * 3 + 2]!;
        return Math.hypot(dy * ez - dz * ey, dz * ex - dx * ez, dx * ey - dy * ex);
      };
      // Each triangle against the surface's own normals at its corners (the field's gradient, snow
      // to air): where the quad is bent, the crossing's lattice direction is too coarse a guide.
      const face = (p: number, q: number, r: number): number => {
        const rx = nrm[p * 3]! + nrm[q * 3]! + nrm[r * 3]!, ry = nrm[p * 3 + 1]! + nrm[q * 3 + 1]! + nrm[r * 3 + 1]!, rz = nrm[p * 3 + 2]! + nrm[q * 3 + 2]! + nrm[r * 3 + 2]!;
        const r2 = rx * rx + ry * ry + rz * rz;
        if (r2 > 4) {
          // (unless the triangle stands nearly edge-on to them: a sliver across a crease, where only
          // the field at its middle can tell which way it faces)
          const d = cross(p, q, p, r, rx, ry, rz), m = Math.sqrt(r2) * area(p, q, r);
          if (Math.abs(d) > 0.5 * m) return d;
        }
        // (corners that disagree: a feature sharper than a cell; the field's own gradient at the
        // triangle's middle decides)
        C[0] = 0; C[1] = 0; C[2] = 0;
        coordsAdd(p); coordsAdd(q); coordsAdd(r);
        const cs = C[0]! / 3, cl = C[1]! / 3, cy = this.height(cs, cl) + C[2]! / 3;
        this.toWorldXZ(cs, cl, W);
        this.normalAt(cs, cl, cy, W[0]!, W[1]!, NC);
        return cross(p, q, p, r, NC[0]!, NC[1]!, NC[2]!);
      };
      // The grid's own split (v0 v1 v3, v1 v2 v3), unless one of its triangles folds over into the
      // snow and none does with the other diagonal.
      const gridOk = face(v0, v1, v3) > 0 && face(v1, v2, v3) > 0;
      if (!gridOk && face(v0, v1, v2) > 0 && face(v0, v2, v3) > 0) {
        tri[0] = v0; tri[1] = v1; tri[2] = v2; tri[3] = v0; tri[4] = v2; tri[5] = v3;
      } else {
        tri[0] = v0; tri[1] = v1; tri[2] = v3; tri[3] = v1; tri[4] = v2; tri[5] = v3;
        if (!gridOk && this.blades) {
          if (face(v0, v1, v3) < 0) { tri[1] = v3; tri[2] = v1; }
          if (face(v1, v2, v3) < 0) { tri[4] = v3; tri[5] = v2; }
        }
      }
      for (let q = 0; q < 6; q++) idx[tris * 3 + q] = tri[q]!;
      tris += 2;
      // (thin ice, whose corners disagree about which way is out: no triangle there has a right side)
      if (this.thin) for (let q = 0; q < 6; q += 3) {
        const p = tri[q]!, r = tri[q + 1]!, w = tri[q + 2]!;
        if (tris * 3 + 3 > maxIdx || Math.hypot(nrm[p * 3]! + nrm[r * 3]! + nrm[w * 3]!, nrm[p * 3 + 1]! + nrm[r * 3 + 1]! + nrm[w * 3 + 1]!, nrm[p * 3 + 2]! + nrm[r * 3 + 2]! + nrm[w * 3 + 2]!) > THIN) continue;
        idx[tris * 3] = p; idx[tris * 3 + 1] = w; idx[tris * 3 + 2] = r;
        tris++;
      }
    };

    for (let la = 1; la < NA - 1; la++) {
      const a = la + A0 - 1;
      for (let lb = 1; lb < NB - 1; lb++) {
        const b = lb + B0 - 1;
        // Vertical edges (every one in the box: they are the terrain quads the patch replaces).
        if (a >= A0 && a <= A1 && b >= B0 && b <= B1) {
          for (let lm = 0; lm < NM - 1; lm++) {
            const f0 = sample(la, lb, lm), f1 = sample(la, lb, lm + 1);
            if ((f0 > 0) === (f1 > 0)) continue;
            // Cells round it: (a-1, b-1) (a-1, b) (a, b) (a, b-1), the grid's a, b, e, d.
            quad(vertexOf(la - 1, lb - 1, lm, 11), vertexOf(la - 1, lb, lm, 9), vertexOf(la, lb, lm, 8), vertexOf(la, lb - 1, lm, 10), f0 > 0);
          }
        }
      }
    }
    // Edges along s (lattice a to a+1 at node row a) and along l (b to b+1 at node column b).
    for (let la = 0; la < NA - 1; la++) {
      const a = la + A0 - 1;
      for (let lb = 0; lb < NB - 1; lb++) {
        const b = lb + B0 - 1;
        for (let lm = 1; lm < NM - 1; lm++) {
          if (lb >= 1 && a >= 0 && a <= ns - 2 && b >= 1 && b <= nl - 1) {
            const f0 = sample(la, lb, lm), f1 = sample(la + 1, lb, lm);
            if ((f0 > 0) !== (f1 > 0)) {
              quad(vertexOf(la, lb - 1, lm - 1, 3), vertexOf(la, lb - 1, lm, 1), vertexOf(la, lb, lm, 0), vertexOf(la, lb, lm - 1, 2), f0 > 0);
            }
          }
          if (la >= 1 && a >= 1 && a <= ns - 1 && b >= 0 && b <= nl - 2) {
            const f0 = sample(la, lb, lm), f1 = sample(la, lb + 1, lm);
            if ((f0 > 0) !== (f1 > 0)) {
              quad(vertexOf(la - 1, lb, lm - 1, 7), vertexOf(la, lb, lm - 1, 6), vertexOf(la, lb, lm, 4), vertexOf(la - 1, lb, lm, 5), f0 > 0);
            }
          }
        }
      }
    }
    // Along a sharp edge the light turns at once: the triangles beyond it get corners of their own there. (With one normal
    // for both sides the lit one ran out into the dark one, in teeth as long as the triangles happen to be.)
    for (let q = 0; q < tris && !overflow; q++) {
      let n = 0;
      for (let k = 0; k < 3; k++) { const v = idx[q * 3 + k]! - t.base; if (v >= 0 && twin[v]! >= 0) n++; }
      if (n === 0) continue;
      C.fill(0);
      for (let k = 0; k < 3; k++) coordsAdd(idx[q * 3 + k]!);
      const s = C[0]! / 3, l = C[1]! / 3, a = idx[q * 3]! * 3, b = idx[q * 3 + 1]! * 3, c = idx[q * 3 + 2]! * 3, p = out.pos, D = this.D;
      this.edgeSlope(s, l, this.height(s, l) + C[2]! / 3);
      this.toWorldXZ(s, l, W);
      this.toWorldAxes(s, l, W[0]!, W[1]!, D[0]!, D[1]!, D[2]!, NC);
      // (it lies beyond if it faces the way `edge` grows)
      const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!, vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
      if (!((uy * vz - uz * vy) * NC[0]! + (uz * vx - ux * vz) * NC[1]! + (ux * vy - uy * vx) * NC[2]! > 0)) continue;
      for (let k = 0; k < 3; k++) {
        const v = idx[q * 3 + k]! - t.base;
        if (v < 0 || twin[v]! < 0) continue;
        if (twin[v] === 0) {
          if (verts >= cap) { overflow = true; break; }
          const w = twin[v] = verts++;
          twin[w] = -1;
          for (let i = 0; i < 3; i++) vat[w * 3 + i] = vat[v * 3 + i]!;
          this.writeVertex(t, out, t.base + w, vat[v * 3]!, vat[v * 3 + 1]!, vat[v * 3 + 2]!, true);
        }
        idx[q * 3 + k] = t.base + twin[v]!;
      }
    }
    if (overflow) return null;
    return { verts, tris, qi0: A0 - 1, qi1: A1 - 1, qj0: B0 - 1, qj1: B1 - 1 };
  }

  /** Is the cell just the ground's surface, snow below and air above? */
  private ground(la: number, lb: number, lm: number, NB: number, NM: number): boolean {
    for (let q = 0; q < 4; q++) {
      const k = ((la + (q & 1)) * NB + lb + (q >> 1)) * NM + lm;
      if (!(this.field[k]! > 0) || this.field[k + 1]! > 0) return false;
    }
    return true;
  }

  /**
   * Pull a Surface Nets vertex (the mean of its cell's crossings) onto the surface itself: two Newton
   * steps down the field's gradient, each at most `reach` (so it stays in its cell's neighbourhood).
   * Without this the vault shows the lattice as fine ridges along the tube, which catch the light.
   */
  private project(s: number, l: number, yr: number, reach: number): Float64Array {
    const P = this.P, e = 0.15;
    for (let it = 0; it < 2; it++) {
      const f = this.F(s, l, yr, this.height(s, l));
      const gs = (this.F(s + e, l, yr, this.height(s + e, l)) - this.F(s - e, l, yr, this.height(s - e, l))) / (2 * e);
      const gl = (this.F(s, l + e, yr, this.height(s, l + e)) - this.F(s, l - e, yr, this.height(s, l - e))) / (2 * e);
      const h = this.height(s, l);
      const gy = (this.F(s, l, yr + e, h) - this.F(s, l, yr - e, h)) / (2 * e);
      const g2 = gs * gs + gl * gl + gy * gy;
      if (g2 < 1e-8) break;
      let k = f / g2;
      const step = Math.abs(k) * Math.sqrt(g2);
      if (step > reach) k *= reach / step;
      s -= gs * k; l -= gl * k; yr -= gy * k;
    }
    P[0] = s; P[1] = l; P[2] = yr;
    return P;
  }

  /**
   * Put a vertex onto the sharp edge that runs through its cell, if one does: Newton's steps toward where both the field and
   * `edge` are 0, by the shortest way. False (and P of no use) when there is none within reach of where it was.
   */
  private ontoEdge(s0: number, l0: number, yr0: number, cell: number): boolean {
    const P = this.P, D = this.D, e = 0.1;
    let far = 0;
    P[0] = s0; P[1] = l0; P[2] = yr0;
    for (let it = 0; it < 8; it++) {
      const s = P[0]!, l = P[1]!, y = P[2]!, h = this.height(s, l), r = this.edge(s, l, y, h);
      if (!(Math.abs(r) < 3 * cell)) return false;
      if (it === 0) far = cell * (Math.abs(r) < 0.35 * cell ? LIP_REACH : EDGE_REACH);
      const f = this.F(s, l, y, h);
      if (Math.abs(f) < 0.004 && Math.abs(r) < 0.01) return true;
      let ff = 0, fr = 0, rr = 0;
      for (let k = 0; k < 3; k++) {
        const ds = k === 0 ? e : 0, dl = k === 1 ? e : 0, dy = k === 2 ? e : 0;
        const ha = k < 2 ? this.height(s + ds, l + dl) : h, hb = k < 2 ? this.height(s - ds, l - dl) : h;
        const gf = (this.F(s + ds, l + dl, y + dy, ha) - this.F(s - ds, l - dl, y - dy, hb)) / (2 * e);
        const gr = (this.edge(s + ds, l + dl, y + dy, ha) - this.edge(s - ds, l - dl, y - dy, hb)) / (2 * e);
        D[k] = gf; D[k + 3] = gr; ff += gf * gf; fr += gf * gr; rr += gr * gr;
      }
      const det = ff * rr - fr * fr;
      if (!(det > 1e-4)) return false;
      const a = (f * rr - r * fr) / det, b = (r * ff - f * fr) / det;
      for (let k = 0; k < 3; k++) P[k] = P[k]! - a * D[k]! - b * D[k + 3]!;
      if (!(Math.max(Math.abs(P[0]! - s0), Math.abs(P[1]! - l0), Math.abs(P[2]! - yr0)) < far)) return false;
    }
    return false;
  }

  /** Field over real height y (for the gradient): G(s, l, y) = F(s, l, y - h(s, l)). */
  private G(s: number, l: number, y: number): number {
    const h = this.height(s, l);
    return this.F(s, l, y - h, h);
  }

  /** The surface's normal at (s, l, y) (scene x, z): down the field's gradient, snow to air, with the s and l axes taken to the world. */
  private normalAt(s: number, l: number, y: number, x: number, z: number, o: Float64Array): void {
    const e = 0.35;
    const gs = (this.G(s + e, l, y) - this.G(s - e, l, y)) / (2 * e);
    const gl = (this.G(s, l + e, y) - this.G(s, l - e, y)) / (2 * e);
    const gy = (this.G(s, l, y + e) - this.G(s, l, y - e)) / (2 * e);
    this.toWorldAxes(s, l, x, z, -gs, -gl, -gy, o);
  }

  /** The direction (gs, gl, gy) along s, l and the height at (s, l) (scene x, z), taken to the world, of length 1. */
  private toWorldAxes(s: number, l: number, x: number, z: number, gs: number, gl: number, gy: number, o: Float64Array): void {
    this.toWorldXZ(s + 1, l, W2);
    let tsx = W2[0]! - x, tsz = W2[1]! - z;
    const ts = Math.hypot(tsx, tsz) || 1; tsx /= ts; tsz /= ts;
    this.toWorldXZ(s, l + 1, W2);
    let tlx = W2[0]! - x, tlz = W2[1]! - z;
    const tl = Math.hypot(tlx, tlz) || 1; tlx /= tl; tlz /= tl;
    const nx = gs * tsx + gl * tlx, nz = gs * tsz + gl * tlz, nn = Math.hypot(nx, gy, nz) || 1;
    o[0] = nx / nn; o[1] = gy / nn; o[2] = nz / nn;
  }

  /** Which way `edge` grows at (s, l, y), and how fast, along s, l and the height: into D. */
  private edgeSlope(s: number, l: number, y: number): void {
    const e = 0.1;
    for (let k = 0; k < 3; k++) {
      const ds = k === 0 ? e : 0, dl = k === 1 ? e : 0, dy = k === 2 ? e : 0, ha = this.height(s + ds, l + dl), hb = this.height(s - ds, l - dl);
      // (no edge a step further: none that way)
      this.D[k] = (this.edge(s + ds, l + dl, y + dy - ha, ha) - this.edge(s - ds, l - dl, y - dy - hb, hb)) / (2 * e) || 0;
    }
  }

  /** `beyond`: on a sharp edge, seen from the side where `edge` is above 0: the normal is that side's own, from a little way in. */
  private writeVertex(t: TunnelTile, o: TunnelBuffers, v: number, s: number, l: number, yr: number, beyond = false): void {
    const h = this.height(s, l), y = h + yr;
    this.toWorldXZ(s, l, W);
    const x = W[0]!, z = W[1]!;
    o.pos[v * 3] = x - t.ox; o.pos[v * 3 + 1] = y - t.oy - t.yBias; o.pos[v * 3 + 2] = z - t.oz;
    const N = this.N;
    this.normalAt(s, l, y, x, z, N);
    if (beyond) {
      this.edgeSlope(s, l, y);
      const [gs, gl, gy] = this.D as unknown as [number, number, number], k = EDGE_ROUND / Math.max(0.5, gs * gs + gl * gl + gy * gy), A = this.A, B = this.B;
      const side = (k: number, o: Float64Array): void => {
        const s1 = s + gs * k, l1 = l + gl * k, P = this.project(s1, l1, y + gy * k - this.height(s1, l1), EDGE_ROUND);
        this.toWorldXZ(P[0]!, P[1]!, W);
        this.normalAt(P[0]!, P[1]!, this.height(P[0]!, P[1]!) + P[2]!, W[0]!, W[1]!, o);
      };
      side(-k, A); side(k, B);
      // (the wider the edge's angle, the rounder it stays: only a thin lip is a crease)
      const w = smooth01((0.2 - A[0]! * B[0]! - A[1]! * B[1]! - A[2]! * B[2]!) / 0.7);
      for (let i = 0; i < 3; i++) N[i] = N[i]! + (B[i]! - N[i]!) * w;
      const n = Math.hypot(N[0]!, N[1]!, N[2]!) || 1;
      for (let i = 0; i < 3; i++) N[i] = N[i]! / n;
    }
    o.normal[v * 3] = this.N[0]!; o.normal[v * 3 + 1] = this.N[1]!; o.normal[v * 3 + 2] = this.N[2]!;
    this.paint(o, v, s, l, y, yr);
  }
}
