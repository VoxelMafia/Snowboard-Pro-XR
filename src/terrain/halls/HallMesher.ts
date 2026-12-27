import { SurfaceNets, smooth01, type TunnelBuffers, type TunnelTile } from '../SurfaceNets';
import { HALL_DUSK, HALL_ICE, hallGrain, iceSkin } from '../TunnelMesher';
import { type Cave, caveCrease, caveField, caveFloor, type Lane, read, wide, wayAt, type WayName } from './Cave';
import { deepRows, fromCuts } from './HallCuts';
import { lightRoof, offMiddle, roofLight } from './RoofLight';

/** One stretch of a hall's deep part, ready to be drawn. Positions are from the anchor (x, y, z), a whole-metre world point. */
export interface HallPiece {
  verts: number; tris: number;
  x: number; y: number; z: number;
  /** Culling ball, from the anchor. */
  sphere: readonly [number, number, number, number];
  pos: Float32Array; normal: Float32Array; uv: Float32Array; piste: Float32Array; rock: Float32Array; relief: Float32Array; color: Float32Array;
  index: Uint32Array;
}

/** Rows of cells in a piece, about: a hall is drawn in a handful of calls, each culled on its own. */
const PIECE = 60;
/** Room for a piece's vertices. (Tables this long are made once a hall, not a frame.) */
const CAP = 12000;
/** Deep under the snow the snow's height does not matter, only that it is far off. */
const HIGH = 1e4;

/**
 * The daylight that comes up a room's ways and lies on the ice and snow round their mouths, so each is
 * seen from across the room and told from the next: how much of it (r, g, b) comes over white, near
 * the hues of the studs along them (TunnelProps). The gallery has one of its own, rose, where it opens and in its windows.
 */
const MOUTH: Record<WayName, readonly [number, number, number]> = { calm: [0.08, 0.42, 0.55], big: [0.30, 0.20, 0.68], wild: [0.72, 0.40, -0.25] };
const GALLERY: readonly [number, number, number] = [0.62, -0.17, 0.03], HALL: readonly [number, number, number] = [0.10, 0.16, 0.20];
/** It begins this far before the room's end, is full from there on for so many metres, falls over so many to this part of it, and is gone so many before the open cuts, m. */
const SPILL = 40, FULL = 30, SPENT = 60, LEFT = 0.4, LAST = 25;
/** The gallery's: over so many metres from where it opens, then this part of it between its windows, m. */
const OPENING = 50, ALONG = 0.45;

/** How many pieces a hall's deep part comes in. */
export function hallPieces(c: Cave, cell: number): number { const [a, b] = deepRows(c, cell); return Math.max(1, Math.round((b - a) / PIECE)); }

/**
 * The deep part of a hall under the snow, between its open cuts: walls, vaults and floor from the
 * same field it is ridden on (halls/Cave), on the tiles' own lattice across the hill, but with its
 * levels counted from the hall's floor. It never asks how high the snow lies above, so what is laid
 * out up there neither costs it anything nor changes it.
 */
export class HallMesher extends SurfaceNets {
  protected override twoLights = false;
  private c!: Cave;
  private bottom = 0;

  constructor(private readonly runY: (s: number) => number, toWorldXZ: (s: number, l: number, out: Float64Array) => void) {
    super((s) => this.base(s), toWorldXZ);
  }

  private s = NaN;
  private y = 0;
  /** The levels' zero: the floor of the way every rider comes in by. */
  private base(s: number): number {
    if (s !== this.s) { this.s = s; this.bottom = this.runY(s); this.y = this.bottom + read(this.c.ways[0]!.lane.f, s - this.c.sa); }
    return this.y;
  }

  protected F(s: number, l: number, yr: number): number { const y = this.base(s) + yr, run = this.bottom; return caveField(this.c, s, l, y, run + HIGH, run); }
  /** The foot of the walls: with its corners beside it, the line between snow and ice ran in saw teeth. */
  protected override edge(s: number, l: number, yr: number): number { const y = this.base(s) + yr; return caveCrease(this.c, s, l, y, this.bottom); }
  /** (Toward the open cuts, whose mesh is the tiles' and knows no such line, it lets go bit by bit.) */
  protected override hold(s: number): number { return smooth01((fromCuts(this.c, s - this.c.sa) - 4) / 24); }
  protected override plain(): boolean { return false; }

  /** Piece k of the hall. */
  piece(c: Cave, k: number, cell: number): HallPiece {
    this.c = c; this.s = NaN;
    const n = hallPieces(c, cell), [first, last] = deepRows(c, cell);
    const i0 = first + Math.round(((last - first) * k) / n), i1 = first + Math.round(((last - first) * (k + 1)) / n);
    // The box of air: from its lowest floor to its highest vault, from its leftmost wall to its right.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = i0 - 1; i <= i1 + 1; i++) {
      const u = i * cell - c.sa, zero = read(c.ways[0]!.lane.f, u);
      for (const { a } of c.airs) {
        if (u < a.from - 4 || u > a.to + 4) continue;
        const m = read(a.c, u), w = wide(c, a, u), f = read(a.f, u) - zero;
        x0 = Math.min(x0, m - w); x1 = Math.max(x1, m + w); y0 = Math.min(y0, f); y1 = Math.max(y1, f + read(a.ht, u));
      }
    }
    const j0 = Math.floor((c.l + x0) / cell) - 2, j1 = Math.ceil((c.l + x1) / cell) + 2;
    const s0 = i0 * cell, l0 = j0 * cell, w = new Float64Array(2);
    this.toWorldXZ(s0, c.l + (x0 + x1) / 2, w);
    // (its first row of cells is the last of the piece before: the faces between them belong to this one, and both have the same vertices there)
    const t: TunnelTile = { cell, s0, l0, ns: i1 - i0 + 1, nl: j1 - j0 + 1, ox: Math.round(w[0]!), oy: Math.round(this.base(s0)), oz: Math.round(w[1]!), yBias: 0, base: 0, cap: CAP };
    const out: TunnelBuffers = { pos: new Float32Array(CAP * 3), normal: new Float32Array(CAP * 3), uv: new Float32Array(CAP * 2), piste: new Float32Array(CAP), rock: new Float32Array(CAP), relief: new Float32Array(CAP * 2), color: new Float32Array(CAP * 3) };
    const index = new Uint32Array(CAP * 7);
    const got = this.lay(t, { a0: 1, a1: t.ns - 1, b0: 1, b1: t.nl - 1, m0: Math.floor(y0 / cell) - 2, m1: Math.ceil(y1 / cell) + 1, cut: 0 }, out, index);
    const v = got?.verts ?? 0, tris = got?.tris ?? 0;
    return {
      verts: v, tris, x: t.ox, y: t.oy, z: t.oz, sphere: ball(out.pos, v),
      pos: out.pos.slice(0, v * 3), normal: out.normal.slice(0, v * 3), uv: out.uv.slice(0, v * 2), piste: out.piste.slice(0, v),
      rock: out.rock.slice(0, v), relief: out.relief.slice(0, v * 2), color: out.color.slice(0, v * 3), index: index.slice(0, tris * 3),
    };
  }

  protected paint(o: TunnelBuffers, v: number, s: number, l: number, _y: number, yr: number): void {
    const u = s - this.c.sa, y = this.base(s) + yr, run = this.bottom;
    o.uv[v * 2] = hallGrain(l, yr) / 4; o.uv[v * 2 + 1] = s / 4;
    iceSkin(o, v, HIGH, 1, smooth01((fromCuts(this.c, u) - 3) / 16), y - caveFloor(this.c, s, l, y, run + HIGH, run), HALL_DUSK, HALL_ICE);
    const x = l - this.c.l, over = yr + read(this.c.ways[0]!.lane.f, u);
    lightRoof(o.relief, o.rock, v, roofLight(this.c, u, x, over));
    this.mouths(o, v, u, x, over);
  }

  /** The light of the mouths, the gallery and the hall behind on vertex v, at u, x and `over` metres over the run. */
  private mouths(o: TunnelBuffers, v: number, u: number, x: number, over: number): void {
    const c = this.c, end = c.room.lane.to, g = c.gallery;
    if (c.ways.length < 2) return;
    const along = smooth01((u - end + SPILL) / SPILL) * (LEFT + (1 - LEFT) * smooth01((end + FULL + SPENT - u) / SPENT)) * smooth01((c.roofed[1] - LAST - u) / 40);
    // (where the room has ended none comes through the ice from the way beside)
    const apart = smooth01((u - end - 4) / 12), own = apart > 0 ? wayAt(c, c.sa + u, c.l + x) : -1;
    if (along > 0) for (let i = 0; i < c.ways.length; i++) {
      // (all of a mouth's own rim, and off into the room for most of its width again)
      const near = smooth01((1.8 - offMiddle(c, c.ways[i]!.lane, u, x, over)) / 0.7);
      this.shine(o, v, MOUTH[c.ways[i]!.name], along * (near + ((i === own ? 1 : 0) - near) * apart));
    }
    if (!g) return;
    const a = g.lane, hall = g.hall.lane;
    if (u > a.from - 8 && u < a.to + 8) {
      let lit = Math.max(ALONG, smooth01((a.from + OPENING + 40 - u) / 40));
      for (let i = 0; i < g.windows.length; i++) { const w = g.windows[i]!; lit = Math.max(lit, smooth01((u - w.from + 10) / 10) * smooth01((w.to + 10 - u) / 10)); }
      lit *= smooth01((u - a.from + 8) / 16) * smooth01((a.to + 8 - u) / 30);
      let off = offMiddle(c, a, u, x, over);
      for (let i = 0; i < g.windows.length; i++) { const w = g.windows[i]!; if (u > w.from - 2 && u < w.to + 2) off = Math.min(off, offMiddle(c, w, u, x, over)); }
      this.shine(o, v, GALLERY, lit * smooth01((1.45 - off) / 0.4) * (own < 0 || own >= c.ways.length ? 1 : 1 - apart));
    }
    // The hall behind: plain daylight under its dome, so it stands open and wide before whoever comes out of the narrow.
    if (u > hall.from - 4 && u < hall.to) this.shine(o, v, HALL, 0.75 * smooth01((u - hall.from + 4) / 20) * smooth01((hall.to - u) / 50) * smooth01((1.25 - offMiddle(c, hall, u, x, over)) / 0.25));
  }

  private shine(o: TunnelBuffers, v: number, hue: readonly [number, number, number], g: number): void {
    // (the snow takes less of it than the ice)
    const take = 0.65 + 0.35 * Math.min(1, -o.rock[v]!);
    for (let k = 0; k < 3; k++) { const q = v * 3 + k; o.color[q] = o.color[q]! + ((1 + hue[k]!) * take - o.color[q]!) * g; }
  }
}

function ball(pos: Float32Array, n: number): [number, number, number, number] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < n * 3; k++) { const q = k % 3, p = pos[k]!; if (p < lo[q]!) lo[q] = p; if (p > hi[q]!) hi[q] = p; }
  if (n === 0) return [0, 0, 0, 0];
  const c = lo.map((a, q) => (a + hi[q]!) / 2);
  let r = 0;
  for (let k = 0; k < n; k++) r = Math.max(r, Math.hypot(pos[k * 3]! - c[0]!, pos[k * 3 + 1]! - c[1]!, pos[k * 3 + 2]! - c[2]!));
  return [c[0]!, c[1]!, c[2]!, r + 0.01];
}
