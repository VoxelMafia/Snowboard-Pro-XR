import { hash2, valueNoise2 } from '../core/Rng';

/**
 * Walls of glacier ice (seracs) as plain numbers: which blocks a wall is broken into, and how a body
 * is held out of them. Nothing of the picture is in here, so the mountain thread can build them too.
 *
 * A wall is a middle line with a height and a thickness, broken into masses in one to three rows:
 * broad buttresses beside thin splinters. A mass is made of one to four blocks that stand together
 * without a gap: one face, one lean, one top with a few teeth broken out of it. Each block takes the
 * ground nearer to its site than to any other (a Voronoi cell); where two masses meet, it is pulled
 * in a little: those are the cracks. Masses lean along the wall, so the cracks slant and close up.
 */

/** A convex column of ice. Lengths in metres, directions along the slope's own (s, l). */
export interface IceBlock {
  /** Middle of the plan. */
  s: number;
  l: number;
  /** (ds, dl) pairs from the middle: convex, in order (turning from +s toward +l). */
  plan: Float32Array;
  /** Height over the snow at the middle. */
  h: number;
  /** Rise of the top per metre. */
  tiltS: number;
  tiltL: number;
  /** How far the top is shifted against the foot. */
  leanS: number;
  leanL: number;
  /** Snow on the top, 0..1. */
  snow: number;
  /** Bounding radius in plan. */
  r: number;
  /** What it broke off with: blocks of one mass share faces, lean, snow and pattern. */
  mass: number;
  /** Height over the snow at which the mass's face is broken by a shelf (0: none), and how far what is over it stands back, m (below zero: it hangs over). */
  shelf: number;
  back: number;
  /** Stone: a bit for every side of its plan that the next piece of the wall stands against, about as high: rock goes on there, no face. */
  shut: number;
}

export interface IceWallPlan {
  id: number;
  /** Middle line: height and thickness at each point, 8 to 20 m apart; `g`: height of the snow there, for a crest that runs on in one line down the slope. */
  path: readonly { s: number; l: number; h: number; w: number; g?: number }[];
  /** Black rock (CanyonFace), not ice: broad upright columns with level tops, wide joints between them, stepping down to the snow at the ends and the feet. */
  stone?: boolean;
  /** Whether it goes on past its first and its last point, in the next section: cut straight there, and as thick as the plan says. */
  on?: readonly [boolean, boolean];
}

/** A piece of a wall that is drawn as one, with its bounds. */
export interface IceWall {
  id: number;
  s0: number;
  s1: number;
  l0: number;
  l1: number;
  blocks: readonly IceBlock[];
  /**
   * The wall's outline with its cracks closed and its corners eased, RIM numbers a point: s, l, the
   * way out (s, l), and 1 where the stretch to the next point is this piece's own (it goes on a few
   * metres over the cut to the next piece). NaN between runs. What a rider slides along.
   */
  rim: Float32Array;
  /** Of black rock. */
  stone?: boolean;
}

/** Numbers a point of IceWall.rim. */
export const RIM = 5;
/** Pieces of a wall are about this long, m, and at most MAX_PIECE. */
const PIECE = 50;
/** Ids of a wall's pieces: plan.id * PIECES + piece. */
const PIECES = 64;
/** Most corners a plan has. */
export const MAX_CORNERS = 9;
/** Steps of the rim along the wall, m, and how far a piece's rim goes on past its cuts. */
const RIM_STEP = 1.5, RIM_OVER = 9;
/** A crack is about this wide, m: half of it is what the rim adds to each block. */
const CRACK = 0.3;
/** Blocks stand back behind the eased outline by up to this much, m. */
const STANDS_BACK = 2.6;

/** A wall that ends at both its ends. */
const NOWHERE = [false, false] as const;

const rnd = (seed: number, i: number): number => hash2(seed, i) / 4294967296;
const clamp01 = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t);
const ease = (t: number): number => { t = clamp01(t); return t * t * (3 - 2 * t); };

/** The middle line, one sample a metre. */
interface Line { len: number; n: number; s: Float64Array; l: Float64Array; h: Float64Array; w: Float64Array; /** Height of the snow, m. */ g: Float64Array; ts: Float64Array; tl: Float64Array }
/** One place on it. */
interface Spot { s: number; l: number; h: number; w: number; ts: number; tl: number }

function trace(path: IceWallPlan['path'], low: number, long: number, on: readonly [boolean, boolean]): Line {
  // (through the points in a smooth curve: a corner in the line would show as a fan of thin blocks)
  const fs: number[] = [], fl: number[] = [], fh: number[] = [], fw: number[] = [], fg: number[] = [], at: number[] = [];
  let run = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const p1 = path[i]!, p2 = path[i + 1]!, p0 = path[i - 1] ?? { s: 2 * p1.s - p2.s, l: 2 * p1.l - p2.l }, p3 = path[i + 2] ?? { s: 2 * p2.s - p1.s, l: 2 * p2.l - p1.l };
    const m = Math.max(2, Math.ceil(Math.hypot(p2.s - p1.s, p2.l - p1.l) * 2));
    for (let k = i === 0 ? 0 : 1; k <= m; k++) {
      const t = k / m, t2 = t * t, t3 = t2 * t;
      const a = -0.5 * t3 + t2 - 0.5 * t, b = 1.5 * t3 - 2.5 * t2 + 1, c = -1.5 * t3 + 2 * t2 + 0.5 * t, d = 0.5 * t3 - 0.5 * t2;
      const s = p0.s * a + p1.s * b + p2.s * c + p3.s * d, l = p0.l * a + p1.l * b + p2.l * c + p3.l * d;
      if (fs.length) run += Math.hypot(s - fs[fs.length - 1]!, l - fl[fl.length - 1]!);
      fs.push(s); fl.push(l); fh.push(p1.h + (p2.h - p1.h) * t); fw.push(p1.w + (p2.w - p1.w) * t); fg.push((p1.g ?? 0) + ((p2.g ?? 0) - (p1.g ?? 0)) * t); at.push(run);
    }
  }
  const n = Math.max(2, Math.round(run) + 1), step = run / (n - 1);
  const o: Line = { len: run, n, s: new Float64Array(n), l: new Float64Array(n), h: new Float64Array(n), w: new Float64Array(n), g: new Float64Array(n), ts: new Float64Array(n), tl: new Float64Array(n) };
  for (let i = 0, j = 0; i < n; i++) {
    const u = i * step;
    while (j < at.length - 2 && at[j + 1]! < u) j++;
    const t = clamp01((u - at[j]!) / Math.max(1e-9, at[j + 1]! - at[j]!));
    o.s[i] = fs[j]! + (fs[j + 1]! - fs[j]!) * t; o.l[i] = fl[j]! + (fl[j + 1]! - fl[j]!) * t;
    o.h[i] = fh[j]! + (fh[j + 1]! - fh[j]!) * t; o.w[i] = fw[j]! + (fw[j + 1]! - fw[j]!) * t; o.g[i] = fg[j]! + (fg[j + 1]! - fg[j]!) * t;
  }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2), ds = o.s[b]! - o.s[a]!, dl = o.l[b]! - o.l[a]!, d = Math.hypot(ds, dl) || 1;
    o.ts[i] = ds / d; o.tl[i] = dl / d;
  }
  // Both ends run out into low broken blocks, whatever the plan says.
  const run0 = Math.min(long, o.len * (on[0] || on[1] ? 0.9 : long > 18 ? 0.5 : 0.3));
  for (let i = 0; i < n; i++) {
    const e = ease(Math.min(on[0] ? run0 : i * step, on[1] ? run0 : run - i * step) / run0);
    o.h[i]! *= low + (1 - low) * e;
    o.w[i]! *= 0.36 + 0.64 * e;
  }
  return o;
}

function spot(line: Line, u: number): Spot {
  const f = clamp01(u / line.len) * (line.n - 1), i = Math.min(line.n - 2, Math.floor(f)), t = f - i;
  const mix = (a: Float64Array): number => a[i]! + (a[i + 1]! - a[i]!) * t;
  const ts = mix(line.ts), tl = mix(line.tl), d = Math.hypot(ts, tl) || 1;
  return { s: mix(line.s), l: mix(line.l), h: mix(line.h), w: mix(line.w), ts: ts / d, tl: tl / d };
}

/** How the crest of a stone wall falls along it at u, m a metre: over 16 m, so that its columns' tops make one line. */
function crest(line: Line, u: number): number {
  const at = (v: number): number => { const i = Math.round(clamp01(v / line.len) * (line.n - 1)); return line.g[i]! + line.h[i]!; }, a = Math.max(0, u - 8), b = Math.min(line.len, u + 8);
  return Math.max(-1.2, Math.min(0.6, (at(b) - at(a)) / Math.max(1, b - a)));
}

/** Keeps the part of the convex polygon where x * ns + y * nl <= d. */
function clip(poly: number[], ns: number, nl: number, d: number): number[] {
  const out: number[] = [], n = poly.length;
  for (let i = 0; i < n; i += 2) {
    const x = poly[i]!, y = poly[i + 1]!, x2 = poly[(i + 2) % n]!, y2 = poly[(i + 3) % n]!;
    const a = x * ns + y * nl - d, b = x2 * ns + y2 * nl - d;
    if (a <= 0) out.push(x, y);
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) { const t = a / (a - b); out.push(x + (x2 - x) * t, y + (y2 - y) * t); }
  }
  return out;
}

/** Drops corners until no side is shorter than `least` and there are not too many (what is left stays convex). */
function plain(poly: number[], least: number): number[] {
  const p = poly.slice();
  for (;;) {
    const n = p.length / 2;
    if (n <= 4) return p;
    let at = -1, short = Infinity;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, d = Math.hypot(p[j * 2]! - p[i * 2]!, p[j * 2 + 1]! - p[i * 2 + 1]!);
      if (d < short) { short = d; at = i; }
    }
    if (short >= least && n <= MAX_CORNERS) return p;
    p.splice(at * 2, 2);
  }
}

/** Blocks that broke off as one, somewhere along a row. */
interface Mass {
  key: number; u: number; row: number; rows: number;
  /** Two faces: how far out or in, and turned. */
  jut: [number, number]; turn: [number, number];
  /** Height, rise of the top (level along the wall, out across it), lean of the whole per metre up, along and out. */
  h: number; riseU: number; riseV: number; along: number; out: number;
  snow: number; shelf: number; back: number;
}
interface Site { s: number; l: number; u: number; v: number; at: number; of: number; key: number; m: Mass }

/** Blocks of a plan's cell, or null where it is no more than a sliver. */
function blockOf(poly: number[], least: number): IceBlock | null {
  if (poly.length < 6) return null;
  const p = plain(poly, least), n = p.length / 2;
  let area = 0, cs = 0, cl = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, c = p[i * 2]! * p[j * 2 + 1]! - p[j * 2]! * p[i * 2 + 1]!;
    area += c; cs += (p[i * 2]! + p[j * 2]!) * c; cl += (p[i * 2 + 1]! + p[j * 2 + 1]!) * c;
  }
  if (area < 1.2) return null; // (twice the area)
  cs /= 3 * area; cl /= 3 * area;
  const plan = new Float32Array(n * 2);
  let r = 0;
  for (let i = 0; i < n; i++) {
    plan[i * 2] = p[i * 2]! - cs; plan[i * 2 + 1] = p[i * 2 + 1]! - cl;
    r = Math.max(r, Math.hypot(plan[i * 2]!, plan[i * 2 + 1]!));
  }
  return { s: cs, l: cl, plan, h: 1, tiltS: 0, tiltL: 0, leanS: 0, leanL: 0, snow: 0, r, mass: 0, shelf: 0, back: 0, shut: 0 };
}

/** Breaks a wall into its blocks; one IceWall for every 50 m or so of it. */
export function buildIceWall(seed: number, plan: IceWallPlan): IceWall[] {
  const stone = plan.stone === true, key = hash2(seed ^ 0x1cea11, plan.id), goes = plan.on ?? NOWHERE, line = trace(plan.path, stone ? 0.1 : 0.13, stone ? 34 : 18, goes), rowsAt = (w: number): number => Math.max(1, Math.min(3, Math.round(w / (stone ? 6.6 : 5.6))));
  /** 0 at an end that goes on over a seam, 1 from 10 m before it: there both sections' walls are the same. */
  const free = (u: number): number => Math.min(goes[0] ? clamp01(u / 10) : 1, goes[1] ? clamp01((line.len - u) / 10) : 1);
  // --- Masses along each row, and the sites of their blocks.
  const sites: Site[] = [];
  for (let row = 0; row < 3; row++) {
    let u = -rnd(key, 900 + row) * 5;
    for (let i = 0; u < line.len + 1 && i < 4000; i++) {
      const k = hash2(key, row * 5003 + i), lone = rnd(k, 1) < 0.27, wide = lone ? (stone ? 3.4 : 1.8) + 3 * rnd(k, 2) : 7 + 12 * rnd(k, 2) ** 1.3;
      const um = u + wide / 2, c = spot(line, um), rows = rowsAt(c.w), n = lone ? 1 : Math.max(1, Math.min(4, Math.round(wide / (stone ? 8 : 6.4) + 0.9 * rnd(k, 3) - 0.35)));
      const end = clamp01(Math.min(um, line.len - um) / 16);
      // The crest rises and falls in long waves; on one side of the wall or the other the front masses are broken off at half height.
      const wave = valueNoise2(key ^ 77, um / 17, 0), low = valueNoise2(key ^ 78, um / 9, 0) * (row === 0 ? 1 : -1), front = rows > 1 && (row === 0 || row === rows - 1);
      let h = c.h * (0.9 + 0.32 * wave + 0.1 * (rnd(k, 4) - 0.5) + (rows === 3 && row === 1 ? 0.08 : 0));
      if (front && low > 0.12) h *= 0.36 + 0.34 * rnd(k, 5); else if (lone) h *= 0.46 + 0.52 * rnd(k, 5);
      // (a canyon's wall is as high as its hardest bed, but for a few columns worn off lower and some that stand over it)
      if (stone) {
        h = c.h * (0.95 + 0.1 * valueNoise2(key ^ 77, um / 40, 0) * free(um) - (rnd(k, 4) < 0.16 ? 0.16 * rnd(k, 5) * free(um) : 0));
        // (its foot is a bench worn off low, for long stretches on the one hand or the other, and level with itself)
        if (front && valueNoise2(key ^ 78, um / 24, row) > -0.2) h *= 0.42 + 0.22 * valueNoise2(key ^ 80, um / 30, row) + 0.08 * rnd(k, 23);
      }
      else if (rnd(k, 6) < 0.3 * (1 - end)) h *= 0.55;
      // Cracks slant: the masses lean along the wall, much the same way over a stretch, now and then against it.
      const along = 0.27 * valueNoise2(key ^ 991, um / 24, 4) + (rnd(k, 7) < 0.3 ? 0.5 : 0.18) * (rnd(k, 8) - 0.5);
      const side = rows === 1 ? 0 : row === 0 ? -1 : row === rows - 1 ? 1 : 0, lip = rnd(k, 9) < 0.2;
      const face = (q: number): number => { const j = rnd(k, 10 + q); return lone ? (j - 0.4) * 1.7 : j < 0.24 ? -1 - 8 * (0.24 - j) : (j - 0.6) * 1.5; };
      const m: Mass = {
        key: k, u: um, row, rows, jut: [face(0), face(1)], turn: [(rnd(k, 12) - 0.5) * (lone ? 0.9 : 0.34), (rnd(k, 13) - 0.5) * (lone ? 0.9 : 0.34)],
        h, riseU: (rnd(k, 14) - 0.5) * 0.34, riseV: (rnd(k, 15) - 0.5) * 0.4, along, out: side * (lip ? 0.09 + 0.08 * rnd(k, 16) : -0.02 - 0.1 * rnd(k, 16)),
        snow: rnd(k, 17) < (lone ? 0.3 : 0.68) ? 0.45 + 0.55 * rnd(k, 18) : 0.12 * rnd(k, 18),
        shelf: h > 6 && rnd(k, 19) < 0.7 ? h * (0.28 + 0.42 * rnd(k, 20)) : 0, back: rnd(k, 21) < 0.3 ? -0.35 - 0.6 * rnd(k, 22) : 0.4 + 1.1 * rnd(k, 22),
      };
      if (stone) { m.along = m.out = m.shelf = m.back = 0; m.riseU = 0; m.riseV *= 0.12; m.jut[0] *= 0.55; m.jut[1] *= 0.55; m.snow = 0.6 + 0.4 * rnd(k, 18); }
      for (let j = 0; j < n; j++) {
        const q = hash2(k, 40 + j), uc = u + wide * ((j + 0.5 + (rnd(q, 1) - 0.5) * 0.6 * (n > 1 ? 1 : 0)) / n);
        if (uc < 0.4 || uc > line.len - 0.4) continue;
        const at = spot(line, uc), v = ((row + 0.5) / rows - 0.5 + ((rnd(q, 2) - 0.5) * 0.45) / rows) * at.w;
        if (row < rowsAt(at.w)) sites.push({ s: at.s - at.tl * v, l: at.l + at.ts * v, u: uc, v, at: j, of: n, key: q, m });
      }
      u += wide;
    }
  }
  // --- Their cells.
  const blocks: { b: IceBlock; u: number }[] = [];
  for (const a of sites) {
    const m = a.m, here = spot(line, a.u), ts = here.ts, tl = here.tl, G = 13;
    // (its own patch first, in order from +s toward +l)
    let p = [a.s + G * (-ts + tl), a.l + G * (-tl - ts), a.s + G * (ts + tl), a.l + G * (tl - ts), a.s + G * (ts - tl), a.l + G * (tl + ts), a.s + G * (-ts - tl), a.l + G * (-tl + ts)];
    // The two faces of the wall: one plane for the whole mass; one block in four has lost a slab of it.
    const at = Math.min(a.u, line.len - a.u) < 20 || Math.abs(ts * spot(line, m.u).tl - tl * spot(line, m.u).ts) > 0.25 ? here : spot(line, m.u);
    for (const q of [0, 1] as const) {
      const side = q ? 1 : -1, c = rnd(a.key, 21 + q), lost = a.of > 1 && c < 0.2, jut = m.jut[q] - (lost ? 0.35 + 3.4 * c : 0), turn = (m.turn[q] + (lost ? (rnd(a.key, 31 + q) - 0.5) * 0.5 : 0)) * free(a.u);
      const co = Math.cos(turn), si = Math.sin(turn), ns = side * (-at.tl * co - at.ts * si), nl = side * (at.ts * co - at.tl * si), half = Math.max(0.9, at.w / 2 + jut * Math.min(1, at.w / 7) * free(a.u));
      p = clip(p, ns, nl, (at.s - side * at.tl * half) * ns + (at.l + side * at.ts * half) * nl);
    }
    // The ends, never cut square.
    for (const end of [0, 1] as const) {
      if (Math.abs(a.u - end * line.len) > 14) continue;
      const e = spot(line, end * line.len), dir = end ? 1 : -1, turn = goes[end] ? 0 : (rnd(m.key, 41 + end) - 0.5) * 0.9, co = Math.cos(turn), si = Math.sin(turn);
      const ns = goes[end] ? dir : dir * (e.ts * co - e.tl * si), nl = goes[end] ? 0 : dir * (e.tl * co + e.ts * si);
      p = clip(p, ns, nl, e.s * ns + e.l * nl + (goes[end] ? -0.02 : 0.2));
    }
    for (const b of sites) {
      const ds = b.s - a.s, dl = b.l - a.l, d = Math.hypot(ds, dl);
      if (b === a || d > 2 * G) continue;
      // (none within a mass; between two mostly narrow ones, a few wide enough to look into)
      const c = rnd(hash2(Math.min(m.key, b.m.key), Math.max(m.key, b.m.key)), 5), gap = b.m === m ? 0 : stone ? 0.04 + 2.4 * Math.max(0, c - 0.82) : c > 0.84 ? 0.6 + 6 * (c - 0.84) : c > 0.6 ? 0.1 + 1.5 * (c - 0.6) : 0.05;
      p = clip(p, ds / d, dl / d, (a.s * ds + a.l * dl) / d + d / 2 - gap / 2);
    }
    const b = blockOf(p, 0.45);
    if (!b) continue;
    // --- Raised to the mass's one top (falling with the slope a little), its end blocks often broken off lower, here and there a tooth.
    const du = a.u - m.u, edge = a.of > 1 && (a.at === 0 || a.at === a.of - 1), c = rnd(a.key, 6);
    let h = m.h + m.riseU * du + m.riseV * (a.v - ((m.row + 0.5) / m.rows - 0.5) * here.w);
    if (stone) h += here.h * (m.h / Math.max(1, spot(line, m.u).h)) - m.h + (c - 0.5) * 0.04 * m.h; else if (edge && c < 0.34) h *= 0.45 + 1.1 * c; else if (a.of > 1 && c > 0.72) h += c > 0.88 ? 0.5 + 0.09 * m.h * rnd(a.key, 7) : -0.6 - 0.14 * m.h * rnd(a.key, 7);
    // (the ends of the wall run out low whatever the mass does)
    b.h = Math.max(0.9, Math.min(h, here.h * 1.35));
    b.tiltS = m.riseU * ts - m.riseV * tl - 0.16 + (rnd(a.key, 9) - 0.5) * 0.16; b.tiltL = m.riseU * tl + m.riseV * ts + (rnd(a.key, 10) - 0.5) * 0.16;
    if (stone) { const fall = crest(line, a.u); b.tiltS = fall * ts + (rnd(a.key, 9) - 0.5) * 0.1; b.tiltL = fall * tl + (rnd(a.key, 10) - 0.5) * 0.1; }
    const on = Math.max(-4.5, Math.min(4.5, m.along * m.h)) * Math.min(1, b.h / m.h), out = Math.max(-2, Math.min(1.7, m.out * m.h)) * Math.min(1, b.h / m.h);
    b.leanS = on * ts - out * tl; b.leanL = on * tl + out * ts;
    b.snow = m.snow; b.mass = m.key; b.shelf = m.shelf < b.h - 2.2 ? m.shelf : 0; b.back = m.back;
    blocks.push({ b, u: a.u });
  }
  // --- How far the blocks reach out from the middle line, every step of the way.
  const m = Math.max(4, Math.ceil(line.len / RIM_STEP)), sides = [new Float64Array(m + 1), new Float64Array(m + 1)] as const;
  const reach = (s: number, l: number, ds: number, dl: number): number => {
    let far = NaN;
    for (const { b } of blocks) {
      if (Math.hypot(b.s - s, b.l - l) > b.r + 13) continue;
      const e = leave(b, s, l, ds, dl);
      if (e === e && !(far > e)) far = e;
    }
    return far;
  };
  const measure = (): void => {
    for (let q = 0; q < 2; q++) {
      const a = sides[q]!, sg = q ? 1 : -1;
      for (let i = 0; i <= m; i++) { const c = spot(line, (i / m) * line.len); a[i] = reach(c.s, c.l, -sg * c.tl, sg * c.ts); }
      // (a ray that slips through a crack takes its neighbours' word)
      for (let i = 0; i <= m; i++) if (a[i] !== a[i]) { let k = 1; while (k <= m && !(a[i - k]! >= 0) && !(a[i + k]! >= 0)) k++; a[i] = Math.max(a[i - k]! >= 0 ? a[i - k]! : 0.5, a[i + k]! >= 0 ? a[i + k]! : 0.5); }
    }
  };
  measure();
  // --- Stumps of columns at a stone wall's foot, grown together with it: the rock steps down into the snow.
  if (stone) for (let q = 0; q < 2; q++) for (let u = 3 + 5 * rnd(key, 70 + q), i = 0; u < line.len - 2; i++) {
    const k = hash2(key ^ 0xfa11, i * 2 + q), sg = q ? 1 : -1, r = 1.5 + 1.5 * rnd(k, 1), at = spot(line, u), face = sides[q]!, i0 = Math.round((u / line.len) * m), v = sg * (Math.min(face[i0]!, face[Math.max(0, i0 - 2)]! + 1, face[Math.min(m, i0 + 2)]! + 1) + r * (0.25 * rnd(k, 3) - 0.2)), p: number[] = [];
    if (valueNoise2(key ^ 79, u / 16, q * 9) > 0.02 && free(u) === 1 && at.h > 3) {
      for (let j = 0; j < 6; j++) { const w = ((j + 0.4 * rnd(k, 20 + j)) / 6) * Math.PI * 2; p.push(at.s - at.tl * v + Math.cos(w) * r, at.l + at.ts * v + Math.sin(w) * r); }
      const b = blockOf(p, 0.25);
      if (b) { b.h = Math.min(at.h * 0.5, r * (0.6 + 1.7 * rnd(k, 4) ** 2)); b.mass = k; const fall = crest(line, u) * 0.6; b.tiltS = fall * at.ts + (rnd(k, 5) - 0.5) * 0.2; b.tiltL = fall * at.tl + (rnd(k, 6) - 0.5) * 0.2; b.snow = 0.6 + 0.4 * rnd(k, 9); blocks.push({ b, u }); }
    }
    u += r * (1.5 + 2.6 * rnd(k, 2));
  }
  // --- Fallen pieces lying at the foot of ice, on both sides: lumps, and now and then a slab toppled against the wall.
  for (let q = stone ? 2 : 0; q < 2; q++) {
    for (let u = 4 + 8 * rnd(key, 70 + q), i = 0; u < line.len - 3; i++) {
      const k = hash2(key ^ 0xfa11, i * 2 + q), sg = q ? 1 : -1, slab = rnd(k, 10) < 0.3, r = slab ? 1.8 + 1.1 * rnd(k, 1) : 0.8 + 1.4 * rnd(k, 1) ** 1.8;
      u += (slab ? 6 : 4) + 13 * rnd(k, 2);
      const at = spot(line, Math.min(line.len, u)), v = sg * (sides[q]![Math.round((Math.min(line.len, u) / line.len) * m)]! + r * (slab ? 0.02 : 0.45)), n = 5 + Math.floor(rnd(k, 3) * 2), p: number[] = [];
      const s = at.s - at.tl * v, l = at.l + at.ts * v, thin = slab ? 0.55 : 1, turn = (rnd(k, 11) - 0.5) * 1.1, co = at.ts * Math.cos(turn) - at.tl * Math.sin(turn), si = at.tl * Math.cos(turn) + at.ts * Math.sin(turn);
      for (let j = 0; j < n; j++) { const w = ((j + 0.55 * rnd(k, 20 + j)) / n) * Math.PI * 2, x = Math.cos(w) * r, y = Math.sin(w) * r * thin; p.push(s + x * co - y * si, l + x * si + y * co); }
      const b = blockOf(p, 0.25);
      if (!b || at.h < 3) continue;
      const rise = slab ? 0.3 + 0.35 * rnd(k, 5) : 0;
      b.h = r * (slab ? 0.9 + 0.5 * rnd(k, 4) : 0.95 + 0.7 * rnd(k, 4)); b.mass = k;
      // (a slab leans on the wall: its top rises toward it)
      b.tiltS = (rnd(k, 5) - 0.5) * 0.9 * (slab ? 0.4 : 1) + rise * sg * at.tl; b.tiltL = (rnd(k, 6) - 0.5) * 0.9 * (slab ? 0.4 : 1) - rise * sg * at.ts;
      b.leanS = (rnd(k, 7) - 0.5) * r * 0.5; b.leanL = (rnd(k, 8) - 0.5) * r * 0.5; b.snow = rnd(k, 9) * 0.7;
      blocks.push({ b, u: Math.min(line.len, u) });
    }
  }
  measure();
  const loop = outline(line, sides, m, reach, goes);
  // --- Cut into pieces, each a drawn thing of its own.
  const count = Math.max(1, Math.round(line.len / PIECE)), out: IceWall[] = [];
  for (let i = 0; i < count; i++) {
    const ua = i === 0 ? -Infinity : (i / count) * line.len, ub = i === count - 1 ? Infinity : ((i + 1) / count) * line.len;
    const own = blocks.filter((x) => x.u >= ua && x.u < ub).map((x) => x.b);
    if (!own.length) continue;
    if (stone) for (const b of own) b.shut = goesOn(b, blocks, own, line, goes);
    const w: IceWall = { id: plan.id * PIECES + i, s0: Infinity, s1: -Infinity, l0: Infinity, l1: -Infinity, blocks: own, rim: stretch(loop, ua, ub), ...(stone ? { stone } : {}) };
    for (const b of own) for (let c = 0; c < b.plan.length; c += 2) {
      const s = b.s + b.plan[c]!, l = b.l + b.plan[c + 1]!;
      w.s0 = Math.min(w.s0, s, s + b.leanS); w.s1 = Math.max(w.s1, s, s + b.leanS);
      w.l0 = Math.min(w.l0, l, l + b.leanL); w.l1 = Math.max(w.l1, l, l + b.leanL);
    }
    out.push(w);
  }
  return out;
}

/** The sides of b that a block of another piece stands against, or at a seam the wall in the next section, a bit each. */
function goesOn(b: IceBlock, all: readonly { b: IceBlock }[], own: readonly IceBlock[], line: Line, goes: readonly [boolean, boolean]): number {
  const p = b.plan, n = p.length;
  let bits = 0;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n, ex = p[j]! - p[i]!, ey = p[j + 1]! - p[i + 1]!, e = Math.hypot(ex, ey) || 1, ns = ey / e, nl = -ex / e, s = b.s + (p[i]! + p[j]!) / 2, l = b.l + (p[i + 1]! + p[j + 1]!) / 2;
    const seam = (goes[0] && ns < -0.98 && s - line.s[0]! < 0.1) || (goes[1] && ns > 0.98 && line.s[line.n - 1]! - s < 0.1);
    if (seam || all.some(({ b: o }) => Math.hypot(o.s - s, o.l - l) < o.r + 1 && o.h > b.h - 2 && outside(o, s + ns * 0.9 - o.s, l + nl * 0.9 - o.l) < 0 && !own.includes(o))) bits |= 1 << (i / 2);
  }
  return bits;
}

/** Where the ray from (s, l) leaves the block, its cracks closed; NaN if it misses. */
function leave(b: IceBlock, s: number, l: number, ds: number, dl: number): number {
  const p = b.plan, n = p.length;
  let t0 = 0, t1 = Infinity;
  for (let i = 0; i < n; i += 2) {
    const x = p[i]!, y = p[i + 1]!, ex = p[(i + 2) % n]! - x, ey = p[(i + 3) % n]! - y, e = Math.hypot(ex, ey) || 1;
    const ns = ey / e, nl = -ex / e, off = (b.s + x - s) * ns + (b.l + y - l) * nl + CRACK / 2, v = ds * ns + dl * nl;
    if (Math.abs(v) < 1e-9) { if (off < 0) return NaN; continue; }
    if (v > 0) t1 = Math.min(t1, off / v); else t0 = Math.max(t0, off / v);
  }
  return t1 > t0 && t1 > 0 ? t1 : NaN;
}

/** The whole wall's outline as one loop of (s, l, out s, out l, u). */
function outline(line: Line, sides: readonly [Float64Array, Float64Array], m: number, reach: (s: number, l: number, ds: number, dl: number) => number, on: readonly [boolean, boolean]): Float64Array {
  const eased = sides.map((a) => {
    // (over the blocks that stand out, not the ones that stand back; then the corners taken off)
    let v = Float64Array.from(a, (x, i) => Math.max(x, a[Math.max(0, i - 1)]! - 1.1, a[Math.min(m, i + 1)]! - 1.1));
    const blur = (): void => { v = Float64Array.from(v, (x, i) => 0.5 * x + 0.25 * (v[Math.max(0, i - 1)]! + v[Math.min(m, i + 1)]!)); };
    blur(); blur(); blur();
    // (into a deep bay it goes along: nobody is to be stopped by air)
    for (let k = 0; k < 3; k++) { v = Float64Array.from(v, (x, i) => Math.min(x, a[i]! + 0.95)); blur(); }
    // (over a seam the outline goes on where the next section's does)
    for (const end of [0, 1] as const) if (on[end]) for (let i = 0; i <= m; i++) { const u = (i / m) * line.len, t = ease((end ? line.len - u : u) / 9); v[i] = v[i]! * t + (spot(line, u).w / 2 + CRACK / 2) * (1 - t); }
    return v;
  });
  const pts: number[] = [];
  const cap = (end: 0 | 1): void => {
    // (open to the next section, a hand's breadth past the seam: NaN, which `stretch` breaks the run at)
    if (on[end]) {
      const past = (sg: number): void => { const c = spot(line, end * line.len), v = eased[sg > 0 ? 1 : 0]![end * m]! * sg; pts.push(c.s + (end ? 0.3 : -0.3), c.l + v, 0, 0, end * line.len); };
      past(end ? 1 : -1); pts.push(NaN, NaN, 0, 0, NaN); past(end ? -1 : 1);
      return;
    }
    const c = spot(line, end * line.len), d = end ? 1 : -1, r = reach(c.s, c.l, d * c.ts, d * c.tl);
    const e = Math.max(0.3, r === r ? r : 0.3);
    pts.push(c.s + d * c.ts * e, c.l + d * c.tl * e, 0, 0, end * line.len);
  };
  const along = (i: number, sg: number): void => {
    const c = spot(line, (i / m) * line.len), v = eased[sg > 0 ? 1 : 0]![i]! * sg;
    pts.push(c.s - c.tl * v, c.l + c.ts * v, 0, 0, (i / m) * line.len);
  };
  for (let i = 0; i <= m; i++) along(i, 1);
  cap(1);
  for (let i = m; i >= 0; i--) along(i, -1);
  cap(0);
  const o = Float64Array.from(pts), n = o.length / 5;
  for (let i = 0; i < n; i++) {
    let a = ((i + n - 1) % n) * 5, b = ((i + 1) % n) * 5;
    if (o[a] !== o[a]) a = i * 5; else if (o[b] !== o[b]) b = i * 5;
    const ds = o[b]! - o[a]!, dl = o[b + 1]! - o[a + 1]!, d = Math.hypot(ds, dl) || 1;
    o[i * 5 + 2] = -dl / d; o[i * 5 + 3] = ds / d;
  }
  return o;
}

/** The runs of the loop that belong to the stretch ua..ub and a little past it. */
function stretch(loop: Float64Array, ua: number, ub: number): Float32Array {
  const n = loop.length / 5, out: number[] = [];
  const near = (i: number): boolean => { const u = loop[(i % n) * 5 + 4]!; return u >= ua - RIM_OVER && u <= ub + RIM_OVER; };
  const put = (i: number): void => {
    const k = (i % n) * 5, a = loop[k + 4]!, b = loop[((i + 1) % n) * 5 + 4]!, mid = (a + b) / 2;
    out.push(loop[k]!, loop[k + 1]!, loop[k + 2]!, loop[k + 3]!, mid >= ua && mid < ub ? 1 : 0);
  };
  let from = 0;
  while (from < n && near(from)) from++;
  if (from === n) { for (let i = 0; i <= n; i++) put(i); return Float32Array.from(out); } // (the whole loop, closed)
  let on = false;
  for (let i = from; i <= from + n; i++) {
    if (near(i)) { put(i); on = true; } else if (on) { out.push(NaN, NaN, NaN, NaN, 0); on = false; }
  }
  return Float32Array.from(out);
}

/**
 * Top of the ice where a body is at (s, l), absolute height; -Infinity where there is none near. The
 * highest block within reach counts: past a low piece lying before a high wall the wall still holds.
 */
function topAt(w: IceWall, s: number, l: number, radius: number, groundAt: (s: number, l: number) => number): number {
  let top = -Infinity;
  for (let i = 0; i < w.blocks.length; i++) {
    const b = w.blocks[i]!, ds = s - b.s, dl = l - b.l, far = b.r + radius + STANDS_BACK;
    if (ds * ds + dl * dl < far * far && outside(b, ds, dl) < radius + STANDS_BACK) top = Math.max(top, height(b, ds, dl, groundAt));
  }
  return top;
}

function height(b: IceBlock, ds: number, dl: number, groundAt: (s: number, l: number) => number): number {
  const d = Math.hypot(ds, dl), k = d > b.r ? b.r / d : 1;
  return groundAt(b.s, b.l) + b.h + (b.tiltS * ds + b.tiltL * dl) * k;
}

/** How far (ds, dl) from the block's middle is outside its plan (negative inside; past a corner a little less than the true distance). */
function outside(b: IceBlock, ds: number, dl: number): number {
  const p = b.plan, n = p.length;
  let most = -Infinity;
  for (let i = 0; i < n; i += 2) {
    const j = i + 2 === n ? 0 : i + 2, x = p[i]!, y = p[i + 1]!, ex = p[j]! - x, ey = p[j + 1]! - y, e = Math.sqrt(ex * ex + ey * ey);
    const d = ((ds - x) * ey - (dl - y) * ex) / e;
    if (d > most) most = d;
  }
  return most;
}

/**
 * How deep a body of that radius at (s, l), height y, is in the ice (0: free of it), and in `out` the
 * way out, a horizontal unit vector in (s, l) directions. The body meets the walls' eased outlines,
 * so whoever grazes one slides along it and is not caught at each crack.
 */
export function pushFromIce(walls: readonly IceWall[], s: number, l: number, y: number, radius: number, groundAt: (s: number, l: number) => number, out: Float64Array): number {
  let deepest = 0;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i]!, far = radius + 2;
    if (s < w.s0 - far || s > w.s1 + far || l < w.l0 - far || l > w.l1 + far) continue;
    const r = w.rim;
    let best = Infinity, at = -1, on = 0;
    for (let k = 0; k + RIM < r.length; k += RIM) {
      const a = r[k]!, b = r[k + 1]!, ds = r[k + RIM]! - a, dl = r[k + RIM + 1]! - b;
      if (ds !== ds) continue; // (between two runs)
      const t = Math.max(0, Math.min(1, ((s - a) * ds + (l - b) * dl) / Math.max(1e-9, ds * ds + dl * dl)));
      const x = s - a - ds * t, z = l - b - dl * t, d = x * x + z * z;
      if (d < best) { best = d; at = k; on = t; }
    }
    if (at < 0) continue;
    // (nearest to where the run is cut off: the next piece of the wall answers for that)
    if ((on === 0 && open(r, at, -RIM)) || (on === 1 && open(r, at + RIM, RIM))) continue;
    let ns = r[at + 2]! + (r[at + RIM + 2]! - r[at + 2]!) * on, nl = r[at + 3]! + (r[at + RIM + 3]! - r[at + 3]!) * on;
    const n = Math.sqrt(ns * ns + nl * nl) || 1;
    ns /= n; nl /= n;
    const qs = r[at]! + (r[at + RIM]! - r[at]!) * on, ql = r[at + 1]! + (r[at + RIM + 1]! - r[at + 1]!) * on;
    const side = (s - qs) * ns + (l - ql) * nl >= 0 ? 1 : -1, depth = radius - side * Math.sqrt(best);
    if (depth <= deepest || y >= topAt(w, s, l, radius, groundAt)) continue;
    deepest = depth;
    out[0] = ns; out[1] = nl;
  }
  return deepest;
}

/** Is (s, l), height y, in one of the walls' blocks as they are drawn, leaning and hanging over, or nearer than `margin` to it? (They stand out over the eased outline here and there.) */
export function inBlocks(walls: readonly IceWall[], s: number, l: number, y: number, margin: number, groundAt: (s: number, l: number) => number): boolean {
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i]!, far = margin + 2;
    if (s < w.s0 - far || s > w.s1 + far || l < w.l0 - far || l > w.l1 + far) continue;
    for (let j = 0; j < w.blocks.length; j++) {
      const b = w.blocks[j]!, ds = s - b.s, dl = l - b.l, reach = b.r + far;
      if (ds * ds + dl * dl > reach * reach) continue;
      // (too far from its foot for even its top to lean this far: the snow under it need not be asked)
      if (outside(b, ds, dl) > margin + Math.hypot(b.leanS, b.leanL) + Math.max(0, -b.back)) continue;
      const up = y - groundAt(b.s, b.l), u = Math.max(0, Math.min(1, up / b.h)), over = b.shelf > 0 && up > b.shelf - margin ? Math.max(0, -b.back) : 0;
      if (outside(b, ds - b.leanS * u, dl - b.leanL * u) < margin + over && y < height(b, ds, dl, groundAt) + margin) return true;
    }
  }
  return false;
}

/** Does the run end at point k (the loop of a wall in one piece comes back to its first point)? */
function open(r: Float32Array, k: number, step: number): boolean {
  const j = k + step;
  if (j >= 0 && j < r.length && r[j] === r[j]) return false;
  let z = k;
  while (z - step >= 0 && z - step < r.length && r[z - step] === r[z - step]) z -= step;
  return r[k] !== r[z] || r[k + 1] !== r[z + 1];
}

/** Small pieces standing close together made one drawn thing, of at most `most` blocks and `wide` metres either way. */
export function gather(pieces: readonly IceWall[], most: number, wide: number): IceWall[] {
  const out: IceWall[] = [];
  for (const w of pieces) {
    const i = out.findIndex((o) => o.blocks.length + w.blocks.length <= most && Math.max(o.s1, w.s1) - Math.min(o.s0, w.s0) <= wide && Math.max(o.l1, w.l1) - Math.min(o.l0, w.l0) <= wide), o = out[i];
    if (!o) { out.push(w); continue; }
    const rim = new Float32Array(o.rim.length + RIM + w.rim.length).fill(NaN);
    rim.set(o.rim); rim.set(w.rim, o.rim.length + RIM);
    out[i] = { ...o, s0: Math.min(o.s0, w.s0), s1: Math.max(o.s1, w.s1), l0: Math.min(o.l0, w.l0), l1: Math.max(o.l1, w.l1), blocks: [...o.blocks, ...w.blocks], rim };
  }
  return out;
}
