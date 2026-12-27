import * as THREE from 'three';
import { linkRails, makeRail, type Rail, type RailProvider } from '../physics/Rails';
import type { Solids } from '../physics/Solids';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { RockWalls } from '../terrain/RockWalls';

/**
 * The gondola and the chairlift as things to ride (Darius: grindable, with collision):
 * - their haul ropes are steel lines to grind, piece by piece along the sag;
 * - the roofs' edges are steel copings.
 * What is solid of them, roofs to stand on included, is in physics/Solids.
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

/** A straight steel piece: a coping. */
export function edgeRail(a: THREE.Vector3, b: THREE.Vector3): Rail {
  return makeRail(nextId++, 'rail', a, b);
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

/** A level floor to ride on: a world rectangle (centre, yaw, half sizes) at height y. */
export interface Deck { x: number; z: number; yaw: number; hw: number; hd: number; y: number; /** Rise per metre along its own x (a ramp). */ tilt?: number; /** Snow is banked up to it all round, falling this much per metre. */ bank?: number }

/** A ramp's bank reaches out no further than this, m. */
export const BANK_REACH = 12;

/** How far out from a ramp's edge at (along, across), going (ou, ov), its bank is well under the slope's snow, m; BANK_REACH if it does not get there. */
export function bankFoot(d: Deck, along: number, across: number, ou: number, ov: number, height: (x: number, z: number) => number): number {
  const c = Math.cos(d.yaw), s = Math.sin(d.yaw), bed = d.y + along * (d.tilt ?? 0), fall = d.bank ?? 1;
  let wide = 0.35;
  for (; wide < BANK_REACH; wide += 0.5) {
    const u = along + ou * wide, v = across + ov * wide;
    if (bed - wide * fall < height(d.x + u * c + v * s, d.z - u * s + v * c) - 0.2) return wide;
  }
  return BANK_REACH;
}

export interface DeckSource { readonly decks: readonly Deck[] }

/**
 * The ground the rider's physics stands on, with the lift terminals' decks laid over the snow: where
 * a deck stands above the snow the board rides on the deck (its foundation is solid, so a rider coming
 * from below meets it rather than stepping up onto it). A roof is ground only to who is above it.
 */
export class DeckGround implements Ground {
  sources: readonly DeckSource[] = [];
  solids: Solids | null = null;
  /** The canyon's walls: their tops are ground too. */
  rock: RockWalls | null = null;
  constructor(private readonly inner: Ground) {}

  sample(x: number, z: number, out: GroundSample): GroundSample {
    this.inner.sample(x, z, out);
    for (let i = 0; i < this.sources.length; i++) {
      const ds = this.sources[i]!.decks;
      for (let k = 0; k < ds.length; k++) {
        const d = ds[k]!;
        const tilt = d.tilt ?? 0;
        if (!(d.y + Math.abs(tilt) * d.hw > out.height)) continue;
        const dx = x - d.x, dz = z - d.z, c = Math.cos(d.yaw), s = Math.sin(d.yaw), along = dx * c - dz * s, across = dx * s + dz * c;
        // (how far past its edges: there the bank falls away from the nearest of it, round the corners too)
        const on = Math.max(-d.hw, Math.min(d.hw, along)), pu = along - on, pv = across - Math.max(-d.hd, Math.min(d.hd, across)), past = Math.hypot(pu, pv);
        const bank = d.bank ?? 0, y = d.y + on * tilt - past * bank;
        if (past > (bank ? BANK_REACH : 0) || !(y > out.height)) continue;
        out.height = y;
        if (out.heightOnly) continue;
        const gu = (pu ? 0 : tilt) - (past ? (bank * pu) / past : 0), gv = past ? (-bank * pv) / past : 0;
        out.normal.set(-(gu * c + gv * s), 1, gu * s - gv * c).normalize(); out.surface = 'groomer'; out.depth = 0;
      }
    }
    if (out.probeY !== undefined) { this.solids?.roof(x, z, out); this.rock?.roof(x, z, out); }
    return out;
  }

  builtLip(x: number, z: number): boolean | 'track' {
    return this.inner.builtLip ? this.inner.builtLip(x, z) : false;
  }

  softLip(x: number, z: number): boolean {
    return this.inner.softLip ? this.inner.softLip(x, z) : false;
  }
}
