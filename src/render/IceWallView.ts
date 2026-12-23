import * as THREE from 'three';
import { hash2, valueNoise2 } from '../core/Rng';
import { MAX_CORNERS, RIM, type IceBlock, type IceWall } from '../terrain/IceWalls';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { makeIceMaterial } from './IceMaterial';
import { SUN_DIR } from './Sun';

type Ground = Pick<ChunkGenerator, 'ask' | 'heightLocal'>;
type Frame = Pick<SlopeSpline, 'toWorldXZ'>;

/** How finely a piece is made: from afar, near in a headset, near on a desktop. */
export const FAR = 0, NEAR_LITE = 1, NEAR = 2;
export type Detail = typeof FAR | typeof NEAR_LITE | typeof NEAR;
/** Room for the triangles of one piece, by detail (the most any piece may have). */
export const ROOM = [1200, 4000, 8500] as const;
/** Most blocks a piece may have (more are left out: none has nearly as many). */
const MAX_BLOCKS = 96;
/** Points round a block (a start, some between and an end on each side) and rings from its foot to its top. */
const BETWEEN = 4, ROUND = MAX_CORNERS * (2 + BETWEEN), RINGS = 10;
/** Room for a block's points: its rings, its middle and the snow on it. */
const POINTS = ROUND * (RINGS + 3) + 8;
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
  private readonly qc = new Float64Array(ROUND); // crack: height up to which a neighbour stands against it
  private readonly mx = new Float64Array(MAX_CORNERS);
  private readonly mz = new Float64Array(MAX_CORNERS);
  private readonly crack = new Float64Array(MAX_CORNERS);
  /** Added to the along-the-face coordinate of a patch's second pair of points. */
  private wrap = 0;
  /** Does the sun reach the top of the block being made (0..1)? */
  private sunTop = 1;
  private snowNow = 0;
  private keyNow = 0;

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
    for (let j = 0; j < this.count; j++) {
      const ox = x - this.cx[j]!, oz = z - this.cz[j]!, r = this.rr[j]!;
      if (j === i || ox * ox + oz * oz > r * r || this.ty[j]! < top) continue;
      let inside = true;
      for (let c = 0, n = this.cn[j]!, k = j * MAX_CORNERS; c < n && inside; c++) {
        const e = k + (c + 1 === n ? 0 : c + 1);
        inside = (x - this.wx[k + c]!) * (this.wz[e]! - this.wz[k + c]!) + (z - this.wz[k + c]!) * (this.wx[k + c]! - this.wx[e]!) <= 0;
      }
      if (inside) top = this.ty[j]!;
    }
    return top;
  }

  /** How far a broken face stands back at a place, 0..1 or so: the same field for all blocks, so that breaks run on from one to the next. */
  private broken(x: number, y: number, z: number): number {
    const a = valueNoise2(71, x / 3.4 + y * 0.09, y / 4.6) + valueNoise2(72, z / 3.4 - y * 0.07, y / 4.1 + 9);
    // (creased: hollows are round, what stands between them is sharp)
    return Math.min(1, Math.abs(a) * 1.15) * 0.75 + (valueNoise2(73, x / 1.5 + z / 1.9, y / 1.7) + 1) * 0.14;
  }

  private block(i: number): void {
    const b = this.wall!.blocks[i]!, near = this.detail !== FAR, fine = this.detail === NEAR, k0 = i * MAX_CORNERS, n = this.cn[i]!;
    const key = hash2(Math.round(b.s * 64), Math.round(b.l * 64)), rnd = (q: number): number => hash2(key, q) / 4294967296;
    const { wx, wz, mx, mz, crack, side, kind, qx, qz, qt, qg, qc, qu, qi, qk, px, py, pz } = this, high = this.ty[i]!;
    // --- Sides: which way each looks and whether a neighbour stands against it.
    let shut = true, foot = Infinity, first = 0;
    for (let c = 0; c < n; c++) {
      const e = c + 1 === n ? 0 : c + 1, dx = wx[k0 + e]! - wx[k0 + c]!, dz = wz[k0 + e]! - wz[k0 + c]!, d = Math.hypot(dx, dz) || 1;
      mx[c] = dz / d; mz[c] = -dx / d;
      crack[c] = this.against(i, (wx[k0 + c]! + wx[k0 + e]!) / 2 + mx[c]! * 0.9, (wz[k0 + c]! + wz[k0 + e]!) / 2 + mz[c]! * 0.9);
      if (crack[c]! < high - 2) shut = false; else first = c; // (round from a shut side: the pattern's seam is out of sight there)
      foot = Math.min(foot, this.wg[k0 + c]!);
    }
    foot -= SINK;
    // --- The outline: corners cut off where they show, and open sides divided, so that none is one flat sheet.
    const small = Math.min(1, b.r / 2.6), size = fine ? 1.9 : 3.2, lift = (2.0 - 1.7 * b.snow) * Math.min(1, b.h / 8) * small;
    let m = 0, sum = 0, round = 0;
    for (let q = 0; q < n; q++) {
      const c = (first + q) % n, e = c + 1 === n ? 0 : c + 1, o = c === 0 ? n - 1 : c - 1, ax = wx[k0 + c]!, az = wz[k0 + c]!, dx = wx[k0 + e]! - ax, dz = wz[k0 + e]! - az, d = Math.hypot(dx, dz) || 1;
      const before = crack[o]!, after = crack[e]!, own = crack[c]!, free = own < high - 2;
      const cutA = near && (free || before < high - 2), cutB = near && (free || after < high - 2);
      const put = (t: number, kd: number): void => {
        side[m] = c; kind[m] = kd; qx[m] = ax + dx * t; qz[m] = az + dz * t; qu[m] = round + d * t;
        // (back to slope metres for the tilt: the two axes are square to each other)
        const lx = qx[m]! - this.cx[i]!, lz = qz[m]! - this.cz[i]!, ss = this.sx[i]! ** 2 + this.sz[i]! ** 2;
        const ds = (lx * this.sx[i]! + lz * this.sz[i]!) / ss, dl = lx * this.lx[i]! + lz * this.lz[i]!;
        qt[m] = high + b.tiltS * ds + b.tiltL * dl + valueNoise2(74 + (key & 1023), qx[m]! / 1.9, qz[m]! / 1.9) * lift * 0.62;
        qg[m] = this.wg[k0 + c]! + (this.wg[k0 + e]! - this.wg[k0 + c]!) * t;
        // (a crack is open to the light where it comes out at the wall's face)
        const by = kd === 0 || kd === 3 ? before : kd === 2 ? after : own;
        qc[m] = by < own - 2 ? own - 3 - (own - Math.max(by, own - 12)) * 0.35 : own;
        sum += qt[m]!;
        // (which way it stands back: square to the open side it is on, so that a crack keeps its width; at a free corner halfway between the two)
        const other = kd === 2 ? e : kd === 1 ? c : o, mine = own < high - 2, its = crack[other]! < high - 2, both = mine === its;
        let ix = both || mine ? mx[c]! : 0, iz = both || mine ? mz[c]! : 0;
        if (both || its) { ix += mx[other]!; iz += mz[other]!; }
        const k = Math.hypot(ix, iz) || 1;
        qi[m] = -ix / k; qk[m] = -iz / k;
        m++;
      };
      put(cutA ? Math.min(0.3, ((0.12 + 0.5 * rnd(40 + c)) * small) / d) : 0, cutA ? 0 : 3);
      if (near && free) for (let j = 1, parts = Math.min(BETWEEN + 1, Math.round(d / size)); j < parts; j++) put((j + (rnd(80 + c * 8 + j) - 0.5) * 0.6) / parts, 1);
      if (cutB) put(1 - Math.min(0.3, ((0.12 + 0.5 * rnd(40 + e)) * small) / d), 2);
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
    // --- Rings from the foot to the top; the last but one is the shoulder under the bevel.
    const rings = !near ? 3 : shut ? 3 : fine ? Math.max(4, Math.min(RINGS, Math.round(b.h / 2.1) + 2)) : b.h < 3 ? 3 : 5;
    const deep = near ? (0.15 + 0.35 * rnd(8)) * small : 0;
    for (let g = 0; g < rings; g++) {
      const last = g === rings - 1, shoulder = g === rings - 2;
      for (let j = 0; j < m; j++) {
        const p = g * m + j, c = side[j]!, kd = kind[j]!, h2 = hash2(key ^ (g * 7919), kd === 1 ? 300 + j : 200 + (kd === 2 ? (c + 1) % n : c)) / 4294967296;
        const span = qt[j]! - foot, open = qc[j]! < high - 2;
        const f = last ? 1 : shoulder ? 1 - Math.min(0.4, (near ? deep * (0.9 + 1.5 * h2) + 0.1 : 1.3) / span) : g === 0 ? 0 : (g + (kd === 1 ? (h2 - 0.5) * 0.7 : (h2 - 0.5) * 0.35)) / (rings - 1.35);
        const y = foot + span * f, t = Math.max(0, (y - this.gy[i]!) / b.h);
        let x = qx[j]! + this.ex[i]! * t, z = qz[j]! + this.ez[i]! * t;
        // How far it stands back from the plan: open faces are broken, more so higher up; the bevel at the top.
        const ax = x + this.anchor[0]!, az = z + this.anchor[2]!, room = Math.hypot(qx[j]! - this.cx[i]!, qz[j]! - this.cz[i]!) || 1;
        const back = Math.min(room * 0.42, ((open ? this.broken(ax, y + this.anchor[1]!, az) * (0.55 + 0.6 * f) * 1.45 - 0.3 + 0.4 * f * f : 0) + (last ? deep * (0.6 + 1.1 * h2) : 0)) * small);
        x += qi[j]! * back; z += qk[j]! * back;
        px[p] = x; py[p] = y; pz[p] = z; this.pu[p] = qu[j]!;
        this.pv[p] = Math.max(0, qt[j]! - y); this.pf[p] = y - qg[j]!;
        this.pg[p] = qc[j]! > -1e6 ? clamp01((qc[j]! - y) / 2.2 + 0.15) : 0;
        this.pe[p] = g === 0 ? 0 : last ? 0.6 : kd === 1 || !near ? 0 : 0.32;
        // Light's ways out, from a hand's breadth inside.
        const ix = x - mx[c]! * 0.08, iz = z - mz[c]! * 0.08, iy = Math.min(y, high - 0.05);
        let sunward = 0;
        for (let o = 0; o < this.count && sunward < 25; o++) sunward += this.through(o, ix, iy, iz, sunX, sunZ);
        this.ph[p] = sunward;
        this.pt[p] = this.through(i, ix, iy, iz, -mx[c]!, -mz[c]!);
      }
    }
    // --- The way each point looks, over its neighbours: half of it goes into the light, or the breaks read as a paper model.
    for (let g = 0; g < rings; g++) for (let j = 0; j < m; j++) {
      const a = g * m + (j + 1 === m ? 0 : j + 1), c = g * m + (j === 0 ? m - 1 : j - 1), u = Math.min(rings - 1, g + 1) * m + j, d = Math.max(0, g - 1) * m + j, p = g * m + j;
      const rx = px[a]! - px[c]!, ry = py[a]! - py[c]!, rz = pz[a]! - pz[c]!, vx = px[u]! - px[d]!, vy = py[u]! - py[d]!, vz = pz[u]! - pz[d]!;
      const x = vy * rz - vz * ry, y = vz * rx - vx * rz, z = vx * ry - vy * rx, k = Math.hypot(x, y, z) || 1;
      this.nx[p] = x / k; this.ny[p] = y / k; this.nz[p] = z / k;
    }
    this.snowNow = 0; this.keyNow = (key >>> 8) & 255;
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
    const load = b.snow > 0.22;
    if (load && !near) this.snowNow = 255;
    for (let j = 0; j < m; j++) this.top(mid, top + (j + 1 === m ? 0 : j + 1), top + j);
    if (load && near) this.cushion(b, i, m, top, rnd);
  }

  /** The snow on a block's top: a pillow a little over the edge, rounded, level where the ice is not. */
  private cushion(b: IceBlock, i: number, m: number, top: number, rnd: (q: number) => number): void {
    const thick = (0.16 + 0.42 * b.snow * (0.5 + 0.7 * rnd(11))) * Math.min(1, b.r / 1.6), { px, py, pz, nx, ny, nz } = this;
    const from = top + m + 1, rings = 3;
    const mx = px[top + m]!, mz = pz[top + m]!;
    let mean = 0;
    for (let j = 0; j < m; j++) mean += py[top + j]!;
    mean /= m;
    let q = 0;
    const jump = m > 13 || this.detail !== NEAR ? 2 : 1;
    for (let j = 0; j < m; j += jump) q++;
    for (let g = 0; g < rings; g++) for (let j = 0, c = 0; j < m; j += jump, c++) {
      const p = from + g * q + c, dx = px[top + j]! - mx, dz = pz[top + j]! - mz, d = Math.hypot(dx, dz) || 1, wob = 0.5 + 0.5 * valueNoise2(75, px[top + j]! / 2.3 + i, pz[top + j]! / 2.3);
      // (here over the edge, there blown back from it)
      const bare = Math.min(d * 0.5, Math.max(0, wob - 0.35) * 1.5), out = (g === 0 ? 0.03 : g === 1 ? 0.12 : -Math.min(0.6, d * 0.4)) - bare;
      const up = g === 0 ? -0.12 : g === 1 ? thick * 0.42 : thick * (0.92 + 0.2 * wob);
      px[p] = mx + dx * (1 + out / d); pz[p] = mz + dz * (1 + out / d);
      // (a tooth of ice stands out of the snow; the snow does not climb it)
      const low = Math.min(py[top + j]!, mean + 0.3);
      py[p] = low + (mean - low) * (g === rings - 1 ? 0.55 : 0.12 * g) + up;
      const flat = g === rings - 1 ? 0.25 : g === 0 ? 1 : 0.8, rise = g === rings - 1 ? 1 : g === 0 ? 0.15 : 0.6, k = Math.hypot(flat, rise);
      nx[p] = (dx / d) * (flat / k); ny[p] = rise / k; nz[p] = (dz / d) * (flat / k);
      this.clean(p);
    }
    const mid = from + rings * q;
    px[mid] = mx; pz[mid] = mz; py[mid] = Math.max(mean, Math.min(mean + 0.3, py[top + m]!)) + thick * 1.15;
    const f = Math.hypot(b.tiltS, b.tiltL, 1), k = 0.6 / f;
    nx[mid] = -(this.sx[i]! * b.tiltS + this.lx[i]! * b.tiltL) * k; ny[mid] = 1; nz[mid] = -(this.sz[i]! * b.tiltS + this.lz[i]! * b.tiltL) * k;
    this.clean(mid);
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
    const r = this.wall!.rim, fine = this.detail === NEAR, hop = fine ? 1 : 2, rows = fine ? 4 : 3;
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

  /** One cut through the drift at rim point k: from inside the ice down to under the snow in front. */
  private bank(k: number, from: number, rows: number): void {
    const r = this.wall!.rim, s = r[k]!, l = r[k + 1]!, ns = r[k + 2]!, nl = r[k + 3]!, a = this.anchor;
    // (deeper and shallower along the wall, by the place itself so that pieces meet)
    const wave = 0.5 + 0.32 * Math.sin(s * 0.23 + l * 0.31) + 0.18 * Math.sin(s * 0.61 - l * 0.47 + 1.3), high = 0.35 + 1.15 * wave * wave, wide = 1.3 + 1.7 * wave;
    for (let q = 0; q < rows; q++) {
      const t = q / (rows - 1), out = -1.3 + (1.3 + wide) * t, up = high * (1 - t) * (1 - t) + (q === rows - 1 ? -0.22 : 0.02), p = from + q;
      this.spline.toWorldXZ(s + ns * out, l + nl * out, this.w);
      this.px[p] = this.w[0]! - a[0]!; this.pz[p] = this.w[1]! - a[2]!;
      this.py[p] = this.terrain.heightLocal(s + ns * out, l + nl * out) + up - a[1]!;
    }
    const dx = this.px[from + rows - 1]! - this.px[from]!, dz = this.pz[from + rows - 1]! - this.pz[from]!, d = Math.hypot(dx, dz) || 1;
    for (let q = 0; q < rows; q++) {
      // (the slope of the drift, and of the ground under it across the wall)
      const p = from + q, i0 = from + Math.max(0, q - 1), i1 = from + Math.min(rows - 1, q + 1), run = ((this.px[i1]! - this.px[i0]!) * dx + (this.pz[i1]! - this.pz[i0]!) * dz) / d;
      const g = -(this.py[i1]! - this.py[i0]!) / Math.max(0.05, run), f = Math.hypot(1, g);
      this.nx[p] = (dx / d) * (g / f); this.ny[p] = 1 / f; this.nz[p] = (dz / d) * (g / f);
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
    const { fx, fy, fz, nx, ny, nz } = this, to = this.to!;
    for (let q = 0; q < 3; q++) {
      const p = q === 0 ? a : q === 1 ? b : c, x = fx + nx[p]! * 0.9, y = fy + ny[p]! * 0.9, z = fz + nz[p]! * 0.9, d = Math.hypot(x, y, z) || 1;
      this.put(v + q, p, x / d, y / d, z / d, edge);
      // (the first point again, a full turn on)
      if (this.wrap > 0 && this.pu[p]! < this.wrap * 0.5 && this.pu[p]! < 1.2) to.along[(v + q) * 2] = this.pu[p]! + this.wrap;
    }
  }

  /** A triangle of a top, its folds eased: its pattern lies level. */
  private top(a: number, b: number, c: number): void {
    const v = this.plane(a, b, c);
    if (v < 0) return;
    const x = this.fx, y = this.fy + 0.8, z = this.fz, d = Math.hypot(x, y, z);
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
 * The ice walls round the rider. Each piece of a wall is one mesh from afar and a finer one close by,
 * made from the ground it stands on, a millisecond a frame, the nearest first, and only where that
 * ground is there to read. Buffers come from a pool; a frame in which nothing comes into range does
 * nothing.
 */
export class IceWallView {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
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
    this.mesher = new IceMesher(terrain, spline);
    this.ahead = opts.desktop ? 700 : 450;
    // (a headset may spend 15,000 triangles on ice, a desktop 60,000: see ROOM)
    this.most = opts.desktop ? [20, 6] : [8, 3];
    // (one of each at once, empty: the shader is then compiled with the others before the ride, for the picture and the shadows)
    this.slot(false); this.slot(true);
    for (const s of [this.slots[0][0]!, this.slots[1][0]!]) s.busy = false;
  }

  setOrigin(o: THREE.Vector3): void {
    this.origin.copy(o);
    for (const list of this.slots) for (const s of list) s.mesh.position.set(s.x - o.x, s.y - o.y, s.z - o.z);
  }

  /** Is every piece in range drawn as it should be (for tests and pictures)? */
  get settled(): boolean { return this.atS === this.atS && !this.job && !this.waiting; }

  update(riderS: number, riderL: number): void {
    if (!(Math.abs(riderS - this.atS) < 6 && Math.abs(riderL - this.atL) < 6)) this.look(riderS, riderL);
    if (!this.job && !this.waiting) return;
    if (!this.job && !this.next()) return;
    const until = performance.now() + 1;
    do {
      if (this.mesher.step()) { this.finish(); return; }
    } while (performance.now() < until);
  }

  /** Which pieces are in range now, and how near. */
  private look(s: number, l: number): void {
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
        p.seen = this.seen; p.d = Math.hypot(ds, dl);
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

  /** Starts on the nearest piece that is not drawn as it should be; false if there is none, or its ground is not there yet. */
  private next(): boolean {
    let far: Piece | null = null, near: Piece | null = null;
    for (let i = 0; i < this.order.length && i < this.most[0]; i++) {
      const p = this.order[i]!;
      if (!p.far) far ??= p;
      if (!p.near && p.d < 160 && i < this.most[1]) near ??= p;
    }
    // (something to see first, then the fine ones)
    const p = far ?? near;
    if (!p) { this.waiting = false; return false; }
    if (!this.ground(p.wall)) return false;
    this.job = p; this.jobNear = p !== far;
    this.jobSlot = this.slot(this.jobNear);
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
