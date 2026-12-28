import { read } from './halls/Cave';
import { cutRows, cutSpan } from './halls/HallCuts';
import { lightRoof, roofLight } from './halls/RoofLight';
import { type NetBox, smooth01, SurfaceNets, type TunnelBuffers, type TunnelPatch, type TunnelTile } from './SurfaceNets';
import { BLEND, TUBE_W, type HeightFn, type Tunnel, type Tunnels } from './Tunnels';

export type { TunnelBuffers, TunnelPatch, TunnelTile } from './SurfaceNets';

/** Two tunnels whose boxes lie this many quads apart or less are meshed as one (further, while a tile would have more than MOST boxes). */
const APART = 1, MOST = 3;
/** Tunnels meshed in one box: the lattice's edges it covers (NetBox), and how deep the deepest runs, m. */
interface Group { of: Tunnel[]; a0: number; a1: number; b0: number; b1: number; deepest: number }

/** A hall is lighter inside than a tunnel: the ways in it have to be told apart from far off. */
export const HALL_DUSK = 0.5;

/**
 * The tunnels in a tile, welded to its grid (SurfaceNets, over the snow). Of a hall under the snow
 * only the open cuts at its two ends: what lies deep is a mesh of its own (halls/HallMesher).
 */
export class TunnelMesher extends SurfaceNets {
  private readonly found: Tunnel[] = [];
  private list: Tunnel[] = [];
  private readonly plainList: Tunnel[] = [];
  private readonly hall: Tunnel[] = [];
  private readonly span = new Float64Array(4);

  constructor(private readonly tunnels: Tunnels, height: HeightFn, toWorldXZ: (s: number, l: number, out: Float64Array) => void) { super(height, toWorldXZ); }

  /** The field at (s, l, y') with the ground h there: positive in snow and ice, negative in air. */
  protected F(s: number, l: number, yr: number, h: number): number {
    return this.tunnels.solid(s, l, yr, h, this.list, this.height);
  }

  /** The rim round a hall's openings. */
  protected override edge(s: number, l: number, yr: number, h: number): number { return this.list[0]?.cave ? this.tunnels.hallRim(this.list[0], s, l, yr + h, h) : NaN; }

  /**
   * Mesh the tunnels reaching into a tile. Writes vertices from `t.base`, triangle indices into
   * `idx` (grid vertices by their own index). Returns null when no tunnel reaches the tile, or when
   * the patch would not fit (then the tile keeps its plain grid).
   */
  mesh(t: TunnelTile, out: TunnelBuffers, idx: Float32Array): TunnelPatch | null {
    const { cell, s0, l0, ns, nl } = t;
    const s1 = s0 + (ns - 1) * cell, l1 = l0 + (nl - 1) * cell;
    const found = this.tunnels.within(s0, s1, l0, l1, this.found), plain = this.plainList;
    plain.length = 0;
    for (const tn of found) if (!tn.cave) plain.push(tn);
    let all: TunnelPatch | null = null;
    /** One more box, behind the ones before it. */
    const add = (list: Tunnel[], box: NetBox): void => {
      if (box.a0 > box.a1 || box.b0 > box.b1) return;
      this.list = list;
      this.blades = !list[0]?.cave; // (the ice between two bored ways, where they part)
      const verts = all?.verts ?? 0, tris = all?.tris ?? 0;
      const p = this.lay({ ...t, base: t.base + verts, cap: t.cap - verts }, box, out, idx.subarray(tris * 3));
      if (!p) return;
      if (!all) all = p;
      else { all.verts += p.verts; all.tris += p.tris; (all.more ??= []).push(p.qi0, p.qi1, p.qj0, p.qj1); }
    };
    // Vertical lattice edges (terrain quads) a box covers: a in a0..a1, b in b0..b1.
    const rows = (s: number, up: boolean): number => (up ? Math.min(ns - 1, Math.ceil((s - s0) / cell)) : Math.max(1, Math.floor((s - s0) / cell)));
    const cols = (l: number, up: boolean): number => (up ? Math.min(nl - 1, Math.ceil((l - l0) / cell)) : Math.max(1, Math.floor((l - l0) / cell)));
    const deep = (m: number): number => -Math.ceil((m + BLEND + 2) / cell) - 1;
    // (no wider than a tunnel changes anything, Tunnels.reachOf: a kicker may stand right behind its way out)
    // (a box each, but one for those whose boxes meet: one round all of them took in the open snow between them, and a kicker standing there was drawn as coarse as the grid)
    let groups: Group[] = [];
    for (let apart = APART; ; apart *= 2) {
      groups = [];
      for (const tn of plain) {
        const reach = this.tunnels.reachOf(tn), side = this.tunnels.halfWidth(tn);
        const g: Group = {
          of: [tn], a0: rows(tn.sa - reach + side, false), a1: rows(tn.sb + reach - side, true),
          b0: cols(tn.l - reach, false), b1: cols(tn.l + reach, true), deepest: this.tunnels.maxDepth(tn),
        };
        for (let i = 0; i < groups.length; i++) {
          const o = groups[i]!;
          if (o.a0 > g.a1 + apart || g.a0 > o.a1 + apart || o.b0 > g.b1 + apart || g.b0 > o.b1 + apart) continue;
          g.of.unshift(...o.of); g.deepest = Math.max(g.deepest, o.deepest);
          g.a0 = Math.min(g.a0, o.a0); g.a1 = Math.max(g.a1, o.a1); g.b0 = Math.min(g.b0, o.b0); g.b1 = Math.max(g.b1, o.b1);
          groups.splice(i, 1);
          i = -1; // (grown, it may meet one it did not before)
        }
        groups.push(g);
      }
      if (groups.length <= MOST) break;
    }
    for (const g of groups) add(g.of, { a0: g.a0, a1: g.a1, b0: g.b0, b1: g.b1, m0: deep(g.deepest), m1: 1, cut: 0 });
    // The halls' cuts, a box each. (No other tunnel may reach into one: halls are put where none runs.)
    for (const tn of found) if (tn.cave) for (const end of [0, 1] as const) {
      const [u0, u1, x0, x1] = cutSpan(tn.cave, end, this.span) as unknown as [number, number, number, number];
      // (the cut's last row by the halls' own mesh is the same for every tile)
      const cut = cutRows(tn.cave, end, cell), a = cut - Math.round(s0 / cell);
      if (end === 0 ? a < 1 : a > ns - 1) continue;
      this.hall[0] = tn;
      add(this.hall, {
        a0: end === 0 ? rows(tn.sa + u0, false) : Math.max(1, a), a1: end === 0 ? Math.min(ns - 1, a) : rows(tn.sa + u1, true),
        b0: cols(tn.cave.l + x0 - 2 * cell, false), b1: cols(tn.cave.l + x1 + 2 * cell, true),
        m0: deep(this.tunnels.maxDepth(tn)), m1: 1, cut: end === 0 ? (a <= ns - 1 ? 1 : 0) : a >= 1 ? -1 : 0,
      });
    }
    return all;
  }

  protected paint(o: TunnelBuffers, v: number, s: number, l: number, y: number, yr: number): void {
    // Texture: across the floor by l as the grid has it; up the walls and over the vault unrolled
    // round the tube (else the snow's grain would stream down the walls in long streaks).
    const tn = this.tunnels.nearest(s, l, this.list);
    let u = l, under = 0, dark = 0, over = 0;
    if (tn) {
      const from = this.tunnels.fromMouth(tn, s), inside = smooth01((-yr - 0.5) / 2);
      if (tn.cave) { u = hallGrain(l, y - this.tunnels.hallFloor(tn, s), inside); under = 1; over = y - this.tunnels.hallFloorUnder(tn, s, l, y, y - yr); }
      else {
        const route = this.tunnels.routeNear(tn, s, l), up = y - this.tunnels.floorAt(tn, s, this.height, l, route);
        const ra = this.tunnels.at(tn, route, s), c = ra.c, w = ra.w;
        over = up;
        u = l + (c + Math.atan2(l - c, Math.max(0.01, up)) * TUBE_W - l) * smooth01(up / 1.5) * inside;
        // (under the vault, between its mouths: the rounded rims outside it face the open sky)
        under = 1 - smooth01((Math.abs(l - c) - w - 0.5) / 2);
      }
      under *= smooth01(from / 3);
      dark = smooth01((from - 3) / 16);
    }
    o.uv[v * 2] = u / 4; o.uv[v * 2 + 1] = s / 4;
    iceSkin(o, v, -yr, under, dark, over, tn?.cave ? HALL_DUSK : undefined, tn?.cave ? HALL_ICE : undefined);
    if (tn?.cave) { const c = tn.cave, q = s - tn.sa; lightRoof(o.relief, o.rock, v, roofLight(c, q, l - c.l, y - this.tunnels.hallFloor(tn, s) + read(c.ways[0]!.lane.f, q))); }
  }
}

/**
 * The texture's way across in a hall at l, `up` metres over its floor: by l on the floor, up the walls and over the vault on a
 * slant. (Unrolled round each way, as a tunnel's, it tore where one way's walls meet the next one's.)
 */
export function hallGrain(l: number, up: number, inside = 1): number { return l + 0.9 * up * smooth01(up / 3) * inside; }

/** The walls are all ice this far over the floor, m. */
const ICE_FROM = 1.6;
/** A hall's are over a longer way, two cells and more: so the line between snow and ice runs even, however the mesh steps up the wall. */
export const HALL_ICE = 3.4;

/**
 * The shading of vertex v of a tunnel or hall, `buried` metres under the snow; `under`: 0..1 under its
 * vault, `dark`: 0..1 how far in from its mouths, `over`: metres over its floor (NaN: none there), `dusk`: how much of the light that takes, `from`: where the walls are all ice, over the floor. The normal is written already.
 */
export function iceSkin(o: TunnelBuffers, v: number, buried: number, under: number, dark: number, over: number, dusk = 0.72, from = ICE_FROM): void {
  const ny = o.normal[v * 3 + 1]!;
  o.piste[v] = 0;
  // Inside: blue glacier ice on walls and vault; the ridden floor stays snow. The ice is the
  // ordinary ice channel (aRock 0..-1); aRelief.x says it is a tunnel's (2..3: glossy, banded,
  // glowing as far past 2 as the roof is thin enough for daylight to come through it). Both fade
  // in smoothly from the mouths' rims, so no triangle mixes two kinds of surface.
  const depth = smooth01((buried - 0.8) / 2.6) * under;
  // The floor and its banked powder U stay snow. Where the ice begins goes by the height over the floor,
  // which rises evenly from one vertex to the next: by the normal, which turns within a single cell of the
  // mesh, the border came out as saw teeth.
  const ice = depth * (over === over ? Math.min(1, Math.max(0, over / from)) : 1 - smooth01((ny - 0.2) / 0.3));
  const glow = smooth01((4 - buried) / 3) * (1 - smooth01((ny + 0.1) / 0.5));
  o.rock[v] = -0.95 * ice;
  o.relief[v * 2] = (2 + glow) * smooth01((buried - 0.3) / 1.2) * under;
  // Darker the further in from the mouths (Quest draws no shadows): deep blue dusk inside.
  const inside = dark * depth;
  // (and how far in, as aRelief.y below 0, which no open snow has: past the mouths the sun's
  // light is cut, but not on the rims round them, open to the sky)
  o.relief[v * 2 + 1] = -inside;
  const dim = 1 - dusk * inside;
  o.color[v * 3] = 0.9 * dim * (1 - 0.25 * inside);
  o.color[v * 3 + 1] = 0.95 * dim * (1 - 0.1 * inside);
  o.color[v * 3 + 2] = dim;
}
