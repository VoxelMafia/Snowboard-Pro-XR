import type { FeaturePlacer } from './FeaturePlacer';

export interface CrownWorld {
  /** World (x, z) to slope (s, l), as SlopeSpline.project. */
  project(x: number, z: number, hintS: number, out: Float64Array): Float64Array;
  /** Snow height at slope (s, l), world y. */
  heightAt(s: number, l: number): number;
  features: Pick<FeaturePlacer, 'trees' | 'sectionLength' | 'bandOf'>;
}

/** Height of a full-grown spruce at scale 1, metres (Models.spruceGeometry). */
const TREE_HEIGHT = 8.2;
/** The widest and tallest a tree is drawn for its scale (TileBaker: crown habit variation). */
const WIDE = 1.14, TALL = 1.4;
/** Height of a mountain birch at scale 1 with its top limbs, metres (Models.birchGeometry: a 9 m stem, limbs climbing past it). */
const BIRCH_HEIGHT = 11;
/** The most a tree stands out of the snow, m. */
export function treeTop(t: { scale: number; birch?: boolean }): number { return (t.birch ? BIRCH_HEIGHT : TREE_HEIGHT) * TALL * t.scale; }
/** The biggest tree there is (old-growth firs up to 2.1), and so how far round a point to look for one, metres. */
const MAX_SCALE = 2.1;
const REACH = 3.2 * MAX_SCALE * WIDE;

/**
 * The crowns of the trees as solid shapes, for a camera that must not end up inside one (the
 * rider's trunk collision in FeaturePlacer.obstacleAt is only the stem). A spruce crown is a cone:
 * a broad snow-heavy skirt a metre over the snow, narrowing to the spire. Generous on purpose: a
 * camera kept a little clear of a crown is never inside one. Nothing allocated per call.
 */
export class TreeCrowns {
  private hint = 0;
  private readonly loc = new Float64Array(2);

  constructor(private readonly world: CrownWorld) {}

  /** Is world point (x, y, z), padded by `pad` metres, inside a tree's crown? */
  inside(x: number, y: number, z: number, pad = 0.4): boolean {
    const w = this.world, f = w.features;
    w.project(x, z, this.hint, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!;
    this.hint = Math.max(0, s);
    const k = Math.floor(s / f.sectionLength);
    const b0 = f.bandOf(l - REACH - pad), b1 = f.bandOf(l + REACH + pad);
    let ground = NaN;
    for (let q = k - 1; q <= k + 1; q++) for (let b = b0; b <= b1; b++) {
      const list = f.trees(q, b);
      for (let i = 0; i < list.length; i++) {
        const t = list[i]!;
        // (an old-growth fir's skirt spreads 7 m: look as far as this tree's own crown reaches)
        const reach = (t.birch ? 3.5 : 3.2) * t.scale * WIDE + pad;
        const ds = t.s - s;
        if (ds > reach || ds < -reach) continue;
        const dl = t.l - l;
        if (dl > reach || dl < -reach) continue;
        if (ground !== ground) ground = w.heightAt(s, l); // (once, and only near a tree)
        const h = (y - ground) / (t.scale * TALL);
        let crown: number;
        if (t.birch) {
          // Bare stems to about 2.5 m, then grey limbs reaching out about 3 m, longest mid-crown.
          if (h < 0 || h > BIRCH_HEIGHT) continue;
          crown = 0.7 + 2.8 * Math.sin(Math.PI * Math.min(1, Math.max(0, (h - 2.5) / 8.5)));
        } else {
          if (h < 0 || h > TREE_HEIGHT) continue;
          const u = Math.min(1, Math.max(0, (h - 0.95) / (TREE_HEIGHT - 1.65)));
          crown = (1 - u) ** 1.18 * 2.65 + 0.55;
        }
        const r = crown * t.scale * WIDE + pad;
        if (ds * ds + dl * dl < r * r) return true;
      }
    }
    return false;
  }
}
