import * as THREE from 'three';
import { linkRails, makeRail, type Rail, type RailProvider } from '../physics/Rails';
import type { Ground, GroundSample } from '../terrain/Ground';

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

/**
 * Solid walls round a rectangle (world corners in order, x/z pairs): each at body height over the
 * lower of the snow there and the floor on top, so a rider on the snow outside meets the wall, and a
 * rider level with the floor (an uphill side dug in) rides on over the edge. None where it is `open` (a ramp).
 */
export function wallRails(out: Rail[], corners: readonly number[], floorY: number, groundAt: (x: number, z: number) => number, open?: (x: number, z: number) => boolean): void {
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let k = 0; k < 4; k++) {
    const ax = corners[k * 2]!, az = corners[k * 2 + 1]!, bx = corners[((k + 1) % 4) * 2]!, bz = corners[((k + 1) % 4) * 2 + 1]!;
    // In pieces of about 2.5 m, so each follows the snow along a wall that stands on a slope.
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2.5));
    for (let j = 0; j < n; j++) {
      const x0 = ax + ((bx - ax) * j) / n, z0 = az + ((bz - az) * j) / n, x1 = ax + ((bx - ax) * (j + 1)) / n, z1 = az + ((bz - az) * (j + 1)) / n;
      if (open && open((x0 + x1) / 2, (z0 + z1) / 2)) continue;
      const g0 = groundAt(x0, z0), g1 = groundAt(x1, z1);
      // (where the floor stands less than half a metre over the snow there is no wall: the board steps up onto it)
      if (floorY - g0 < 0.5 && floorY - g1 < 0.5) continue;
      a.set(x0, Math.min(g0, floorY) + 1, z0);
      b.set(x1, Math.min(g1, floorY) + 1, z1);
      out.push(edgeRail(a, b, true));
    }
  }
}



/** A level floor to ride on: a world rectangle (centre, yaw, half sizes) at height y. */
export interface Deck { x: number; z: number; yaw: number; hw: number; hd: number; y: number; /** Rise per metre along its own x (a ramp). */ tilt?: number }

export interface DeckSource { readonly decks: readonly Deck[] }

/**
 * The ground the rider's physics stands on, with the lift terminals' decks laid over the snow: where
 * a deck stands above the snow the board rides on the deck (its walls from the snow are bump rails,
 * so a rider coming from below meets the wall rather than stepping up onto it).
 */
export class DeckGround implements Ground {
  sources: readonly DeckSource[] = [];
  constructor(private readonly inner: Ground) {}

  sample(x: number, z: number, out: GroundSample): GroundSample {
    this.inner.sample(x, z, out);
    for (let i = 0; i < this.sources.length; i++) {
      const ds = this.sources[i]!.decks;
      for (let k = 0; k < ds.length; k++) {
        const d = ds[k]!;
        const tilt = d.tilt ?? 0;
        if (!(d.y + Math.abs(tilt) * d.hw > out.height)) continue;
        const dx = x - d.x, dz = z - d.z, c = Math.cos(d.yaw), s = Math.sin(d.yaw), along = dx * c - dz * s;
        if (Math.abs(along) > d.hw || Math.abs(dx * s + dz * c) > d.hd || !(d.y + along * tilt > out.height)) continue;
        out.height = d.y + along * tilt;
        if (!out.heightOnly) { out.normal.set(-tilt * c, 1, tilt * s).normalize(); out.surface = 'groomer'; out.depth = 0; }
      }
    }
    return out;
  }

  builtLip(x: number, z: number): boolean {
    return this.inner.builtLip ? this.inner.builtLip(x, z) : false;
  }
}
