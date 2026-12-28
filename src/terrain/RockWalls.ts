import { Vector3 } from 'three';
import { hash2, valueNoise2 } from '../core/Rng';
import { BAND, type FeaturePlacer } from './FeaturePlacer';
import type { GroundSample } from './Ground';
import { type IceWall, MAX_CORNERS } from './IceWalls';
import type { SlopeSpline } from './SlopeSpline';
import { edgesBetween, worn } from './Strata';
import type { HeightFn } from './Tunnels';

/**
 * The canyon's black rock as a solid thing: every column of its walls with its own faces, worn back as they are
 * drawn, and a top to land on and ride off. Nothing here eases anybody round the rock (the ice of the glacier does:
 * IceWallPush). Whoever rides into it meets it where they see it, and what the hit does to them is the physics' to say.
 *
 * The pieces of wall round the rider are kept as plain numbers in world metres, laid out one a step as they come near.
 */

/** Something the walls can meet: a rider, a fallen body, a snowmobile. */
export interface Body { position: Vector3; velocity: Vector3 }
/** Takes the speed of a hit out of a body: (nx, nz) the way out of the rock, `into` how fast it went in, m/s; `clip`: only a shoulder caught an edge, the body goes on past it. */
export type Struck = (nx: number, nz: number, into: number, clip: boolean) => void;

/** SnowboardPhysics, as far as the rock has to do with it. */
export interface Rider { readonly state: { readonly position: Vector3; readonly velocity: Vector3; readonly forward: Vector3; readonly rail: unknown; readonly crashed: boolean; readonly grounded: boolean; readonly holding: boolean }; readonly solid: Body; readonly struck: Struck; readonly pastRock: Vector3; readonly steers: number }

/** The rider's half width, m, and that of the middle of a fallen body. */
export const RIDER_WIDE = 0.45, FALLEN_WIDE = 0.2;
/** What stands no higher than this over the board is ridden up onto, m; whoever looks ahead sees a top this much higher. */
const ONTO = 0.45, AHEAD = 2;
/** A top no higher over the snow than this is ground right to the edge of its plan, m. */
const LOW = 1.5;
/** The heights at which a body meets a face, m over its feet: at its knees and at its head. */
const KNEE = 0.55, HEAD = 1.4;
/** Seconds of a physics step, and how fast one who came down inside the rock is let out of it, m/s. */
const STEP = 1 / 120, OUT = 12;
/** A rider needs so much room about them, m (a ball of that radius), or a gap in the rock is none; ROLLS: how often that ball is moved to find its place; and how fast they are let out of one, m/s. */
const ROOM = 1.5, ROLLS = 8, OUT_OF_CRACK = 4;
/** Who rides along a wall (into it no more than ALONG of their speed) goes round what juts out of it by so much at most, m, if they meet that with more than JUTS_AT of their speed. */
const ALONG = 0.5, JUT = 2.6, JUTS_AT = 0.35;
/** One stopped by it slips round it so fast, m/s, and out by so much at most, m. */
const SLIPS = 2.5, SLIPS_BY = 4, TOUCHED = 30;
/** Somebody who comes down faster than this, m/s, is put out to where it is free so far below their feet too at most, m. */
const FALLS = 6, MOST_SUNK = 4;
/** The board's nose and tail reach this far from its middle, and are this thick, m. */
const NOSE = 0.72, TIP = 0.1;
/** A body whose middle, given way by so much, has its way free for so far, m, has only caught an edge of the rock with its shoulder. */
const PAST = 0.9, SLIM = 0.1, GIVES = 0.6;
/** Who is stopped looks so far to either side for a way past the rock, and wants the slope open for so far below, m. */
const ASIDE = 14, BELOW = 3;
/** Pieces of wall kept, the most columns of one, and from how near they are laid out, m (at once where they are nearer than AT_ONCE). */
const SLOTS = 14, COLUMNS = 96, NEAR = 45, AT_ONCE = 12;
/** Looked for again after so far, m. */
const MOVED = 3;
/** The face stands out in front of its plan by no more than this, m. */
const JUTS = 1.2;
/** Blocks stand this deep in the snow under their lowest corner, m, and show the edges of this many beds at most (IceMesher). */
const SINK = 1.4, LEDGES = 5;

/** Numbers of a column: middle, how high its snow and its top are there, the top's rise per metre of x and of z, reach, how much of the wear it takes, depth of the snow on it, corners, its foot, its first point and how many it has, how many ledges, and their heights. */
const C = 14 + LEDGES, GROUND = 2, TOP = 3, RISE_X = 4, RISE_Z = 5, REACH = 6, SMALL = 7, SNOW = 8, CORNERS = 9, FOOT = 10, FIRST = 11, POINTS = 12, BEDS = 13, LEDGE = 14;
/** Outlines kept at hand, and for how much of a height they are taken for the same, m. */
const FACES = 24, SAME = 0.2;
/** Whoever is no deeper than this behind a face goes back out through it, m. */
const SHALLOW = 0.6;
/** How many ways out are tried from deeper in, and how far at most, m. */
const WAYS = 16, FAR_IN = 30;
/** Numbers of a side of its plan: the way it looks (x, z), how far out it lies along that, how high another column stands against it, and the corner it begins at (x, z). */
const E = 6;
/** Numbers of a point of its outline: place (x, z), the way it wears back, whether it does, and how far that can go. */
const P = 6, MOST_POINTS = 3000;

interface Slot { wall: IceWall | null; x: number; z: number; r: number; n: number; readonly cols: Float64Array; readonly sides: Float64Array; readonly points: Float64Array }

export class RockWalls {
  private readonly slots: Slot[] = Array.from({ length: SLOTS }, () => ({ wall: null, x: 0, z: 0, r: 0, n: 0, cols: new Float64Array(COLUMNS * C), sides: new Float64Array(COLUMNS * MAX_CORNERS * E), points: new Float64Array(MOST_POINTS * P) }));
  /** How many slots are laid out: none away from the canyon, where nothing here costs anything. */
  private used = 0;
  private lastX = Infinity;
  private lastZ = Infinity;
  private more = false;
  private readonly at = new Float64Array(2);
  private readonly w = new Float64Array(2);
  private readonly ledge = new Float64Array(LEDGES);
  private readonly faces = Array.from({ length: FACES }, () => ({ slot: null as Slot | null, wall: null as IceWall | null, j: 0, y: 0, xz: new Float64Array(MAX_CORNERS * 9 * 2) }));
  private turn = 0;
  private readonly flush = new Uint8Array(MAX_CORNERS);
  /** Points of an outline that found no room (tests: none). */
  dropped = 0;
  /** The way out that meet() found. */
  nx = 0;
  nz = 0;

  constructor(private readonly features: FeaturePlacer, private readonly spline: SlopeSpline, private readonly height: HeightFn) {}

  /** Keeps the rock round (x, z) at hand. Once a step; `hintS`: about where that is down the run. */
  look(x: number, z: number, hintS: number): void {
    this.lost++;
    if (!this.more && --this.again !== 0 && Math.abs(x - this.lastX) + Math.abs(z - this.lastZ) < MOVED) return;
    this.lastX = x; this.lastZ = z; this.more = false;
    this.spline.project(x, z, hintS, this.at);
    const f = this.features, s = this.at[0]!, l = this.at[1]!, b = Math.round(l / BAND);
    if (!f.sandy(l) && !f.sandy(l - NEAR) && !f.sandy(l + NEAR)) {
      if (this.used) { for (let i = 0; i < SLOTS; i++) this.slots[i]!.wall = null; this.used = 0; }
      return;
    }
    const k0 = Math.floor((s - NEAR) / f.sectionLength), k1 = Math.floor((s + NEAR) / f.sectionLength);
    let best: IceWall | null = null, least = NEAR;
    for (let k = Math.max(0, k0); k <= k1; k++) for (let c = b - 1; c <= b + 1; c++) {
      if (!f.sandy(c * BAND)) continue;
      // (its thread is still at it: whoever stands and waits would have no rock round them for good)
      if (!f.sectionReady(k, c)) { this.again = 30; continue; }
      const walls = f.iceWalls(k, c);
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i]!, d = away(w, s, l);
        if (d >= least || this.has(w)) continue;
        if (best) this.more = true;
        best = w; least = d;
      }
    }
    if (!best || !this.lay(best, least, s, l)) { this.more = false; return; }
    // (put down in the middle of it: all that is close at once)
    if (least < AT_ONCE) { this.lastX = Infinity; this.look(x, z, hintS); }
  }

  /** Steps until it looks again without the rider having moved, 0 or less: not at all. */
  private again = 0;

  private has(w: IceWall): boolean {
    for (let i = 0; i < SLOTS; i++) if (this.slots[i]!.wall === w) return true;
    return false;
  }

  /** Lays a piece `dist` away out in a free slot, or in that of the one farthest from (s, l); false where all there are nearer than it. */
  private lay(wall: IceWall, dist: number, s: number, l: number): boolean {
    let slot = this.slots[0]!, far = -1;
    for (let i = 0; i < SLOTS; i++) {
      const o = this.slots[i]!, d = o.wall ? away(o.wall, s, l) : Infinity;
      if (d > far) { far = d; slot = o; }
    }
    if (far <= dist) return false;
    if (!slot.wall) this.used++;
    slot.wall = wall;
    const { cols: k, sides: sd } = slot, w = this.w, sp = this.spline, n = slot.n = Math.min(COLUMNS, wall.blocks.length);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    // Where the columns stand (the same frame as the drawing's: straight from the middle of each).
    for (let i = 0; i < n; i++) {
      const b = wall.blocks[i]!, c = i * C, m = Math.min(MAX_CORNERS, b.plan.length / 2);
      sp.toWorldXZ(b.s, b.l, w);
      const x = w[0]!, z = w[1]!;
      sp.toWorldXZ(b.s + 1, b.l, w);
      const sx = w[0]! - x, sz = w[1]! - z;
      sp.toWorldXZ(b.s, b.l + 1, w);
      const lx = w[0]! - x, lz = w[1]! - z, ground = this.height(b.s, b.l), ss = sx * sx + sz * sz;
      let foot = Infinity;
      for (let q = 0; q < m; q++) {
        const e = q + 1 === m ? 0 : q + 1, s0 = b.plan[q * 2]!, l0 = b.plan[q * 2 + 1]!, s1 = b.plan[e * 2]!, l1 = b.plan[e * 2 + 1]!;
        const ax = x + sx * s0 + lx * l0, az = z + sz * s0 + lz * l0, dx = sx * (s1 - s0) + lx * (l1 - l0), dz = sz * (s1 - s0) + lz * (l1 - l0), d = Math.hypot(dx, dz) || 1, o = (i * MAX_CORNERS + q) * E;
        sd[o] = dz / d; sd[o + 1] = -dx / d; sd[o + 2] = (ax * dz - az * dx) / d; sd[o + 4] = ax; sd[o + 5] = az;
        foot = Math.min(foot, this.height(b.s + s0, b.l + l0));
        x0 = Math.min(x0, ax); x1 = Math.max(x1, ax); z0 = Math.min(z0, az); z1 = Math.max(z1, az);
      }
      k[c] = x; k[c + 1] = z; k[c + GROUND] = ground; k[c + TOP] = ground + b.h;
      k[c + RISE_X] = (b.tiltS * sx) / ss + b.tiltL * lx; k[c + RISE_Z] = (b.tiltS * sz) / ss + b.tiltL * lz;
      k[c + REACH] = b.r; k[c + SMALL] = Math.min(1, b.r / 1.8); k[c + SNOW] = b.snow > 0.22 ? 0.68 * Math.min(1, b.r / 1.7) : 0;
      k[c + CORNERS] = m; k[c + FOOT] = foot - SINK;
      k[c + BEDS] = edgesBetween(ground + 0.8, ground + b.h - 1.6, LEDGES, this.ledge);
      k.set(this.ledge, c + LEDGE);
    }
    slot.x = (x0 + x1) / 2; slot.z = (z0 + z1) / 2; slot.r = Math.hypot(x1 - x0, z1 - z0) / 2 + JUTS;
    // What stands against each side, half way along it.
    for (let i = 0; i < n; i++) for (let q = 0, m = k[i * C + CORNERS]!; q < m; q++) {
      const o = (i * MAX_CORNERS + q) * E, e = (i * MAX_CORNERS + (q + 1 === m ? 0 : q + 1)) * E, x = (sd[o + 4]! + sd[e + 4]!) / 2 + sd[o]! * 0.9, z = (sd[o + 5]! + sd[e + 5]!) / 2 + sd[o + 1]! * 0.9;
      sd[o + 3] = (wall.blocks[i]!.shut >> q) & 1 ? Infinity : this.topOver(slot, x, z, i);
    }
    for (let i = 0, at = 0; i < n; i++) at = this.outline(slot, wall, i, at);
    return true;
  }

  /** Top of the highest column but `not` that has (x, z) in its plan, -Infinity if none has. */
  private topOver(slot: Slot, x: number, z: number, not: number): number {
    const k = slot.cols, sd = slot.sides;
    let top = -Infinity;
    for (let i = 0; i < slot.n; i++) {
      const c = i * C, dx = x - k[c]!, dz = z - k[c + 1]!, r = k[c + REACH]! + 0.1;
      if (i === not || dx * dx + dz * dz > r * r || k[c + TOP]! < top) continue;
      let inside = true;
      for (let e = i * MAX_CORNERS * E, end = e + k[c + CORNERS]! * E; e < end && inside; e += E) inside = x * sd[e]! + z * sd[e + 1]! <= sd[e + 2]!;
      if (inside) top = k[c + TOP]!;
    }
    return top;
  }

  /** The points round column i as the drawing sets them on a desktop (IceMesher.block): corners cut off where they show, open sides divided. */
  private outline(slot: Slot, wall: IceWall, i: number, at: number): number {
    const { cols: k, sides: sd, points: pt } = slot, flush = this.flush, b = wall.blocks[i]!, c0 = i * C, n = k[c0 + CORNERS]!, o0 = i * MAX_CORNERS * E, shown = k[c0 + TOP]! - 2, small = k[c0 + SMALL]!;
    const key = hash2(Math.round(b.s * 64), Math.round(b.l * 64)), rnd = (q: number): number => hash2(key, q) / 4294967296;
    // (a corner shared with a column of the same mass: the face goes on)
    for (let c = 0; c < n; c++) {
      const x = sd[o0 + c * E + 4]!, z = sd[o0 + c * E + 5]!;
      flush[c] = 0;
      for (let j = 0; j < slot.n && !flush[c]; j++) if (j !== i && wall.blocks[j]!.mass === b.mass) for (let e = 0, m = k[j * C + CORNERS]!; e < m; e++) {
        const u = (j * MAX_CORNERS + e) * E;
        if (Math.abs(sd[u + 4]! - x) + Math.abs(sd[u + 5]! - z) < 0.15) flush[c] = 1;
      }
    }
    const first = at;
    for (let c = 0; c < n; c++) {
      const e = c + 1 === n ? 0 : c + 1, a = c === 0 ? n - 1 : c - 1, oc = o0 + c * E, oe = o0 + e * E, oa = o0 + a * E;
      const x = sd[oc + 4]!, z = sd[oc + 5]!, dx = sd[oe + 4]! - x, dz = sd[oe + 5]! - z, d = Math.hypot(dx, dz) || 1;
      const before = sd[oa + 3]!, after = sd[oe + 3]!, own = sd[oc + 3]!, free = own < shown, cutA = !flush[c] && (free || before < shown), cutB = !flush[e] && (free || after < shown);
      const parts = free ? Math.min(8, Math.round(d / 1.9)) : 1;
      for (let j = 0; j <= parts; j++) {
        if (j > 0 && j === Math.max(1, parts) && !cutB) break;
        const kind = j === 0 ? 0 : j < parts ? 1 : 2;
        if (at + 1 >= MOST_POINTS) { this.dropped++; break; }
        const t = kind === 0 ? (cutA ? Math.min(0.3, ((0.47 + 0.5 * rnd(40 + c)) * small) / d) : 0) : kind === 1 ? (j + (rnd(80 + c * 8 + j) - 0.5) * 0.6) / parts : 1 - Math.min(0.3, ((0.47 + 0.5 * rnd(40 + e)) * small) / d);
        const by = kind === 0 ? before : kind === 2 ? after : own, crack = by < own - 2 ? (own === Infinity ? k[c0 + TOP]! : own) - 3 : own;
        const other = kind === 2 ? oe : kind === 1 ? oc : oa, its = sd[other + 3]! < shown;
        let ix = free || free === its ? sd[oc]! : 0, iz = free || free === its ? sd[oc + 1]! : 0;
        if (free === its || its) { ix += sd[other]!; iz += sd[other + 1]!; }
        const u = Math.hypot(ix, iz) || 1, o = at * P, px = x + dx * t, pz = z + dz * t;
        pt[o] = px; pt[o + 1] = pz; pt[o + 2] = -ix / u; pt[o + 3] = -iz / u;
        pt[o + 4] = crack < shown ? 1 : 0; pt[o + 5] = 0.45 * Math.hypot(px - k[c0]!, pz - k[c0 + 1]!);
        at++;
      }
    }
    k[c0 + FIRST] = first; k[c0 + POINTS] = at - first;
    return at;
  }

  /** Top of column c at (x, z), its snow and all. */
  private top(k: Float64Array, c: number, x: number, z: number): number {
    const dx = x - k[c]!, dz = z - k[c + 1]!, d = Math.sqrt(dx * dx + dz * dz), t = d > k[c + REACH]! ? k[c + REACH]! / d : 1;
    return k[c + TOP]! + k[c + SNOW]! + (k[c + RISE_X]! * dx + k[c + RISE_Z]! * dz) * t;
  }

  /** How far the outline of column c stands back at its point o, at height y, m: straight from ledge to ledge, as it is drawn. */
  private back(k: Float64Array, c: number, pt: Float64Array, o: number, y: number): number {
    const x = pt[o]!, z = pt[o + 1]!, foot = k[c + FOOT]!, beds = k[c + BEDS]!, rough = 0.3 * valueNoise2(83, x / 2.6, z / 2.6), top = k[c + TOP]! + k[c + RISE_X]! * (x - k[c]!) + k[c + RISE_Z]! * (z - k[c + 1]!), rings = 3 + 2 * beds, small = k[c + SMALL]!;
    let y0 = foot, y1 = foot, g = 0;
    while (g < rings - 2 && y1 <= y) {
      g++; y0 = y1;
      y1 = g < rings - 2 ? Math.max(foot + 0.05 * g, k[c + LEDGE + ((g - 1) >> 1)]! + ((g & 1) === 1 ? -0.09 : 0.09) + rough) : top - 0.6;
    }
    const a = Math.min(pt[o + 5]!, worn(x, y0, z, Math.max(0, g - 1) / (rings - 1.35)) * small), b = Math.min(pt[o + 5]!, worn(x, y1, z, g / (rings - 1.35)) * small);
    return y1 > y0 ? a + (b - a) * Math.min(1, (y - y0) / (y1 - y0)) : b;
  }

  /** The outline of column j as it stands to a body with its feet at y: the farther out of its faces at the knees and at the head. Kept for a while, since a body meets the same few over and over. */
  private face(slot: Slot, j: number, y: number): Float64Array {
    for (let i = 0; i < FACES; i++) { const f = this.faces[i]!; if (f.slot === slot && f.j === j && f.wall === slot.wall && Math.abs(f.y - y) < SAME) return f.xz; }
    const f = this.faces[this.turn = (this.turn + 1) % FACES]!, k = slot.cols, pt = slot.points, c = j * C, first = k[c + FIRST]!;
    f.slot = slot; f.wall = slot.wall; f.j = j; f.y = y;
    for (let i = 0; i < k[c + POINTS]!; i++) {
      const o = (first + i) * P, d = pt[o + 4] === 0 ? 0 : Math.min(this.back(k, c, pt, o, y + KNEE), this.back(k, c, pt, o, y + HEAD));
      f.xz[i * 2] = pt[o]! + pt[o + 2]! * d; f.xz[i * 2 + 1] = pt[o + 1]! + pt[o + 3]! * d;
    }
    return f.xz;
  }

  /**
   * How deep a round body of radius r with its feet at y is in the rock at (x, z), 0 where it is free of it; the
   * level way out in nx, nz. Of all columns it touches the one it is deepest in, so a joint between two that stand
   * flush catches nobody.
   */
  meet(x: number, y: number, z: number, r: number): number {
    let deepest = 0, inner = 0, own: Slot | null = null, column = 0;
    for (let i = 0; i < SLOTS; i++) {
      const slot = this.slots[i]!;
      if (!slot.wall) continue;
      const sx = x - slot.x, sz = z - slot.z, sr = slot.r + r;
      if (sx * sx + sz * sz > sr * sr) continue;
      const k = slot.cols, sd = slot.sides, pt = slot.points;
      for (let j = 0; j < slot.n; j++) {
        const c = j * C, dx = x - k[c]!, dz = z - k[c + 1]!, reach = k[c + REACH]! + r + JUTS;
        if (dx * dx + dz * dz > reach * reach || y + ONTO >= this.top(k, c, x, z)) continue;
        const s0 = j * MAX_CORNERS * E, s1 = s0 + k[c + CORNERS]! * E;
        let plan = -Infinity;
        for (let e = s0; e < s1; e += E) { const d = x * sd[e]! + z * sd[e + 1]! - sd[e + 2]!; if (d > plan) plan = d; }
        if (plan > r + JUTS) continue;
        // The nearest place on its faces, and whether its middle is behind them: then they run round it. (Worn back, the
        // faces at a corner may cross each other, so which way the nearest one looks says nothing; the loop they make there
        // runs the other way round.)
        const face = this.face(slot, j, y), n = k[c + POINTS]!;
        let least = Infinity, ox = 0, oz = 0, round = 0, ax = face[n * 2 - 2]! - x, az = face[n * 2 - 1]! - z;
        for (let o = 0; o < n; o++) {
          const bx = face[o * 2]! - x, bz = face[o * 2 + 1]! - z, fx = bx - ax, fz = bz - az, ff = fx * fx + fz * fz;
          if (ff > 1e-9) {
            const left = ax * bz - bx * az, u = -(ax * fx + az * fz) / ff, t = u < 0 ? 0 : u > 1 ? 1 : u, wx = -ax - fx * t, wz = -az - fz * t, w = wx * wx + wz * wz;
            if (az <= 0 ? bz > 0 && left > 0 : bz <= 0 && left < 0) round += az <= 0 ? 1 : -1;
            if (w < least) { least = w; ox = wx; oz = wz; }
          }
          ax = bx; az = bz;
        }
        least = Math.sqrt(least);
        const inside = round > 0;
        const deep = inside ? r + least : r - least;
        if (deep <= deepest) continue;
        const f = (inside ? -1 : 1) / Math.max(1e-6, least);
        deepest = deep; this.nx = ox * f; this.nz = oz * f;
        inner = inside ? least : 0; own = slot; column = j;
      }
    }
    // Come down in the middle of the rock from the air, or in a joint where one column would only hand it on to the next: the shortest way out of them all.
    if ((inner > SHALLOW && this.covers(x, y, z, null, 0)) || (inner > 0 && (this.covers(x + this.nx * (inner + 0.05), y, z + this.nz * (inner + 0.05), own, column) || this.covers(x + this.nx * (inner + r), y, z + this.nz * (inner + r), own, column)))) deepest = r + this.wayOut(x, y, z);
    // (and out of a notch too narrow for it, where one side would hand it to the other for good)
    else if (deepest > 0 && inner === 0 && this.covers(x + this.nx * (r + deepest), y, z + this.nz * (r + deepest), own, column)) this.wayOut(x, y, z);
    return deepest;
  }

  /** Is (x, z) in the plan of a column that stands higher than one with its feet at y gets up onto? (Not asked: column `not` of `own`.) */
  private covers(x: number, y: number, z: number, own: Slot | null, not: number): boolean {
    for (let i = 0; i < SLOTS; i++) {
      const slot = this.slots[i]!;
      if (!slot.wall) continue;
      const sx = x - slot.x, sz = z - slot.z, k = slot.cols, sd = slot.sides;
      if (sx * sx + sz * sz > slot.r * slot.r) continue;
      for (let j = 0; j < slot.n; j++) {
        const c = j * C, dx = x - k[c]!, dz = z - k[c + 1]!, reach = k[c + REACH]!;
        if (dx * dx + dz * dz > reach * reach || (slot === own && j === not)) continue;
        let inside = true;
        for (let e = j * MAX_CORNERS * E, end = e + k[c + CORNERS]! * E; e < end && inside; e += E) inside = x * sd[e]! + z * sd[e + 1]! <= sd[e + 2]!;
        if (inside && y + ONTO < this.top(k, c, x, z)) return true;
      }
    }
    return false;
  }

  /** How far somebody in the air comes down while they are pushed out, m. */
  private sinks = 0;

  /** The shortest level way out of all the rock round (x, z): nx, nz, and how far that is, m. Whoever goes it finds the same way again from where they have got to. */
  private wayOut(x: number, y: number, z: number): number {
    let best = FAR_IN;
    // (whoever falls has the rock beside them by the time they are out of it, not what lies lower than their feet now)
    y -= this.sinks;
    for (let i = 0; i < WAYS; i++) {
      const ux = Math.cos((i * 2 * Math.PI) / WAYS), uz = Math.sin((i * 2 * Math.PI) / WAYS);
      // (a crack no wider than a rider leads nowhere)
      let d = 0;
      for (let t = 0.3; t < best + 0.6 && t - d < 0.95; t += 0.3) if (this.covers(x + ux * t, y, z + uz * t, null, 0)) d = t;
      if (d >= best) continue;
      while (this.covers(x + ux * (d + 0.1), y, z + uz * (d + 0.1), null, 0)) d += 0.1;
      if (d < best) { best = d; this.nx = ux; this.nz = uz; }
    }
    return best;
  }

  /** How deep a ball of radius r about (x, y, z) is in the rock (the parts of a fallen body: Ragdoll). */
  around(x: number, y: number, z: number, r: number): number { return this.used === 0 ? 0 : this.meet(x, y - ONTO, z, r); }

  /**
   * meet() for a body that takes ROOM to turn round in, not just its own width r: a crack narrower than that is closed to it, at
   * the faces beside the crack, and a corner in the rock is as round as a ball of that size rolls through it. On an open face and
   * round an edge it is the same as meet().
   */
  private roll(x: number, y: number, z: number, r: number): number {
    let cx = x, cz = z, deep = 0, d = 0;
    this.inCrack = false;
    for (let i = 0; i < ROLLS; i++) {
      d = this.meet(cx, y, cz, ROOM);
      if (d <= 0.01) break;
      if (i === 0) deep = d - (ROOM - r);
      cx += this.nx * d; cz += this.nz * d;
    }
    let far = Math.hypot(cx - x, cz - z);
    // (handed from one side to the other: a crack, or a hollow inside the wall. The nearest place with room, then.)
    if (d > 0.01) {
      // (and by the way they are going out already)
      far = FAR_IN;
      const on = this.lost < 4 && Math.abs(x - this.lostX) + Math.abs(z - this.lostZ) < 1;
      for (let i = 0; i < WAYS; i++) {
        if (on && i > 0) break;
        const ux = on ? this.wayX : Math.cos((i * 2 * Math.PI) / WAYS), uz = on ? this.wayZ : Math.sin((i * 2 * Math.PI) / WAYS);
        let t = 0.2;
        while (t < far) { const more = this.meet(x + ux * t, y, z + uz * t, ROOM); if (more <= 0.01) break; t += Math.max(0.2, Math.min(0.6, more * 0.5)); }
        if (t < far) { far = t; cx = x + ux * t; cz = z + uz * t; }
      }
      this.wayX = (cx - x) / far; this.wayZ = (cz - z) / far;
      this.lost = 0; this.lostX = x; this.lostZ = z;
    }
    if (far - (ROOM - r) <= 1e-4) return 0;
    this.nx = (cx - x) / far; this.nz = (cz - z) / far;
    this.inCrack = deep < far - (ROOM - r) - 0.05;
    return far - (ROOM - r);
  }
  /** Steps since somebody was last in a crack, where that was and which way out they went. */
  private lost = 99;
  private lostX = 0;
  private lostZ = 0;
  private wayX = 0;
  private wayZ = 0;
  /** What roll() found was a crack or a corner, not a face. */
  private inCrack = false;

  /**
   * Into the side of a column that juts out of a wall, by one who rides along that wall: they go round it, out as far as it takes,
   * and it costs them speed once. How the wall runs is for its eased outline to say. False: it is the wall itself they ride into.
   */
  private round(p: Vector3, v: Vector3, nx: number, nz: number, into: number, r: number, struck: Struck): boolean {
    const o = this.out, vh = Math.hypot(v.x, v.z);
    if (this.features.wallPush(p.x, p.z, r + 0.6, p.y, o) <= 0) return false;
    const on = v.x * o.x + v.z * o.z;
    if (-on > ALONG * vh) return false;
    const tx = v.x - o.x * on, tz = v.z - o.z * on, t = Math.hypot(tx, tz), ux = tx / t, uz = tz / t;
    let d = 0.2;
    while (d <= JUT && !(this.roll(p.x + o.x * d, p.y, p.z + o.z * d, r) <= 0 && this.roll(p.x + o.x * d + ux * PAST, p.y, p.z + o.z * d + uz * PAST, r) <= 0)) d += 0.2;
    if (d > JUT) return false;
    const by = Math.min(d, (OUT + 0.3 * vh) * STEP);
    p.x += o.x * by; p.z += o.z * by;
    if (on < 0) { v.x = tx; v.z = tz; }
    struck(nx, nz, Math.min(into, t), true);
    return true;
  }
  private readonly out = new Vector3();

  /** Puts a body of radius r back out of the rock it has got into; `struck` takes the speed out of it. True where it touched. */
  push(body: Body, r: number, struck: Struck): boolean {
    if (this.used === 0) return false;
    const p = body.position, v = body.velocity;
    let hit = false;
    this.sinks = v.y < -FALLS ? Math.min(MOST_SUNK, -v.y * 0.25) : 0;
    // (in a corner it is out of the one wall into the other: a few times over)
    for (let i = 0; i < 4; i++) {
      const deep = this.roll(p.x, p.y, p.z, r), out = this.inCrack ? Math.min(OUT, OUT_OF_CRACK + Math.max(0, v.length() - 2)) : OUT;
      if (deep <= 1e-4) break;
      const nx = this.nx, nz = this.nz, vn = v.x * nx + v.z * nz, vh = Math.hypot(v.x, v.z);
      hit = true;
      // Past the edge, by the side its middle is on?
      const side = nx * -v.z + nz * v.x >= 0 ? 1 : -1, gx = p.x - (v.z / vh) * side * GIVES, gz = p.z + (v.x / vh) * side * GIVES;
      if (-vn > 0.35 * vh && vh > 2 && this.roll(gx, p.y, gz, SLIM) <= 0 && this.roll(gx + (v.x / vh) * PAST, p.y, gz + (v.z / vh) * PAST, SLIM) <= 0) {
        const d = Math.min(deep, (OUT + 0.3 * vh) * STEP);
        p.x += (-v.z / vh) * side * d; p.z += (v.x / vh) * side * d;
        struck((-v.z / vh) * side, (v.x / vh) * side, -vn, true);
        break;
      }
      if (-vn > JUTS_AT * vh && vh > 2 && this.round(p, v, nx, nz, -vn, r, struck)) break;
      const d = Math.min(deep, (out + Math.max(0, -vn)) * STEP);
      p.x += nx * d; p.z += nz * d;
      if (vn < 0) struck(nx, nz, -vn, false);
      if (d < deep) break;
    }
    this.sinks = 0;
    return hit;
  }

  /** A rider's step, after the physics': the rock round them, and them out of it. What it does to them is SnowboardPhysics.struck. */
  hold(physics: Rider, hintS: number): void {
    const s = physics.state;
    this.hint = hintS;
    this.look(physics.solid.position.x, physics.solid.position.z, hintS);
    if (this.used === 0 || s.rail) return;
    // (a fallen body is held by its parts, Ragdoll: this is for what they leave)
    const hit = this.push(physics.solid, s.crashed ? FALLEN_WIDE : RIDER_WIDE, physics.struck), v = s.velocity;
    if (!hit || s.crashed || v.x * v.x + v.z * v.z > 4) { if (--this.wait < -30) { physics.pastRock.set(0, 0, 0); this.wait = 0; } } else if (this.wait <= 0) { this.wait = 30; this.past(s.position, s.forward, physics.steers, physics.pastRock); }
    else this.wait--;
    this.held = false;
    if (s.crashed || !s.grounded) return;
    const slow = !s.holding && (this.left > 0 || v.x * v.x + v.z * v.z < 4);
    // (for a while longer than it touches: slipping round takes it off the rock)
    this.touch = this.board(s.position, s.forward, v, physics.struck) || hit ? TOUCHED : this.touch - 1;
    if (slow && (this.left > 0 || this.touch > 0)) this.slip(s.position, v); else this.left = 0;
    this.held = slow && (this.left > 0 || this.touch > 0);
  }

  /** One whom a jutting column has stopped, though the way on down along the wall is free beside it, slips round it. */
  private slip(p: Vector3, v: Vector3): void {
    if (this.left <= 0) {
      if (--this.idle > 0) return;
      this.idle = 15;
      const o = this.out;
      if (this.features.wallPush(p.x, p.z, RIDER_WIDE + 0.6, p.y, o) <= 0) return;
      this.spline.project(p.x, p.z, this.hint, this.at);
      const h = this.spline.heading(this.at[0]!, this.at[1]!), down = -o.z * Math.sin(h) - o.x * Math.cos(h) > 0 ? 1 : -1, ux = -o.z * down, uz = o.x * down;
      this.on.set(ux, 0, uz);
      let d = 0;
      while (d <= SLIPS_BY && !(this.free(p, o, d, ux * 0.5, uz * 0.5) && this.free(p, o, d, ux * PAST, uz * PAST))) d += 0.2;
      if (d > SLIPS_BY) return;
      this.left = Math.max(0.05, d);
    }
    const by = Math.min(this.left, SLIPS * STEP);
    p.x += this.out.x * by; p.z += this.out.z * by;
    this.left -= by;
    // (the slope does not draw them back in meanwhile, and at the end they are on their way past it)
    const go = Math.max(this.left > 0 ? 0 : SLIPS, v.x * this.on.x + v.z * this.on.z);
    v.x = this.on.x * go; v.z = this.on.z * go;
  }
  /** Is there room for a rider `d` out along `o` from p, and (ux, uz) on from there? */
  private free(p: Vector3, o: Vector3, d: number, ux: number, uz: number): boolean { return this.roll(p.x + o.x * d + ux, p.y, p.z + o.z * d + uz, RIDER_WIDE) <= 0; }
  private left = 0;
  /** The way on along the wall, past what is slipped round. */
  private readonly on = new Vector3();
  private touch = 0;
  /** The slope holds a rider against the rock, stopped, or slipping round it without getting away: whoever does not brake and stays there needs help. */
  held = false;
  private idle = 0;

  /** Steps until the way past the rock is looked for again. */
  private wait = 0;
  /** The way along the rock to where the slope below is open again, for one stopped at p by rock below them: the nearer, or by the side they steer to if that is not much farther. */
  private past(p: Vector3, forward: Vector3, steers: number, out: Vector3): void {
    out.set(0, 0, 0);
    // Straight down the slope from here, and across it to the right of that.
    this.spline.project(p.x, p.z, this.hint, this.at);
    const s = this.at[0]!, l = this.at[1]!, h = this.height(s, l), ds = h - this.height(s + 1, l), dl = h - this.height(s, l + 1), d = Math.hypot(ds, dl);
    if (d < 0.05) return;
    this.spline.toWorldXZ(s + ds / d, l + dl / d, this.w);
    const long = Math.hypot(this.w[0]! - p.x, this.w[1]! - p.z), dx = (this.w[0]! - p.x) / long, dz = (this.w[1]! - p.z) / long, rx = -dz, rz = dx;
    // (steering is by the way they look: up the slope it is the other way round)
    const wish = steers * (forward.x * dx + forward.z * dz < -0.3 ? -1 : 1);
    let least = Infinity;
    for (let side = -1; side <= 1; side += 2) for (let a = 0.5; a <= ASIDE; a += 0.5) {
      const x = p.x + rx * side * a, z = p.z + rz * side * a;
      let open = true;
      for (let q = 0; q <= BELOW && open; q += 0.75) open = this.meet(x + dx * q, p.y + (this.heightAt(x + dx * q, z + dz * q, s) - h), z + dz * q, ROOM) <= 0.05;
      if (!open) continue;
      const far = a + (side === wish ? -4 : 0);
      if (far < least) { least = far; out.set(rx * side, 0, rz * side); }
      break;
    }
  }
  private hint = 0;
  private heightAt(x: number, z: number, s: number): number { this.spline.project(x, z, s, this.at); return this.height(this.at[0]!, this.at[1]!); }

  /** The nose and the tail of a board on the snow do not go into the rock either: it is turned just so far that they lie against it, or stopped. */
  board(position: Vector3, forward: Vector3, velocity: Vector3, struck: Struck): boolean {
    if (this.used === 0) return false;
    let hit = false;
    for (let end = 1; end >= -1; end -= 2) {
      const h = Math.hypot(forward.x, forward.z);
      if (h < 0.1) return hit;
      const fx = forward.x / h, fz = forward.z / h, deep = this.meet(position.x + fx * NOSE * end, position.y, position.z + fz * NOSE * end, TIP);
      if (deep <= 1e-4) continue;
      hit = true;
      const along = this.nx * fx + this.nz * fz, side = this.nz * fx - this.nx * fz, d = Math.min(deep, OUT * STEP), turn = (end * d * side) / NOSE;
      const c = Math.cos(turn), s = Math.sin(turn), x = forward.x, z = forward.z;
      forward.x = x * c - z * s; forward.z = x * s + z * c;
      const back = d * along * along;
      position.x += this.nx * back; position.z += this.nz * back;
      // (end on into the rock: that is the hit, the rider's own width behind it never gets there)
      const nx = this.nx, nz = this.nz, into = -(velocity.x * nx + velocity.z * nz), vh = Math.hypot(velocity.x, velocity.z);
      if (into > 0 && along * along > 0.5 && !(vh > 2 && into > JUTS_AT * vh && this.round(position, velocity, nx, nz, into, RIDER_WIDE, struck))) struck(nx, nz, into, false);
    }
    return hit;
  }

  /** The top of a column under somebody at out.probeY - 1, if it is higher than what is there already: ground to ride on. */
  roof(x: number, z: number, out: GroundSample): void {
    if (this.used === 0) return;
    const reach = out.probeY! - 1 + (out.ahead ? AHEAD : ONTO);
    for (let i = 0; i < SLOTS; i++) {
      const slot = this.slots[i]!;
      if (!slot.wall) continue;
      const sx = x - slot.x, sz = z - slot.z;
      if (sx * sx + sz * sz > slot.r * slot.r) continue;
      const k = slot.cols, sd = slot.sides;
      for (let j = 0; j < slot.n; j++) {
        const c = j * C, dx = x - k[c]!, dz = z - k[c + 1]!, r = k[c + REACH]!;
        if (dx * dx + dz * dz > r * r) continue;
        const y = this.top(k, c, x, z);
        if (y > reach || !(y > out.height)) continue;
        // (the edge of a high one is worn back, where no other column stands against it)
        let inside = true, back = y < out.height + LOW ? 0 : NaN;
        for (let e = j * MAX_CORNERS * E, end = e + k[c + CORNERS]! * E; e < end && inside; e += E) {
          const d = x * sd[e]! + z * sd[e + 1]! - sd[e + 2]!;
          if (d < -0.45 * r) continue;
          if (sd[e + 3]! < y - 2) { if (back !== back) back = Math.max(0, Math.min(0.45 * r, worn(x, k[c + TOP]!, z, 1) * k[c + SMALL]!)); inside = d + back <= 0; } else inside = d <= 0.05;
        }
        if (!inside) continue;
        out.height = y;
        if (out.heightOnly) continue;
        out.normal.set(-k[c + RISE_X]!, 1, -k[c + RISE_Z]!).normalize();
        out.surface = k[c + SNOW]! > 0 ? 'crud' : 'windcrust'; out.depth = k[c + SNOW]! * 0.4;
      }
    }
  }
}

/** How far slope (s, l) is from the box round a piece of wall, m. */
function away(w: IceWall, s: number, l: number): number {
  const a = Math.max(w.s0 - s, s - w.s1, 0), b = Math.max(w.l0 - l, l - w.l1, 0);
  return Math.sqrt(a * a + b * b);
}
