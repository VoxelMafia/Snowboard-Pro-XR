import type { Rail, RailProvider } from '../physics/Rails';
import type { Solid, SolidSource } from '../physics/Solids';

/** Looked round again after this far, m (the rails are known well further than that). */
const MOVED = 5;
/** Most of them near one place. */
const MOST = 48;
/** Height of one box of a pylon, m. */
const SLICE = 2;
/** The crib at the cable's top: so far beside the anchor, half its width and length, and how deep its walls go into the lowest snow under it, m. */
export const CRIB = { beside: 2.4, wide: 1.3, long: 1.1, deep: 0.3 };

/**
 * What holds up the cable of the old material ropeway, solid: its lattice pylons and the timber crib of
 * the ruined station at its top (drawn by RailRenderer.cableSpan: change both together).
 */
export class RailMasts implements SolidSource {
  readonly solids: Solid[] = [];
  readonly boundX = 0;
  readonly boundZ = 0;
  readonly boundR = Infinity;
  private readonly pool: Solid[] = Array.from({ length: MOST }, () => ({ x: 0, z: 0, yaw: 0, hw: 0, hd: 0, y0: 0, y1: 0, stand: false }));
  private atX = NaN;
  private atZ = NaN;

  constructor(private readonly rails: RailProvider) {}

  /** Before asking: the rider is at (x, z) now. */
  look(x: number, z: number): void {
    if (Math.abs(x - this.atX) + Math.abs(z - this.atZ) < MOVED) return;
    this.atX = x; this.atZ = z;
    this.solids.length = 0;
    const near = this.rails.near(x, z);
    for (let i = 0; i < near.length; i++) {
      const r = near[i]!, m = r.mast;
      if (!m) continue;
      const yaw = Math.atan2(r.dir.x, r.dir.z), h = m.end;
      // The pylon under its lower end: slices of its taper, each as wide as the steel is at its middle.
      if (h > 0) {
        const n = Math.ceil(h / SLICE), foot = r.b.y - h - 0.9, tall = h + 0.6;
        for (let k = 0; k < n; k++) {
          const half = 0.35 + h * 0.12 + ((0.3 - 0.35 - h * 0.12) * (k + 0.5)) / n;
          this.put(r, 0, yaw, half, half, foot + (tall * k) / n, foot + (tall * (k + 1)) / n, false);
        }
      }
      if (m.crib > 0) this.put(r, CRIB.beside, yaw, CRIB.wide + 0.1, CRIB.long + 0.1, Math.min(r.a.y - m.crib - 1, m.foot - CRIB.deep), r.a.y - m.crib + 1.35, true);
    }
  }

  private put(r: Rail, across: number, yaw: number, hw: number, hd: number, y0: number, y1: number, stand: boolean): void {
    if (this.solids.length === MOST) return;
    const o = this.pool[this.solids.length]!, p = stand ? r.a : r.b, flat = Math.hypot(r.dir.x, r.dir.z);
    o.x = p.x - (r.dir.z / flat) * across; o.z = p.z + (r.dir.x / flat) * across;
    o.yaw = yaw; o.hw = hw; o.hd = hd; o.y0 = y0; o.y1 = y1; o.stand = stand;
    this.solids.push(o);
  }
}
