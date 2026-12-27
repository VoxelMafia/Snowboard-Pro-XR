import { hash2, valueNoise2 } from '../core/Rng';
import { CELL, ENDS, FOOT, type Free, type Point, smooth } from './WalledFace';

/**
 * How the long walls of the canyon run. A canyon is one wall on either hand, not towers here and there: so in the ground the hits
 * leave free the longest ways down are looked for, and a wall fills each from end to end. It is as thick as its ground lets it
 * be, rises and sinks in long waves, and goes on over the seam into the next section where there is room on both sides of it.
 */

/** Where a wall crosses from one section into the next. */
export interface Joint { l: number; w: number; h: number }

/** The thinnest and the thickest wall, m, and the shortest that ends on both hands before a seam. */
const THIN = 5, THICK = 14, SHORT = 40;
/** At a seam a wall runs straight down for this far, m, and two walls are this far apart there. */
const STUB = 14;
const APART = 32;
/** From wall to wall there is this much room to ride through, m. */
export const PASS = 12;
/** Most long walls in a section. */
const MOST = 9;

const width = (free: Free, s: number, l: number): number => Math.max(THIN, Math.min(THICK, 2 * (free.room(s, l) - FOOT)));

/** Where walls cross the seam at s: down the middle of the widest ground that is free above and below it. `free`: STUB and more to either side of it. */
export function joints(free: Free, s: number, key: number, big: number): Joint[] {
  const all: Joint[] = [];
  for (let j = 0; j < free.nl; j++) {
    const l = free.l0 + (j + 0.5) * CELL;
    let w = THICK;
    for (let u = -STUB; u <= STUB && w > 0; u += CELL) w = free.at(s + u, l, THIN / 2 + FOOT) ? Math.min(w, width(free, s + u, l)) : 0;
    if (w > 0) all.push({ l, w, h: 0 });
  }
  const out: Joint[] = [];
  for (const a of all.sort((x, y) => y.w - x.w || x.l - y.l)) if (out.every((o) => Math.abs(o.l - a.l) >= APART)) out.push({ ...a, h: high(key, s, a.l, a.w, big) });
  return out;
}

/** How high a wall stands at (s, l), m: in long waves, and a thin one lower than a thick one. */
function high(key: number, s: number, l: number, w: number, big: number): number {
  return Math.min(4 + 3 * w, (21 + 9 * valueNoise2(key, s / 70, l / 90)) * big * (0.72 + 0.28 * smooth((w - THIN) / 6)));
}

/** The long walls of the section from s0 on, L long: `above` and `below` where they cross its two seams. Takes their ground. */
export function rims(free: Free, s0: number, L: number, above: readonly Joint[], below: readonly Joint[], key: number, big: number): Point[][] {
  const { ns, nl } = free, out: Point[][] = [], col = (a: Joint): number => Math.floor((a.l - free.l0) / CELL), stub = STUB / CELL, ends = Math.ceil(ENDS / CELL);
  const tops = new Set(above.map(col)), feet = new Set(below.map(col)), r = THIN / 2 + FOOT;
  // The ground round a joint is its own wall's: nobody else comes near it.
  const kept = new Uint8Array(ns * nl), side = Math.ceil((THICK / 2 + PASS + r) / CELL);
  for (const [set, from] of [[tops, 0], [feet, ns - stub]] as const) for (const j of set) for (let i = from; i < from + stub; i++) for (let q = Math.max(0, j - side); q <= Math.min(nl - 1, j + side); q++) kept[i * nl + q] = 1;
  const may = (i: number, j: number): boolean => {
    if ((i < stub && tops.has(j)) || (i >= ns - stub && feet.has(j))) return true;
    return !kept[i * nl + j] && i >= ends && i < ns - ends && free.at(free.s0 + (i + 0.5) * CELL, free.l0 + (j + 0.5) * CELL, r);
  };
  const far = new Float32Array(ns * nl), to = new Int8Array(ns * nl);
  for (let n = 0; n < MOST; n++) {
    far.fill(0); to.fill(0);
    let top = -1, best = 0;
    for (let i = ns - 1; i >= 0; i--) for (let j = 0; j < nl; j++) {
      if (!may(i, j)) continue;
      const c = i * nl + j;
      let v = i === ns - 1 ? 15 : 0, d = 0;
      if (i + 1 < ns) for (let q = -1; q <= 1; q++) {
        if (j + q < 0 || j + q >= nl || far[c + nl + q] === 0) continue;
        // (a bend costs a little of its length, and it keeps to where there is room for a thick one)
        const x = far[c + nl + q]! - (q === 0 ? 0 : 0.25) - (to[c + nl + q] === q ? 0 : 0.35);
        if (x > v) { v = x; d = q; }
      }
      far[c] = v + 1 + 0.06 * Math.min(9, free.room(free.s0 + (i + 0.5) * CELL, free.l0 + (j + 0.5) * CELL)); to[c] = d;
      const worth = far[c]! + (i === 0 ? 30 : 0);
      if (worth > best) { best = worth; top = c; }
    }
    if (top < 0) break;
    const cells: number[] = [];
    let i = Math.floor(top / nl), j = top % nl;
    const from = i;
    for (;;) {
      cells.push(j);
      const q = to[i * nl + j]!;
      if (i + 1 >= ns || far[(i + 1) * nl + j + q] === 0 || (q === 0 && !may(i + 1, j))) break;
      i++; j += q;
    }
    const on0 = from === 0, on1 = i === ns - 1;
    if (!on0 && !on1 && cells.length * CELL < SHORT) break;
    if (on0) tops.delete(cells[0]!);
    if (on1) feet.delete(cells[cells.length - 1]!);
    const path = line(free, cells, from, key, big, on0 ? above.find((a) => col(a) === cells[0])! : null, on1 ? below.find((a) => col(a) === cells[cells.length - 1])! : null, s0, L);
    out.push(path);
    for (let q = 0; q + 1 < path.length; q++) {
      const a = path[q]!, b = path[q + 1]!, m = Math.ceil(Math.hypot(b.s - a.s, b.l - a.l) / 4);
      for (let e = 0; e <= m; e++) { const t = e / m; free.round(a.s + (b.s - a.s) * t, a.l + (b.l - a.l) * t, (a.w + (b.w - a.w) * t) / 2 + PASS); }
    }
  }
  return out;
}

/** The wall's middle line along those cells, its corners taken off, a point every 10 m or so. */
function line(free: Free, cells: readonly number[], from: number, key: number, big: number, a: Joint | null, b: Joint | null, s0: number, L: number): Point[] {
  const n = cells.length, at = (i: number): number => {
    const q = Math.min(4, i, n - 1 - i);
    let sum = 0;
    for (let e = -q; e <= q; e++) sum += cells[i + e]!;
    return free.l0 + (sum / (2 * q + 1) + 0.5) * CELL;
  };
  const path: Point[] = [], steps = Math.max(2, Math.round((n - 1) / 5));
  for (let k = 0; k <= steps; k++) {
    const i = Math.round((k / steps) * (n - 1)), s = free.s0 + (from + i + 0.5) * CELL;
    let l = at(i);
    if (!free.at(s, l, THIN / 2 + FOOT)) l = free.l0 + (cells[i]! + 0.5) * CELL;
    let w = THICK;
    for (let q = Math.max(0, i - 3); q <= Math.min(n - 1, i + 3); q++) w = Math.min(w, width(free, free.s0 + (from + q + 0.5) * CELL, at(q)));
    w *= 1 - 0.22 * Math.max(0, valueNoise2(key ^ 5, s / 26, l / 40));
    path.push({ s, l, w: Math.max(THIN, w), h: 0 });
  }
  // (a short one is an outcrop, never a tower: no higher than a quarter of its length)
  const most = a || b ? Infinity : 0.27 * n * CELL;
  for (const p of path) p.h = Math.min(most, high(key, p.s, p.l, p.w, big));
  // (over a seam it goes on as the next section has it)
  const join = (j: Joint, s: number, end: 0 | 1): void => {
    for (const p of path) if (Math.abs(p.s - s) < STUB) { p.l = j.l; p.w = j.w; p.h = Math.max(p.h, j.h * 0.8); }
    const p = path[end ? path.length - 1 : 0]!;
    p.s = s; p.l = j.l; p.w = j.w; p.h = j.h; p.on = true;
  };
  if (a) join(a, s0, 0);
  if (b) join(b, s0 + L, 1);
  return path;
}

/** Where two walls face each other over a narrow way they stand higher. */
export function closing(walls: readonly Point[][]): void {
  const old = walls.map((p) => p.map((q) => ({ ...q })));
  walls.forEach((path, i) => path.forEach((p) => {
    if (p.on) return;
    let gap = Infinity;
    old.forEach((o, j) => { if (j !== i) for (const q of o) if (Math.abs(q.s - p.s) < 12) gap = Math.min(gap, Math.abs(q.l - p.l) - (q.w + p.w) / 2); });
    p.h *= 1 + 0.3 * smooth((38 - gap) / 22);
  }));
}

/** A number of the section's own for its walls. */
export const rimKey = (seed: number, b: number): number => hash2(seed ^ 0x51d3, b);
