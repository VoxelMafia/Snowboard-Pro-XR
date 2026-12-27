import { Vector3 } from 'three';
import { linkRails, makeRail, type Rail, type RailProvider } from '../physics/Rails';
import type { SlopeSpline } from './SlopeSpline';
import { DIG_IN, DIG_OUT, type Route, type Tunnel, type Tunnels } from './Tunnels';

/** A tunnel rail: this long, in pieces this long, its top this high over the floor, this far off the route's centre line. */
export const RAIL_LEN = 32, RAIL_PIECE = 4, RAIL_TOP = 0.6, RAIL_OFF = 2.4;
/** A spur's rail keeps this far in from each mouth (past the floor's ease-in), and its floor reads the snow this far past them. */
const SPUR_IN = 18, SPUR_READ = 26;

/** One route's rail: where it runs (u0..u1 down the system) and its pieces, a line. */
export interface TunnelRail {
  t: Tunnel;
  route: number;
  u0: number;
  u1: number;
  rails: Rail[];
}

/**
 * Steel rails down the spurs' level middles, and down the dug tunnels' routes, one line in each, where the route runs level with the
 * other (between the crossings, clear of the hall and of the mouths' ramps): a long grind through
 * the blue ice, a little off the middle so the line beside it stays free. Pure in the seed; the
 * floor they stand on is the dug floor (Tunnels.dugFloor), so no snow has to be ready for them.
 * Handed to the board with the terrain's other extra rails (wraps the provider it is given).
 */
export class TunnelRails implements RailProvider {
  private readonly cache = new Map<number, TunnelRail[]>();
  private readonly list: Rail[] = [];
  private readonly near_: Tunnel[] = [];
  private readonly loc = new Float64Array(2);
  private readonly w = new Float64Array(2);
  private hintS = 0;

  /**
   * `ready(s, l)`: is the snow at (s, l) made (asking puts it on its way)? A spur's rail stands on
   * its floor, which is read from the snow along its whole length: it waits until all of it is
   * there rather than build a chunk on the spot. Without it (tests) the snow is made as it is read.
   */
  constructor(private readonly inner: RailProvider | null, private readonly tunnels: Tunnels, private readonly spline: SlopeSpline,
    private readonly ready: ((s: number, l: number) => boolean) | null = null) {}

  /** The rails of system t (built once, kept while it is near). */
  railsOf(t: Tunnel): readonly TunnelRail[] {
    let got = this.cache.get(t.id);
    if (got) return got;
    got = [];
    if (t.gorge || t.slim || t.bore || t.cave) return cacheSet(this.cache, t.id, got); // (a gallery's sweep and the short straight ones stay free)
    if (t.dig > 0) {
      for (let r = 0; r < t.routes.length; r++) {
        const u0 = this.window(t, t.routes[r]!);
        if (Number.isNaN(u0)) continue;
        got.push(this.build(t, r, u0, RAIL_LEN));
      }
    } else {
      // A spur: about one in three (by the seed; the rest are left free for riding) has one rail down its middle stretch, as long as the floor's ease-in at the mouths
      // leaves (in whole pieces), to one side (by the seed) so the other half of the tube stays free.
      if (((Math.imul(t.id - 2 ** 45, 0x9e3779b1) >>> 0) % 3) !== 0) return cacheSet(this.cache, t.id, got);
      if (this.ready) {
        let all = true;
        for (let s = t.sa - SPUR_READ; s <= t.sb + SPUR_READ + 15.99; s += 16) all = this.ready(Math.min(s, t.sb + SPUR_READ), t.l) && all;
        if (!all) return got; // (not kept: asked again next time)
      }
      const len = t.sb - t.sa, span = Math.floor((len - 2 * SPUR_IN) / RAIL_PIECE) * RAIL_PIECE;
      if (span >= 3 * RAIL_PIECE) got.push(this.build(t, 0, (len - span) / 2, span));
    }
    return cacheSet(this.cache, t.id, got);
  }

  /** Where down route r a rail fits: the first stretch where its floor rises and falls only with the snow. NaN if none. */
  private window(t: Tunnel, r: Route): number {
    const len = t.sb - t.sa, tn = this.tunnels;
    // (the second half for the lower route, the first for the upper: never side by side)
    const from = r.lifted ? DIG_IN + 10 : len / 2, to = r.lifted ? len / 2 : len - DIG_OUT - 10;
    search: for (let u0 = from; u0 + RAIL_LEN <= to; u0 += 4) {
      const ref = tn.at(t, r, t.sa + u0).rise;
      for (let u = u0; u <= u0 + RAIL_LEN + 6; u += 2) {
        const p = tn.at(t, r, t.sa + u);
        if (Math.abs(p.rise - ref) > 0.05 || p.hall > 0) continue search;
      }
      return u0;
    }
    return NaN;
  }

  private build(t: Tunnel, route: number, u0: number, length: number): TunnelRail {
    const r = t.routes[route]!, tn = this.tunnels, sp = this.spline, w = this.w;
    const n = Math.round(length / RAIL_PIECE), rails: Rail[] = [];
    const base = (t.id - 2 ** 45) * 64 + route * 32;
    const side = t.dig > 0 ? r.side : (Math.round(t.sa / 6) & 1) === 0 ? -1 : 1;
    const at = (u: number, out: Vector3): Vector3 => {
      const s = t.sa + u, c = tn.at(t, r, s).c + RAIL_OFF * side;
      sp.toWorldXZ(s, c, w);
      return out.set(w[0]!, (t.dig > 0 ? tn.dugFloor(t, r, s) : tn.spurFloor(t, s, c)) + RAIL_TOP, w[1]!);
    };
    const a = new Vector3(), b = new Vector3();
    for (let i = 0; i < n; i++) {
      at(u0 + i * RAIL_PIECE, a); at(u0 + (i + 1) * RAIL_PIECE, b);
      const rail = makeRail(3e15 + base + i, 'rail', a, b);
      rail.surface = 'metal';
      rails.push(rail);
    }
    linkRails(3e15 + base, rails);
    return { t, route, u0, u1: u0 + length, rails };
  }

  near(x: number, z: number): readonly Rail[] {
    const list = this.list;
    list.length = 0;
    if (this.inner) { const more = this.inner.near(x, z); for (let i = 0; i < more.length; i++) list.push(more[i]!); }
    this.spline.project(x, z, this.hintS, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!;
    this.hintS = Math.max(0, s);
    for (const t of this.tunnels.within(s - 30, s + 30, l - 30, l + 30, this.near_)) {
      for (const tr of this.railsOf(t)) {
        if (s < t.sa + tr.u0 - 25 || s > t.sa + tr.u1 + 25) continue;
        for (let i = 0; i < tr.rails.length; i++) list.push(tr.rails[i]!);
      }
    }
    return list;
  }
}

/** Keep `got` for `id` (the oldest of more than 16 let go). */
function cacheSet(cache: Map<number, TunnelRail[]>, id: number, got: TunnelRail[]): TunnelRail[] {
  if (cache.size > 16) cache.delete(cache.keys().next().value!);
  cache.set(id, got);
  return got;
}
