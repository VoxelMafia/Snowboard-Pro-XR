import { expect, it } from 'vitest';
import { trackOn } from '../../src/campaign/Tracks';
import { APART, LAST, type LineDef, type SplitDef } from '../../src/dream/Line';
import { PIECE, placed } from '../../src/dream/LineHits';
import { EDGE, HALF, type LinePlan } from '../../src/dream/LinePlan';
import { LINES, lineOf } from '../../src/dream/Lines';
import { LIGHT_AFTER, lightOf, lightOff } from '../../src/dream/SplitLights';
import type { WayPlan } from '../../src/dream/WayPlan';
import { BAND, type Feature } from '../../src/terrain/FeaturePlacer';
import { pushFromIce } from '../../src/terrain/IceWalls';
import { HALLS } from '../../src/terrain/halls/Halls';
import { TUBE_W, type Tunnel } from '../../src/terrain/Tunnels';
import { type LineRide, rideLine, type RideWorld, rideWorld } from './lineRider';

/** Speed a line is read and measured at, m/s; the height of a rider's eyes, m. */
const PACE = 25, EYE = 1.7;
/** Room every way leaves to a wall of ice or rock, m. */
const WALL = 2.5;
/** Speeds a rider comes to a split with, m/s. */
export const ENTRY: readonly number[] = [18, 25, 32];

const plain = (f: Feature): Feature => ({ ...f, big: undefined });
/** (its floor is worked out when first asked for) */
const bored = (t: Tunnel): Tunnel => ({ ...t, prof: null });

/** What a way is called in a failed test. */
const nameOf = (plan: LinePlan, w: WayPlan): string => { const p = plan.def.parts[w.part]!; return `${p.part === 'split' ? p.name : `leg ${w.part}`}, ${w.def.kind}${w.def.level ? ` ${w.def.level}` : ''}`; };

/** One rider down one way, a few metres into the next part. `hands: false`: nobody steers. */
export function rideWay(w: RideWorld, plan: LinePlan, way: WayPlan, v: number, more: Parameters<typeof rideLine>[4] = {}): LineRide {
  const part = plan.def.parts[way.part]!, leg = plan.ways.find((a) => a.part === way.part - 1);
  // (a split in a hall is come to under the snow: from the top of the leg that leads in, and timed from where it parts)
  if (part.part === 'split' && part.hall && leg) {
    const r = rideLine(w, (s) => plan.centre + (s < way.from ? leg : way).off(s), leg.from, way.to, { v, ...more, marks: [way.from] });
    r.time -= r.passed[0]!;
    return r;
  }
  return rideLine(w, (s) => plan.centre + way.off(s), way.from, way.to, { v, ...more });
}

/** Everything the mountain has within reach of the line, section by section: hits, tunnels and walls. */
function around(w: RideWorld, plan: LinePlan): { k: number; b: number }[] {
  const out: { k: number; b: number }[] = [], c = w.features.bandOf(plan.centre), L = w.features.sectionLength;
  for (let k = Math.max(1, Math.floor(plan.from / L) - 1); k <= Math.floor(plan.to / L) + 1; k++) for (let b = c - 1; b <= c + 1; b++) out.push({ k, b });
  return out;
}

/**
 * What every dream line has to keep, as tests: call it inside a describe() with the side it runs down.
 * `rides: false` leaves out the slow ones (while a line is being laid out).
 */
export function lineRules(face: number, { rides = true }: { rides?: boolean } = {}): void {
  const def: LineDef = LINES.find((d) => d.face === face)!, plan = lineOf(face)!, now = rideWorld(), was = rideWorld({ halls: true });
  const splits = def.parts.flatMap((p, i) => (p.part === 'split' ? [{ p: p as SplitDef, i }] : [])), waysOf = (i: number): WayPlan[] => plan.ways.filter((w) => w.part === i);
  const moved = (s: number, l: number): number => (now.features as unknown as { lineSnow(s: number, l: number): number }).lineSnow(s, l);
  const height = (s: number, l: number): number => now.ground.heightLocal(s, l), open = (s: number, off: number): number => height(s, plan.centre + off);
  /** The snow, or the floor of the hall under it. */
  const walked = (s: number, off: number): number => {
    const T = now.features.tunnels, l = plan.centre + off, t = T.caveAt(s, l);
    return t ? T.floorAt(t, s, height, l) : height(s, l);
  };
  /** What way `w` rides on: the snow, or the floor of the tunnel it runs through. */
  const ridden = (w: WayPlan, s: number): number => {
    if (w.def.level === 'under' && now.features.tunnels.caveAt(s, plan.centre + w.off(s))) return walked(s, w.off(s));
    const h = open(s, w.off(s)), T = now.features.tunnels, l = plan.centre + w.off(s), t = w.def.level === 'under' ? T.around(s, l, [])[0] : undefined;
    return t && s >= t.sa && s <= t.sb && Math.abs(T.at(t, t.routes[0]!, s).c - l) < TUBE_W ? Math.min(h, T.floorAt(t, s, height, l, t.routes[0]!)) : h;
  };

  it('is one line: every part begins where the one before it ends, and it always goes down', () => {
    for (let i = 0; i < def.parts.length; i++) {
      const ways = waysOf(i), next = i + 1 < def.parts.length ? waysOf(i + 1) : [];
      expect(new Set(ways.map((w) => w.from)).size, `part ${i} begins at one place`).toBe(1);
      expect(new Set(ways.map((w) => w.to)).size, `part ${i} ends at one place`).toBe(1);
      for (const a of ways) for (const b of next) { expect(b.from).toBe(a.to); expect(Math.abs(b.off(b.from) - a.off(a.to)), `${nameOf(plan, a)} into ${nameOf(plan, b)}`).toBeLessThan(4); }
      for (const w of ways) for (let s = w.from; s < w.to - 1; s++) {
        expect(Math.abs(w.off(s + 1) - w.off(s)), `${nameOf(plan, w)} turns too hard at ${s}`).toBeLessThan(0.6);
      }
    }
    // (a big or a wild way may climb a hit on the way: that they keep their speed is for the rides to show)
    for (const w of plan.ways) for (let s = w.from; s < w.to - 40; s += 10) expect(ridden(w, s) - ridden(w, s + 40), `${nameOf(plan, w)} does not fall at ${s}`).toBeGreaterThan(w.def.kind === 'calm' ? 2 : -4);
  });

  it('parts into two or three ways, one of them calm, that a rider can tell apart', () => {
    expect(splits.length).toBeGreaterThan(0);
    for (const { p, i } of splits) {
      const ways = waysOf(i);
      expect(ways.length, p.name).toBeGreaterThanOrEqual(2);
      expect(ways.length, p.name).toBeLessThanOrEqual(3);
      expect(ways.filter((w) => w.def.kind === 'calm').length, `${p.name}: calm ways`).toBe(1);
      expect(new Set(ways.map((w) => w.def.kind)).size, p.name).toBe(ways.length);
      for (const a of ways) for (const b of ways) {
        if (a === b) continue;
        let most = 0;
        for (let s = a.from; s < a.to; s += 5) most = Math.max(most, Math.abs(a.off(s) - b.off(s)));
        expect(most > 10 || (a.def.level !== undefined && a.def.level !== b.def.level), `${p.name}: ${a.def.kind} and ${b.def.kind} are the same way`).toBe(true);
      }
    }
  });

  it('shows a split in time: its lights first, then its ways, and a rider who changes over still gets there', () => {
    for (const { p, i } of splits) {
      const ways = waysOf(i), at = ways[0]!.from, last = p.last ?? LAST;
      /** Is one of `spots` (s, off) in sight, `up` metres over the snow, from anywhere a rider comes by in the second after `from`? */
      const inSight = (from: number, spots: (l: number) => readonly (readonly [number, number])[], up: number, what: string): void => {
        const snow = p.hall ? walked : open;
        // (from every way a rider may be on there: that can be a split of its own)
        const on = plan.ways.filter((w) => w.from <= from && w.to > from), ls = on.length ? on.map((w) => w.off(from)) : [ways[0]!.off(at)];
        for (const l of ls) {
          let seen = false;
          for (let a = from; a <= from + PACE && !seen; a += 5) for (const [s, off] of spots(a)) {
            const y0 = snow(a, l) + EYE, y1 = snow(s, off) + up;
            seen = true;
            for (let t = 0.04; t < 1 && seen; t += 0.04) seen = snow(a + (s - a) * t, l + (off - l) * t) < y0 + (y1 - y0) * t;
            if (seen) break;
          }
          expect(seen, `${what} is not seen from ${from.toFixed(0)}, ${l.toFixed(0)}`).toBe(true);
        }
      };
      for (const w of ways) {
        const left = ways.filter((o) => o.off(at + 45) < w.off(at + 45)).length - (ways.length - 1) / 2;
        // The light of a way runs along with the rider from its beginning: some of its next 20 to 60 m is in sight.
        inSight(Math.max(plan.from, at - lightOf(plan, i) + 10), (a) => [20, 30, 40, 50, 60].map((d) => [a + d, lightOff(plan, w, left, a + d)] as const), 0.1, `the light of ${nameOf(plan, w)}`);
        // It flows: over any 5 m it turns no harder than a board carves (a 12 m radius at the least).
        for (let s = Math.max(plan.from, at - lightOf(plan, i)); s < at + LIGHT_AFTER; s++) {
          const x = (d: number): number => lightOff(plan, w, left, s + d);
          expect(Math.abs(x(2.5) - 2 * x(0) + x(-2.5)) / 6.25, `the light of ${nameOf(plan, w)} has a corner at ${s}`).toBeLessThan(1 / 12);
          // (nor in steps from row to row, which would show as a saw's edge)
          expect(Math.abs(x(1.25) - 2 * x(0) + x(-1.25)), `the light of ${nameOf(plan, w)} is jagged at ${s}`).toBeLessThan(0.12);
        }
        // The way itself, some of its first 60 m, while a rider can still change over.
        // (into a hall the lights lead alone: its own mouths show them from inside)
        // (and one that simply runs straight on has not to be looked for)
        const straight = Math.abs(w.off(at + 60) - w.off(at)) < HALF / 2 && Math.abs(w.off(at + 60) - w.off(at + 30)) < HALF / 2;
        if (!p.hall && !straight) inSight(Math.max(plan.from, at - last * PACE), () => [10, 20, 30, 40, 50, 60].map((d) => [at + d, w.off(at + d)] as const), 1, nameOf(plan, w));
        // Changing over: from `last` seconds before the split to a second after it, at the pace steering takes sideways (45 m in 3.6 s).
        const there = Math.min(w.to, at + PACE);
        for (const o of ways) expect(Math.abs(o.off(there) - w.off(there)), `${p.name}: from ${o.def.kind} over to ${w.def.kind}`).toBeLessThan((last + 1) * 12);
      }
    }
  });

  it('moves nothing: every hit, tunnel and wall is there as it was, on the snow it was laid on', () => {
    for (const { k, b } of around(now, plan)) {
      const at = `section ${k}, band ${b}`, a = now.features.section(k, b).filter((f) => !f.dream), o = was.features.section(k, b);
      expect(a.map(plain), at).toEqual(o.map(plain));
      expect(now.features.tunnels.tunnels(k, b).filter((t) => !t.dream).map(bored), at).toEqual(was.features.tunnels.tunnels(k, b).map(bored));
      expect(now.features.iceWalls(k, b), at).toEqual(was.features.iceWalls(k, b));
      const same = (s: number, l: number, what: string): void => { expect(Math.abs(moved(s, l)), `${at}: snow moved under a ${what} at ${s.toFixed(0)}, ${(l - plan.centre).toFixed(0)}`).toBeLessThan(0.05); };
      for (const f of o) {
        // (trees stand on any snow; a rail's snow is its approach, itself and where riders come off it)
        if (f.kind === 'glade') continue;
        const wide = f.width / 2 + Math.abs(f.skew ?? 0) / 2;
        for (let u = f.kind === 'rail' || f.kind === 'box' ? -4 : 0; u <= f.length; u += 4) for (const x of [-1, -0.5, 0, 0.5, 1]) same(f.s + u, f.lateral + x * wide, f.kind);
      }
      for (const t of now.features.tunnels.tunnels(k, b)) for (let s = t.sa - 10; s <= t.sb + 10; s += 4) for (const x of [-1, 0, 1]) same(s, t.l + x * now.features.tunnels.sideOf(t), 'tunnel');
    }
  });

  it('stands its arches over open ground: no hit is lifted by one, and no tunnel is near', () => {
    const T = now.features.tunnels;
    for (const { k, b } of around(now, plan)) for (const a of T.tunnels(k, b)) if (a.dream) {
      const at = `arch at ${a.sa}`, side = T.sideOf(a);
      for (let q = k - 1; q <= k + 1; q++) {
        for (const f of was.features.section(q, b)) {
          // (the gully it spans, and trees)
          if (f.kind === 'couloir' || f.kind === 'glade' || f.s + f.length < a.sa || f.s > a.sb) continue;
          expect(Math.abs(f.lateral - a.l) - f.width / 2 - Math.abs(f.skew ?? 0) / 2, `${at}: a ${f.kind} at ${f.s.toFixed(0)}, ${(f.lateral - plan.centre).toFixed(0)}`).toBeGreaterThan(side - 3);
        }
        for (const t of was.features.tunnels.tunnels(q, b)) expect(t.sa > a.sb + 24 || t.sb < a.sa - 24 || Math.abs(t.l - a.l) > side + T.sideOf(t), `${at}: by the tunnel at ${t.sa.toFixed(0)}`).toBe(true);
      }
    }
  });

  it('keeps every way clear of the walls of ice and rock: nobody who follows one runs into them', () => {
    const wrong: string[] = [], push = new Float64Array(2);
    for (const w of plan.ways) for (let s = w.from; s <= w.to; s++) {
      const l = plan.centre + w.off(s), k = Math.floor(s / 260), b = Math.round(l / BAND);
      // (whoever is in a hall has the walls high over their head, as main.ts has it)
      if (now.features.tunnels.caveAt(s, l) && open(s, w.off(s)) - ridden(w, s) > 6) continue;
      // (a wall may stand out over the seam to the next band)
      for (let c = b - 1; c <= b + 1; c++) if (pushFromIce(now.features.iceWalls(k, c), s, l, ridden(w, s), WALL, height, push) > 0) { wrong.push(`${nameOf(plan, w)} at ${s}, ${w.off(s).toFixed(0)}`); s += 20; break; }
    }
    expect(wrong).toEqual([]);
  });

  it('puts its new hits on free ground, and leaves the ways out and the tracks alone', () => {
    const roads = now.features, tubes = was.features.tunnels;
    /** How far lateral l stays off the ice of a tunnel's ways between s and end, m. */
    const clearOf = (t: Tunnel, l: number, s: number, end: number): number => {
      let by = Infinity;
      for (const r of t.routes) for (let u = Math.max(t.sa, s - 4); u <= Math.min(t.sb, end + 4); u += 2) { const q = tubes.at(t, r, u); by = Math.min(by, Math.abs(q.c - l) - q.w); }
      return by;
    };
    for (const { def: h, l, s, way } of placed(plan)) {
      const at = `${h.kind} at ${s.toFixed(0)}, ${(l - plan.centre).toFixed(0)}`, k = Math.floor(s / 260), b = Math.round(l / BAND), own = now.features.section(k, b).filter((f) => f.dream && f.s >= s - 0.1 && f.s < s + (h.kind === 'tube' ? h.pieces * PIECE - 1 : 1) && Math.abs(f.lateral - l) < 12 + Math.abs(h.kind === 'tube' ? h.turn ?? 0 : 0));
      expect(own.length, `${at}: built`).toBe(h.kind === 'tube' ? h.pieces : 1);
      const a = own[0]!, z = own[own.length - 1]!, end = z.s + z.length, half = Math.max(...own.map((f) => f.width / 2 + Math.abs(f.lateral - l)));
      expect(Math.floor(end / 260), `${at}: lies in one section`).toBe(k);
      expect(Math.abs(l - roads.bandCenter(b)) + half, `${at}: lies in one band`).toBeLessThan(BAND / 2);
      if (h.kind === 'jump') expect(a.height, `${at}: lands softly`).toBeGreaterThan(1);
      for (const f of own) expect(roads.blocked(f), `${at}: on a road or a ridge`).toBe(false);
      for (let u = s - 10; u <= end + 10; u += 10) { expect(trackOn(u, l), `${at}: on a track`).toBe(null); expect(now.shape.wayOff(u, l), `${at}: in a way out`).toBeGreaterThan(half + 9); }
      for (let q = Math.max(1, k - 1); q <= k + 1; q++) for (let c = b - 1; c <= b + 1; c++) {
        for (const f of was.features.section(q, c)) {
          // (a stand of trees, and the walls of a gully, may have a hit between them)
          if (f.kind === 'glade' || f.kind === 'couloir' || f.kind === 'halfpipe') continue;
          const by = Math.abs(f.lateral - l) - f.width / 2 - half - Math.abs(f.skew ?? 0) / 2;
          expect(by > 0 || f.s > end || f.s + f.length < s, `${at}: on a ${f.kind} at ${f.s.toFixed(0)}, ${(f.lateral - plan.centre).toFixed(0)}`).toBe(true);
        }
        for (const t of was.features.tunnels.tunnels(q, c)) expect(t.sa > end + 4 || t.sb < s - 4 || clearOf(t, l, s, end) > half + 4 || way.def.level === 'over', `${at}: over a tunnel at ${t.sa.toFixed(0)}`).toBe(true);
        for (const w of was.features.iceWalls(q, c)) for (const x of w.blocks) expect(Math.abs(x.l - l) - x.r > half - 1 || x.s - x.r > end + 12 || x.s + x.r < s - 12, `${at}: by a wall at ${x.s.toFixed(0)}, ${(x.l - plan.centre).toFixed(0)}`).toBe(true);
      }
    }
    // Trees of its own keep off every way.
    const t = def.trees ?? [];
    for (let i = 0; i < t.length; i += 3) for (const w of plan.ways) if (t[i]! > w.from && t[i]! < w.to) expect(Math.abs(t[i + 1]! - w.off(t[i]!)), `a tree at ${t[i]}, ${t[i + 1]} on ${nameOf(plan, w)}`).toBeGreaterThan((w.def.half ?? HALF) - EDGE / 2);
  });

  it('goes into its hall by the hall\'s own mouth, and out by those of its ways', () => {
    for (const { p, i } of splits) if (p.hall) {
      const hall = HALLS.find((h) => Math.abs(h.in.l - plan.centre) < 100 && h.in.s > plan.from && h.in.s < waysOf(i)[0]!.to)!, leg = waysOf(i - 1)[0]!;
      expect(Math.abs(plan.centre + leg.off(hall.in.s) - hall.in.l), `${p.name}: in`).toBeLessThan(6);
      for (const o of hall.outs) expect(Math.abs(plan.centre + waysOf(i).find((w) => w.def.kind === o.way)!.off(o.s) - o.l), `${p.name}: out, ${o.way}`).toBeLessThan(1);
    }
  });

  if (!rides) return;

  it('rides: slow and fast, every way of a split without a fall, and all of them out within two seconds', () => {
    const rows: string[] = [], wrong: string[] = [];
    for (const { p, i } of splits) for (const v of ENTRY) {
      const times: number[] = [];
      for (const w of waysOf(i)) {
        const r = rideWay(now, plan, w, v);
        rows.push(`${nameOf(plan, w).padEnd(28)} in ${v}  ${r.time.toFixed(1)} s, out ${r.out.toFixed(0)}, slowest ${r.slowest.toFixed(0)}, hits ${r.hits.length}, wide ${r.wide.toFixed(0)} at ${r.wideAt.toFixed(0)}, falls ${r.falls.map((f) => `${f.s.toFixed(0)} ${f.why}`).join('; ') || '-'}`);
        if (!(r.time > 0)) wrong.push(`${nameOf(plan, w)} at ${v}: never gets there`);
        if (r.falls.length) wrong.push(`${nameOf(plan, w)} at ${v}: falls at ${r.falls.map((f) => f.s.toFixed(0)).join(', ')}`);
        if (r.slowest < 9) wrong.push(`${nameOf(plan, w)} at ${v}: slows to ${r.slowest.toFixed(0)}`);
        times.push(r.time);
      }
      const apart = Math.max(...times) - Math.min(...times);
      if (!(apart <= APART)) wrong.push(`${p.name} at ${v}: ${apart.toFixed(1)} s apart`);
    }
    expect(wrong, rows.join('\n')).toEqual([]);
  }, 600000);

  it('rides from its first metre to its last down the calm ways without a jump', () => {
    const calm = def.parts.map((_, i) => waysOf(i).find((w) => w.def.kind === 'calm') ?? waysOf(i)[0]!), at = (s: number): number => plan.centre + (calm.find((w) => s < w.to) ?? calm[calm.length - 1]!).off(s);
    const r = rideLine(now, at, plan.from, plan.to - 5, { v: 12, pop: false });
    const row = `${r.time.toFixed(0)} s, slowest ${r.slowest.toFixed(0)}, pace ${r.pace.join(' ')}, falls ${r.falls.map((f) => `${f.s.toFixed(0)} ${f.why}`).join('; ')}`;
    expect(r.falls.length, row).toBe(0);
    expect(r.slowest, row).toBeGreaterThan(8);
  }, 600000);
}
