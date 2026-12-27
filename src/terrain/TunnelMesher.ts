import { BLEND, TUBE_W, type HeightFn, type Tunnel, type Tunnels } from './Tunnels';

/**
 * Surface Nets for the tunnels, in terrain-following coordinates.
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

const W = new Float64Array(2);
const W2 = new Float64Array(2);

function smooth01(x: number): number { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); }

export class TunnelMesher {
  private field = new Float32Array(0);
  private pure = new Uint8Array(0);
  private cellVert = new Int32Array(0);
  private colH = new Float64Array(0);
  private readonly list: Tunnel[] = [];
  private readonly tri = new Int32Array(6);
  private readonly P = new Float64Array(3);
  private readonly N = new Float64Array(3);
  /** Each patch vertex's (s, l, height over the ground), by its index past the tile's base. */
  private at = new Float64Array(0);

  constructor(private readonly tunnels: Tunnels, private readonly height: HeightFn, private readonly toWorldXZ: (s: number, l: number, out: Float64Array) => void) {}

  /** The field at (s, l, y') with the ground h there: positive in snow and ice, negative in air. */
  private F(s: number, l: number, yr: number, h: number): number {
    return this.tunnels.solid(s, l, yr, h, this.list, this.height);
  }

  /**
   * Mesh the tunnels reaching into a tile. Writes vertices from `t.base`, triangle indices into
   * `idx` (grid vertices by their own index). Returns null when no tunnel reaches the tile, or when
   * the patch would not fit (then the tile keeps its plain grid).
   */
  mesh(t: TunnelTile, out: TunnelBuffers, idx: Float32Array): TunnelPatch | null {
    const { cell, s0, l0, ns, nl } = t;
    const s1 = s0 + (ns - 1) * cell, l1 = l0 + (nl - 1) * cell;
    const list = this.tunnels.within(s0, s1, l0, l1, this.list);
    if (list.length === 0) return null;
    // Lattice point a lies at s = (I0 + a - 0.5) * cell: half-way between nodes a - 1 and a.
    const I0 = Math.round(s0 / cell), J0 = Math.round(l0 / cell);
    let sLo = Infinity, sHi = -Infinity, lLo = Infinity, lHi = -Infinity;
    for (const tn of list) {
      const reach = this.tunnels.reachOf(tn);
      sLo = Math.min(sLo, tn.sa - reach + this.tunnels.halfWidth(tn) - 2 * cell); sHi = Math.max(sHi, tn.sb + reach - this.tunnels.halfWidth(tn) + 2 * cell);
      lLo = Math.min(lLo, tn.l - reach - 2 * cell); lHi = Math.max(lHi, tn.l + reach + 2 * cell);
    }
    // Vertical lattice edges (terrain quads) the patch covers: a in A0..A1, b in B0..B1.
    const A0 = Math.max(1, Math.floor((sLo - s0) / cell)), A1 = Math.min(ns - 1, Math.ceil((sHi - s0) / cell));
    const B0 = Math.max(1, Math.floor((lLo - l0) / cell)), B1 = Math.min(nl - 1, Math.ceil((lHi - l0) / cell));
    if (A0 > A1 || B0 > B1) return null;
    const dz = cell;
    let deepest = 0;
    for (const tn of list) deepest = Math.max(deepest, this.tunnels.maxDepth(tn));
    const M0 = -Math.ceil((deepest + BLEND + 2) / dz) - 1, M1 = 1; // lattice levels y' = (m + 0.5) dz
    // Lattice samples: a in A0-1..A1+1, b in B0-1..B1+1. Cells: rows A0-1..A1, cols B0-1..B1.
    const NA = A1 - A0 + 3, NB = B1 - B0 + 3, NM = M1 - M0 + 1;
    const n = NA * NB * NM;
    if (this.field.length < n) { this.field = new Float32Array(n); this.pure = new Uint8Array(n); }
    if (this.colH.length < NA * NB) this.colH = new Float64Array(NA * NB);
    const nc = (NA - 1) * (NB - 1) * (NM - 1);
    if (this.cellVert.length < nc) this.cellVert = new Int32Array(nc);
    const field = this.field, pure = this.pure, colH = this.colH, cellVert = this.cellVert;
    const sOf = (la: number): number => (I0 + A0 - 1 + la - 0.5) * cell;
    const lOf = (lb: number): number => (J0 + B0 - 1 + lb - 0.5) * cell;
    const yOf = (lm: number): number => (M0 + lm + 0.5) * dz;
    let any = false;
    for (let la = 0; la < NA; la++) {
      const s = sOf(la);
      for (let lb = 0; lb < NB; lb++) {
        const l = lOf(lb), h = this.height(s, l);
        colH[la * NB + lb] = h;
        for (let lm = 0; lm < NM; lm++) {
          const yr = yOf(lm), f = this.F(s, l, yr, h), k = (la * NB + lb) * NM + lm;
          field[k] = f;
          const p = Math.abs(f + yr) < 1e-6 ? 1 : 0;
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

    // The vertex of cell (node i, j; level m) in lattice-sample terms: la = i - A0 + 1, lb = j - B0 + 1.
    const vertexOf = (la: number, lb: number, lm: number): number => {
      const c = (la * (NB - 1) + lb) * (NM - 1) + lm;
      const got = cellVert[c]!;
      if (got !== -2) return got;
      const i = la + A0 - 1, j = lb + B0 - 1;
      // The plain-ground cell round a node: that node's own grid vertex.
      if (M0 + lm === -1 && i >= 0 && i < ns && j >= 0 && j < nl) {
        let allPure = true;
        for (let q = 0; q < 8 && allPure; q++) {
          if (!pure[((la + (q & 1)) * NB + lb + ((q >> 1) & 1)) * NM + lm + (q >> 2)]) allPure = false;
        }
        if (allPure) { cellVert[c] = i * nl + j; return cellVert[c]!; }
      }
      // Surface Nets: the mean of the cell's edge crossings.
      let cs = 0, cl = 0, cy = 0, cn = 0;
      for (let e = 0; e < 12; e++) {
        const axis = e >> 2, u = e & 1, v = (e >> 1) & 1;
        let a0: number, b0: number, m0: number, a1: number, b1: number, m1: number;
        if (axis === 0) { a0 = 0; a1 = 1; b0 = b1 = u; m0 = m1 = v; }
        else if (axis === 1) { b0 = 0; b1 = 1; a0 = a1 = u; m0 = m1 = v; }
        else { m0 = 0; m1 = 1; a0 = a1 = u; b0 = b1 = v; }
        const f0 = sample(la + a0, lb + b0, lm + m0), f1 = sample(la + a1, lb + b1, lm + m1);
        if ((f0 > 0) === (f1 > 0)) continue;
        const w = f0 / (f0 - f1);
        cs += a0 + (a1 - a0) * w; cl += b0 + (b1 - b0) * w; cy += m0 + (m1 - m0) * w; cn++;
      }
      if (cn === 0) { cellVert[c] = -1; return -1; }
      if (verts >= cap) { overflow = true; cellVert[c] = -1; return -1; }
      const P = this.project(sOf(la + cs / cn), lOf(lb + cl / cn), yOf(lm + cy / cn), cell * 0.5);
      const v = t.base + verts++;
      this.writeVertex(t, out, v, P[0]!, P[1]!, P[2]!);
      vat[(v - t.base) * 3] = P[0]!; vat[(v - t.base) * 3 + 1] = P[1]!; vat[(v - t.base) * 3 + 2] = P[2]!;
      cellVert[c] = v;
      return v;
    };

    const tri = this.tri;
    const P0 = new Float64Array(3), P1 = new Float64Array(3);
    const latticePoint = (la: number, lb: number, lm: number, o: Float64Array): void => {
      const s = sOf(la), l = lOf(lb);
      this.toWorldXZ(s, l, W);
      o[0] = W[0]!; o[1] = colH[la * NB + lb]! + yOf(lm); o[2] = W[1]!;
    };
    /** One quad v0 v1 v2 v3 (cyclic) across a crossed lattice edge, facing from snow into air. */
    const quad = (v0: number, v1: number, v2: number, v3: number, solidFirst: boolean,
      la0: number, lb0: number, lm0: number, la1: number, lb1: number, lm1: number): void => {
      if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
      if (tris * 3 + 6 > maxIdx) { overflow = true; return; }
      latticePoint(la0, lb0, lm0, P0); latticePoint(la1, lb1, lm1, P1);
      const sgn = solidFirst ? 1 : -1;
      const ax = (P1[0]! - P0[0]!) * sgn, ay = (P1[1]! - P0[1]!) * sgn, az = (P1[2]! - P0[2]!) * sgn;
      // Facing from snow into air by the quad as a whole (its diagonals' cross), wound to match.
      const pos = out.pos, nrm = out.normal;
      const cross = (a0: number, a1: number, b0: number, b1: number, rx: number, ry: number, rz: number): number => {
        const dx = pos[a1 * 3]! - pos[a0 * 3]!, dy = pos[a1 * 3 + 1]! - pos[a0 * 3 + 1]!, dz = pos[a1 * 3 + 2]! - pos[a0 * 3 + 2]!;
        const ex = pos[b1 * 3]! - pos[b0 * 3]!, ey = pos[b1 * 3 + 1]! - pos[b0 * 3 + 1]!, ez = pos[b1 * 3 + 2]! - pos[b0 * 3 + 2]!;
        return (dy * ez - dz * ey) * rx + (dz * ex - dx * ez) * ry + (dx * ey - dy * ex) * rz;
      };
      if (cross(v0, v2, v1, v3, ax, ay, az) < 0) { const k = v1; v1 = v3; v3 = k; }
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
      // snow: then the other diagonal; and a triangle that folds either way is turned round on its
      // own. (A folded triangle is culled from the tunnel side and showed as a hole in its wall.)
      const gridOk = face(v0, v1, v3) > 0 && face(v1, v2, v3) > 0;
      if (!gridOk && face(v0, v1, v2) > 0 && face(v0, v2, v3) > 0) {
        tri[0] = v0; tri[1] = v1; tri[2] = v2; tri[3] = v0; tri[4] = v2; tri[5] = v3;
      } else {
        tri[0] = v0; tri[1] = v1; tri[2] = v3; tri[3] = v1; tri[4] = v2; tri[5] = v3;
        if (!gridOk) {
          if (face(v0, v1, v3) < 0) { tri[1] = v3; tri[2] = v1; }
          if (face(v1, v2, v3) < 0) { tri[4] = v3; tri[5] = v2; }
        }
      }
      for (let q = 0; q < 6; q++) idx[tris * 3 + q] = tri[q]!;
      tris += 2;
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
            quad(vertexOf(la - 1, lb - 1, lm), vertexOf(la - 1, lb, lm), vertexOf(la, lb, lm), vertexOf(la, lb - 1, lm),
              f0 > 0, la, lb, lm, la, lb, lm + 1);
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
              quad(vertexOf(la, lb - 1, lm - 1), vertexOf(la, lb, lm - 1), vertexOf(la, lb, lm), vertexOf(la, lb - 1, lm),
                f0 > 0, la, lb, lm, la + 1, lb, lm);
            }
          }
          if (la >= 1 && a >= 1 && a <= ns - 1 && b >= 0 && b <= nl - 2) {
            const f0 = sample(la, lb, lm), f1 = sample(la, lb + 1, lm);
            if ((f0 > 0) !== (f1 > 0)) {
              quad(vertexOf(la - 1, lb, lm - 1), vertexOf(la, lb, lm - 1), vertexOf(la, lb, lm), vertexOf(la - 1, lb, lm),
                f0 > 0, la, lb, lm, la, lb + 1, lm);
            }
          }
        }
      }
    }
    if (overflow) return null;
    return { verts, tris, qi0: A0 - 1, qi1: A1 - 1, qj0: B0 - 1, qj1: B1 - 1 };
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
    this.toWorldXZ(s + 1, l, W2);
    let tsx = W2[0]! - x, tsz = W2[1]! - z;
    const ts = Math.hypot(tsx, tsz) || 1; tsx /= ts; tsz /= ts;
    this.toWorldXZ(s, l + 1, W2);
    let tlx = W2[0]! - x, tlz = W2[1]! - z;
    const tl = Math.hypot(tlx, tlz) || 1; tlx /= tl; tlz /= tl;
    let nx = -(gs * tsx + gl * tlx), ny = -gy, nz = -(gs * tsz + gl * tlz);
    const nn = Math.hypot(nx, ny, nz) || 1; nx /= nn; ny /= nn; nz /= nn;
    o[0] = nx; o[1] = ny; o[2] = nz;
  }

  private writeVertex(t: TunnelTile, o: TunnelBuffers, v: number, s: number, l: number, yr: number): void {
    const h = this.height(s, l), y = h + yr;
    this.toWorldXZ(s, l, W);
    const x = W[0]!, z = W[1]!;
    o.pos[v * 3] = x - t.ox; o.pos[v * 3 + 1] = y - t.oy - t.yBias; o.pos[v * 3 + 2] = z - t.oz;
    this.normalAt(s, l, y, x, z, this.N);
    const ny = this.N[1]!;
    o.normal[v * 3] = this.N[0]!; o.normal[v * 3 + 1] = ny; o.normal[v * 3 + 2] = this.N[2]!;
    // Texture: across the floor by l as the grid has it; up the walls and over the vault unrolled
    // round the tube (else the snow's grain would stream down the walls in long streaks).
    const tn0 = this.tunnels.nearest(s, l, this.list);
    let u = l, under = 0;
    if (tn0) {
      const route = this.tunnels.routeNear(tn0, s, l);
      const floor = this.tunnels.floorAt(tn0, s, this.height, l, route), ra = this.tunnels.at(tn0, route, s), c = ra.c, w = ra.w;
      const wall = smooth01((y - floor) / 1.5) * smooth01((-yr - 0.5) / 2);
      u = l + (c + Math.atan2(l - c, Math.max(0.01, y - floor)) * TUBE_W - l) * wall;
      // (under the vault, between its mouths: the rounded rims outside it face the open sky)
      under = (1 - smooth01((Math.abs(l - c) - w - 0.5) / 2)) * smooth01(this.tunnels.fromMouth(tn0, s) / 3);
    }
    o.uv[v * 2] = u / 4; o.uv[v * 2 + 1] = s / 4;
    o.piste[v] = 0;
    // Inside: blue glacier ice on walls and vault; the ridden floor stays snow. The ice is the
    // ordinary ice channel (aRock 0..-1); aRelief.x says it is a tunnel's (2..3: glossy, banded,
    // glowing as far past 2 as the roof is thin enough for daylight to come through it). Both fade
    // in smoothly from the mouths' rims, so no triangle mixes two kinds of surface.
    const depth = smooth01((-yr - 0.8) / 2.6) * under;
    const ice = depth * (1 - smooth01((ny - 0.2) / 0.3)); // (the floor and its banked powder U stay snow)
    const glow = smooth01((4 - -yr) / 3) * (1 - smooth01((ny + 0.1) / 0.5));
    o.rock[v] = -0.95 * ice;
    o.relief[v * 2] = (2 + glow) * smooth01((-yr - 0.3) / 1.2) * under;
    // Darker the further in from the mouths (Quest draws no shadows): deep blue dusk inside.
    const tn = this.tunnels.nearest(s, l, this.list);
    const inside = tn ? smooth01((this.tunnels.fromMouth(tn, s) - 3) / 16) * depth : 0;
    // (and how far in, as aRelief.y below 0, which no open snow has: past the mouths the sun's
    // light is cut, but not on the rims round them, open to the sky)
    o.relief[v * 2 + 1] = -inside;
    const dim = 1 - 0.72 * inside;
    o.color[v * 3] = 0.9 * dim * (1 - 0.25 * inside);
    o.color[v * 3 + 1] = 0.95 * dim * (1 - 0.1 * inside);
    o.color[v * 3 + 2] = dim;
  }
}
