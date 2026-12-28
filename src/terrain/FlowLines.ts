import { LAND_HALF } from './BackcountryKickers';
import { type Feature, type FeaturePlacer, type FlowRole, SPAWN_L, SPAWN_S } from './FeaturePlacer';
import { landingHit, thrownOver } from './Flight';
import { shapeLanding } from './KickerLanding';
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
/** An open popper throws a rider who is on its snow: at these speeds, m/s, no roll above may have them still more than RUN_OVER metres over its ramp RUN_LAST metres before the lip, on its middle or RUN_SIDE metres to either side. */
const RUN_SPEEDS: readonly number[] = [16, 18, 22, 26], RUN_OVER = 0.3, RUN_LAST = 3, RUN_SIDE = 4;
/** A popper: height, ramp (h = H (r / RAMP)^POW: its lip points 6 to 11 degrees out of the slope), packed track before it, width, and the snow it keeps for landing (down to MIN_LANDING where its section ends sooner: the ground past that is still looked over). */
export const HEIGHTS: readonly number[] = [1.5, 1.3, 1.1, 0.8], RAMP = 14, POW = 1.8, TRACK = 5, WIDTH = 9.5, LANDING = 30, MIN_LANDING = 3;
/**
 * Then each popper is built as big as its spot takes, with a landing shaped for it (KickerLanding). It is flown at
 * GROWN metres per second, down its middle and LAND_OFF metres to either side, and lands at each no harder than
 * GROWN_INTO: what the crews' kickers ask of a rider (a fall ends in powder from 22 m/s on). At CLEAR_AT riders must be
 * down before the next hit of their line. The landing's snow lies even LAND_HALF metres to either side and eases into the hill over LAND_EDGES
 * (each side the widest that keeps off the hits there), heaped at most LAND_BANK of the narrower as high.
 */
export const GROWN: readonly number[] = [10, 14, 18, 20, 22, 24, 26, 28, 30, 32, 34], GROWN_INTO: readonly number[] = [10, 12, 14, 15, 16.5, 18, 19.5, 22, 24, 26, 28], CLEAR_AT = 14, LAND_OFF = 2.5, LAND_MOST = 78, SHORTEST = 24;
/** No popper stays lower than this, m, where riders of the usual speeds (the first USUAL of GROWN) come down whole: faster ones, on a face so broken that nothing takes them softly, have less of a flight off a low one but no better landing. */
const LEAST = 2.2, USUAL = 5;
/** How much harder than down the middle a rider LAND_OFF metres aside may come down off one that was left low otherwise. */
const STEEP_ASIDE = 1.35;
/** Heights tried for a kicker into a tunnel, m, and the room a rider needs under its roof as they fly in. */
const INTO_MOUTH: readonly number[] = [2.4, 2.1, 1.8, 1.5, 1.2], HEADROOM = 2.3;
export const LAND_EDGES: readonly number[] = [10, 8.5, 7, 6, 5, 4, 3.25], LAND_BANK = 0.5, LAND_TOP = 3.4;
/** The lip this far past a tunnel's exit (over a second to see it), and this far before a mouth it sends the rider into. */
const EXIT_LIP = 30, ENTRY_LIP = 20;
/** Two tunnels on one line nearer than this: one popper from the first into the second, no hits between. */
const NEEDLE = 95;
/** A rail starts this far below a popper's lip (the fastest rider is down and has had a second), or this far below an exit with no popper. */
const RAIL_AFTER = 62, RAIL_EXIT = 30, PIECE = 10;
const SLIDES: readonly number[] = [0, 2, -2, 4, -4, 7, -7, 10, -10];

/** Open lines: at most MOST to a section, on lanes LANE metres apart across the face, the lines APART; they keep EDGE metres off their section's ends. */
const MOST = 2, LANES = 13, LANE = 14, APART = 45, EDGE = 11;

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

/** `add` and what the hits laid there add to the bare ground at (s, l), m. */
function shaped(fp: FeaturePlacer, hits: readonly Feature[], s: number, l: number, add: number): number {
  for (const g of hits) if (s > g.s && s < g.s + g.length && Math.abs(l - g.lateral) < g.width / 2 + 45) add += fp.laidHeight(g, s - g.s, l);
  return add;
}

/** Heights down one line by the half metre from `from` on (NaN: not worked out yet): every flight along it reads the same snow, so each spot is worked out once. */
interface Bare { from: number; y: Float64Array }
const bareLine = (from: number, length: number): Bare => ({ from: 2 * Math.floor(from), y: new Float64Array(2 * length).fill(NaN) });

/** The ground poppers off (lip, l) are flown over, whatever their height. */
function groundAt(fp: FeaturePlacer, b: number, lip: number, l: number, open: boolean, bare: Bare): (s: number) => number {
  const L = fp.sectionLength, k0 = Math.max(1, Math.floor((lip - (open ? 50 : 10)) / L) - 1), k1 = Math.floor((lip + 90) / L), side = beside(fp, b, l), kept = bareLine(lip - 60, 220);
  // (a section's hits are asked for when a flight first comes over it: most are down before the next one)
  const hits: (readonly Feature[] | undefined)[] = [];
  return (s) => {
    const q = Math.round(2 * s), at = q / 2, i = q - kept.from, j = q - bare.from;
    let h = kept.y[i]!;
    if (h === h) return h; // (neither NaN nor past the end)
    let own = bare.y[j]!;
    if (!(own === own)) bare.y[j] = own = fp.runY(at) + fp.laidOffset(at, l);
    let add = 0;
    for (let k = Math.max(k0, Math.floor((at - PAST) / L)), top = Math.min(k1, Math.floor(at / L)); k <= top; k++) add = shaped(fp, (hits[k - k0] ??= over(fp, k, b, side, l)), at, l, add);
    kept.y[i] = h = own + add;
    return h;
  };
}

/** Flies a popper of height H off its lip at lip: does the ground y take every speed softly? */
function lands(fp: FeaturePlacer, lip: number, H: number, y: (s: number) => number): boolean {
  const cp = Math.cos(fp.pitchAt(lip));
  const y0 = y(lip), rise = (POW * H) / (RAMP * cp) + (y0 - y(lip - 6)) / (6 * cp), a = Math.atan(rise);
  for (let i = 0; i < SPEEDS.length; i++) if (landingHit(y, cp, lip, y0 + H, a, SPEEDS[i]!) > INTO[i]!) return false;
  return true;
}

/** Nor may the run-out break away under them, whatever the popper's height: off a roll below the landing they would fly again, and far. */
function runsOut(fp: FeaturePlacer, lip: number, open: boolean, y: (s: number) => number): boolean {
  const cp = Math.cos(fp.pitchAt(lip));
  const calm = (from: number, to: number, v: number): boolean => {
    for (let s = from; s <= to; s += 4) if (landingHit(y, cp, s, y(s), Math.atan((y(s) - y(s - 3)) / (3 * cp)), v) > ROLL) return false;
    return true;
  };
  if (!calm(lip + 4, lip + 40, 26)) return false;
  // (on open ground nothing says what lies above it: no drop may throw them down onto its run-in either)
  return !open || (calm(lip + 44, lip + 52, 26) && calm(lip - TRACK - RAMP - 26, lip - TRACK - RAMP, 26) && calm(lip - TRACK - RAMP - 26, lip - TRACK - RAMP, 16));
}

/** No hit runs further than this past the end of its section, m (a cliff's landing 25 m at most; tree stands do, and shape no snow). Asking for the section above anyway is dear: it may lay out a dozen more. */
const PAST = 40;

/** The face beside b whose hits may reach line l (b itself: none does). */
function beside(fp: FeaturePlacer, b: number, l: number): number {
  const side = l - fp.bandCenter(b);
  return side > 60 ? b + 1 : side < -60 ? b - 1 : b;
}

/** Section k's hits (not the flow's) that shape the snow on line l, face b's and the one's beside it. */
function over(fp: FeaturePlacer, k: number, b: number, side: number, l: number): Feature[] {
  const own = fp.laidOut(k, b), all = side === b ? own : [...own, ...fp.laidOut(k, side)];
  return all.filter((g) => Math.abs(l - g.lateral) < g.width / 2 + 45);
}

/** Do the hits laid on face b leave f its ground? `end`: where its landing is over. */
function leftFree(fp: FeaturePlacer, b: number, f: Feature, end: number, rim: Feature | null): boolean {
  const L = fp.sectionLength;
  for (let k = Math.floor(end / L), top = Math.max(1, Math.floor((f.s - 25 - PAST) / L)); k >= top; k--) for (const g of fp.laidOut(k, b)) {
    // (most lie far off: nothing below asks about them)
    if (g.s > end + 6 || g.s + g.length + 25 < f.s || (Math.abs(g.lateral - f.lateral) > (g.width + f.width) / 2 + 60 && g.kind !== 'couloir')) continue;
    if (g === rim || g.kind === 'glade') continue; // (trees keep off a hit by themselves)
    // (a couloir's walls and rims are ridden: only where they rise or fall across a hit's own ground are they in its way)
    if (g.kind === 'couloir') { if (!even(fp, g, f)) return false; continue; }
    const by = Math.abs(g.lateral - f.lateral) < (g.width + f.width) / 2 + 4;
    if (by && g.s < end + 6 && f.s < g.s + g.length + 10) return false;
    if ((g.kind === 'cliff' || g.kind === 'rockBand' || g.kind === 'crevasse') && by && f.s >= g.s && f.s < g.s + g.length + 25) return false;
    if (g.sculpt && Math.abs(g.lateral - f.lateral) < f.width / 2 + 54 && g.s < end && f.s < g.s + g.length) return false;
    if (fp.shapes(g, f)) return false;
  }
  return true;
}

/** Does g leave f's ground even: no wall across it, no kink along it? */
function even(fp: FeaturePlacer, g: Feature, f: Feature): boolean {
  const half = f.width / 2 + 1;
  let p1 = NaN, p2 = NaN;
  for (let s = f.s; s <= f.s + f.length; s += 4) {
    const m = fp.laidHeight(g, s - g.s, f.lateral);
    if (Math.abs(fp.laidHeight(g, s - g.s, f.lateral - half) - m) > 0.18 * half || Math.abs(fp.laidHeight(g, s - g.s, f.lateral + half) - m) > 0.18 * half) return false;
    if (Math.abs(m - 2 * p1 + p2) > 0.35 || m - p1 > 1.6) return false;
    p2 = p1; p1 = m;
  }
  return true;
}

/** Does f, its landing over at `end`, keep off every tunnel but its `own`? */
function offTunnels(fp: FeaturePlacer, b: number, f: Feature, end: number, own: readonly Tunnel[], rim: Feature | null): boolean {
  const L = fp.sectionLength, k = Math.floor(f.s / L);
  // (this face's tunnels only: each lies wholly inside its own band. None starts above its own section, and an odd section's ends in it)
  const tunnels = fp.tunnels;
  for (let q = (k & 1) === 1 ? k - 1 : k; q <= Math.floor((end + (rim ? 30 : 8)) / L); q++) for (const t of tunnels.tunnels(q, b)) {
    if (own.includes(t)) continue;
    if (rim && t.gorge) {
      // (over a gallery's whole roof the rim is as firm as ever; its mouths and its sky hole are not)
      for (let s = f.s; s <= end; s += 3) if (tunnels.overTube(s, f.lateral, f.width / 2 - 2)) return false;
      continue;
    }
    if (t.sa < end + 8 && t.sb > f.s - 8 && Math.abs(t.l - f.lateral) < tunnels.sideOf(t) + f.width / 2) return false;
  }
  return true;
}

/**
 * Is f's ground free? Nothing laid touches it or shapes the snow under it; it is in no drop's flight
 * and beside no rail; clear of roads, peaks and every tunnel's mouth, and no flight off it comes down
 * on a waiting helicopter. `own` are the tunnels it may
 * reach up to; `rim`: the gorge along whose flat rim it stands.
 */
function clear(fp: FeaturePlacer, b: number, f: Feature, own: readonly Tunnel[], rim: Feature | null = null): boolean {
  const L = fp.sectionLength, k = Math.floor(f.s / L), end = f.runIn === undefined ? f.s + f.length : f.s + f.inRun + 1 + LANDING;
  // (each hit lies in one section of its face: every question about a point asks one short list)
  if (Math.floor((f.s + f.length + 1) / L) !== k || Math.abs(f.lateral - fp.bandCenter(b)) + f.width / 2 > 96) return false;
  for (const p of fp.peaks) if (p.s > f.s - 60 && p.s < end + 40 && Math.abs(p.l - f.lateral) < 70) return false;
  if (fp.tunnels.overPullout(f.s + (f.runIn === undefined ? f.length : f.inRun), f.lateral)) return false;
  // (the cheapest questions first, and what would have to be laid out for its answer last)
  if (!leftFree(fp, b, f, end, rim) || fp.blocked(f)) return false;
  if (!offTunnels(fp, b, f, end, own, rim)) return false;
  const side = beside(fp, b, f.lateral);
  return side === b || leftFree(fp, side, f, end, rim);
}

/** A popper with its lip at (lip, l), as high as lands softly, its landing cut to fit its section; null where it does not fit. */
function popper(fp: FeaturePlacer, b: number, flow: FlowRole, lip: number, l: number, own: readonly Tunnel[], rim: Feature | null = null, bare = bareLine(lip - 60, 220)): Feature | null {
  const L = fp.sectionLength, s = lip - RAMP - TRACK, landing = Math.min(LANDING, (Math.floor(s / L) + 1) * L - lip - 3);
  if (landing < MIN_LANDING) return null;
  const f = blank('stepDown', flow, s, l, TRACK + RAMP + 1 + landing, WIDTH, HEIGHTS[0]!);
  f.inRun = TRACK + RAMP; f.runIn = TRACK; f.rampPow = POW; f.deck = 1; f.landing = landing;
  // (its height changes nothing about the ground it needs)
  if (!clear(fp, b, f, own, rim)) return null;
  const y = groundAt(fp, b, lip, l, flow === 'open', bare);
  for (const H of HEIGHTS) if (lands(fp, lip, H, y)) {
    if (!runsOut(fp, lip, flow === 'open', y)) return null;
    if (flow === 'open') for (const dl of [0, -RUN_SIDE, RUN_SIDE]) {
      const own = dl === 0 ? y : groundAt(fp, b, lip, l + dl, true, bareLine(lip - 60, 220));
      if (thrownOver((s) => own(s) + H * (Math.max(0, s - lip + RAMP) / RAMP) ** POW, Math.cos(fp.pitchAt(lip)), lip - RUN_LAST, RUN_SPEEDS, RUN_OVER)) return null;
    }
    f.height = H;
    return f;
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
  for (let q = Math.max(1, down ? k - 1 : k - 2); q <= (down ? k + 1 : k); q++) {
    // (no mouth of a section lies nearer than its own start, or the end of the last section its tunnels reach)
    if ((down ? q * L - at.s : at.s - (q + ((q & 1) === 0 ? 2 : 1)) * L) >= near) continue;
    for (const o of fp.tunnels.tunnels(q, b)) {
      if (o === t) continue;
      const m = down ? mouthIn(fp, o) : mouthOut(fp, o), gap = down ? m.s - at.s : at.s - m.s;
      if (gap >= 0 && gap < near && Math.abs(m.l - at.l) <= 8) { near = gap; best = o; }
    }
  }
  return best;
}

/** Each mountain's chains by their tunnel: one may lie across several sections, and each of them asks for it. */
const chains = new WeakMap<FeaturePlacer, Map<number, readonly Feature[]>>();
/** The ground has changed under this mountain's sections: lay its chains anew. */
export const forgetChains = (fp: FeaturePlacer): void => { chains.delete(fp); };

/** The hits of tunnel t's chain above its mouth (`way` 0) or below its exit (1). */
function chainOf(fp: FeaturePlacer, b: number, t: Tunnel, way: 0 | 1): readonly Feature[] {
  let kept = chains.get(fp);
  if (!kept) chains.set(fp, (kept = new Map()));
  const key = t.id * 2 + way;
  let chain = kept.get(key);
  if (!chain) {
    if (kept.size > 512) kept.clear();
    kept.set(key, (chain = way === 0 ? layEntry(fp, b, t) : layExit(fp, b, t)));
  }
  return chain;
}

/** The kicker into tunnel t. */
function layEntry(fp: FeaturePlacer, b: number, t: Tunnel): Feature[] {
  const a = mouthIn(fp, t), above = onLine(fp, b, t, false);
  if (!above || a.s - mouthOut(fp, above).s >= NEEDLE) {
    for (const back of [ENTRY_LIP, ENTRY_LIP - 3, ENTRY_LIP + 4, ENTRY_LIP + 7]) {
      const f = popper(fp, b, 'entry', Math.round(a.s - back), a.l, [t]);
      if (f) return [f];
    }
  }
  return [];
}

/** What tunnel t's exit feeds. */
function layExit(fp: FeaturePlacer, b: number, t: Tunnel): Feature[] {
  const out: Feature[] = [], e = mouthOut(fp, t);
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
  const taken = (from: number, to: number, l: number, width: number): boolean => others.some((g) => Math.abs(g.lateral - l) < (g.width + width) / 2 + 6 && g.s < to + 24 && from < end(g) + 24);
  const free = (list: readonly Feature[] | null): list is Feature[] => list !== null && list.every((f) => f.s >= s0 && end(f) <= s1 && !taken(f.s, end(f), f.lateral, f.width));
  // (the search comes back to the same spots again and again: each popper, each rail and the snow of each line once)
  const seen = new Map<string, Feature[] | null>(), snow = new Map<number, Bare>();
  const once = (key: string, make: () => Feature[] | null): Feature[] | null => {
    let got = seen.get(key);
    if (got === undefined) seen.set(key, (got = make()));
    return got;
  };
  const pop = (lip: number, l: number): Feature[] | null => once(`p${lip}/${l}`, () => {
    let bare = snow.get(l);
    if (!bare) snow.set(l, (bare = bareLine(s0 - 80, L + 300)));
    const f = popper(fp, b, 'open', lip, l, [], null, bare);
    return f && [f];
  });
  const tube = (s: number, l: number, pieces: number): Feature[] | null => once(`r${pieces}/${s}/${l}`, () => rail(fp, b, 'open', s, l, pieces, []));
  let lines = 0;
  for (let i = 0; i < LANES && lines < MOST; i++) {
    const l = bc + ((pick + i * 5) % LANES - (LANES - 1) / 2) * LANE;
    if (out.some((f) => Math.abs(f.lateral - l) < APART)) continue;
    const step = 9, shift = (pick >>> 8) % step;
    lane: for (let s = s0 + shift; s < s1 - 60; s += step) {
      for (let j = 0; j < 2; j++) {
        const till = j === 0 ? s + TRACK + RAMP : s + 3 * PIECE;
        // (nothing is worked out for a hit that would not be free anyway)
        if (till > s1 || taken(s, till, l, j === 0 ? WIDTH : 1.2)) continue;
        const head = j === 0 ? pop(till, l) : tube(s, l, 3);
        if (!free(head)) continue;
        const from = j === 0 ? s + TRACK + RAMP + RAIL_AFTER : s + 3 * PIECE + RAIL_EXIT;
        for (const on of [0, 6, 12, 20, 30, 42]) for (const dl of [0, 3, -3, 6, -6]) {
          const at = from + on;
          if (at + (j === 0 ? TRACK + RAMP : 0) > s1) break;
          const next = j === 0 ? tube(at, l + dl, 4) ?? tube(at, l + dl, 3) ?? pop(at + TRACK + RAMP, l + dl) : pop(at, l + dl);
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

/** Is the snow beside f's landing free, `edge` metres of bank and a little more on side `sd`, from the lip `room` metres down? */
function bankFree(fp: FeaturePlacer, b: number, f: Feature, near: readonly Feature[], lip: number, room: number, sd: number, edge: number): boolean {
  const l = f.lateral, x = l + sd * (LAND_HALF + edge), lo = Math.min(l, x) - 1, hi = Math.max(l, x) + 1;
  if (Math.abs(x - fp.bandCenter(b)) > 98) return false;
  for (const g of near) {
    if (g === f || g.s > lip + room || g.s + g.length < lip) continue;
    if (g.lateral + g.width / 2 > lo && g.lateral - g.width / 2 < hi) return false;
    // (a monster's snow and a couloir's walls reach far past their width)
    if (g.sculpt && Math.abs(l - g.lateral) < g.width / 2 + 54) return false;
    if (g.kind === 'couloir') for (let s = Math.max(lip, g.s + 1); s < Math.min(lip + room, g.s + g.length); s += 5) if (fp.heightAt(g, s - g.s, x) !== 0) return false;
  }
  return true;
}

/**
 * Builds popper f as big as its spot takes, with the landing it needs: in its place, its lip where it was,
 * and its new snow only where nothing else lies. `flow`: the flow hits round it.
 */
function grow(fp: FeaturePlacer, b: number, f: Feature, flow: readonly Feature[]): void {
  if (f.runIn === undefined) return;
  if (f.flow === 'entry' || f.flow === 'needle') { growInto(fp, b, f); return; }
  const L = fp.sectionLength, k = Math.floor(f.s / L), lip = f.s + f.inRun, l = f.lateral, side = beside(fp, b, l), near = [...flow];
  for (let q = Math.max(1, k - 1); q <= k + 1; q++) for (const g of over(fp, q, b, side, l)) if (g.kind !== 'glade') near.push(g);
  // Down to the end of its section, or to the next hit on its line.
  let room = Math.min(LAND_MOST, (k + 1) * L - 3 - lip), next = Infinity;
  for (const g of near) if (g !== f && g.s + g.length > lip + 1 && Math.abs(g.lateral - l) < (g.width + f.width) / 2 + 3) next = Math.min(next, g.s - lip);
  // (the section below lays its own flow hits: nobody comes down on them either)
  next = Math.min(next, (k + 1) * L + EDGE - lip);
  room = Math.max(0, Math.min(room, Math.floor(next) - 3));
  const edges: [number, number] = [0, 0], spot = blank('stepDown', f.flow!, lip, l, room, 0, 0);
  // (a shorter landing where the hits beside a long one leave it no width)
  // (a gorge's rim has none to heap snow on)
  if (f.flow === 'rim') room = 0;
  for (; room >= SHORTEST; room -= 10) {
    for (const sd of [0, 1]) edges[sd] = LAND_EDGES.find((e) => bankFree(fp, b, f, near, lip, room, sd ? 1 : -1, e)) ?? 0;
    spot.length = room; spot.width = 2 * (LAND_HALF + Math.max(edges[0], edges[1]));
    if (edges[0] && edges[1] && !fp.blocked(spot) && offTunnels(fp, b, spot, lip + room, [], null)) break;
  }
  // (no room at all: as big as the snow that lies there takes)
  const edge = room >= SHORTEST ? Math.min(edges[0], edges[1]) : (room = 0);
  const foot = f.s + f.inRun + 1 + Math.max(f.landing, room), snow = (l: number): ((s: number) => number) => {
    const bare = groundAt(fp, b, lip, l, true, bareLine(lip - 60, 220));
    return (s) => bare(s) + fp.landingSnow(s, l, s - lip, foot - s);
  };
  const y = snow(l), aside = [snow(l - LAND_OFF), snow(l + LAND_OFF)], cp = Math.cos(fp.pitchAt(lip)), most = Math.min(LAND_TOP, LAND_BANK * edge);
  const made = shapeLanding(y, aside, cp, lip, RAMP, Math.max(LEAST, f.height), room, most, GROWN, GROWN_INTO, CLEAR_AT, next - 6)
    ?? shapeLanding(y, aside, cp, lip, RAMP, f.height, room, most, GROWN.slice(0, USUAL), GROWN_INTO, 0, 0, LEAST)
    // (where the hill is steep close beside its middle no snow heaped on it helps: on the bare hill then, and only who rides past its edge comes down hard)
    ?? shapeLanding(y, aside, cp, lip, RAMP, f.height, 0, 0, GROWN.slice(0, USUAL), GROWN_INTO, 0, 0, LEAST, STEEP_ASIDE);
  if (!made) return;
  f.grown = true;
  f.height = made.height; f.rampPow = made.pow;
  if (!made.land.length) return;
  f.land = made.land; f.landEdge = edges; f.bareLength = f.length;
  f.landing = Math.max(f.landing, made.land.length - 1);
  f.length = f.inRun + 1 + f.landing;
}

/** Builds the kicker f into a tunnel as high as a rider still flies in under its roof, whatever their speed. */
function growInto(fp: FeaturePlacer, b: number, f: Feature): void {
  const L = fp.sectionLength, lip = f.s + f.inRun, l = f.lateral, k = Math.floor(lip / L), cp = Math.cos(fp.pitchAt(lip));
  let into: Tunnel | null = null, mouth = Infinity;
  for (let q = Math.max(1, k - 1); q <= k + 1; q++) for (const t of fp.tunnels.tunnels(q, b)) {
    const m = mouthIn(fp, t);
    if (m.s > lip && m.s < mouth && m.s < lip + 40 && Math.abs(m.l - l) < 8) { into = t; mouth = m.s; }
  }
  if (!into) return;
  const y = groundAt(fp, b, lip, l, false, bareLine(lip - 60, 220)), y0 = y(lip), run = (y0 - y(lip - 6)) / (6 * cp), x = (mouth - lip) * cp;
  const roof = y(mouth) + fp.tunnels.at(into, into.routes[0]!, mouth).ht - HEADROOM;
  for (const H of INTO_MOUTH) {
    if (H <= f.height) return;
    const a = Math.atan(run + (2 * H) / (RAMP * cp)) + 0.09;
    if (GROWN.every((v) => y0 + H + x * Math.tan(a) - (4.905 * x * x) / (v * Math.cos(a)) ** 2 < roof)) { f.height = H; f.rampPow = 2; f.grown = true; return; }
  }
}

/** The flow hits lying in section k of face b. */
export function designFlow(fp: FeaturePlacer, k: number, b: number): Feature[] {
  const L = fp.sectionLength, out: Feature[] = [], reach: Feature[] = [], here = (f: Feature): boolean => Math.floor(f.s / L) === k;
  const touch = (f: Feature): boolean => out.some((g) => Math.abs(g.lateral - f.lateral) < (g.width + f.width) / 2 + 3 && g.s < f.s + f.length + 8 && f.s < g.s + g.length + 8);
  // (a tunnel of an even section may end in the next one, no other: from further up none reaches here)
  for (let q = Math.max(1, (k & 1) === 0 ? k - 2 : k - 1); q <= k + 1; q++) for (const t of fp.tunnels.tunnels(q, b)) {
    if (t.sb < k * L - 140 || t.sa > (k + 1) * L + 60) continue;
    // (only the half of its chain that lies here: the other may ask for tunnels sections away)
    const all: Feature[] = [];
    if (mouthIn(fp, t).s > k * L) all.push(...chainOf(fp, b, t, 0));
    if (t.sb < (k + 1) * L + 45) all.push(...chainOf(fp, b, t, 1));
    reach.push(...all);
    // (copies: each section numbers its own)
    const chain = all.filter(here).map((f) => ({ ...f }));
    if (chain.length && !chain.some(touch)) out.push(...chain);
  }
  out.push(...rimLines(fp, k, b, touch));
  out.push(...openLines(fp, k, b, [...out, ...reach]));
  // Every spot is taken: now the kickers are built up on theirs.
  const near = [...out, ...reach.filter((r) => !here(r))];
  for (const f of out) grow(fp, b, f, near);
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
