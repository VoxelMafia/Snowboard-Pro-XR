import * as THREE from 'three';
import { hash2, valueNoise2 } from '../core/Rng';
import { MAX_CORNERS, RIM, type IceBlock, type IceWall } from '../terrain/IceWalls';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { BEDS_HIGH, edgesBetween, worn } from '../terrain/Strata';
import { makeIceMaterial } from './IceMaterial';
import { makeStoneMaterial, STRATA_LEVEL } from './StoneMaterial';
import { SUN_DIR } from './Sun';

type Ground = Pick<ChunkGenerator, 'ask' | 'heightLocal'>;
type Frame = Pick<SlopeSpline, 'toWorldXZ'>;

/** How finely a piece is made: from afar, near in a headset, near on a desktop. */
export const FAR = 0, NEAR_LITE = 1, NEAR = 2;
export type Detail = typeof FAR | typeof NEAR_LITE | typeof NEAR;
/** Room for the triangles of one piece, by detail (the most any piece may have). */
export const ROOM = [1900, 4600, 9500] as const;
/** Most blocks a piece may have (more are left out: none has nearly as many). */
const MAX_BLOCKS = 96;
/** Points round a block (a start, some between and an end on each side) and rings from its foot to its top. */
const BETWEEN = 7, ROUND = MAX_CORNERS * (2 + BETWEEN), RINGS = 13;
/** Stone: most edges between beds that a face shows as ledges (each takes two rings). */
const LEDGES = (RINGS - 3) >> 1;
/** Room for a block's points: its rings, its middle and the snow on it. */
const POINTS = ROUND * (RINGS + 5) + 8;
/** A shelf goes up and down with the ground it is over, but no farther than this from its middle, m: on a steep slope it would wind round its block like a ribbon. */
const SLANT = 1.2;
/** What the along-the-face coordinate says on a top, where the pattern lies flat instead. */
const LEVEL = -1e4;
/** Blocks stand this deep in the snow under their lowest corner, m. */
const SINK = 1.4;
/** One unit of the byte attributes, m. */
const STEP = 0.1;

/** The buffers of one drawn piece, written again for each piece that takes them. */
export class IceBuffers {
  readonly pos: Float32Array;
  readonly nor: Int8Array;
  readonly ice: Uint8Array;
  readonly iceB: Uint8Array;
  /** Metres round the block; does the sun reach its top (0..1). */
  readonly along: Float32Array;
  /** Corners written. */
  n = 0;
  constructor(readonly triangles: number) {
    this.pos = new Float32Array(triangles * 9);
    this.nor = new Int8Array(triangles * 12);
    this.ice = new Uint8Array(triangles * 12);
    this.iceB = new Uint8Array(triangles * 12);
    this.along = new Float32Array(triangles * 6);
  }
}

const byte = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));
const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/** From here on, m out from a wall's outline, somebody can be riding (their half width, IceWallPush). */
const RIDDEN = 0.45;
/** A wall's stone is looked for from so far before its outline to so far behind it, m. */
const BEFORE = 1.5, BEHIND = 2.6;

/**
 * Turns a piece of a wall into triangles, one block or one stretch of drift at a time (step), so the
 * work can be spread over frames. Nothing is allocated after construction.
 *
 * Every corner carries how far light has to go to get out of the ice from there: level toward the sun
 * (through every block in the way; the sun changes its height over the day but not its side), straight
 * up, and through the block. The material works out the glow and the blue from these.
 */
export class IceMesher {
  /** The point all positions are measured from, absolute world metres. */
  readonly anchor = new Float64Array(3);
  /** Blocks left out for want of room (tests: none). */
  dropped = 0;
  private wall: IceWall | null = null;
  private to: IceBuffers | null = null;
  private detail: Detail = FAR;
  private at = 0;
  private count = 0;
  private rimAt = 0;
  private readonly w = new Float64Array(2);
  // Of each block, relative to the anchor: middle, metres of (x, z) per metre of s and of l, lean, the height of its snow and top, reach, corners.
  private readonly cx = new Float64Array(MAX_BLOCKS);
  private readonly cz = new Float64Array(MAX_BLOCKS);
  private readonly sx = new Float64Array(MAX_BLOCKS);
  private readonly sz = new Float64Array(MAX_BLOCKS);
  private readonly lx = new Float64Array(MAX_BLOCKS);
  private readonly lz = new Float64Array(MAX_BLOCKS);
  private readonly ex = new Float64Array(MAX_BLOCKS);
  private readonly ez = new Float64Array(MAX_BLOCKS);
  private readonly gy = new Float64Array(MAX_BLOCKS);
  private readonly ty = new Float64Array(MAX_BLOCKS);
  private readonly rr = new Float64Array(MAX_BLOCKS);
  private readonly cn = new Uint8Array(MAX_BLOCKS);
  private readonly wx = new Float64Array(MAX_BLOCKS * MAX_CORNERS);
  private readonly wz = new Float64Array(MAX_BLOCKS * MAX_CORNERS);
  private readonly wg = new Float64Array(MAX_BLOCKS * MAX_CORNERS);
  // The points of the block (or drift) being made: place, way to the sun, up, through, edge, crack, height over the foot, normal.
  private readonly px = new Float64Array(POINTS);
  private readonly py = new Float64Array(POINTS);
  private readonly pz = new Float64Array(POINTS);
  private readonly ph = new Float64Array(POINTS);
  private readonly pv = new Float64Array(POINTS);
  private readonly pt = new Float64Array(POINTS);
  private readonly pe = new Float64Array(POINTS);
  private readonly pg = new Float64Array(POINTS);
  private readonly pf = new Float64Array(POINTS);
  private readonly nx = new Float64Array(POINTS);
  private readonly ny = new Float64Array(POINTS);
  private readonly nz = new Float64Array(POINTS);
  /** Of a cut through the drift: how far out from the wall's outline each point is, and how high over the snow. */
  private readonly bankOut = new Float64Array(4);
  private readonly bankUp = new Float64Array(4);
  // Round a block: which side each point is on, how far along it, and how high its top stands out.
  private readonly side = new Uint8Array(ROUND);
  private readonly kind = new Uint8Array(ROUND); // 0 start, 1 between, 2 end of a side
  private readonly qx = new Float64Array(ROUND);
  private readonly qz = new Float64Array(ROUND);
  private readonly qt = new Float64Array(ROUND);
  private readonly qg = new Float64Array(ROUND);
  private readonly qu = new Float64Array(ROUND);
  private readonly qi = new Float64Array(ROUND);
  private readonly qk = new Float64Array(ROUND);
  private readonly pu = new Float64Array(POINTS);
  private readonly pb = new Float64Array(POINTS); // how far it stands back from the plan
  private readonly qc = new Float64Array(ROUND); // crack: height up to which a neighbour stands against it
  private readonly mx = new Float64Array(MAX_CORNERS);
  private readonly mz = new Float64Array(MAX_CORNERS);
  private readonly crack = new Float64Array(MAX_CORNERS);
  /** The neighbour that against() found, -1 if none. */
  private by = -1;
  private readonly flush = new Uint8Array(MAX_CORNERS); // corner shared with a block of the same mass: the face goes on
  private readonly level = new Uint8Array(MAX_CORNERS); // side against one of the same mass and about as high: the snow goes on
  private readonly ql = new Float64Array(ROUND); // height of the shelf
  private readonly qs = new Uint8Array(ROUND); // the snow goes on here
  /** Added to the along-the-face coordinate of a patch's second pair of points. */
  private wrap = 0;
  /** Does the sun reach the top of the block being made (0..1)? */
  private sunTop = 1;
  private snowNow = 0;
  private keyNow = 0;
  /** Heights of the ledges round the block being made, over the anchor. */
  private readonly ledge = new Float64Array(LEDGES);

  constructor(private readonly terrain: Pick<Ground, 'heightLocal'>, private readonly spline: Frame) {}

  begin(wall: IceWall, to: IceBuffers, detail: Detail): void {
    this.wall = wall; this.to = to; this.detail = detail;
    this.at = this.rimAt = 0;
    this.count = Math.min(MAX_BLOCKS, wall.blocks.length);
    this.dropped = wall.blocks.length - this.count;
    to.n = 0;
    const s = (wall.s0 + wall.s1) / 2, l = (wall.l0 + wall.l1) / 2;
    this.spline.toWorldXZ(s, l, this.w);
    this.anchor[0] = Math.round(this.w[0]!); this.anchor[1] = Math.round(this.terrain.heightLocal(s, l)); this.anchor[2] = Math.round(this.w[1]!);
  }

  /** Does the next bit of the work; true when the piece is done. */
  step(): boolean {
    const n = this.count, i = this.at++;
    if (i < n) this.place(i);
    else if (i < 2 * n) this.block(i - n);
    else return this.drift();
    return false;
  }

  /** Where block i stands in the world. */
  private place(i: number): void {
    const b = this.wall!.blocks[i]!, w = this.w, a = this.anchor, sp = this.spline, tr = this.terrain;
    sp.toWorldXZ(b.s, b.l, w);
    const x = w[0]!, z = w[1]!;
    sp.toWorldXZ(b.s + 1, b.l, w);
    this.sx[i] = w[0]! - x; this.sz[i] = w[1]! - z;
    sp.toWorldXZ(b.s, b.l + 1, w);
    this.lx[i] = w[0]! - x; this.lz[i] = w[1]! - z;
    this.cx[i] = x - a[0]!; this.cz[i] = z - a[2]!;
    this.ex[i] = this.sx[i]! * b.leanS + this.lx[i]! * b.leanL; this.ez[i] = this.sz[i]! * b.leanS + this.lz[i]! * b.leanL;
    this.gy[i] = tr.heightLocal(b.s, b.l) - a[1]!;
    this.ty[i] = this.gy[i]! + b.h;
    this.rr[i] = b.r + 0.1;
    const n = this.cn[i] = Math.min(MAX_CORNERS, b.plan.length / 2);
    for (let c = 0; c < n; c++) {
      const ds = b.plan[c * 2]!, dl = b.plan[c * 2 + 1]!, k = i * MAX_CORNERS + c;
      this.wx[k] = this.cx[i]! + this.sx[i]! * ds + this.lx[i]! * dl;
      this.wz[k] = this.cz[i]! + this.sz[i]! * ds + this.lz[i]! * dl;
      this.wg[k] = tr.heightLocal(b.s + ds, b.l + dl) - a[1]!;
    }
  }

  /** How high block j's top lies half way between two corners, over the anchor. */
  private topOf(j: number, a: number, e: number): number {
    const b = this.wall!.blocks[j]!, x = (this.wx[a]! + this.wx[e]!) / 2 - this.cx[j]!, z = (this.wz[a]! + this.wz[e]!) / 2 - this.cz[j]!, sx = this.sx[j]!, sz = this.sz[j]!;
    return this.ty[j]! + (b.tiltS * (x * sx + z * sz)) / (sx * sx + sz * sz) + b.tiltL * (x * this.lx[j]! + z * this.lz[j]!);
  }

  /** Metres of block j in the way of the level ray from (x, y, z) toward (dx, dz). */
  private through(j: number, x: number, y: number, z: number, dx: number, dz: number): number {
    const t = Math.max(0, (y - this.gy[j]!) / (this.ty[j]! - this.gy[j]!));
    if (t > 1) return 0;
    x -= this.ex[j]! * t; z -= this.ez[j]! * t;
    const ox = this.cx[j]! - x, oz = this.cz[j]! - z, on = ox * dx + oz * dz, off = ox * dz - oz * dx, r = this.rr[j]!;
    if (on < -r || off > r || off < -r) return 0;
    let t0 = 0, t1 = 60;
    for (let c = 0, n = this.cn[j]!, k = j * MAX_CORNERS; c < n; c++) {
      const e = k + (c + 1 === n ? 0 : c + 1), nx = this.wz[e]! - this.wz[k + c]!, nz = this.wx[k + c]! - this.wx[e]!;
      const v = dx * nx + dz * nz, d = (this.wx[k + c]! - x) * nx + (this.wz[k + c]! - z) * nz;
      if (v > 1e-9) { const q = d / v; if (q < t1) t1 = q; } else if (v < -1e-9) { const q = d / v; if (q > t0) t0 = q; } else if (d < 0) return 0;
    }
    return t1 > t0 ? t1 - t0 : 0;
  }

  /** The highest neighbour (its top) standing within a crack's width of the point, -Infinity if none. */
  private against(i: number, x: number, z: number): number {
    let top = -Infinity;
    this.by = -1;
    for (let j = 0; j < this.count; j++) {
      const ox = x - this.cx[j]!, oz = z - this.cz[j]!, r = this.rr[j]!;
      if (j === i || ox * ox + oz * oz > r * r || this.ty[j]! < top) continue;
      let inside = true;
      for (let c = 0, n = this.cn[j]!, k = j * MAX_CORNERS; c < n && inside; c++) {
        const e = k + (c + 1 === n ? 0 : c + 1);
        inside = (x - this.wx[k + c]!) * (this.wz[e]! - this.wz[k + c]!) + (z - this.wz[k + c]!) * (this.wx[k + c]! - this.wx[e]!) <= 0;
      }
      if (inside) { top = this.ty[j]!; this.by = j; }
    }
    return top;
  }

  /**
   * How far a broken face stands back at a place, 0..2 m or so: the same field for all blocks, so that
   * breaks run on from one to the next. Plates that lean out as they rise and then break back, with
   * hollows between them.
   */
  private broken(x: number, y: number, z: number): number {
    const a = valueNoise2(71, x / 4.6 + y * 0.12, y / 4.9) + valueNoise2(72, z / 4.6 - y * 0.1, y / 4.3 + 9), c = valueNoise2(73, x / 2.3 + z / 2.7, y / 2.2);
    // (a face with pieces fallen out of it: either there or not, hardly ever half way)
    const gone = clamp01((Math.abs(a) - 0.12) / 0.34), chip = clamp01((c + 0.05) / 0.3), rise = y / 5.2 + 0.9 * valueNoise2(76, x / 6.5, z / 6.5) + 0.06 * (x + z), up = rise - Math.floor(rise);
    return gone * gone * (3 - 2 * gone) * 1.35 + chip * 0.5 + (1 - up) * 0.85 + a * 0.3;
  }

  private block(i: number): void {
    const b = this.wall!.blocks[i]!, near = this.detail !== FAR, fine = this.detail === NEAR, k0 = i * MAX_CORNERS, n = this.cn[i]!;
    const mass = b.mass, key = hash2(Math.round(b.s * 64), Math.round(b.l * 64)), rnd = (q: number): number => hash2(key, q) / 4294967296;
    const { wx, wz, mx, mz, crack, side, kind, qx, qz, qt, qg, qc, qu, qi, qk, ql, qs, flush, level, px, py, pz } = this, high = this.ty[i]!;
    // --- Sides: which way each looks and whether a neighbour stands against it.
    let shut = true, foot = Infinity, first = 0;
    for (let c = 0; c < n; c++) {
      const e = c + 1 === n ? 0 : c + 1, dx = wx[k0 + e]! - wx[k0 + c]!, dz = wz[k0 + e]! - wz[k0 + c]!, d = Math.hypot(dx, dz) || 1;
      mx[c] = dz / d; mz[c] = -dx / d;
      crack[c] = this.against(i, (wx[k0 + c]! + wx[k0 + e]!) / 2 + mx[c]! * 0.9, (wz[k0 + c]! + wz[k0 + e]!) / 2 + mz[c]! * 0.9);
      level[c] = flush[c] = 0;
      if (this.by >= 0) {
        // (where the two lean apart, the crack is wide open from some height on: what is over that is a face like the others)
        const o = this.by, apart = (this.ex[i]! * mx[c]! + this.ez[i]! * mz[c]!) / b.h - (this.ex[o]! * mx[c]! + this.ez[o]! * mz[c]!) / (this.ty[o]! - this.gy[o]!);
        if (apart < -0.02) crack[c] = Math.min(crack[c]!, this.gy[i]! + 1.4 / -apart);
        // (black rock is one mass: its snow runs on over every joint where both tops meet at much the same height)
        level[c] = this.wall!.stone ? (Math.abs(this.topOf(i, k0 + c, k0 + e) - this.topOf(o, k0 + c, k0 + e)) < 0.9 ? 1 : 0) : this.wall!.blocks[o]!.mass === mass && Math.abs(this.ty[o]! - high) < 1.1 ? 1 : 0;
      }
      // (black rock goes on in the wall's next piece: no slit between the two)
      if ((b.shut >> c) & 1) { crack[c] = Math.max(crack[c]!, high); level[c] = 1; }
      if (crack[c]! < high - 2) shut = false; else first = c; // (round from a shut side: the pattern's seam is out of sight there)
      foot = Math.min(foot, this.wg[k0 + c]!);
    }
    foot -= SINK;
    for (let o = 0; o < this.count; o++) {
      if (o === i || this.wall!.blocks[o]!.mass !== mass) continue;
      for (let e = o * MAX_CORNERS, c1 = e + this.cn[o]!; e < c1; e++) for (let c = 0; c < n; c++) if (Math.abs(wx[e]! - wx[k0 + c]!) + Math.abs(wz[e]! - wz[k0 + c]!) < 0.15) flush[c] = 1;
    }
    // --- The outline: corners cut off where they show, and open sides divided, so that none is one flat sheet.
    const stone = this.wall!.stone === true, small = Math.min(1, b.r / (stone ? 1.8 : 2.6)), size = stone ? (fine ? 1.9 : 5.5) : fine ? 1.6 : 3, load = b.snow > 0.22, lift = (load ? 0.7 : 2.6) * Math.min(1, b.h / 8) * small;
    const shelf = b.shelf > 0 && (near || b.r > 2.4), noise = 74 + (mass & 1023), a0 = this.anchor[0]!, a2 = this.anchor[2]!;
    let m = 0, sum = 0, round = 0;
    for (let q = 0; q < n; q++) {
      const c = (first + q) % n, e = c + 1 === n ? 0 : c + 1, o = c === 0 ? n - 1 : c - 1, ax = wx[k0 + c]!, az = wz[k0 + c]!, dx = wx[k0 + e]! - ax, dz = wz[k0 + e]! - az, d = Math.hypot(dx, dz) || 1;
      const before = crack[o]!, after = crack[e]!, own = crack[c]!, free = own < high - 2;
      const cutA = near && !flush[c] && (free || before < high - 2), cutB = near && !flush[e] && (free || after < high - 2);
      const put = (t: number, kd: number): void => {
        side[m] = c; kind[m] = kd; qx[m] = ax + dx * t; qz[m] = az + dz * t; qu[m] = round + d * t;
        // (back to slope metres for the tilt: the two axes are square to each other)
        const lx = qx[m]! - this.cx[i]!, lz = qz[m]! - this.cz[i]!, ss = this.sx[i]! ** 2 + this.sz[i]! ** 2;
        const ds = (lx * this.sx[i]! + lz * this.sz[i]!) / ss, dl = lx * this.lx[i]! + lz * this.lz[i]!;
        qt[m] = high + b.tiltS * ds + b.tiltL * dl + (valueNoise2(noise, (qx[m]! + a0) / 1.9, (qz[m]! + a2) / 1.9) + (near ? 0.6 * valueNoise2(noise, (qx[m]! + a0) / 0.8, (qz[m]! + a2) / 0.8) : 0)) * lift * 0.5;
        qg[m] = this.wg[k0 + c]! + (this.wg[k0 + e]! - this.wg[k0 + c]!) * t;
        // (a crack is open to the light where it comes out at the wall's face)
        const by = kd === 0 || kd === 3 ? before : kd === 2 ? after : own;
        qc[m] = by < own - 2 ? own - 3 - (own - Math.max(by, own - 12)) * 0.35 : own;
        sum += qt[m]!;
        if (shelf) ql[m] = Math.max(foot + SINK + 1.2, Math.min(qt[m]! - 1.7, this.gy[i]! + Math.max(-SLANT, Math.min(SLANT, qg[m]! - this.gy[i]!)) + b.shelf + 1.9 * valueNoise2(noise, (qx[m]! + a0) / 5.5, (qz[m]! + a2) / 5.5) + 0.6 * valueNoise2(noise, (qx[m]! + a0) / 1.6, (qz[m]! + a2) / 1.6)));
        qs[m] = own >= high - 2 && level[c]! && (kd !== 3 && kd !== 0 || before >= high - 2) ? 1 : 0;
        // (which way it stands back: square to the open side it is on, so that a crack keeps its width; at a free corner halfway between the two)
        const other = kd === 2 ? e : kd === 1 ? c : o, mine = own < high - 2, its = crack[other]! < high - 2, both = mine === its;
        let ix = both || mine ? mx[c]! : 0, iz = both || mine ? mz[c]! : 0;
        if (both || its) { ix += mx[other]!; iz += mz[other]!; }
        const k = Math.hypot(ix, iz) || 1;
        qi[m] = -ix / k; qk[m] = -iz / k;
        m++;
      };
      const blunt = stone ? 0.35 : 0; // (columns of stone are worn round)
      put(cutA ? Math.min(0.3, ((0.12 + blunt + 0.5 * rnd(40 + c)) * small) / d) : 0, cutA ? 0 : 3);
      if (free) for (let j = 1, parts = near ? Math.min(BETWEEN + 1, Math.round(d / size)) : d > 4.2 && b.h > 5 ? 2 : 1; j < parts; j++) put((j + (rnd(80 + c * 8 + j) - 0.5) * 0.6) / parts, 1);
      if (cutB) put(1 - Math.min(0.3, ((0.12 + blunt + 0.5 * rnd(40 + e)) * small) / d), 2);
      round += d;
    }
    const middle = sum / m;
    // Does the low sun reach this top, or do taller blocks stand before it? (If not, no light comes down through it.)
    const flat = Math.hypot(SUN_DIR.x, SUN_DIR.z), sunX = SUN_DIR.x / flat, sunZ = SUN_DIR.z / flat;
    let hidden = 0;
    for (let o = 0; o < this.count; o++) {
      const on = (this.cx[o]! - this.cx[i]!) * sunX + (this.cz[o]! - this.cz[i]!) * sunZ;
      if (o !== i && on > 0) hidden += this.through(o, this.cx[i]!, high + 0.4 + on * 0.25, this.cz[i]!, sunX, sunZ);
    }
    this.sunTop = 1 - clamp01(hidden / 3);
    // --- Rings from the foot to the top; the last but one is the shoulder under the bevel. A shelf is two rings close together.
    let rings = !near ? (b.h > 7 && !shut ? 4 : 3) : shut ? 3 : fine ? Math.max(4, Math.min(RINGS - 2, Math.round(b.h / 1.8) + 2)) : b.h < 3 ? 3 : 5, lo = -1;
    if (shelf && !shut) { rings = Math.max(5, rings + 1); lo = Math.max(1, Math.min(rings - 4, Math.round((rings - 3) * (b.shelf / b.h)))); }
    // (stone: two rings at every edge between two beds, one at the foot of each block for all its beds do under the snow)
    let ledges = 0;
    if (stone && near && !shut) {
      ledges = edgesBetween(this.anchor[1]! + this.gy[i]! + 0.8, this.anchor[1]! + high - 1.6, fine ? LEDGES : 2, this.ledge);
      for (let q = 0; q < ledges; q++) this.ledge[q]! -= this.anchor[1]!;
      rings = 3 + 2 * ledges;
    }
    const deep = near ? (0.15 + 0.35 * rnd(8)) * small : 0;
    for (let g = 0; g < rings; g++) {
      const last = g === rings - 1, shoulder = g === rings - 2;
      for (let j = 0; j < m; j++) {
        const p = g * m + j, c = side[j]!, kd = kind[j]!, h2 = hash2(key ^ (g * 7919), kd === 1 ? 300 + j : 200 + (kd === 2 ? (c + 1) % n : c)) / 4294967296;
        const span = qt[j]! - foot, open = qc[j]! < high - 2;
        const f = last ? 1 : shoulder ? 1 - Math.min(0.4, (near ? deep * (0.9 + 1.5 * h2) + 0.1 : 1.3) / span) : g === 0 ? 0 : (g + (kd === 1 ? (h2 - 0.5) * 0.7 : (h2 - 0.5) * 0.35)) / (rings - 1.35);
        let y = foot + span * f;
        if (lo >= 0 && !last) {
          // (up to the shelf, from it to the shoulder)
          const cut = ql[j]!, jog = kd === 1 ? (h2 - 0.5) * 0.7 : (h2 - 0.5) * 0.35;
          if (g <= lo) y = foot + (cut - 0.12 - foot) * ((g + (g > 0 && g < lo ? jog : 0)) / lo);
          else if (!shoulder) y = cut + 0.12 + (qt[j]! - 1.2 - cut) * ((g - lo - 1 + (g > lo + 1 ? jog : 0)) / (rings - 2.6 - lo));
          else y = Math.max(y, cut + 0.3);
        }
        const ax0 = qx[j]! + a0, az0 = qz[j]! + a2;
        if (ledges > 0 && g > 0 && !shoulder && !last) y = Math.max(foot + 0.05 * g, this.ledge[(g - 1) >> 1]! + ((g & 1) === 1 ? -0.09 : 0.09) + 0.3 * valueNoise2(83, ax0 / 2.6, az0 / 2.6));
        const t = Math.max(0, (y - this.gy[i]!) / b.h);
        let x = qx[j]! + this.ex[i]! * t, z = qz[j]! + this.ez[i]! * t;
        // How far it stands back from the plan: open faces are broken, more so higher up; the bevel at the top.
        const ax = x + this.anchor[0]!, az = z + this.anchor[2]!, room = Math.hypot(qx[j]! - this.cx[i]!, qz[j]! - this.cz[i]!) || 1;
        const back = stone ? Math.min(room * 0.45, open ? worn(ax, y + this.anchor[1]!, az, f) * small + (last ? deep * (1 + 1.4 * h2) : 0) : 0) : Math.min(room * 0.4, ((open ? this.broken(ax, y + this.anchor[1]!, az) * (0.6 + 0.5 * f) - 0.55 + 0.4 * f * f : 0) + (last ? deep * (0.6 + 1.1 * h2) : 0) + (lo >= 0 && open ? (g > lo ? Math.max(0, b.back) : Math.max(0, -b.back)) : 0)) * small);
        this.pb[p] = back;
        x += qi[j]! * back; z += qk[j]! * back;
        px[p] = x; py[p] = y; pz[p] = z; this.pu[p] = qu[j]!;
        this.pv[p] = Math.max(0, qt[j]! - y); this.pf[p] = y - qg[j]!;
        this.pg[p] = qc[j]! > -1e6 ? clamp01((qc[j]! - y) / 2.2 + 0.15) : 0;
        this.pe[p] = g === 0 ? 0 : last ? 0.6 : lo >= 0 && g === lo + 1 ? 0.45 : kd === 1 || !near ? 0 : 0.32;
        // Light's ways out, from a hand's breadth inside.
        const ix = x - mx[c]! * 0.08, iz = z - mz[c]! * 0.08, iy = Math.min(y, high - 0.05);
        let sunward = 0;
        for (let o = stone ? this.count : 0; o < this.count && sunward < 25; o++) sunward += this.through(o, ix, iy, iz, sunX, sunZ);
        this.ph[p] = sunward;
        this.pt[p] = stone ? 0 : this.through(i, ix, iy, iz, -mx[c]!, -mz[c]!);
      }
    }
    // --- The way each point looks, over its neighbours: half of it goes into the light, or the breaks read as a paper model.
    for (let g = 0; g < rings; g++) for (let j = 0; j < m; j++) {
      const a = g * m + (j + 1 === m ? 0 : j + 1), c = g * m + (j === 0 ? m - 1 : j - 1), u = Math.min(rings - 1, g + 1) * m + j, d = Math.max(0, g - 1) * m + j, p = g * m + j;
      const rx = px[a]! - px[c]!, ry = py[a]! - py[c]!, rz = pz[a]! - pz[c]!, vx = px[u]! - px[d]!, vy = py[u]! - py[d]!, vz = pz[u]! - pz[d]!;
      const x = vy * rz - vz * ry, y = vz * rx - vx * rz, z = vx * ry - vy * rx, k = Math.hypot(x, y, z) || 1;
      this.nx[p] = x / k; this.ny[p] = y / k; this.nz[p] = z / k;
      // What stands out of the face is thin and pale, what is broken back is deep and blue: in the shade that is all there is to tell its shape.
      if (near && g > 0 && g < rings - 1 && this.pg[p]! < 0.5) {
        const out = (this.pb[a]! + this.pb[c]! + this.pb[u]! + this.pb[d]!) / 4 - this.pb[p]!;
        if (out > 0) this.pe[p] = Math.max(this.pe[p]!, Math.min(0.62, out * 0.75)); else this.pg[p] = Math.max(this.pg[p]!, Math.min(0.42, -out * 0.5));
      }
    }
    this.snowNow = 0; this.keyNow = (mass >>> 8) & 255;
    for (let g = 0; g < rings - 1; g++) {
      const bevel = near && g === rings - 2;
      for (let j = 0; j < m; j++) {
        const e = j + 1 === m ? 0 : j + 1, a = g * m + j, c = g * m + e, edge = bevel ? 0.72 : kind[j] === 2 && g > 0 ? 0.6 : -1;
        // (the pattern goes on round the block; at the last point it has come full circle)
        this.wrap = e === 0 ? round : 0;
        // (the fold of each patch runs the way that makes the face broken, not a regular net)
        if ((hash2(key ^ 0x51, g * 64 + j) & 1) === 0) { this.tri(a, a + m, c, edge); this.tri(c, a + m, c + m, edge); } else { this.tri(a, a + m, c + m, edge); this.tri(a, c + m, c, edge); }
      }
    }
    this.wrap = 0;
    // --- The top: a broken crown round a middle point.
    const top = (rings - 1) * m, mid = rings * m;
    let tx = 0, tz = 0;
    for (let j = 0; j < m; j++) { tx += px[top + j]!; tz += pz[top + j]!; }
    px[mid] = tx / m; pz[mid] = tz / m; py[mid] = middle + (rnd(9) - 0.35) * lift * 0.7;
    this.ph[mid] = this.ph[top]!; this.pv[mid] = 0; this.pt[mid] = 3; this.pe[mid] = 0.2; this.pg[mid] = 0; this.pf[mid] = 8; this.pu[mid] = LEVEL;
    if (load && !near) this.snowNow = 255;
    for (let j = 0; j < m; j++) this.top(mid, top + (j + 1 === m ? 0 : j + 1), top + j);
    if (load && near) this.cushion(b, m, top);
  }

  /**
   * The snow on a block's top: a thick pillow whose rounded lip hangs a little over the edge, here
   * blown back from it. Where the next block of the mass is about as high it goes on into that one's.
   */
  private cushion(b: IceBlock, m: number, top: number): void {
    const { px, py, pz, nx, ny, nz, qi, qk, qs } = this, a0 = this.anchor[0]!, a2 = this.anchor[2]!, fine = this.detail === NEAR;
    const deep = (this.wall!.stone ? 0.7 : 0.5 + 1.25 * ((b.mass & 255) / 255) ** 1.5) * Math.min(1, b.r / 1.7), from = top + m + 1, rings = fine ? 5 : 3, mx = px[top + m]!, mz = pz[top + m]!;
    const jump = Math.max(fine ? 1 : 2, Math.ceil(m / 16)), q = Math.ceil(m / jump);
    // The one even slope that fits the broken edge best: farther in the snow lies on that (at the height of the edge a tilted top would be a folded sheet).
    let ice = 0, x0 = 0, z0 = 0, xx = 0, zz = 0, xz = 0, xy = 0, zy = 0, bulk = 0;
    for (let c = 0; c < q; c++) { const j = top + c * jump; ice += py[j]! / q; x0 += px[j]! / q; z0 += pz[j]! / q; }
    for (let c = 0; c < q; c++) { const j = top + c * jump, x = px[j]! - x0, y = py[j]! - ice, z = pz[j]! - z0; xx += x * x; zz += z * z; xz += x * z; xy += x * y; zy += z * y; }
    const det = xx * zz - xz * xz, even = det > 1e-6 * xx * zz, ax = even ? (xy * zz - zy * xz) / det : 0, az = even ? (zy * xx - xy * xz) / det : 0;
    for (let c = 0; c < q; c++) {
      const j = top + c * jump, k = c * jump, x = px[j]!, z = pz[j]!, dx = mx - x, dz = mz - z, d = Math.hypot(dx, dz) || 1;
      const wob = 0.5 + 0.5 * valueNoise2(75, (x + a0) / 2.7, (z + a2) / 2.7), thick = deep * (0.72 + 0.5 * wob), bare = Math.min(d * 0.45, Math.max(0, 0.42 - wob) * 2.6), over = 0.1 + 0.32 * Math.min(1, thick) * wob;
      bulk += thick / q;
      for (let g = 0; g < rings; g++) {
        const p = from + g * q + c, e = fine ? g : g * 2; // 0 under the edge, 1 and 2 the lip, 3 its round, 4 well in
        // (across the edge by the way its open side looks; farther in, toward the middle)
        let out = e === 0 ? -0.15 : e === 1 ? over * 0.8 : e === 2 ? over : e === 3 ? over * 0.25 - 0.12 * thick : -0.3, up = e === 0 ? -0.16 : e === 1 ? 0.1 * thick : e === 2 ? 0.42 * thick : e === 3 ? 0.84 * thick : thick;
        if (qs[k]) { out = 0; up = e === 0 ? -0.16 : thick; }
        const inward = e === 4 ? 0.42 * d : bare;
        px[p] = x - qi[k]! * out + (dx / d) * inward; pz[p] = z - qk[k]! * out + (dz / d) * inward;
        const flat = Math.min(1, inward / (0.42 * d));
        py[p] = py[j]! + (ice + ax * (px[p]! - x0) + az * (pz[p]! - z0) - py[j]!) * flat + up + (e === 4 ? deep * 0.97 - thick : 0);
        this.clean(p);
        // (thin at the lip: the light comes through it)
        this.pe[p] = e === 1 || e === 2 ? 1 : e === 3 ? 0.4 : 0;
      }
    }
    const mid = from + rings * q;
    px[mid] = mx; pz[mid] = mz; py[mid] = ice + ax * (mx - x0) + az * (mz - z0) + bulk + 0.08 * deep;
    nx[mid] = nz[mid] = 0; ny[mid] = 1;
    this.clean(mid);
    // Which way it looks, from the points round each one.
    for (let g = 0; g < rings; g++) for (let c = 0; c < q; c++) {
      const p = from + g * q + c, a = from + g * q + (c + 1) % q, e = from + g * q + (c + q - 1) % q, u = g === rings - 1 ? mid : p + q, d = g === 0 ? p : p - q;
      const rx = px[a]! - px[e]!, ry = py[a]! - py[e]!, rz = pz[a]! - pz[e]!, vx = px[u]! - px[d]!, vy = py[u]! - py[d]!, vz = pz[u]! - pz[d]!;
      let x = vy * rz - vz * ry, y = vz * rx - vx * rz, z = vx * ry - vy * rx;
      if (qs[c * jump] && g > 0) { x = z = 0; y = 1; }
      const k = Math.hypot(x, y, z) || 1;
      nx[p] = x / k; ny[p] = y / k; nz[p] = z / k;
    }
    this.snowNow = 255;
    for (let g = 0; g < rings - 1; g++) for (let c = 0; c < q; c++) {
      const e = c + 1 === q ? 0 : c + 1, a = from + g * q;
      this.smooth(a + c, a + q + c, a + e); this.smooth(a + e, a + q + c, a + q + e);
    }
    const a = from + (rings - 1) * q;
    for (let c = 0; c < q; c++) this.smooth(mid, a + (c + 1 === q ? 0 : c + 1), a + c);
  }

  /** A point of snow: no ice behind it. */
  private clean(p: number): void {
    this.ph[p] = 25; this.pv[p] = 25; this.pt[p] = 0; this.pe[p] = 0; this.pg[p] = 0; this.pf[p] = 25; this.pu[p] = LEVEL;
  }

  /** The next stretch of snow drifted against the foot, along the wall's outline; true when there is no more. */
  private drift(): boolean {
    const r = this.wall!.rim, fine = this.detail === NEAR, hop = this.detail === FAR ? 2 : 1, rows = this.detail === FAR ? 3 : 4;
    this.snowNow = 255; this.keyNow = 0;
    for (let done = 0; done < 8; done++) {
      const k = this.rimAt;
      if (k + RIM >= r.length) return true;
      // (the coarse one takes two steps at once where both are there and are this piece's own)
      const two = hop === 2 && k + 2 * RIM < r.length && r[k + 2 * RIM]! === r[k + 2 * RIM]! && r[k + RIM + 4] === 1;
      const e = k + (two ? 2 : 1) * RIM;
      this.rimAt = e;
      if (r[k + 4] !== 1 || r[k] !== r[k] || r[e] !== r[e]) { this.rimAt = k + RIM; continue; }
      this.bank(k, 0, rows); this.bank(e, rows, rows);
      for (let q = 0; q < rows - 1; q++) { this.smooth(q, q + 1, rows + q); this.smooth(q + 1, rows + q + 1, rows + q); }
    }
    return false;
  }

  /** How thick the stone is behind the place behind() was last asked for, m. */
  private thick = 0;
  /** How far behind its outline at (s, l), which looks along (ns, nl) there, the face of a wall of stone really is, m. */
  private behind(s: number, l: number, ns: number, nl: number): number {
    const blocks = this.wall!.blocks;
    let most = 0;
    // (a rider is as wide as that: the farthest of three places side by side)
    for (let q = -1; q <= 1; q++) {
      const s0 = s + ns * BEFORE - nl * q * RIDDEN, l0 = l + nl * BEFORE + ns * q * RIDDEN;
      let least = BEFORE + BEHIND, till0 = 0;
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i]!, u = s0 - b.s, v = l0 - b.l, m = b.plan, n = m.length;
        if (u * u + v * v > (b.r + BEFORE + BEHIND) ** 2) continue;
        // Into the convex plan along (-ns, -nl): in past the last of the sides it faces, out by the first of the others.
        let into = 0, till = Infinity;
        for (let c = 0; c < n && into <= till; c += 2) {
          const e = c + 2 === n ? 0 : c + 2, ds = m[e]! - m[c]!, dl = m[e + 1]! - m[c + 1]!, over = (u - m[c]!) * dl - (v - m[c + 1]!) * ds, along = -ns * dl + nl * ds;
          if (Math.abs(along) < 1e-6) { if (over > 0) till = -1; } else if (along < 0) into = Math.max(into, -over / along); else till = Math.min(till, -over / along);
        }
        if (into <= till && into < least) { least = into; till0 = till; }
      }
      if (till0 > 0) most = Math.max(most, least - BEFORE);
      if (q === 0) this.thick = till0 > 0 ? till0 - least : 0;
    }
    this.spline.toWorldXZ(s, l, this.w);
    return most + Math.max(0, worn(this.w[0]!, this.terrain.heightLocal(s, l) + 0.8, this.w[1]!, 0.2));
  }

  /** One cut through the drift at rim point k: from inside the ice down to under the snow in front. */
  private bank(k: number, from: number, rows: number): void {
    const r = this.wall!.rim, s = r[k]!, l = r[k + 1]!, ns = r[k + 2]!, nl = r[k + 3]!, a = this.anchor;
    // (deeper and shallower along the wall, by the place itself so that pieces meet)
    const wave = 0.5 + 0.32 * Math.sin(s * 0.23 + l * 0.31) + 0.18 * Math.sin(s * 0.61 - l * 0.47 + 1.3), high = this.wall!.stone ? 0.8 + 1.7 * wave * wave : 0.35 + 1.15 * wave * wave;
    // (it leans on the rock and is under the snow where a rider can be: what they ride on, with the track they cut, is the slope's own)
    // (the outline runs closed and eased, up to some metres before stone, and nothing keeps a rider off that until the stone itself)
    const out = this.bankOut, up = this.bankUp, in_ = this.wall!.stone ? this.behind(s, l, ns, nl) : 0, wide = RIDDEN + 0.15 - in_;
    out[0] = -(this.wall!.stone ? Math.min(1.3, 0.4 * this.thick) : 1.3) - in_; up[0] = high;
    if (rows > 3) { out[1] = Math.max(-0.2 - in_, out[0]!); up[1] = 0.12 + 0.28 * high; }
    out[rows - 2] = RIDDEN - 0.2 - in_; up[rows - 2] = 0.08;
    out[rows - 1] = wide; up[rows - 1] = -0.25;
    for (let q = 0; q < rows; q++) {
      const p = from + q, so = s + ns * out[q]!, lo = l + nl * out[q]!;
      this.spline.toWorldXZ(so, lo, this.w);
      this.px[p] = this.w[0]! - a[0]!; this.pz[p] = this.w[1]! - a[2]!;
      this.py[p] = this.terrain.heightLocal(so, lo) + up[q]! - a[1]!;
    }
    // Lit as the ground under its outer end lies, tilted out by the drift's own fall, which is nothing there: it runs into the slope without an edge.
    const g = this.terrain, so = s + ns * wide, lo = l + nl * wide, w = this.w, h = g.heightLocal(so, lo);
    this.spline.toWorldXZ(so, lo, w);
    const x = w[0]!, z = w[1]!;
    this.spline.toWorldXZ(so + 1, lo, w);
    const ax = w[0]! - x, az = w[1]! - z, ah = g.heightLocal(so + 1, lo) - h;
    this.spline.toWorldXZ(so, lo + 1, w);
    const bx = w[0]! - x, bz = w[1]! - z, bh = g.heightLocal(so, lo + 1) - h, det = ax * bz - az * bx || 1;
    const gx = (ah * bz - bh * az) / det, gz = (bh * ax - ah * bx) / det;
    const dx = this.px[from + rows - 1]! - this.px[from]!, dz = this.pz[from + rows - 1]! - this.pz[from]!, d = Math.hypot(dx, dz) || 1;
    for (let q = 0; q < rows; q++) {
      const p = from + q, fall = q === rows - 1 ? 0 : q === rows - 2 ? 0.2 : (up[q]! - up[q + 1]!) / (out[q + 1]! - out[q]!), nx = (dx / d) * fall - gx, nz = (dz / d) * fall - gz, f = Math.hypot(nx, 1, nz);
      this.nx[p] = nx / f; this.ny[p] = 1 / f; this.nz[p] = nz / f;
      this.clean(p);
    }
  }

  private room(): number {
    const to = this.to!;
    if (to.n / 3 >= to.triangles) { this.dropped++; return -1; }
    const n = to.n;
    to.n += 3;
    return n;
  }

  /** A triangle of a block's side, lit half by its own plane and half by the ways its corners look; edge >= 0 is what all three say instead of their own. */
  private tri(a: number, b: number, c: number, edge: number): void {
    const v = this.plane(a, b, c);
    if (v < 0) return;
    const { fx, fy, fz, nx, ny, nz } = this, to = this.to!, ease = this.wall!.stone ? 1.6 : 0.6; // (stone is rounder)
    for (let q = 0; q < 3; q++) {
      const p = q === 0 ? a : q === 1 ? b : c, x = fx + nx[p]! * ease, y = fy + ny[p]! * ease, z = fz + nz[p]! * ease, d = Math.hypot(x, y, z) || 1;
      this.put(v + q, p, x / d, y / d, z / d, edge);
      // (the first point again, a full turn on)
      if (this.wrap > 0 && this.pu[p]! < this.wrap * 0.5 && this.pu[p]! < 1.2) to.along[(v + q) * 2] = this.pu[p]! + this.wrap;
    }
  }

  /** A triangle of a top, its folds eased: its pattern lies level. */
  private top(a: number, b: number, c: number): void {
    const v = this.plane(a, b, c);
    if (v < 0) return;
    const x = this.fx * 0.4, y = this.fy + 0.8, z = this.fz * 0.4, d = Math.hypot(x, y, z);
    for (let q = 0; q < 3; q++) { this.put(v + q, q === 0 ? a : q === 1 ? b : c, x / d, y / d, z / d, -1); this.to!.along[(v + q) * 2] = LEVEL; }
  }

  private fx = 0;
  private fy = 0;
  private fz = 0;
  /** Makes room for a triangle and works out its plane; -1 where it has no area. */
  private plane(a: number, b: number, c: number): number {
    const { px, py, pz } = this, ux = px[b]! - px[a]!, uy = py[b]! - py[a]!, uz = pz[b]! - pz[a]!, vx = px[c]! - px[a]!, vy = py[c]! - py[a]!, vz = pz[c]! - pz[a]!;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, d = Math.hypot(x, y, z);
    if (d < 1e-7) return -1;
    this.fx = x / d; this.fy = y / d; this.fz = z / d;
    return this.room();
  }

  /** A triangle that bends the light from corner to corner (snow). */
  private smooth(a: number, b: number, c: number): void {
    const v = this.room();
    if (v < 0) return;
    const { nx, ny, nz } = this;
    this.put(v, a, nx[a]!, ny[a]!, nz[a]!, -1); this.put(v + 1, b, nx[b]!, ny[b]!, nz[b]!, -1); this.put(v + 2, c, nx[c]!, ny[c]!, nz[c]!, -1);
  }

  private put(v: number, p: number, x: number, y: number, z: number, edge: number): void {
    const to = this.to!, i = v * 3, k = v * 4;
    to.pos[i] = this.px[p]!; to.pos[i + 1] = this.py[p]!; to.pos[i + 2] = this.pz[p]!;
    to.along[v * 2] = this.pu[p]!; to.along[v * 2 + 1] = this.sunTop;
    to.nor[k] = Math.round(x * 127); to.nor[k + 1] = Math.round(y * 127); to.nor[k + 2] = Math.round(z * 127);
    to.ice[k] = byte(this.ph[p]! / STEP); to.ice[k + 1] = byte(this.pv[p]! / STEP); to.ice[k + 2] = byte(this.pt[p]! / STEP); to.ice[k + 3] = byte((edge >= 0 ? edge : this.pe[p]!) * 255);
    to.iceB[k] = byte(this.pg[p]! * 255); to.iceB[k + 1] = this.snowNow; to.iceB[k + 2] = this.keyNow; to.iceB[k + 3] = byte(this.pf[p]! / STEP);
  }
}

/** A drawn piece's mesh, buffers and place. */
interface Slot { mesh: THREE.Mesh; buf: IceBuffers; busy: boolean; x: number; y: number; z: number }
interface Piece { wall: IceWall; d: number; seen: number; far: Slot | null; near: Slot | null }

/**
 * The walls of ice and of black rock round the rider. Each piece of a wall is one mesh from afar and a finer one close by,
 * made from the ground it stands on, a millisecond a frame, the nearest first, and only where that
 * ground is there to read. Buffers come from a pool; a frame in which nothing comes into range does
 * nothing.
 */
export class IceWallView {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private readonly stone: THREE.MeshStandardMaterial;
  private readonly mesher: IceMesher;
  private readonly pieces = new Map<number, Piece>();
  private readonly order: Piece[] = [];
  private readonly slots: [Slot[], Slot[]] = [[], []];
  private readonly origin = new THREE.Vector3();
  private readonly ahead: number;
  private readonly most: readonly [number, number];
  private atS = NaN;
  private atL = NaN;
  private seen = 0;
  /** Just put down here (a start, a landing far off): the walls round the rider are made as fast as `rush` ms a frame allow, till all stand. */
  private fresh = true;
  private lastS = NaN;
  private lastL = NaN;
  private readonly rush: number;
  private job: Piece | null = null;
  private jobSlot: Slot | null = null;
  private jobNear = false;
  private waiting = false;
  private readonly byNear = (a: Piece, b: Piece): number => a.d - b.d;

  constructor(
    private readonly source: { walls(k: number, b: number): readonly IceWall[]; ready(k: number, b: number): boolean },
    private readonly terrain: Ground,
    spline: Frame,
    private readonly opts: { desktop: boolean; shadows: boolean; sectionLength: number; band: number },
  ) {
    this.material = makeIceMaterial({ desktop: opts.desktop });
    this.stone = makeStoneMaterial({ desktop: opts.desktop });
    this.mesher = new IceMesher(terrain, spline);
    this.ahead = opts.desktop ? 700 : 450;
    this.rush = opts.desktop ? 8 : 4;
    // (a headset may spend 15,000 triangles on walls, a desktop 60,000: see ROOM. A canyon's run on to where they can be seen from afar, and a piece of them is some 700 triangles there)
    this.most = opts.desktop ? [48, 5] : [14, 2];
    // (one of each at once, empty: the shader is then compiled with the others before the ride, for the picture and the shadows)
    this.slot(false); this.slot(true);
    this.slot(false).mesh.material = this.stone;
    for (const list of this.slots) for (const s of list) s.busy = false;
  }

  setOrigin(o: THREE.Vector3): void {
    this.origin.copy(o);
    STRATA_LEVEL.value = o.y - Math.floor(o.y / BEDS_HIGH) * BEDS_HIGH;
    for (const list of this.slots) for (const s of list) s.mesh.position.set(s.x - o.x, s.y - o.y, s.z - o.z);
  }

  /** Is every piece in range drawn as it should be (for tests and pictures)? */
  get settled(): boolean { return this.atS === this.atS && !this.job && !this.waiting; }

  update(riderS: number, riderL: number): void {
    if (!(Math.abs(riderS - this.atS) < 6 && Math.abs(riderL - this.atL) < 6)) this.look(riderS, riderL);
    if (!this.job && !this.waiting) return;
    const until = performance.now() + (this.fresh ? this.rush : 1);
    do {
      if (!this.job && !this.next()) { if (!this.waiting && this.atS === this.atS) this.fresh = false; return; }
      if (this.mesher.step()) { this.finish(); if (!this.fresh) return; }
    } while (performance.now() < until);
  }

  /** Which pieces are in range now, and how near. */
  private look(s: number, l: number): void {
    if (Math.abs(s - this.lastS) + Math.abs(l - this.lastL) > 300) this.fresh = true;
    this.lastS = s; this.lastL = l;
    const { sectionLength: L, band: B } = this.opts, side = 350;
    this.seen++;
    let all = true;
    const k0 = Math.max(0, Math.floor((s - 150) / L)), k1 = Math.floor((s + this.ahead) / L), b0 = Math.round((l - side) / B), b1 = Math.round((l + side) / B);
    for (let k = k0; k <= k1; k++) for (let b = b0; b <= b1; b++) {
      if (!this.source.ready(k, b)) { all = false; continue; }
      const walls = this.source.walls(k, b);
      for (let i = 0; i < walls.length; i++) {
        const w = walls[i]!, ds = Math.max(0, w.s0 - s, s - w.s1), dl = Math.max(0, w.l0 - l, l - w.l1);
        if (w.s1 < s - 150 || w.s0 > s + this.ahead || dl > side) continue;
        let p = this.pieces.get(w.id);
        if (!p) { p = { wall: w, d: 0, seen: 0, far: null, near: null }; this.pieces.set(w.id, p); this.order.push(p); }
        // (those left behind count for twice as far: the room is for what lies ahead)
        p.seen = this.seen; p.d = Math.hypot(w.s1 < s ? ds * 2 : ds, dl);
      }
    }
    let keep = 0;
    for (let i = 0; i < this.order.length; i++) {
      const p = this.order[i]!;
      if (p.seen === this.seen) { this.order[keep++] = p; continue; }
      this.drop(p);
      this.pieces.delete(p.wall.id);
    }
    this.order.length = keep;
    this.order.sort(this.byNear);
    // Too far for the fine one, or more than there is room for: back to the pool.
    for (let i = 0; i < keep; i++) {
      const p = this.order[i]!;
      if (p.near && (p.d > 185 || i >= this.most[1])) { p.near = this.free(p.near); if (p.far) p.far.mesh.visible = true; }
      if (p.far && i >= this.most[0]) p.far = this.free(p.far);
      if (this.job === p && (i >= this.most[0] || (this.jobNear && p.d > 185))) this.cancel();
    }
    this.atS = all ? s : NaN; // (sections still being laid out: look again next frame)
    this.atL = l;
    this.waiting = true;
  }

  /** Starts on the nearest piece that is not drawn as it should be; false if there is none, or the ground of all that are left is not there yet. */
  private next(): boolean {
    let far: Piece | null = null, near: Piece | null = null, missing = false;
    for (let i = 0; i < this.order.length && i < this.most[0]; i++) {
      const p = this.order[i]!;
      const wantFar = !p.far && !far, wantNear = !p.near && !near && p.d < 160 && i < this.most[1];
      if (!wantFar && !wantNear) continue;
      // (one whose ground is still being made does not hold up the others)
      if (!this.ground(p.wall)) { missing = true; continue; }
      if (wantFar) { far = p; break; }
      near = p;
    }
    // (something to see first, then the fine ones)
    const p = far ?? near;
    if (!p) { this.waiting = missing; return false; }
    this.job = p; this.jobNear = p !== far;
    this.jobSlot = this.slot(this.jobNear);
    this.jobSlot.mesh.material = p.wall.stone ? this.stone : this.material;
    this.mesher.begin(p.wall, this.jobSlot.buf, this.jobNear ? (this.opts.desktop ? NEAR : NEAR_LITE) : FAR);
    return true;
  }

  private ground(w: IceWall): boolean {
    let ok = true;
    for (let s = w.s0 - 6; ; s = Math.min(w.s1 + 6, s + 16)) {
      for (let l = w.l0 - 6; ; l = Math.min(w.l1 + 6, l + 40)) {
        if (!this.terrain.ask(s, l)) ok = false;
        if (l >= w.l1 + 6) break;
      }
      if (s >= w.s1 + 6) return ok;
    }
  }

  private finish(): void {
    const p = this.job!, slot = this.jobSlot!, buf = slot.buf, g = slot.mesh.geometry, a = this.mesher.anchor;
    this.job = this.jobSlot = null;
    for (const name of ['position', 'normal', 'aIce', 'aIceB', 'aIceU'] as const) {
      const at = g.getAttribute(name) as THREE.BufferAttribute;
      at.clearUpdateRanges();
      at.addUpdateRange(0, buf.n * at.itemSize);
      at.needsUpdate = true;
    }
    g.setDrawRange(0, buf.n);
    // Its bounds, by hand: over what is written, not over the whole buffer.
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < buf.n * 3; i += 3) {
      const x = buf.pos[i]!, y = buf.pos[i + 1]!, z = buf.pos[i + 2]!;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    const ball = g.boundingSphere!;
    ball.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    ball.radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2;
    slot.x = a[0]!; slot.y = a[1]!; slot.z = a[2]!;
    slot.mesh.position.set(slot.x - this.origin.x, slot.y - this.origin.y, slot.z - this.origin.z);
    slot.mesh.visible = true;
    if (this.jobNear) { p.near = slot; if (p.far) p.far.mesh.visible = false; } else { p.far = slot; if (p.near) slot.mesh.visible = false; }
  }

  private cancel(): void {
    if (this.jobSlot) this.free(this.jobSlot);
    this.job = this.jobSlot = null;
  }

  private drop(p: Piece): void {
    if (this.job === p) this.cancel();
    if (p.far) p.far = this.free(p.far);
    if (p.near) p.near = this.free(p.near);
  }

  private free(s: Slot): null {
    s.busy = false;
    s.mesh.visible = false;
    return null;
  }

  /** A free mesh of the pool (made the first time one is short). */
  private slot(near: boolean): Slot {
    const list = this.slots[near ? 1 : 0];
    for (let i = 0; i < list.length; i++) if (!list[i]!.busy) { list[i]!.busy = true; return list[i]!; }
    const buf = new IceBuffers(ROOM[near ? (this.opts.desktop ? NEAR : NEAR_LITE) : FAR]), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(buf.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(buf.nor, 4, true).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aIce', new THREE.BufferAttribute(buf.ice, 4, true).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aIceB', new THREE.BufferAttribute(buf.iceB, 4, true).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aIceU', new THREE.BufferAttribute(buf.along, 2).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    g.boundingSphere = new THREE.Sphere();
    const mesh = new THREE.Mesh(g, this.material);
    mesh.receiveShadow = true;
    // (three's own depth material, which all plain meshes share: no shader of its own in the shadow map)
    mesh.castShadow = near && this.opts.desktop && this.opts.shadows;
    mesh.visible = false;
    this.group.add(mesh);
    const s: Slot = { mesh, buf, busy: true, x: 0, y: 0, z: 0 };
    list.push(s);
    return s;
  }
}
