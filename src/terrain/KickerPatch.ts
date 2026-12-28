import { wedgeHalf } from './BackcountryKickers';
import type { FeaturePlacer } from './FeaturePlacer';
import { packDye } from './Dye';
import type { LipRows } from './LipRows';
import type { TunnelBuffers, TunnelPatch, TunnelTile } from './TunnelMesher';

/**
 * A kicker as part of the snow itself: over its wedge the tile's grid is laid finer, from the same
 * height the rider rides (FeaturePlacer's), so the walls stand crisp and the lip reads, in the
 * terrain's own mesh, material and normals. Nothing is drawn on top of the snow.
 *
 * The patch replaces a box of the grid's quads (the tunnel patch's slots and index box, see
 * TunnelMesher). Its corner nodes are the grid's own vertices; the fine nodes on the box's edge lie
 * on the grid's edges, interpolated between their two grid vertices exactly as the coarse quad
 * outside draws that edge, so the patch and the grid meet with no crack (the box keeps a margin of
 * plain ground round the wedge, where the fine and the coarse surface agree anyway).
 *
 * Where a kicker stands across the border of two tiles, both lay their half of it finer and the box ends on that border
 * in mid-wedge. There the edge is laid finer too, by the same rule and so on the same points in both tiles: with the
 * grid's own vertices alone (one every 1.6 or 2 m) a notch ran through the whole kicker, walls, lip line and all.
 */

/** Spacing the fine grid aims for, metres (fine enough for a wall falling over KICKER_WALL). */
const FINE = 0.3;
/**
 * Far off (`far` of `mesh`) rows and columns of the fine grid are left out while no point of it then lies further
 * from the drawn surface than this, metres, each way. Under a pixel of the headset (a 25th of a degree) from 22 m
 * on; tiles change at 33 to 45 m.
 */
const FAR_ERR = 0.015;
/** And while the light on it stays (the normals within this of the drawn surface's, as a length), and the packed snow's edge. */
const FAR_TURN = 0.06, FAR_PACK = 0.08, FAR_DYE = 16;
/** Boxes laid finer in one tile at most, a tunnel's and the kickers' (each its own). */
export const MAX_BOXES = 6;
const W = new Float64Array(2);
const W2 = new Float64Array(2);
const E = new Float32Array(4);
/** Two steps of 0.1 m that differ by more than this lie either side of an edge, m. */
const BREAK = 0.12;

/** The same along a tile's border: whatever room a tile has left for its inside, the one beyond lays the same points there. */
const RIM = 0.4;
const rimOf = (cell: number): number => Math.max(2, Math.round(cell / RIM));

/** New vertices, and triangles at most, of a box of Ni x Nj grid quads laid n times as fine, `rim` of whose sides' quads lie on the tile's border, each cut in m. */
const vertsOf = (Ni: number, Nj: number, n: number, rim: number, m: number): number => (Ni * n - 1) * (Nj * n - 1) + rim * (m - 1);
const trisOf = (Ni: number, Nj: number, n: number, m: number): number => Ni * n * Nj * n * 2 + 2 * (Ni + Nj) * (n + m);

export class KickerPatcher {
  /** Fine node -> vertex index, reused. */
  private node = new Int32Array(0);
  private readonly boxes = new Float64Array(MAX_BOXES * 4);
  /** The rim of the box being laid, side after side (`rimFrom`: where each begins): vertices, and how far along the side each lies, in fine nodes. */
  private rim = new Int32Array(0);
  private rimAt = new Float64Array(0);
  private readonly rimFrom = new Int32Array(5);
  /** How many of the boxes, the first ones, hold a full-sized kicker (the flow lines' small poppers come after them). */
  private big = 0;
  /** The far list while the boxes are laid, how much of it is written (-1: it is not wanted), and the rows and columns of a box it keeps. */
  private farList = new Float32Array(0);
  private farN = -1;
  private keep = new Uint8Array(0);
  private rows = new Int32Array(0);
  private cols = new Int32Array(0);

  constructor(
    private readonly features: FeaturePlacer,
    private readonly height: (s: number, l: number) => number,
    private readonly toWorldXZ: (s: number, l: number, out: Float64Array) => void,
    /** Rows laid along the lips, the fine ones too. */
    private readonly lips: LipRows | null = null,
  ) {}

  /** Grid-quad boxes (qi0, qi1, qj0, qj1) round every kicker's wedge in the tile, overlapping ones merged. */
  private collect(t: TunnelTile, avoid: TunnelPatch | null): number {
    const { cell, s0, l0, ns, nl } = t, fp = this.features;
    const s1 = s0 + (ns - 1) * cell, l1 = l0 + (nl - 1) * cell, B = this.boxes;
    const room = MAX_BOXES - (avoid ? 1 + (avoid.more?.length ?? 0) / 4 : 0);
    let nb = 0;
    this.big = 0;
    // (the big kickers first: a popper beside one takes only what they leave)
    for (let small = 0; small < 2; small++) for (let k = Math.floor(s0 / fp.sectionLength) - 1; k <= Math.floor(s1 / fp.sectionLength); k++) {
      for (let b = fp.bandOf(l0) - 1; b <= fp.bandOf(l1) + 1; b++) {
        for (const f of fp.kickers(k, b)) {
          if (f.runIn === undefined || (f.flow !== undefined) !== (small === 1) || nb >= room) continue;
          const hw = wedgeHalf(f), lip = f.s + f.inRun;
          // The grid quads round the wedge (ramp, walls, lip face) with a cell of plain ground round them.
          const qi0 = Math.max(0, Math.floor((f.s + f.runIn - cell - s0) / cell)), qi1 = Math.min(ns - 2, Math.floor((lip + 0.8 + cell - s0) / cell));
          const qj0 = Math.max(0, Math.floor((f.lateral - hw - cell - l0) / cell)), qj1 = Math.min(nl - 2, Math.floor((f.lateral + hw + cell - l0) / cell));
          if (qi0 > qi1 || qj0 > qj1) continue;
          // (where a tunnel's patch re-lays the quads already, the kicker keeps to the tunnel's surface)
          if (avoid && (qi0 <= avoid.qi1 && avoid.qi0 <= qi1 && qj0 <= avoid.qj1 && avoid.qj0 <= qj1 || inMore(avoid, qi0, qi1, qj0, qj1))) continue;
          if (small === 0) this.big = nb + 1;
          B[nb * 4] = qi0; B[nb * 4 + 1] = qi1; B[nb * 4 + 2] = qj0; B[nb * 4 + 3] = qj1; nb++;
        }
      }
    }
    // (two boxes sharing quads become one: each quad is re-laid by one patch only)
    for (let merged = true; merged;) {
      merged = false;
      for (let a = 0; a < nb && !merged; a++) for (let c = a + 1; c < nb && !merged; c++) {
        if (B[a * 4]! > B[c * 4 + 1]! || B[c * 4]! > B[a * 4 + 1]! || B[a * 4 + 2]! > B[c * 4 + 3]! || B[c * 4 + 2]! > B[a * 4 + 3]!) continue;
        B[a * 4] = Math.min(B[a * 4]!, B[c * 4]!); B[a * 4 + 1] = Math.max(B[a * 4 + 1]!, B[c * 4 + 1]!);
        B[a * 4 + 2] = Math.min(B[a * 4 + 2]!, B[c * 4 + 2]!); B[a * 4 + 3] = Math.max(B[a * 4 + 3]!, B[c * 4 + 3]!);
        // (moved up one by one: the big ones stay in front)
        nb--; if (c < this.big) this.big--;
        for (let z = c * 4; z < nb * 4; z++) B[z] = B[z + 4]!;
        merged = true;
      }
    }
    return nb;
  }

  /**
   * Lays the patch for the kicker in this tile. Writes vertices from `t.base` and triangle indices
   * into `idx`; null when no kicker's wedge is in the tile or it would not fit (the tile then keeps
   * its plain grid, which still carries the wedge, coarser).
   *
   * `far`: also write, behind those triangles in `idx`, the same patches from fewer triangles for a tile seen from
   * far off (the patch's `far` says how many; -1: there is no room behind them, or it would save too little). They
   * use the same vertices and the same outline, and lip, walls and every bump stay where they are to within FAR_ERR:
   * only rows and columns of points that lie on the surface the others span are left out.
   */
  mesh(t: TunnelTile, out: TunnelBuffers, idx: Float32Array, avoid: TunnelPatch | null = null, far = false): TunnelPatch | null {
    const nb = this.collect(t, avoid);
    if (nb === 0) return null;
    this.farN = far ? 0 : -1;
    // Every kicker gets its share of the spare vertices and indices, the big ones before the poppers, but
    // leaves what those after it need to be laid finer at all; one that would not fit keeps the plain
    // grid (a box then reported as empty, -1).
    let verts = 0, tris = 0, laterV = 0, laterT = 0;
    const B = this.boxes, more: number[] = [], ni = (k: number): number => B[k * 4 + 1]! - B[k * 4]! + 1, nj = (k: number): number => B[k * 4 + 3]! - B[k * 4 + 2]! + 1;
    // (how many quads of its sides lie on the tile's border)
    const m = rimOf(t.cell), rim = (k: number): number => (+(B[k * 4]! === 0) + +(B[k * 4 + 1]! === t.ns - 2)) * nj(k) + (+(B[k * 4 + 2]! === 0) + +(B[k * 4 + 3]! === t.nl - 2)) * ni(k);
    for (let k = 0; k < nb; k++) { laterV += vertsOf(ni(k), nj(k), 2, rim(k), m); laterT += trisOf(ni(k), nj(k), 2, m); }
    let first = -1;
    for (let k = 0; k < nb; k++) {
      const left = (k < this.big ? this.big : nb) - k, needV = vertsOf(ni(k), nj(k), 2, rim(k), m), needT = trisOf(ni(k), nj(k), 2, m), freeV = t.cap - verts, freeT = idx.length / 3 - tris;
      laterV -= needV; laterT -= needT;
      const got = this.layBox(t, out, idx, B[k * 4]!, B[k * 4 + 1]!, B[k * 4 + 2]!, B[k * 4 + 3]!, verts, tris,
        Math.floor(Math.min(freeV / left, Math.max(needV, freeV - laterV))), Math.floor(Math.min(freeT / left, Math.max(needT, freeT - laterT))), rim(k));
      if (!got) continue;
      verts += got[0]; tris += got[1];
      if (first < 0) first = k; else more.push(B[k * 4]!, B[k * 4 + 1]!, B[k * 4 + 2]!, B[k * 4 + 3]!);
    }
    if (first < 0) return null;
    let farTris = -1;
    if (this.farN > 0 && this.farN < tris * 3 * 0.85 && tris * 3 + this.farN <= idx.length) {
      idx.set(this.farList.subarray(0, this.farN), tris * 3);
      farTris = this.farN / 3;
    }
    return { verts, tris, qi0: B[first * 4]!, qi1: B[first * 4 + 1]!, qj0: B[first * 4 + 2]!, qj1: B[first * 4 + 3]!, more, far: farTris };
  }

  /** One box laid finer: vertices from t.base + v0, triangles from tri0. [verts, tris] or null if it would not fit. */
  private layBox(t: TunnelTile, out: TunnelBuffers, idx: Float32Array, qi0: number, qi1: number, qj0: number, qj1: number,
    v0: number, tri0: number, vCap: number, tCap: number, rim: number): [number, number] | null {
    const { cell, s0, l0, ns, nl } = t, m = rimOf(cell);
    const Ni = qi1 - qi0 + 1, Nj = qj1 - qj0 + 1;
    // As fine as fits: new vertices are every fine node but the grid's own.
    let n = Math.max(1, Math.round(cell / FINE));
    while (n > 1 && (vertsOf(Ni, Nj, n, rim, m) > vCap || trisOf(Ni, Nj, n, m) > tCap)) n--;
    if (n < 2) return null;
    const P = Ni * n + 1, Q = Nj * n + 1;
    if (this.node.length < P * Q) this.node = new Int32Array(P * Q);
    const node = this.node;
    let verts = this.layRim(t, out, qi0, qi1, qj0, qj1, n, m, t.base + v0);
    for (let p = 1; p < P - 1; p++) {
      for (let q = 1; q < Q - 1; q++) {
        const gi = qi0 + Math.floor(p / n), gj = qj0 + Math.floor(q / n), ws = (p % n) / n, wl = (q % n) / n;
        // (a grid vertex inside the box: only the patch uses it, so it takes the fine normal and mask)
        const v = ws === 0 && wl === 0 ? gi * nl + gj : t.base + v0 + verts++;
        node[p * Q + q] = v;
        // Attributes the grid smooths over its cell (tint, relief) from the grid round it.
        if (ws > 0 || wl > 0) bilerpVertex(out, v, gi * nl + gj, nl, ws, wl);
        this.laid(t, out, v, s0 + (qi0 * n + p) * (cell / n), l0 + (qj0 * n + q) * (cell / n), cell / n);
        // (over the box's outer cell the snow goes over into the grid's own coarser one: all at once, a dig as deep as the
        // grid does not draw it ended in a hard crest. Not where the kicker goes on in the tile beyond.)
        const edge = Math.min(qi0 > 0 ? p : n, qi1 < ns - 2 ? P - 1 - p : n, qj0 > 0 ? q : n, qj1 < nl - 2 ? Q - 1 - q : n) / n;
        if (edge < 1) easeVertex(out, v, gi * nl + gj, nl, ws, wl, edge);
      }
    }
    let tris = tri0;
    // A triangle of nodes (p, q), wound as the grid's (a b d) whatever order it is given in.
    const tri = (p0: number, q0: number, p1: number, q1: number, p2: number, q2: number): void => {
      if ((p1 - p0) * (q2 - q0) - (q1 - q0) * (p2 - p0) > 0) { const tp = p1, tq = q1; p1 = p2; q1 = q2; p2 = tp; q2 = tq; }
      idx[tris * 3] = node[p0 * Q + q0]!; idx[tris * 3 + 1] = node[p1 * Q + q1]!; idx[tris * 3 + 2] = node[p2 * Q + q2]!;
      tris++;
    };
    // Inside the ring: plain fine quads, the grid's split.
    for (let p = 1; p < P - 2; p++) {
      for (let q = 1; q < Q - 2; q++) { tri(p, q, p, q + 1, p + 1, q); tri(p, q + 1, p + 1, q + 1, p + 1, q); }
    }
    // Each side: the box's rim (the grid's own vertices; where a kicker crosses the tile's border the points between them
    // too) zipped to the first fine row inside, so every edge the coarse grid outside shares is one of its own (no
    // T-junction, no crack).
    this.zip(P, Q, null, 0, null, 0, (a, b, c) => { idx[tris * 3] = a; idx[tris * 3 + 1] = b; idx[tris * 3 + 2] = c; tris++; });
    if (this.farN >= 0) this.layFar(out, P, Q);
    return [verts, tris - tri0];
  }

  /**
   * The box's rim, side by side (first and last row, first and last column): the grid's own vertices, and `m - 1` more
   * between two of them where a kicker's box goes on in the tile beyond. New vertices from `base`; how many.
   */
  private layRim(t: TunnelTile, out: TunnelBuffers, qi0: number, qi1: number, qj0: number, qj1: number, n: number, m: number, base: number): number {
    const { cell, s0, l0, ns, nl } = t, need = 2 * (qi1 - qi0 + qj1 - qj0 + 4) * m;
    if (this.rim.length < need) { this.rim = new Int32Array(need); this.rimAt = new Float64Array(need); }
    const { rim, rimAt, rimFrom } = this;
    let at = 0, verts = 0;
    for (let side = 0; side < 4; side++) {
      const row = side < 2, line = side === 0 ? qi0 : side === 1 ? qi1 + 1 : side === 2 ? qj0 : qj1 + 1;
      const from = row ? qj0 : qi0, to = row ? qj1 + 1 : qi1 + 1, on = line === 0 || line === (row ? ns : nl) - 1;
      const vertex = (along: number): number => row ? line * nl + along : along * nl + line;
      const s = (along: number): number => s0 + (row ? line : along) * cell, l = (along: number): number => l0 + (row ? along : line) * cell;
      if (on) for (let g = from; g <= to; g++) if (this.onWedge(s(g), l(g), cell)) this.laid(t, out, vertex(g), s(g), l(g), cell / m);
      rimFrom[side] = at;
      for (let g = from; g <= to; g++) {
        rim[at] = vertex(g); rimAt[at++] = (g - from) * n;
        if (g === to || !on || !this.reaches(t, line, g, row)) continue;
        for (let k = 1; k < m; k++) {
          const v = base + verts++, u = g + k / m;
          // (beside the wedge it stays on the line between the grid's two, which is all a tile without the kicker has there)
          lerpVertex(out, v, vertex(g), vertex(g + 1), k / m);
          if (this.onWedge(s(u), l(u), cell)) this.laid(t, out, v, s(u), l(u), cell / m);
          rim[at] = v; rimAt[at++] = (u - from) * n;
        }
      }
    }
    rimFrom[4] = at;
    return verts;
  }

  /** The triangles between the rim and the first row of nodes inside, all round (`R`, `C`: only the kept rows and columns, null: every one), wound as the grid's. */
  private zip(P: number, Q: number, R: Int32Array | null, nr: number, C: Int32Array | null, nc: number, put: (a: number, b: number, c: number) => void): void {
    const { node, rim, rimAt, rimFrom } = this;
    for (let side = 0; side < 4; side++) {
      const row = side < 2, K = row ? C : R, count = K ? (row ? nc : nr) : (row ? Q : P) - 2, inner = side === 0 || side === 2 ? 1 : (row ? P : Q) - 2;
      const pos = (i: number): number => K ? K[i]! : i + 1, id = (i: number): number => row ? node[inner * Q + pos(i)]! : node[pos(i) * Q + inner]!;
      const turn = side === 0 || side === 3, last = rimFrom[side + 1]! - 1;
      let o = rimFrom[side]!, i = 0;
      while (o < last || i < count - 1) {
        const a = rim[o]!, b = id(i);
        let c: number;
        if (o < last && (i >= count - 1 || rimAt[o + 1]! <= pos(i + 1))) c = rim[++o]!; else c = id(++i);
        if (turn) put(a, c, b); else put(a, b, c);
      }
    }
  }

  /**
   * The box just laid (`node`, P x Q fine nodes, n to a grid cell) once more into the far list, over some of its rows
   * and columns only. From the ring's own four on, the row or column through the point that is furthest off is taken
   * in, until none is off by more than allowed.
   */
  private layFar(o: TunnelBuffers, P: number, Q: number): void {
    const node = this.node, pos = o.pos, nrm = o.normal, pack = o.piste, dye = o.dye;
    if (this.keep.length < P + Q) { this.keep = new Uint8Array(P + Q); this.rows = new Int32Array(P + Q); this.cols = new Int32Array(P + Q); }
    const keep = this.keep, R = this.rows, C = this.cols;
    keep.fill(0, 0, P + Q);
    keep[1] = keep[P - 2] = keep[P + 1] = keep[P + Q - 2] = 1;
    /**
     * How far node (p, q) is off the two triangles over the kept nodes round it (rows p0, p1; columns q0, q1), as a
     * share of what is allowed: where it lies, how it is lit, how packed its snow is.
     */
    const off = (p: number, q: number, p0: number, p1: number, q0: number, q1: number): number => {
      const k = node[p * Q + q]!, a = node[p0 * Q + q0]!, b = node[p0 * Q + q1]!, d = node[p1 * Q + q0]!, e = node[p1 * Q + q1]!;
      const fu = p1 > p0 ? (p - p0) / (p1 - p0) : 0, fv = q1 > q0 ? (q - q0) / (q1 - q0) : 0;
      // (split as the grid splits its quads: a b d, b e d)
      const lower = fu + fv <= 1, wa = lower ? 1 - fu - fv : 0, we = lower ? 0 : fu + fv - 1, wb = lower ? fv : 1 - fu, wd = lower ? fu : 1 - fv;
      let m = Math.abs(pack[k]! - (pack[a]! * wa + pack[b]! * wb + pack[d]! * wd + pack[e]! * we)) / FAR_PACK;
      for (let x = 0; x < 3; x++) {
        m = Math.max(m, Math.abs(pos[k * 3 + x]! - (pos[a * 3 + x]! * wa + pos[b * 3 + x]! * wb + pos[d * 3 + x]! * wd + pos[e * 3 + x]! * we)) / FAR_ERR,
          Math.abs(nrm[k * 3 + x]! - (nrm[a * 3 + x]! * wa + nrm[b * 3 + x]! * wb + nrm[d * 3 + x]! * wd + nrm[e * 3 + x]! * we)) / FAR_TURN);
      }
      // (and the blue edge keeps its width)
      if (dye) for (let x = 0; x < 3; x++) m = Math.max(m, Math.abs(dye[k * 4 + x]! - (dye[a * 4 + x]! * wa + dye[b * 4 + x]! * wb + dye[d * 4 + x]! * wd + dye[e * 4 + x]! * we)) / FAR_DYE);
      return m;
    };
    let nr = 0, nc = 0;
    for (;;) {
      nr = nc = 0;
      for (let p = 1; p < P - 1; p++) if (keep[p]) R[nr++] = p;
      for (let q = 1; q < Q - 1; q++) if (keep[P + q]) C[nc++] = q;
      let worst = 1, wp = -1, wq = -1, wr = 0, wc = 0;
      for (let r = 0; r < nr - 1; r++) for (let c = 0; c < nc - 1; c++) {
        const p0 = R[r]!, p1 = R[r + 1]!, q0 = C[c]!, q1 = C[c + 1]!;
        if (p1 - p0 === 1 && q1 - q0 === 1) continue;
        // (each node once: a cell's far sides belong to the next one, but for the last)
        for (let p = p0; p < p1 || (p === p1 && r === nr - 2); p++) for (let q = q0; q < q1 || (q === q1 && c === nc - 2); q++) {
          if ((p === p0 || p === p1) && (q === q0 || q === q1)) continue;
          const m = off(p, q, p0, p1, q0, q1);
          if (m > worst) { worst = m; wp = p; wq = q; wr = r; wc = c; }
        }
      }
      if (wp < 0) break;
      // Its column, if it is further off the kept points of its own row than off those of its own column (or lies on a kept row).
      const p0 = R[wr]!, p1 = R[wr + 1]!, q0 = C[wc]!, q1 = C[wc + 1]!;
      const alongRow = keep[P + wq] ? 0 : off(wp, wq, wp, wp, q0, q1), alongCol = keep[wp] ? 0 : off(wp, wq, p0, p1, wq, wq);
      if (keep[wp] || (!keep[P + wq] && alongRow >= alongCol)) keep[P + wq] = 1; else keep[wp] = 1;
    }
    const zip = 2 * (nr + nc) + this.rimFrom[4]! + 8, need = this.farN + ((nr - 1) * (nc - 1) * 2 + zip) * 3;
    if (this.farList.length < need) { const grown = new Float32Array(need * 2); grown.set(this.farList.subarray(0, this.farN)); this.farList = grown; }
    const far = this.farList;
    let at = this.farN;
    // A triangle of nodes (p, q), wound as the grid's (a b d) whatever order it is given in.
    const tri = (pa: number, qa: number, pb: number, qb: number, pc: number, qc: number): void => {
      if ((pb - pa) * (qc - qa) - (qb - qa) * (pc - pa) > 0) { const tp = pb, tq = qb; pb = pc; qb = qc; pc = tp; qc = tq; }
      far[at++] = node[pa * Q + qa]!; far[at++] = node[pb * Q + qb]!; far[at++] = node[pc * Q + qc]!;
    };
    for (let r = 0; r < nr - 1; r++) for (let c = 0; c < nc - 1; c++) {
      const p0 = R[r]!, p1 = R[r + 1]!, q0 = C[c]!, q1 = C[c + 1]!;
      tri(p0, q0, p0, q1, p1, q0); tri(p0, q1, p1, q1, p1, q0);
    }
    this.zip(P, Q, R, nr, C, nc, (a, b, c) => { far[at++] = a; far[at++] = b; far[at++] = c; });
    this.farN = at;
  }

  /**
   * Whether a kicker's box (collect) goes on past the tile's border along quad `along` of it: the border is grid row
   * `line` (`row`; `along` counts columns) or grid column `line`. Both tiles there get the same answer.
   */
  private reaches(t: TunnelTile, line: number, along: number, row: boolean): boolean {
    const { cell, s0, l0 } = t, fp = this.features, s = s0 + (row ? line : along) * cell, l = l0 + (row ? along : line) * cell;
    for (let k = Math.floor(s / fp.sectionLength) - 1; k <= Math.floor((s + 2 * cell) / fp.sectionLength); k++) for (let b = fp.bandOf(l) - 1; b <= fp.bandOf(l) + 1; b++) {
      for (const f of fp.kickers(k, b)) {
        if (f.runIn === undefined) continue;
        const hw = wedgeHalf(f), i0 = Math.floor((f.s + f.runIn - cell - s0) / cell), i1 = Math.floor((f.s + f.inRun + 0.8 + cell - s0) / cell);
        const j0 = Math.floor((f.lateral - hw - cell - l0) / cell), j1 = Math.floor((f.lateral + hw + cell - l0) / cell);
        if (row ? i0 < line && i1 >= line && along >= j0 && along <= j1 : j0 < line && j1 >= line && along >= i0 && along <= i1) return true;
      }
    }
    return false;
  }

  /** Whether (s, l) lies on a kicker's wedge or within half a grid cell beside it: the same answer in every tile. */
  private onWedge(s: number, l: number, cell: number): boolean {
    const fp = this.features;
    for (let k = Math.floor(s / fp.sectionLength) - 1; k <= Math.floor(s / fp.sectionLength); k++) for (let b = fp.bandOf(l) - 1; b <= fp.bandOf(l) + 1; b++) {
      for (const f of fp.kickers(k, b)) if (f.runIn !== undefined && s > f.s + f.runIn && s < f.s + f.inRun + 0.8 && Math.abs(l - f.lateral) < wedgeHalf(f) + cell / 2) return true;
    }
    return false;
  }

  /** The fine node at (s, l) of rows and columns `step` metres apart, moved onto the kicker's edges where one runs close by. */
  private laid(t: TunnelTile, o: TunnelBuffers, v: number, s: number, l: number, step: number): void {
    if (!this.lips) { this.writeSurface(t, o, v, s, l); return; }
    const across = this.lips.across(s, l, step);
    this.writeSurface(t, o, v, this.lips.at(s, across, step, true), across);
  }

  /** Position, normal and packed-snow mask of an inner fine node, from the ridden height. */
  private writeSurface(t: TunnelTile, o: TunnelBuffers, v: number, s: number, l: number): void {
    const h = this.height(s, l);
    this.toWorldXZ(s, l, W);
    const x = W[0]!, z = W[1]!;
    o.pos[v * 3] = x - t.ox; o.pos[v * 3 + 1] = h - t.oy - t.yBias; o.pos[v * 3 + 2] = z - t.oz;
    // Normal from the height itself, a fine step either way (no shading line where the grid takes over). Beside an edge
    // only the step that keeps off the wall counts: the ramp is lit flat right up to it. (The walls and the face are lit
    // by their own triangles: SnowMaterial.)
    const e = 0.1;
    const gs = slope(this.height(s - e, l), h, this.height(s + e, l)) / e, gl = slope(this.height(s, l - e), h, this.height(s, l + e)) / e;
    this.toWorldXZ(s + 1, l, W2);
    let tsx = W2[0]! - x, tsz = W2[1]! - z;
    const ts = Math.hypot(tsx, tsz) || 1; tsx /= ts; tsz /= ts;
    this.toWorldXZ(s, l + 1, W2);
    let tlx = W2[0]! - x, tlz = W2[1]! - z;
    const tl = Math.hypot(tlx, tlz) || 1; tlx /= tl; tlz /= tl;
    // Surface tangents (ts, gs) and (tl, gl): normal = tl x ts, up.
    const ax = tsx, ay = gs, az = tsz, bx = tlx, by = gl, bz = tlz;
    let nx = by * az - bz * ay, ny = bz * ax - bx * az, nz = bx * ay - by * ax;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const nn = Math.hypot(nx, ny, nz) || 1;
    o.normal[v * 3] = nx / nn; o.normal[v * 3 + 1] = ny / nn; o.normal[v * 3 + 2] = nz / nn;
    o.uv[v * 2] = l / 4; o.uv[v * 2 + 1] = s / 4;
    // Packed and hand-smoothed on the ramp and walls (below 0: no corduroy, see TileBaker).
    const g = this.features.groomed(s, l), kp = this.features.kickerPacked(s, l);
    o.piste[v] = kp > g ? -kp : g;
    o.rock[v] = 0;
    if (o.dye) packDye(o.dye, v, this.features.kickerEdge(s, l, E));
  }
}

/** What the height does over a step, from its values a step before, at and a step after a point: where it breaks on one side, the other side's. */
function slope(before: number, at: number, after: number): number {
  const a = at - before, b = after - at;
  return Math.abs(a - b) < BREAK ? (a + b) / 2 : Math.abs(a) < Math.abs(b) ? a : b;
}

/** Tint and relief of the grid cell whose first vertex is a (row stride nl), at (ws, wl) in it. */
function bilerpVertex(o: TunnelBuffers, v: number, a: number, nl: number, ws: number, wl: number): void {
  const b = a + 1, d = a + nl, e = d + 1;
  const w0 = (1 - ws) * (1 - wl), w1 = (1 - ws) * wl, w2 = ws * (1 - wl), w3 = ws * wl;
  for (let c = 0; c < 3; c++) o.color[v * 3 + c] = o.color[a * 3 + c]! * w0 + o.color[b * 3 + c]! * w1 + o.color[d * 3 + c]! * w2 + o.color[e * 3 + c]! * w3;
  for (let c = 0; c < 2; c++) o.relief[v * 2 + c] = o.relief[a * 2 + c]! * w0 + o.relief[b * 2 + c]! * w1 + o.relief[d * 2 + c]! * w2 + o.relief[e * 2 + c]! * w3;
}

/** Does a box of grid quads meet one of the patch's further boxes? */
function inMore(p: TunnelPatch, qi0: number, qi1: number, qj0: number, qj1: number): boolean {
  const m = p.more;
  if (m) for (let q = 0; q < m.length; q += 4) if (qi0 <= m[q + 1]! && m[q]! <= qi1 && qj0 <= m[q + 3]! && m[q + 2]! <= qj1) return true;
  return false;
}

/** Vertex v let down (`k` 1: not at all, 0: wholly) onto the grid quad whose first vertex is a (row stride nl), at (ws, wl) in it, as the grid draws that quad. */
function easeVertex(o: TunnelBuffers, v: number, a: number, nl: number, ws: number, wl: number, k: number): void {
  const b = a + 1, d = a + nl, e = d + 1, lower = ws + wl <= 1, wa = lower ? 1 - ws - wl : 0, we = lower ? 0 : ws + wl - 1, wb = lower ? wl : 1 - ws, wd = lower ? ws : 1 - wl;
  const y = o.pos, off = y[v * 3 + 1]! - (y[a * 3 + 1]! * wa + y[b * 3 + 1]! * wb + y[d * 3 + 1]! * wd + y[e * 3 + 1]! * we);
  y[v * 3 + 1] = y[v * 3 + 1]! - off * (1 - k);
}

/** Vertex v on the line between a and b, `w` of the way. */
function lerpVertex(o: TunnelBuffers, v: number, a: number, b: number, w: number): void {
  for (let c = 0; c < 3; c++) {
    o.color[v * 3 + c] = o.color[a * 3 + c]! * (1 - w) + o.color[b * 3 + c]! * w;
    o.pos[v * 3 + c] = o.pos[a * 3 + c]! * (1 - w) + o.pos[b * 3 + c]! * w;
    o.normal[v * 3 + c] = o.normal[a * 3 + c]! * (1 - w) + o.normal[b * 3 + c]! * w;
  }
  for (let c = 0; c < 2; c++) {
    o.uv[v * 2 + c] = o.uv[a * 2 + c]! * (1 - w) + o.uv[b * 2 + c]! * w;
    o.relief[v * 2 + c] = o.relief[a * 2 + c]! * (1 - w) + o.relief[b * 2 + c]! * w;
  }
  o.piste[v] = o.piste[a]! * (1 - w) + o.piste[b]! * w;
  o.rock[v] = o.rock[a]! * (1 - w) + o.rock[b]! * w;
  if (o.dye) for (let c = 0; c < 4; c++) o.dye[v * 4 + c] = o.dye[a * 4 + c]!;
}
