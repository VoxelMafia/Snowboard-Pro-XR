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
    const b0 = f.bandOf(l - 4), b1 = f.bandOf(l + 4);
    let ground = NaN;
    for (let q = k - 1; q <= k + 1; q++) for (let b = b0; b <= b1; b++) {
      const list = f.trees(q, b);
      for (let i = 0; i < list.length; i++) {
        const t = list[i]!;
        const ds = t.s - s;
        if (ds > 4 || ds < -4) continue;
        const dl = t.l - l;
        if (dl > 4 || dl < -4) continue;
        if (ground !== ground) ground = w.heightAt(s, l); // (once, and only near a tree)
        const h = (y - ground) / (t.scale * TALL);
        if (h < 0 || h > TREE_HEIGHT) continue;
        const u = Math.min(1, Math.max(0, (h - 0.95) / (TREE_HEIGHT - 1.65)));
        const crown = t.birch ? 0.9 : (1 - u) ** 1.18 * 2.65 + 0.55;
        const r = crown * t.scale * WIDE + pad;
        if (ds * ds + dl * dl < r * r) return true;
      }
    }
    return false;
  }
}
