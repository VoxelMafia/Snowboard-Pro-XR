import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import type { Ground, GroundSample } from '../terrain/Ground';
import { Vector3 } from 'three';
import type { SnowPuffs } from './SnowPuffs';

/** Trees that already let go of their snow (the last ones passed): not twice. */
const REMEMBER = 24;
/** Height of a full-grown spruce, metres (Models.spruceGeometry). */
const TREE_HEIGHT = 8.2;

export interface ReactionWorld {
  toWorldXZ(s: number, l: number, out: Float64Array): Float64Array;
  ground: Ground;
  features: Pick<FeaturePlacer, 'trees' | 'sectionLength' | 'bandOf' | 'featuresIn'>;
}

/**
 * The mountain answers the rider. Brush past a tree or land beside it and the snow on its branches
 * comes down; drop off a lip and a piece of it breaks away; bounce on pillows and they puff; slash
 * a rock and the snow on it flies. Always caused by the rider, always the same in the headset and
 * on the pad. Draws through the shared SnowPuffs pool; nothing allocated while riding.
 */
export class Reactions {
  /** Count of each since the start (tests, debug). */
  dumps = 0;
  breaks = 0;
  poofs = 0;
  /** The last tree dump, for sound and rumble: strength 0..1, set for one frame. */
  dumped = 0;
  private readonly done = new Float64Array(REMEMBER).fill(-1);
  private doneAt = 0;
  private readonly xz = new Float64Array(2);
  private readonly gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'powder', heightOnly: true };
  private readonly found: Feature[] = [];
  private seed = 7;

  constructor(private readonly world: ReactionWorld, private readonly puffs: SnowPuffs, private readonly light: boolean) {}

  private rnd(): number {
    let s = this.seed;
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    this.seed = s;
    return ((s >>> 0) % 10000) / 10000;
  }

  reset(): void {
    this.done.fill(-1);
  }

  /** Every frame on the snow or in the air: trees within reach of the rider at slope (s, l) moving at `speed` let go. */
  pass(s: number, l: number, speed: number): void {
    this.dumped = 0;
    if (speed < 4) return;
    this.near(s, l, 1.7, Math.min(1, speed / 14));
  }

  /** A landing at (s, l) with `impact` m/s: it shakes the trees around it, and pillows puff. */
  land(s: number, l: number, impact: number, vx: number, vz: number): void {
    if (impact < 4) return;
    const hard = Math.min(1, (impact - 4) / 8);
    this.near(s, l, 3 + 5 * hard, 0.5 + 0.5 * hard);
    const fs = this.world.features.featuresIn(s - 2, s + 2, this.found, l, l);
    for (let i = 0; i < fs.length; i++) {
      const f = fs[i]!;
      if (f.kind !== 'pillows' || Math.abs(l - f.lateral) > f.width * 0.5 + 1) continue;
      // A pillow: the whole cushion puffs out sideways and settles.
      const at = this.world.toWorldXZ(s, l, this.xz), x = at[0]!, z = at[1]!;
      const y = this.world.ground.sample(x, z, this.gs).height;
      const n = this.light ? 5 : 9;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + this.rnd(), out = 2.5 + 3 * hard + this.rnd() * 2;
        this.puffs.puff(x + Math.cos(a) * 0.5, y + 0.3, z + Math.sin(a) * 0.5, Math.cos(a) * out + vx * 0.3, 1 + this.rnd() * 1.5, Math.sin(a) * out + vz * 0.3, 0.8, 1.6 + 1.4 * hard, 1.1 + this.rnd() * 0.6);
      }
      this.poofs++;
      break;
    }
  }

  /** Dropping off a lip at world (x, y, z), moving at (vx, vz): a piece of the lip breaks away and falls with the rider. */
  lip(x: number, y: number, z: number, vx: number, vz: number): void {
    const n = this.light ? 5 : 9;
    for (let k = 0; k < n; k++) {
      const r = this.rnd(), q = this.rnd() - 0.5;
      this.puffs.clump(x + q * 1.6, y - 0.1 - r * 0.3, z + (this.rnd() - 0.5) * 1.6, vx * (0.15 + 0.3 * r) + q * 1.5, 0.3 - r, vz * (0.15 + 0.3 * r) + q, 0.16 + 0.3 * r * r, 1.1 + r * 0.7, r * 0.15);
    }
    for (let k = 0; k < (this.light ? 2 : 4); k++) {
      const r = this.rnd();
      this.puffs.puff(x + (r - 0.5) * 1.5, y, z + (this.rnd() - 0.5) * 1.5, vx * 0.3, 0.4 + r, vz * 0.3, 0.6, 1.4 + r, 0.9 + r * 0.6);
    }
    this.breaks++;
  }

  /** The board touched rock at world (x, y, z) with `strength` 0..1: the snow lying on it flies off along the way of travel. */
  rock(x: number, y: number, z: number, vx: number, vz: number, strength: number): void {
    const n = this.light ? 3 : 6;
    for (let k = 0; k < n; k++) {
      const r = this.rnd(), q = this.rnd() - 0.5;
      this.puffs.clump(x + q, y + 0.1, z + q, vx * (0.3 + 0.4 * r) + q * 3, 1.5 + 3 * r * strength, vz * (0.3 + 0.4 * r) - q * 3, 0.08 + 0.14 * r, 0.7 + 0.5 * r);
    }
    this.puffs.puff(x, y + 0.2, z, vx * 0.4, 1.2, vz * 0.4, 0.5, 1.2 + strength, 0.8);
  }

  private near(s: number, l: number, reach: number, strength: number): void {
    const f = this.world.features, k = Math.floor(s / f.sectionLength), b = f.bandOf(l);
    const trees = f.trees(k, b);
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i]!;
      const ds = t.s - s;
      if (ds > reach + 2 || ds < -reach - 2) continue;
      const dl = t.l - l, r = reach + t.r;
      if (dl > r || dl < -r || ds * ds + dl * dl > r * r) continue;
      const key = (k * 512 + b + 256) * 4096 + i;
      if (this.done.indexOf(key) >= 0) continue;
      this.done[this.doneAt] = key;
      this.doneAt = (this.doneAt + 1) % REMEMBER;
      this.dump(t.s, t.l, t.scale, t.birch === true, strength);
    }
  }

  /** The snow on a tree at slope (s, l) comes down: clumps off the boughs from the top first, and the cloud they make. */
  dump(s: number, l: number, scale: number, bare: boolean, strength: number): void {
    const at = this.world.toWorldXZ(s, l, this.xz), x = at[0]!, z = at[1]!;
    const y = this.world.ground.sample(x, z, this.gs).height;
    const h = TREE_HEIGHT * scale;
    // (a bare birch holds little: a dusting off the twigs)
    const load = bare ? 0.4 : 1;
    const clumps = Math.round((this.light ? 6 : 12) * load * (0.6 + 0.4 * strength));
    for (let k = 0; k < clumps; k++) {
      const u = this.rnd(), a = this.rnd() * Math.PI * 2;
      // Boughs are wider low down; the top lets go first and knocks the rest loose on its way.
      const up = 0.25 + 0.65 * u, rad = (1 - up) * 2.1 * scale + 0.2;
      this.puffs.clump(x + Math.cos(a) * rad, y + h * up, z + Math.sin(a) * rad, Math.cos(a) * 0.5, -0.5 - this.rnd(), Math.sin(a) * 0.5, (0.14 + 0.34 * this.rnd() * this.rnd()) * (0.7 + 0.3 * scale), Math.sqrt((2 * h * up) / 9.81) + 0.1, (1 - up) * 0.35 + this.rnd() * 0.1);
    }
    const puffs = Math.round((this.light ? 3 : 6) * load);
    for (let k = 0; k < puffs; k++) {
      const u = this.rnd(), a = this.rnd() * Math.PI * 2;
      // The fine snow hangs under the tree as a veil, then a cloud rolls out at its foot.
      this.puffs.puff(x + Math.cos(a) * scale, y + h * 0.5 * u + 0.4, z + Math.sin(a) * scale, Math.cos(a) * (1 + u), -1.2 * u, Math.sin(a) * (1 + u), 0.9 * scale, 1.8 * scale + u, 1.3 + u * 0.9, 0.15 + (1 - u) * 0.5);
    }
    this.dumps++;
    this.dumped = Math.max(this.dumped, strength * load);
  }
}
