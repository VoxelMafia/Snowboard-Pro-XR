import { LAND_HALF } from '../terrain/BackcountryKickers';
import { BAND, type Feature, type FeaturePlacer } from '../terrain/FeaturePlacer';
import { CLEAR_AT, GROWN, GROWN_INTO, HEIGHTS, LAND_BANK, LAND_OFF, LAND_TOP, RAMP, TRACK, WIDTH } from '../terrain/FlowLines';
import { shapeLanding } from '../terrain/KickerLanding';
import type { HitDef, JumpDef, PillowsDef, RollDef, TubeDef } from './Line';
import type { LinePlan } from './LinePlan';
import type { WayPlan } from './WayPlan';

/** Length of one tube, m; a jump's landing and the banks beside it where it says nothing, m. */
export const PIECE = 10;
/** Length of one tier of pillows, m (the forest's own). */
const TIER = 9;
const ROOM = 48, EDGES: readonly [number, number] = [6, 6];
/** Snow of a kicker past its landing (FlowLines keeps as much), m, and the wedge that stands where no landing fits. */
const BARE = 30, SMALL = HEIGHTS[2]!;

const blank = (kind: Feature['kind'], s: number, lateral: number, length: number, width: number, height: number): Feature => ({
  kind, id: 0, s, lateral, length, width, height, inRun: 0, deck: 0, landing: 0, knuckleHeight: 0, count: 0, side: 1,
  topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true, dream: true,
});

/** A new hit of a line: the first metre of it down the side, and where it stands. */
export interface Placed { def: HitDef; way: WayPlan; s: number; l: number; /** Its number among the line's hits. */ n: number }

/** All new hits of a line with the place each begins at. */
export function placed(plan: LinePlan): Placed[] {
  const out: Placed[] = [];
  for (const way of plan.ways) for (const def of way.def.hits ?? []) {
    const s = def.kind === 'jump' ? def.lip - RAMP - TRACK : def.s, at = def.kind === 'jump' ? def.lip : def.s;
    out.push({ def, way, s, l: plan.centre + way.off(at) + (def.off ?? 0), n: out.length });
  }
  return out;
}

/** Builds one: a list, for a line of tubes is a piece of rail every PIECE metres. */
export function build(fp: FeaturePlacer, h: Placed): Feature[] {
  switch (h.def.kind) {
    case 'jump': return [jump(fp, h.def, h)];
    case 'tube': return tubes(h.def, h);
    case 'roll': return [roll(h.def, h)];
    case 'pillows': return [pillows(fp, h.def, h)];
  }
}

/** Gives the hits their ids (section k, band b): a number of their own, out of the way of all others'. */
export function number(list: readonly Feature[], b: number, n: number): void {
  let line = 0;
  list.forEach((f, i) => {
    f.id = 2 ** 49 + (n * 64 + i) * 65536 + (b + 32768);
    if (f.kind !== 'rail') return;
    if (f.piece === 0) line = f.id;
    f.line = line;
  });
}

/** The band a lateral lies in, and so the section that keeps a hit. */
export const bandOf = (l: number): number => Math.round(l / BAND);

/** Heights down lateral l with all that lay there before the line and the line's own snow. */
export function snowDown(fp: FeaturePlacer, s0: number, s1: number, l: number): (s: number) => number {
  const b = bandOf(l), L = fp.sectionLength, near: Feature[] = [];
  for (let k = Math.max(1, Math.floor(s0 / L) - 1); k <= Math.floor(s1 / L); k++) for (let c = b - 1; c <= b + 1; c++) for (const f of fp.section(k, c)) {
    if (!f.dream && f.kind !== 'rail' && f.kind !== 'box' && f.kind !== 'glade' && f.s < s1 && f.s + f.length > s0 && Math.abs(l - f.lateral) < f.width / 2 + 45) near.push(f);
  }
  const kept = new Map<number, number>();
  return (s) => {
    const q = Math.round(2 * s), at = q / 2;
    let h = kept.get(q);
    if (h === undefined) {
      h = fp.runY(at) + fp.groundOffset(at, l);
      for (const f of near) if (at > f.s && at < f.s + f.length) h += fp.heightAt(f, at - f.s, l);
      kept.set(q, h);
    }
    return h;
  };
}

/** A kicker, as big as its spot takes, with the landing that wedge needs (the slope's own flow jumps are built the same way: FlowLines.grow). */
function jump(fp: FeaturePlacer, d: JumpDef, { l }: Placed): Feature {
  const lip = d.lip, room = d.room ?? ROOM, edges = d.edges ?? EDGES, f = blank('stepDown', lip - RAMP - TRACK, l, 0, WIDTH, SMALL);
  f.inRun = TRACK + RAMP; f.runIn = TRACK; f.rampPow = 2; f.deck = 1; f.landing = BARE;
  const foot = lip + 1 + Math.max(BARE, room), snow = (at: number): ((s: number) => number) => {
    const bare = snowDown(fp, lip - 60, lip + 160, at);
    return (s) => bare(s) + fp.landingSnow(s, at, s - lip, foot - s);
  };
  const made = shapeLanding(snow(l), [snow(l - LAND_OFF), snow(l + LAND_OFF)], Math.cos(fp.pitchAt(lip)), lip, RAMP, HEIGHTS[3]!, room, Math.min(LAND_TOP, LAND_BANK * Math.min(edges[0], edges[1])), GROWN, GROWN_INTO, CLEAR_AT, Infinity);
  if (made) {
    f.height = made.height; f.rampPow = made.pow;
    if (made.land.length) {
      f.land = made.land; f.landEdge = edges; f.bareLength = f.inRun + 1 + BARE;
      f.width = Math.max(f.width, 2 * (LAND_HALF + Math.max(edges[0], edges[1])));
      f.landing = Math.max(BARE, made.land.length - 1);
    }
  }
  f.length = f.inRun + 1 + f.landing;
  return f;
}

function tubes(d: TubeDef, { l }: Placed): Feature[] {
  const out: Feature[] = [], turn = (d.turn ?? 0) / d.pieces;
  for (let j = 0; j < d.pieces; j++) {
    // (the first is drifted in: the board slides on without a hop)
    const f = blank('rail', d.s + j * PIECE, l + turn * (j + 0.5), PIECE, 1.2, 0);
    f.topStart = j === 0 ? 0.15 : 0.6; f.topEnd = j === d.pieces - 1 ? 0.45 : 0.6;
    f.skew = turn; f.piece = j; f.pieces = d.pieces; f.look = d.look ?? 'tubeOrange';
    out.push(f);
  }
  return out;
}

const roll = (d: RollDef, { l }: Placed): Feature => blank('roller', d.s, l, d.length, d.width ?? 9, d.height);

function pillows(fp: FeaturePlacer, d: PillowsDef, { l }: Placed): Feature {
  const length = d.tiers * TIER, y = snowDown(fp, d.s, d.s + length, l), fall = (y(d.s) - y(d.s + length)) / length;
  // (the steeper the hill, the taller the pillows can be before their tops lean back up it: ForestFace)
  const f = blank('pillows', d.s, l, length, d.width ?? 13, d.height ?? Math.min(2.9, Math.max(1.5, (fall - 0.05) * TIER * 0.5)));
  f.count = d.tiers * 2; f.tiers = d.tiers;
  return f;
}
