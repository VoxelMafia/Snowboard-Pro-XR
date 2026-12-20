import * as THREE from 'three';
import { linkRails, makeRail, type Rail, type RailProvider } from '../physics/Rails';

/**
 * The gondola and the chairlift as things to ride (Darius: grindable, with collision):
 * - their haul ropes are steel lines to grind, piece by piece along the sag;
 * - the wheel housings' roof edges are steel copings;
 * - the terminal decks' edges and the tower feet are solid: at body height they turn the rider
 *   aside (the physics' tube bump) instead of letting them pass through, and never end the run.
 *
 * Each lift rebuilds its list only when it is set out again; `near` reuses one array.
 */

export interface LiftRailSource {
  /** This lift's rails (rebuilt when it is set out again), and a circle holding them all. */
  readonly rails: readonly Rail[];
  readonly boundX: number;
  readonly boundZ: number;
  readonly boundR: number;
}

/** Rail ids for lifts start here, clear of the terrain's. */
let nextId = 9_000_000;

/** Lines of rope: each run of fast loop segments (on the rope, not in a terminal) becomes one grindable line. */
export function ropeRails(
  px: Float64Array, py: Float64Array, pz: Float64Array, pt: Float64Array, np: number, fastOver: number, out: Rail[], line: number,
): number {
  let run: Rail[] = [];
  const flush = (): void => {
    if (run.length > 0) { linkRails(line++, run); for (const r of run) out.push(r); }
    run = [];
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let k = 0; k + 1 < np; k++) {
    const d = Math.hypot(px[k + 1]! - px[k]!, py[k + 1]! - py[k]!, pz[k + 1]! - pz[k]!), dt = pt[k + 1]! - pt[k]!;
    if (dt <= 0 || d / dt < fastOver || d < 0.5) { flush(); continue; }
    a.set(px[k]!, py[k]!, pz[k]!); b.set(px[k + 1]!, py[k + 1]!, pz[k + 1]!);
    const r = makeRail(nextId++, 'rail', a, b);
    run.push(r);
  }
  flush();
  return line;
}

/** A straight steel piece (a coping, a deck edge); `solid` turns a body at its height aside. */
export function edgeRail(a: THREE.Vector3, b: THREE.Vector3, solid: boolean): Rail {
  const r = makeRail(nextId++, 'rail', a, b);
  r.solid = solid;
  return r;
}

/** Bounding circle of a list of rails into src (x, z, r). */
export function bound(rails: readonly Rail[], out: { boundX: number; boundZ: number; boundR: number }): void {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const r of rails) for (const p of [r.a, r.b]) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  out.boundX = (x0 + x1) / 2; out.boundZ = (z0 + z1) / 2; out.boundR = Math.hypot(x1 - x0, z1 - z0) / 2;
}

/** The terrain's own extra rails (the car roads' guard rails) and the lifts', as one provider. */
export class LiftRails implements RailProvider {
  private readonly out: Rail[] = [];
  constructor(private readonly inner: RailProvider | null, private readonly lifts: readonly LiftRailSource[]) {}

  near(x: number, z: number): readonly Rail[] {
    const out = this.out;
    out.length = 0;
    if (this.inner) { const more = this.inner.near(x, z); for (let i = 0; i < more.length; i++) out.push(more[i]!); }
    for (let l = 0; l < this.lifts.length; l++) {
      const lift = this.lifts[l]!;
      if (Math.hypot(x - lift.boundX, z - lift.boundZ) > lift.boundR + 30) continue;
      const rs = lift.rails;
      for (let i = 0; i < rs.length; i++) {
        const r = rs[i]!;
        // Within 25 m of the piece (horizontally).
        const ax = x - r.a.x, az = z - r.a.z, dh = Math.hypot(r.dir.x, r.dir.z);
        const t = dh > 1e-6 ? Math.max(0, Math.min(r.length * dh, (ax * r.dir.x + az * r.dir.z) / dh)) : 0;
        const ex = ax - (dh > 1e-6 ? (r.dir.x / dh) * t : 0), ez = az - (dh > 1e-6 ? (r.dir.z / dh) * t : 0);
        if (ex * ex + ez * ez < 625) out.push(r);
      }
    }
    return out;
  }
}
