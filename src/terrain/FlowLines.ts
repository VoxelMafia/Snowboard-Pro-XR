import { heliPeaks } from '../progress/Progress';
import { type Feature, type FeaturePlacer, type FlowRole, SPAWN_L, SPAWN_S } from './FeaturePlacer';
import { landingHit } from './Flight';
import type { Tunnel } from './Tunnels';

/**
 * The flow layer: what turns single hits and tunnels into lines. A tunnel spits the rider onto a
 * popper, its landing runs onto a rail; a kicker sends them into a tunnel's mouth, or out of one
 * tunnel straight into the next; the rims of a gorge carry a line of their own.
 *
 * It is laid after everything else, only on ground still free, so nothing laid before ever moves.
 * The distances come from the speeds riders really have there: a slow one leaves a tunnel at 17 to
 * 20 m/s, a fast one (measured on kept runs) goes in and comes out at 28 to 33. Each hit is flown
 * at SPEEDS before it is laid.
 * Between a landing and the next lip lies at least a second of riding. Where a hit does not fit,
 * the snow is left alone. Reads the seed-made ground only, so every thread lays the same hits.
 */

/** Rider speeds each popper is flown at, m/s, and the hardest it may land at each (m/s into the slope: 5.4 is a drop of 1.5 m onto a flat; faster riders land harder on the whole mountain). */
const SPEEDS: readonly number[] = [14, 18, 22, 26, 30, 33], INTO: readonly number[] = [5.4, 5.4, 5.8, 6.8, 7.8, 8.6];
/** The hardest a rider may come down off a roll in the run-out, m/s into the slope. */
const ROLL = 7.5;
/** A popper: height, ramp (h = H (r / RAMP)^POW: its lip points 6 to 11 degrees out of the slope), packed track before it, width, and the snow it keeps for landing (down to MIN_LANDING where its section ends sooner: the ground past that is still looked over). */
const HEIGHTS: readonly number[] = [1.5, 1.3, 1.1, 0.8], RAMP = 14, POW = 1.8, TRACK = 5, WIDTH = 9.5, LANDING = 30, MIN_LANDING = 3;
/** The lip this far past a tunnel's exit (over a second to see it), and this far before a mouth it sends the rider into. */
const EXIT_LIP = 30, ENTRY_LIP = 20;
/** Two tunnels on one line nearer than this: one popper from the first into the second, no hits between. */
const NEEDLE = 95;
/** A rail starts this far below a popper's lip (the fastest rider is down and has had a second), or this far below an exit with no popper. */
const RAIL_AFTER = 62, RAIL_EXIT = 30, PIECE = 10;
const SLIDES: readonly number[] = [0, 2, -2, 4, -4, 7, -7, 10, -10];

/** Open lines: at most MOST to a section, on lanes LANE metres apart across the face, the lines APART; they keep EDGE metres off their section's ends. */
const MOST = 2, LANES = 13, LANE = 14, APART = 45, EDGE = 11;

let peaks: { s: number; l: number }[] | null = null;

const blank = (kind: Feature['kind'], flow: FlowRole, s: number, lateral: number, length: number, width: number, height: number): Feature => ({
  kind, id: 0, s, lateral, length, width, height, inRun: 0, deck: 0, landing: 0, knuckleHeight: 0, count: 0, side: 1,
  topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true, flow,
});

/** Where a hit is behind the rider: a popper's lip, a rail's end. */
const end = (f: Feature): number => f.s + (f.runIn === undefined ? f.length : f.inRun);

/** Where a tunnel lets the rider in, and out onto the slope (a roof kicker's rider lands on its back and rides on from there). */
const mouthIn = (fp: FeaturePlacer, t: Tunnel): { s: number; l: number } => {
  const s = t.sa + (t.routes[0]!.from ?? 0);
  return { s, l: fp.tunnels.at(t, t.routes[0]!, s).c };
};
const mouthOut = (fp: FeaturePlacer, t: Tunnel): { s: number; l: number } => ({ s: t.sb, l: t.end !== undefined ? t.l : fp.tunnels.at(t, t.routes[0]!, t.sb).c });

/** What the hits laid there add to the bare ground at (s, l), m. */
function shaped(fp: FeaturePlacer, hits: readonly Feature[], s: number, l: number): number {
  let add = 0;
  for (const g of hits) if (s > g.s && s < g.s + g.length && Math.abs(l - g.lateral) < g.width / 2 + 45) add += fp.heightAt(g, s - g.s, l);
  return add;
}

/** Flies a popper of height H off its lip at (lip, l): does the ground take every speed softly? */
function lands(fp: FeaturePlacer, b: number, lip: number, l: number, H: number, open: boolean): boolean {
  const hits = nearby(fp, b, lip - (open ? 50 : 10), lip + 90, l);
  const cp = Math.cos(fp.pitchAt(lip)), kept = new Map<number, number>();
  // (every flight reads the same ground: once a half metre)
  const y = (s: number): number => {
    const q = Math.round(2 * s), had = kept.get(q);
    if (had !== undefined) return had;
    const h = fp.runY(q / 2) + fp.groundOffset(q / 2, l) + shaped(fp, hits, q / 2, l);
    kept.set(q, h);
    return h;
  };
  const y0 = y(lip), rise = (POW * H) / (RAMP * cp) + (y0 - y(lip - 6)) / (6 * cp), a = Math.atan(rise);
  for (let i = 0; i < SPEEDS.length; i++) if (landingHit(y, cp, lip, y0 + H, a, SPEEDS[i]!) > INTO[i]!) return false;
  // (nor may the run-out break away under them: off a roll below the landing they would fly again, and far)
  const calm = (from: number, to: number, v: number): boolean => {
    for (let s = from; s <= to; s += 4) if (landingHit(y, cp, s, y(s), Math.atan((y(s) - y(s - 3)) / (3 * cp)), v) > ROLL) return false;
    return true;
  };
  if (!calm(lip + 4, lip + 40, 26)) return false;
  // (on open ground nothing says what lies above it: no drop may throw them down onto its run-in either)
  return !open || (calm(lip + 44, lip + 52, 26) && calm(lip - TRACK - RAMP - 26, lip - TRACK - RAMP, 26) && calm(lip - TRACK - RAMP - 26, lip - TRACK - RAMP, 16));
}

/** Everything laid near a stretch of face b: the sections' own hits (not the flow's). */
function nearby(fp: FeaturePlacer, b: number, s0: number, s1: number, l: number): Feature[] {
  const L = fp.sectionLength, out: Feature[] = [], side = l - fp.bandCenter(b);
  for (let k = Math.max(1, Math.floor(s0 / L) - 1); k <= Math.floor(s1 / L); k++) {
    out.push(...fp.laidOut(k, b));
    if (side > 60) out.push(...fp.laidOut(k, b + 1));
    if (side < -60) out.push(...fp.laidOut(k, b - 1));
  }
  return out;
}

/** Does g leave f's ground even: no wall across it, no kink along it? */
function even(fp: FeaturePlacer, g: Feature, f: Feature): boolean {
  const half = f.width / 2 + 1;
  let p1 = NaN, p2 = NaN;
  for (let s = f.s; s <= f.s + f.length; s += 4) {
    const m = fp.heightAt(g, s - g.s, f.lateral);
    if (Math.abs(fp.heightAt(g, s - g.s, f.lateral - half) - m) > 0.18 * half || Math.abs(fp.heightAt(g, s - g.s, f.lateral + half) - m) > 0.18 * half) return false;
    if (Math.abs(m - 2 * p1 + p2) > 0.35 || m - p1 > 1.6) return false;
    p2 = p1; p1 = m;
  }
  return true;
}

/**
 * Is f's ground free? Nothing laid touches it or shapes the snow under it; it is in no drop's flight
 * and beside no rail; clear of roads, peaks and every tunnel's mouth. `own` are the tunnels it may
 * reach up to; `rim`: the gorge along whose flat rim it stands.
 */
function clear(fp: FeaturePlacer, b: number, f: Feature, own: readonly Tunnel[], rim: Feature | null = null): boolean {
  const L = fp.sectionLength, k = Math.floor(f.s / L), end = f.runIn === undefined ? f.s + f.length : f.s + f.inRun + 1 + LANDING;
  // (each hit lies in one section of its face: every question about a point asks one short list)
  if (Math.floor((f.s + f.length + 1) / L) !== k || Math.abs(f.lateral - fp.bandCenter(b)) + f.width / 2 > 96) return false;
  if (fp.blocked(f)) return false;
  for (const p of (peaks ??= heliPeaks(SPAWN_S, SPAWN_L))) if (p.s > f.s - 60 && p.s < end + 40 && Math.abs(p.l - f.lateral) < 70) return false;
  for (const g of nearby(fp, b, f.s, end, f.lateral)) {
    if (g === rim || g.kind === 'glade') continue; // (trees keep off a hit by themselves)
    // (a couloir's walls and rims are ridden: only where they rise or fall across a hit's own ground are they in its way)
    if (g.kind === 'couloir') { if (!even(fp, g, f)) return false; continue; }
    const beside = Math.abs(g.lateral - f.lateral) < (g.width + f.width) / 2 + 4;
    if (beside && g.s < end + 6 && f.s < g.s + g.length + 10) return false;
    if ((g.kind === 'cliff' || g.kind === 'rockBand' || g.kind === 'crevasse') && beside && f.s >= g.s && f.s < g.s + g.length + 25) return false;
    if (g.sculpt && Math.abs(g.lateral - f.lateral) < f.width / 2 + 54 && g.s < end && f.s < g.s + g.length) return false;
    if (fp.shapes(g, f)) return false;
  }
  const near: Tunnel[] = [];
  for (const t of fp.tunnels.within(f.s - 10, end + 10, f.lateral - 60, f.lateral + 60, near)) {
    if (own.includes(t)) continue;
    if (rim && t.gorge) {
      // (over a gallery's whole roof the rim is as firm as ever; its mouths and its sky hole are not)
      for (let s = f.s; s <= end; s += 3) if (fp.tunnels.overTube(s, f.lateral, f.width / 2 - 2)) return false;
      continue;
    }
    if (t.sa < end + 8 && t.sb > f.s - 8 && Math.abs(t.l - f.lateral) < fp.tunnels.sideOf(t) + f.width / 2) return false;
  }
  return true;
}

/** A popper with its lip at (lip, l), as high as lands softly, its landing cut to fit its section; null where it does not fit. */
function popper(fp: FeaturePlacer, b: number, flow: FlowRole, lip: number, l: number, own: readonly Tunnel[], rim: Feature | null = null): Feature | null {
  const L = fp.sectionLength, s = lip - RAMP - TRACK, landing = Math.min(LANDING, (Math.floor(s / L) + 1) * L - lip - 3);
  if (landing < MIN_LANDING) return null;
  for (const H of HEIGHTS) {
    const f = blank('stepDown', flow, s, l, TRACK + RAMP + 1 + landing, WIDTH, H);
    f.inRun = TRACK + RAMP; f.runIn = TRACK; f.rampPow = POW; f.deck = 1; f.landing = landing;
    if (!clear(fp, b, f, own, rim)) return null;
    if (lands(fp, b, lip, l, H, flow === 'open')) return f;
  }
  return null;
}

/** A line of `pieces` tubes from (s, l), its first drifted in so the rider slides on without a hop. */
function rail(fp: FeaturePlacer, b: number, flow: FlowRole, s: number, l: number, pieces: number, own: readonly Tunnel[], rim: Feature | null = null): Feature[] | null {
  const probe = blank('rail', flow, s, l, pieces * PIECE, 3, 0);
  if (!clear(fp, b, probe, own, rim)) return null;
  const look = (Math.round(s) & 1) === 0 ? 'tubePurple' as const : 'tubeOrange' as const, out: Feature[] = [];
  for (let j = 0; j < pieces; j++) {
    const f = blank('rail', flow, s + j * PIECE, l, PIECE, 1.2, 0);
    f.topStart = j === 0 ? 0.15 : 0.6; f.topEnd = j === pieces - 1 ? 0.45 : 0.6;
    f.skew = 0; f.piece = j; f.pieces = pieces; f.look = look;
    out.push(f);
  }
  return out;
}

/** The next tunnel down the line from (s, l), and the last one above it. */
function onLine(fp: FeaturePlacer, b: number, t: Tunnel, down: boolean): Tunnel | null {
  const L = fp.sectionLength, k = Math.floor((down ? t.sb : t.sa) / L), at = down ? mouthOut(fp, t) : mouthIn(fp, t);
  let best: Tunnel | null = null, near = 2 * NEEDLE;
  for (let q = Math.max(1, down ? k - 1 : k - 2); q <= (down ? k + 1 : k); q++) for (const o of fp.tunnels.tunnels(q, b)) {
    if (o === t) continue;
    const m = down ? mouthIn(fp, o) : mouthOut(fp, o), gap = down ? m.s - at.s : at.s - m.s;
    if (gap >= 0 && gap < near && Math.abs(m.l - at.l) <= 8) { near = gap; best = o; }
  }
  return best;
}

/** Each mountain's chains by their tunnel: one may lie across several sections, and each of them asks for it. */
const chains = new WeakMap<FeaturePlacer, Map<number, readonly Feature[]>>();
/** The ground has changed under this mountain's sections: lay its chains anew. */
export const forgetChains = (fp: FeaturePlacer): void => { chains.delete(fp); };

function chainOf(fp: FeaturePlacer, b: number, t: Tunnel): readonly Feature[] {
  let kept = chains.get(fp);
  if (!kept) chains.set(fp, (kept = new Map()));
  let chain = kept.get(t.id);
  if (!chain) {
    if (kept.size > 256) kept.clear();
    kept.set(t.id, (chain = layChain(fp, b, t)));
  }
  return chain;
}

/** The hits that belong to tunnel t: the kicker into it, and what its exit feeds. */
function layChain(fp: FeaturePlacer, b: number, t: Tunnel): Feature[] {
  const out: Feature[] = [], a = mouthIn(fp, t), e = mouthOut(fp, t);
  const above = onLine(fp, b, t, false);
  if (!above || a.s - mouthOut(fp, above).s >= NEEDLE) {
    for (const back of [ENTRY_LIP, ENTRY_LIP - 3, ENTRY_LIP + 4, ENTRY_LIP + 7]) {
      const f = popper(fp, b, 'entry', Math.round(a.s - back), a.l, [t]);
      if (f) { out.push(f); break; }
    }
  }
  const next = onLine(fp, b, t, true), to = next ? mouthIn(fp, next) : null;
  if (next && to && to.s - e.s < NEEDLE) {
    // The needle's eye: out of one tunnel and through the air into the next.
    const lip = Math.round(to.s - Math.max(12, Math.min(ENTRY_LIP, to.s - e.s - RAMP - 2)));
    const f = popper(fp, b, 'needle', lip, to.l, [t, next]);
    if (f) out.push(f);
    return out;
  }
  // (the next tunnel's own kicker, and a second before it, stay free)
  const end = to ? to.s - ENTRY_LIP - RAMP - TRACK - 24 : Infinity;
  let pop: Feature | null = null;
  search: for (const dl of SLIDES) for (const on of [0, 4, 8, -4, 14, 20]) {
    pop = popper(fp, b, 'exit', Math.round(e.s + EXIT_LIP + on), e.l + dl, [t]);
    if (pop && pop.s + pop.length <= end) break search;
    pop = null;
  }
  if (pop) out.push(pop);
  const from = pop ? pop.s + pop.inRun + RAIL_AFTER : e.s + RAIL_EXIT, l = pop ? pop.lateral : e.l;
  for (const pieces of [4, 3]) for (const on of [0, 5, 10, 16, 24, 34, 44, 56]) for (const dl of SLIDES) {
    if (from + on + pieces * PIECE > end) continue;
    const r = rail(fp, b, 'rail', Math.round(from + on), l + dl, pieces, [t]);
    if (r) { out.push(...r); return out; }
  }
  return out;
}

/** The two rims of section k's gorge: a roller, a long rail beside the edge and a popper down one, a popper, a roller and the rail down the other, before the wind lip that throws across. */
function rimLines(fp: FeaturePlacer, k: number, b: number, taken: (f: Feature) => boolean): Feature[] {
  const g = fp.laidOut(k, b).find((f) => f.kind === 'couloir' && f.deck > 0), out: Feature[] = [];
  if (!g) return out;
  const s0 = k * fp.sectionLength;
  const lay = (at: number, make: (s: number) => Feature[] | null): void => {
    for (const on of [0, 4, -4, 8, -8, 12, -12]) {
      const got = make(Math.round(s0 + at + on));
      // (a second between two hits of the rim)
      if (!got || got.some((f) => taken(f))) continue;
      const lane = out.filter((o) => Math.abs(o.lateral - got[0]!.lateral) < 15), last = got[got.length - 1]!;
      if (lane.some((o) => o.s < last.s + last.length + 14 && got[0]!.s < o.s + o.length + 14)) continue;
      out.push(...got);
      return;
    }
  };
  for (const sd of [-1, 1]) {
    // (the rail runs six metres in from the edge, the snow hits in the middle of the rim)
    const edge = g.lateral + sd * (g.width / 2 + 11), mid = g.lateral + sd * (g.width / 2 + 14);
    const pop = (at: number): void => lay(at, (s) => { const f = popper(fp, b, 'rim', s, mid, [], g); return f && [f]; });
    const roll = (at: number, length: number, height: number): void => lay(at, (s) => { const f = blank('roller', 'rim', s, mid, length, 8, height); return clear(fp, b, f, [], g) ? [f] : null; });
    const tube = (at: number): void => lay(at, (s) => rail(fp, b, 'rim', s, edge, 4, [], g) ?? rail(fp, b, 'rim', s, edge, 3, [], g));
    if (sd < 0) { tube(92); pop(186); roll(72, 13, 1.1); } else { tube(96); pop(44); roll(76, 13, 1.2); }
  }
  return out;
}

/**
 * The open lines of section k: short chains of their own (a popper onto a rail, a rail onto a popper,
 * a popper into the next) wherever the face left room for one, on a line picked anew in every
 * section, so they lie across the whole width of the mountain from its first metres on.
 */
function openLines(fp: FeaturePlacer, k: number, b: number, others: readonly Feature[]): Feature[] {
  const L = fp.sectionLength, s0 = k * L + EDGE, s1 = (k + 1) * L - EDGE, out: Feature[] = [], bc = fp.bandCenter(b);
  const pick = fp.bandRand(b, k * 2 + 0x5f10);
  // (a second between a line's hits and any other flow hit on it)
  const free = (list: readonly Feature[] | null): list is Feature[] => list !== null && list.every((f) => f.s >= s0 && end(f) <= s1
    && !others.some((g) => Math.abs(g.lateral - f.lateral) < (g.width + f.width) / 2 + 6 && g.s < end(f) + 24 && f.s < end(g) + 24));
  let lines = 0;
  const lone = (f: Feature | null): Feature[] | null => f && [f];
  for (let i = 0; i < LANES && lines < MOST; i++) {
    const l = bc + ((pick + i * 5) % LANES - (LANES - 1) / 2) * LANE;
    if (out.some((f) => Math.abs(f.lateral - l) < APART)) continue;
    const step = 9, shift = (pick >>> 8) % step;
    lane: for (let s = s0 + shift; s < s1 - 60; s += step) {
      const first = [lone(popper(fp, b, 'open', s + TRACK + RAMP, l, [])), rail(fp, b, 'open', s, l, 3, [])];
      for (let j = 0; j < 2; j++) {
        const head = first[j]!;
        if (!free(head)) continue;
        const from = j === 0 ? s + TRACK + RAMP + RAIL_AFTER : s + 3 * PIECE + RAIL_EXIT;
        for (const on of [0, 6, 12, 20, 30, 42]) for (const dl of [0, 3, -3, 6, -6]) {
          const at = from + on, next = j === 0 ? rail(fp, b, 'open', at, l + dl, 4, []) ?? rail(fp, b, 'open', at, l + dl, 3, []) ?? lone(popper(fp, b, 'open', at + TRACK + RAMP, l + dl, [])) : lone(popper(fp, b, 'open', at, l + dl, []));
          if (!free(next)) continue;
          out.push(...head, ...next);
          lines++;
          break lane;
        }
      }
    }
  }
  return out;
}

/** The flow hits lying in section k of face b. */
export function designFlow(fp: FeaturePlacer, k: number, b: number): Feature[] {
  const L = fp.sectionLength, out: Feature[] = [], reach: Feature[] = [], here = (f: Feature): boolean => Math.floor(f.s / L) === k;
  const touch = (f: Feature): boolean => out.some((g) => Math.abs(g.lateral - f.lateral) < (g.width + f.width) / 2 + 3 && g.s < f.s + f.length + 8 && f.s < g.s + g.length + 8);
  // (a long tunnel starts two sections above the one its exit feeds, at most)
  for (let q = Math.max(1, k - 3); q <= k + 1; q++) for (const t of fp.tunnels.tunnels(q, b)) {
    if (t.sb < k * L - 140 || t.sa > (k + 1) * L + 60) continue;
    // (copies: each section numbers its own)
    reach.push(...chainOf(fp, b, t));
    const chain = chainOf(fp, b, t).filter(here).map((f) => ({ ...f }));
    if (chain.length && !chain.some(touch)) out.push(...chain);
  }
  out.push(...rimLines(fp, k, b, touch));
  out.push(...openLines(fp, k, b, [...out, ...reach]));
  // Each its own id, and a rail line's pieces their line's.
  let n = 0, line = 0;
  for (const f of out) {
    f.id = 2 ** 46 + (k * 64 + n++) * 65536 + (b + 32768);
    if (f.kind !== 'rail') continue;
    if (f.piece === 0) line = f.id;
    f.line = line;
  }
  return out;
}
