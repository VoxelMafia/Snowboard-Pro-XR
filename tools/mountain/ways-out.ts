/**
 * Works out the ways out of closed hollows on the three new sides (src/terrain/WaysOut.ts) and writes
 * src/terrain/waysOutData.ts. Run it again only when the bare mountain or the layout of its hits changes, and raise
 * those sides in LAID (src/app/WhichMountain.ts) then. About three minutes and 3 GB per side.
 *   npx rolldown ./tools/mountain/ways-out.ts --platform node -f esm -o .tmp-ways/ways-out.mjs
 *   node --max-old-space-size=3500 .tmp-ways/ways-out.mjs 1 .tmp-ways   (and 2, and 3: can run side by side)
 *   node .tmp-ways/ways-out.mjs join .tmp-ways
 *
 * Barnes, Lehman and Mulla's Priority-Flood (arXiv 1511.04463) fills the bare mountain with water from its edges in: what
 * is under water is a closed hollow, and the way the water came in is its way out. Jumps, rails and tunnels are flooded
 * as if they stood higher, so the way goes round them where it can. Tracks, ridges, the lines down the middle and
 * tunnels are never cut; a hollow that cannot be let out without that stays.
 */
import fs from 'node:fs'; import path from 'node:path';
import { campaignWorld } from '../../src/campaign/CampaignPlacer';
import { trackOn } from '../../src/campaign/Tracks';
import type { Feature } from '../../src/terrain/FeaturePlacer';
import type { Tunnel } from '../../src/terrain/Tunnels';
import { ChunkGenerator } from '../../src/terrain/ChunkGenerator';
import { BED, ROUND, SIDE, WAYS_SEED } from '../../src/terrain/WaysOut';

const DATA = 'src/terrain/waysOutData.ts';
/** The grid, metres, and the piece of a side looked at: down from the summit, and to each side of the middle. */
const CELL = 10, FROM = 500, TO = 14000, WIDE = 3300;
/** Hollows shallower than this are ridden out of. */
const DEEP = 7;
/** How much higher a hit stands in the flood, metres. Whatever is NEVER high is not cut at all. */
const JUMP = 150, RAIL = 15, ROCKS = 8, TUNNEL = 400, NEVER = 1e4;
/** The snow round a tunnel that is left alone, metres to its sides and past its ends. */
const TUNNEL_SIDE = 45, TUNNEL_END = 25;

type Point = [s: number, u: number, height: number];
interface Hollow { at: number; s: number; u: number; depth: number }

function work(face: number): (readonly number[])[] {
  const { spline, features, shape } = campaignWorld(WAYS_SEED, true), mountain = shape!, middle = mountain.faces[face]!.centre;
  const snow = new ChunkGenerator(spline, { seed: WAYS_SEED, seam: mountain });
  features.attach(snow); // (the benches take their size from the run's pitch)
  mountain.letOut = (_s, _l, h) => h; // the mountain without any way out
  const across = Math.floor(2 * WIDE / CELL) + 1, rows = Math.floor((TO - FROM) / CELL) + 1, n = across * rows;
  const row = (s: number): number => (s - FROM) / CELL, col = (u: number): number => (u + WIDE) / CELL;
  const sOf = (v: number): number => FROM + Math.floor(v / across) * CELL, uOf = (v: number): number => (v % across) * CELL - WIDE;
  const box = (s0: number, s1: number, u0: number, u1: number, visit: (v: number) => void): void => {
    for (let i = Math.max(0, Math.floor(row(s0))); i <= Math.min(rows - 1, row(s1)); i++) {
      for (let j = Math.max(0, Math.floor(col(u0))); j <= Math.min(across - 1, col(u1)); j++) visit(i * across + j);
    }
  };

  const ground = new Float32Array(n), dear = new Float32Array(n), tunnel = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    const s = sOf(v), l = middle + uOf(v);
    ground[v] = spline.y(s) + snow.baseOffset(s, l) + features.mountainRelief(s, l);
    if (mountain.inside(s, l) < 150 || trackOn(s, l) || Math.abs(l - middle) < 760) dear[v] = NEVER;
  }
  const L = features.sectionLength;
  for (let k = 1; k <= Math.floor(TO / L) + 1; k++) for (let b = features.bandOf(middle - WIDE); b <= features.bandOf(middle + WIDE); b++) {
    for (const f of features.section(k, b) as readonly (Feature & { inRun?: number; deck?: number; landing?: number })[]) {
      const u = f.lateral - middle;
      if (f.kind === 'glade' || Math.abs(u) < 700) continue;
      const long = Math.max(f.length ?? 0, (f.inRun ?? 0) + (f.deck ?? 0) + (f.landing ?? 0), 4), half = (f.width ?? 0) / 2 + (f.kind === 'rail' ? 8 : 6);
      const more = f.kind === 'rail' ? RAIL : f.kind === 'cliff' || f.kind === 'pillows' || f.kind === 'spine' || f.kind === 'couloir' ? ROCKS : JUMP;
      box(f.s - 6, f.s + long + 6, u - half, u + half, (v) => { dear[v] = Math.max(dear[v]!, more); });
    }
  }
  for (const t of features.tunnels.within(FROM, TO, middle - WIDE, middle + WIDE, [] as Tunnel[])) {
    box(t.sa - TUNNEL_END, t.sb + TUNNEL_END, t.l - middle - TUNNEL_SIDE, t.l - middle + TUNNEL_SIDE, (v) => { tunnel[v] = 1; dear[v] = Math.max(dear[v]!, TUNNEL); });
  }

  // The flood: always on from the lowest water.
  const water = new Float32Array(n), from = new Int32Array(n);
  let keys: number[] = [], cells: number[] = [];
  const push = (key: number, v: number): void => {
    let i = keys.length;
    for (keys.push(key), cells.push(v); i > 0;) {
      const up = (i - 1) >> 1;
      if (keys[up]! <= key) break;
      keys[i] = keys[up]!; cells[i] = cells[up]!; i = up;
    }
    keys[i] = key; cells[i] = v;
  };
  const pop = (): number => {
    const first = cells[0]!, key = keys.pop()!, v = cells.pop()!, left = keys.length;
    if (left > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= left) break;
        if (c + 1 < left && keys[c + 1]! < keys[c]!) c++;
        if (keys[c]! >= key) break;
        keys[i] = keys[c]!; cells[i] = cells[c]!; i = c;
      }
      keys[i] = key; cells[i] = v;
    }
    return first;
  };
  const flood = (round: boolean): void => {
    const h = (v: number): number => ground[v]! + (round ? dear[v]! : 0);
    const wet = (v: number, y: number, p: number): void => { water[v] = y; from[v] = p; push(y, v); };
    water.fill(Infinity); keys = []; cells = [];
    for (let j = 0; j < across; j++) { wet(j, h(j), -1); wet((rows - 1) * across + j, h((rows - 1) * across + j), -1); }
    for (let i = 1; i < rows - 1; i++) { wet(i * across, h(i * across), -1); wet(i * across + across - 1, h(i * across + across - 1), -1); }
    while (keys.length > 0) {
      const v = pop(), i = Math.floor(v / across), j = v % across;
      for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
        if (a < 0 || b < 0 || a >= rows || b >= across) continue;
        const x = a * across + b;
        if (water[x] === Infinity) wet(x, Math.max(h(x), water[v]!), v);
      }
    }
  };
  const hollows = (): Hollow[] => {
    flood(false);
    const seen = new Uint8Array(n), out: Hollow[] = [], under = (v: number): number => water[v]! - ground[v]!;
    for (let v = 0; v < n; v++) {
      if (seen[v] || under(v) <= 0.5) continue;
      let at = v;
      const todo = [v];
      for (seen[v] = 1; todo.length > 0;) {
        const q = todo.pop()!, j = q % across;
        if (under(q) > under(at)) at = q;
        for (const x of [q + across, q - across, j + 1 < across ? q + 1 : -1, j > 0 ? q - 1 : -1]) {
          if (x >= 0 && x < n && !seen[x] && under(x) > 0.5) { seen[x] = 1; todo.push(x); }
        }
      }
      const s = sOf(at), u = uOf(at);
      if (under(at) > DEEP && Math.abs(u) < mountain.halfWidth(face, s, u < 0 ? -1 : 1)) out.push({ at, s, u, depth: under(at) });
    }
    return out.sort((a, b) => b.depth - a.depth);
  };

  /** Cuts a way into the grid; with look: only asks whether it would cut something that stays. */
  const cut = (way: readonly Point[], look: boolean): boolean => {
    for (let q = 0; q + 1 < way.length; q++) {
      const [s0, u0, z0] = way[q]!, [s1, u1, z1] = way[q + 1]!, ds = s1 - s0, du = u1 - u0;
      let free = true;
      box(Math.min(s0, s1) - 220, Math.max(s0, s1) + 220, Math.min(u0, u1) - 220, Math.max(u0, u1) + 220, (v) => {
        const s = sOf(v), u = uOf(v), t = Math.max(0, Math.min(1, ((s - s0) * ds + (u - u0) * du) / (ds * ds + du * du || 1)));
        const e = Math.max(0, Math.hypot(s - s0 - ds * t, u - u0 - du * t) - BED), z = z0 + (z1 - z0) * t + SIDE * (Math.sqrt(e * e + ROUND * ROUND) - ROUND);
        if (z >= ground[v]! + (look ? 6 : 0)) return;
        if (!look) ground[v] = z;
        else if (tunnel[v] || mountain.inside(s, middle + u) < 40 || Math.abs(u) < 710 || trackOn(s, middle + u)) free = false;
      });
      if (!free) return false;
    }
    return true;
  };

  const ways: number[][] = [];
  let left = hollows();
  console.log(`side ${face}: ${left.length} hollows deeper than ${DEEP} m`);
  for (let round = 0; round < 5; round++) {
    flood(true);
    let made = 0;
    for (const hollow of left) {
      if (dear[hollow.at]! >= NEVER / 2) continue;
      // The way the water came in, back to where the mountain lies lower than the bottom by a fall of 14 %.
      const bottom = ground[hollow.at]!, trail = [hollow.at];
      let v = hollow.at, long = 0, out = false;
      while (from[v]! >= 0 && long < 1500 && !out) {
        const p = from[v]!;
        long += Math.hypot(sOf(p) - sOf(v), uOf(p) - uOf(v)); v = p; trail.push(v);
        if (dear[v]! >= NEVER / 2) break;
        out = ground[v]! < bottom - 0.14 * long && long > 40;
      }
      if (!out) continue;
      let line = trail.map((q) => [sOf(q), uOf(q)] as [number, number]);
      const last = line.length - 1;
      for (let i = 0; i < 6; i++) line = line.map((q, k) => (k === 0 || k === last ? q : [(line[k - 1]![0] + 2 * q[0] + line[k + 1]![0]) / 4, (line[k - 1]![1] + 2 * q[1] + line[k + 1]![1]) / 4]));
      const thin = line.filter((_, k) => k % 4 === 0 || k === last), gone = [0];
      for (let k = 1; k < thin.length; k++) gone.push(gone[k - 1]! + Math.hypot(thin[k]![0] - thin[k - 1]![0], thin[k]![1] - thin[k - 1]![1]));
      const end = ground[v]!, way = thin.map(([s, u], k): Point => [Math.round(s), Math.round(u), +(bottom + (end - bottom) * gone[k]! / gone.at(-1)!).toFixed(1)]);
      if (!cut(way, true)) continue;
      cut(way, false); ways.push([face, ...way.flat()]); made++;
    }
    left = hollows();
    if (made === 0) break;
  }
  console.log(`side ${face}: ${ways.length} ways out, ${left.length} hollows stay: ${left.map((h) => `${h.s}/${h.u} ${h.depth.toFixed(0)} m`).join(', ')}`);
  return ways;
}

const what = process.argv[2]!, dir = process.argv[3]!, file = (face: number): string => path.join(dir, `ways-${face}.json`);
if (what === 'join') {
  const rows = [1, 2, 3].flatMap((face) => JSON.parse(fs.readFileSync(file(face), 'utf8')) as number[][]);
  fs.writeFileSync(DATA, `/** Made by tools/mountain/ways-out.ts: side, then points (metres down, metres right of its middle, height). */\nexport const WAYS: readonly (readonly number[])[] = [\n${rows.map((r) => `  [${r.join(', ')}],\n`).join('')}];\n`);
} else fs.writeFileSync(file(+what), JSON.stringify(work(+what)));
