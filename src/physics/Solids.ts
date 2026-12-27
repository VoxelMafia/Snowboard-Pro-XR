import type { Vector3 } from 'three';
import type { GroundSample } from '../terrain/Ground';

/**
 * What people have built on the mountain, as solid boxes: walls, huts, roofs, masts, a parked car.
 * Nobody passes through them, on the snow, in the air or tumbling, and none of them ends a run: a wall
 * takes the speed that goes into it and turns most of the rest along itself, as the ice does (IceWallPush).
 * What can be stood on (`stand`) is ground to whoever is above it (roof(), read by DeckGround).
 */
export interface Solid {
  /** Middle, heading and half sizes: its own u runs along (cos yaw, -sin yaw), v along (sin yaw, cos yaw). */
  x: number; z: number; yaw: number; hw: number; hd: number;
  /** Bottom and top, world. With `shape` the top is y1 + shape(u, v). */
  y0: number; y1: number;
  shape?: ((u: number, v: number) => number) | undefined;
  /** With a shape: how thick it is under its top (else it reaches down to y0). */
  thick?: number | undefined;
  stand?: boolean | undefined;
}

/** Whoever builds something: its solids (made anew only when it is set out again) and a circle round them. */
export interface SolidSource {
  readonly solids: readonly Solid[];
  readonly boundX: number;
  readonly boundZ: number;
  readonly boundR: number;
}

/** A body as the walls meet it: half its width, and from where to where it reaches over its position, m. */
export interface Body { r: number; low: number; high: number }
/** On the board: what is lower than a step is ridden up onto. */
export const STEP = 0.45;
export const RIDER: Body = { r: 0.35, low: STEP, high: 1.6 };
/** Fallen: the body lies round its middle (Ragdoll: FEET over the position). */
export const FALLEN: Body = { r: 0.35, low: 0.4, high: 0.75 };

/** Whoever looks ahead sees a roof they are on rise this far over them, m. */
const AHEAD = 2;
/** Of the speed a slanting hit takes, this much is kept, turned along the wall (as at the ice). */
const GLANCE = 0.75;
/** Eased out of a wall by no more than this a step, m: a push, never a leap. */
const EASE = 0.04;
/** Held against a wall and going nowhere: along it to its nearer end, m a step. */
const SLIP = 0.02;
/** Thrown back a little by a hard hit, so that nobody is left standing with the nose at the wall. */
const BACK = 0.15, BACK_MOST = 1.6;

export class Solids {
  sources: readonly SolidSource[] = [];

  /** Is something built within `r` of (x, z), at height `y` (any height if left out)? */
  hits(x: number, z: number, r: number, y?: number): boolean {
    for (let i = 0; i < this.sources.length; i++) {
      const src = this.sources[i]!;
      if (away(src, x, z)) continue;
      for (let k = 0; k < src.solids.length; k++) {
        const o = src.solids[k]!, dx = x - o.x, dz = z - o.z, c = Math.cos(o.yaw), s = Math.sin(o.yaw), u = dx * c - dz * s, v = dx * s + dz * c;
        if (Math.abs(u) >= o.hw + r || Math.abs(v) >= o.hd + r) continue;
        if (y === undefined) return true;
        const top = topAt(o, u, v);
        if (y < top && y > (o.thick === undefined ? o.y0 : top - o.thick)) return true;
      }
    }
    return false;
  }

  /** The roof under somebody at out.probeY - 1, if it is higher than what is there already. */
  roof(x: number, z: number, out: GroundSample): void {
    const reach = out.probeY! - 1 + (out.ahead ? AHEAD : STEP);
    for (let i = 0; i < this.sources.length; i++) {
      const src = this.sources[i]!;
      if (away(src, x, z)) continue;
      for (let k = 0; k < src.solids.length; k++) {
        const o = src.solids[k]!;
        if (!o.stand) continue;
        const dx = x - o.x, dz = z - o.z, c = Math.cos(o.yaw), s = Math.sin(o.yaw), u = dx * c - dz * s, v = dx * s + dz * c;
        if (Math.abs(u) > o.hw || Math.abs(v) > o.hd) continue;
        const top = topAt(o, u, v);
        if (top > reach || !(top > out.height)) continue;
        out.height = top;
        if (out.heightOnly) continue;
        const gu = o.shape ? (topAt(o, u + 0.1, v) - topAt(o, u - 0.1, v)) / 0.2 : 0, gv = o.shape ? (topAt(o, u, v + 0.1) - topAt(o, u, v - 0.1)) / 0.2 : 0;
        out.normal.set(-(gu * c + gv * s), 1, gu * s - gv * c).normalize();
        out.surface = 'groomer'; out.depth = 0;
      }
    }
  }

  /** Puts a body that has got into something back out of it. How hard it hit, m/s; 0 = nothing touched, or only leant on. */
  push(at: { position: Vector3; velocity: Vector3 }, body: Body): number {
    const p = at.position, w = at.velocity;
    let hard = 0;
    for (let i = 0; i < this.sources.length; i++) {
      const src = this.sources[i]!;
      if (away(src, p.x, p.z)) continue;
      for (let k = 0; k < src.solids.length; k++) {
        const o = src.solids[k]!, dx = p.x - o.x, dz = p.z - o.z;
        if (Math.abs(dx) + Math.abs(dz) > (o.hw + o.hd + 2 * body.r) * 1.5) continue;
        const c = Math.cos(o.yaw), s = Math.sin(o.yaw), u = dx * c - dz * s, v = dx * s + dz * c;
        const eu = o.hw + body.r - Math.abs(u), ev = o.hd + body.r - Math.abs(v);
        if (eu <= 0 || ev <= 0) continue;
        const top = topAt(o, u, v), under = p.y + body.high - (o.thick === undefined ? o.y0 : top - o.thick);
        if (p.y + body.low >= top || under <= 0) continue;
        // The head at a ceiling: down again.
        if (under < 0.5 && under < eu && under < ev) {
          if (w.y > 0) { hard = Math.max(hard, w.y); w.y = 0; }
          continue;
        }
        const g = eu < ev ? (u >= 0 ? 1 : -1) : v >= 0 ? 1 : -1, nx = eu < ev ? g * c : g * s, nz = eu < ev ? -g * s : g * c;
        const out = Math.min(EASE, eu < ev ? eu : ev), vn = w.x * nx + w.z * nz;
        p.x += nx * out; p.z += nz * out;
        if (vn >= 0) continue;
        const was = Math.hypot(w.x, w.z);
        w.x -= nx * vn; w.z -= nz * vn;
        const now = Math.hypot(w.x, w.z), along = now / was;
        if (along > 0.3) { const more = 1 + (was / now - 1) * GLANCE * Math.min(1, (along - 0.3) / 0.3); w.x *= more; w.z *= more; }
        else if (vn < -2) { const back = Math.min(BACK_MOST, -vn * BACK); w.x += nx * back; w.z += nz * back; }
        else if (now < 1) {
          // (toward the nearer end, u or v growing or shrinking)
          const e = eu < ev ? (v >= 0 ? 1 : -1) : u >= 0 ? 1 : -1;
          p.x += e * SLIP * (eu < ev ? s : c); p.z += e * SLIP * (eu < ev ? c : -s);
        }
        hard = Math.max(hard, -vn);
      }
    }
    return hard;
  }
}

function away(src: SolidSource, x: number, z: number): boolean {
  const r = src.boundR + 20, dx = x - src.boundX, dz = z - src.boundZ;
  return dx * dx + dz * dz > r * r;
}

function topAt(o: Solid, u: number, v: number): number {
  return o.shape ? o.y1 + o.shape(Math.max(-o.hw, Math.min(o.hw, u)), Math.max(-o.hd, Math.min(o.hd, v))) : o.y1;
}
