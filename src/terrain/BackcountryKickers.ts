import type { Feature, FeaturePlacer } from './FeaturePlacer';
import { FREE_LINES } from './FreerideDesigner';

declare module './FeaturePlacer' {
  interface Feature {
    /** Half width of the kicker's wedge, metres, where a track sets it (else wedgeHalf works it out). */
    wedge?: number;
  }
}

/**
 * Backcountry kickers: the jumps a crew shovels for a film day. A packed run-in track cut into
 * the powder, a wedge of snow at its end, and nothing behind it but the mountain falling away
 * into untouched deep snow.
 *
 * Nobody builds one on a flat: they stand where the ground already wants to throw you, on a
 * rollover where the slope breaks away below the lip (under a bench, below a crest, at the top
 * of a steeper pitch), and as square to the fall line as the face allows. The faces are already
 * laid out in four lines of natural hits, so the kickers go on the open ground between those
 * lines: each section is searched there for the spots where the slope steepens most, and the
 * best few that are free get a kicker, sized by how steep the landing under it is. Where the
 * ground leans across, the crew has dug the run-in into the hill and built the take-off level.
 * In a wood the trees keep off its footprint, which leaves a run-in lane and a landing clearing
 * between the trunks.
 *
 * Everything here reads only the seed-made landforms (never baked heights), so the picture
 * thread and the game lay the very same kickers.
 */

/** At most this many in one 260 m section of one face. */
export const KICKERS_PER_SECTION = 5;

/** Candidate rows down each corridor of a section. */
const ROWS = 28;
/**
 * Where a crew may look for a spot, across a face from its centre: every 8 m from just inside one edge to the
 * seam with the next face (a spot wanders a little). Whatever open ground is left between the
 * lines, their hits, trees and drops, a kicker can stand in it; nothing already there moves.
 */
export const COLUMNS: readonly number[] = Array.from({ length: 24 }, (_, i) => -88 + 8 * i);
const WANDER = 2.5;
/** How far past its own face a seam kicker's snow can reach (FeaturePlacer looks there too). */
export const SEAM_REACH = 16;
/** Lip positions within a section (the run-in above and the landing below stay inside it). */
const LIP_FROM = 50, LIP_TO = 222;
/** A footprint starts clear of the last section's run-outs and ends clear of the next one's hits. */
const TOP_CLEAR = 14, END_CLEAR = 6;
/** How much the slope must steepen across the lip (rise per metre) to be worth a kicker. */
const MIN_BREAK = 0.015;
/** The smallest wedge worth shovelling, metres. */
const MIN_H = 2.4;
/**
 * Sidehill limits, rise per metre across. This mountain is ridged from top to bottom, so hardly
 * any ground lies level: under the take-off the crew digs it level (see FeaturePlacer.kickerHeight),
 * and the landing may lean as far as a rider can still take it square.
 */
const MAX_TILT = 0.45, MAX_LANDING_TILT = 0.35;
/** The steepest approach a booter is built on (rise per metre, about 44 degrees). */
const MAX_APPROACH = 0.95;

/**
 * The wedge: ramp length per metre of lip height, steepest first. A lip about 27 degrees over
 * the slope where the landing can take it, 22 or 17 where the ground below is mellower.
 */
export const RAMPS: readonly number[] = [3, 4, 5.5];
/**
 * How far the lip points up out of the horizon (rise per metre), steepest first: the way a crew
 * builds on a steep face, a short steep wedge so the take-off still kicks the rider up into the sky.
 */
const LIP_UP: readonly number[] = [0.05, -0.05, -0.15];
/** Ramp length per metre of height that makes the lip point `up` on an approach of `grade`. */
const rampFor = (grade: number, up: number): number => Math.max(2, Math.min(6.5, 2 / (grade + up)));

/** The ground under the flight is read every STEP metres, FAR metres out from the lip. */
const STEP = 2, FAR = 96;
/** Flown at these speeds (m/s) before it is built; the snow must take each within these limits (m/s into the slope). */
const SPEEDS: readonly number[] = [10, 15, 20], INTO: readonly number[] = [10, 10.5, 12.5];
const G = 9.81, DT = 0.02;
/** The shortest landing a kicker keeps to itself, metres past the lip. */
const MIN_LANDING = 26;
/** How much taller than designed a crew tries to stack a wedge (first that still lands). */
const BUILD_UP: readonly number[] = [2, 1.75, 1.5, 1.3, 1.15];

/** Relief under the flight line, relative to the lip (scratch, refilled per spot). */
const under = new Float64Array(FAR / STEP + 1);
/** Where the last flight() came down, metres along the run from the lip. */
let cameDown = 0;

/**
 * Flies the rider off the lip at v and returns how hard the snow is hit (speed into the slope,
 * m/s; Infinity if the flight outruns the ground that was read). `rise` is the lip's own slope
 * along the run, sp and cp the run's pitch.
 */
function flight(v: number, rise: number, H: number, sp: number, cp: number): number {
  const a = Math.atan(rise / cp), vx = v * Math.cos(a);
  let vy = v * Math.sin(a), x = 0, y = H;
  for (let t = 0; t < 8; t += DT) {
    vy -= G * DT; x += vx * DT; y += vy * DT;
    const ds = x / cp, i = ds / STEP, i0 = Math.floor(i);
    if (i0 >= under.length - 1) return Infinity;
    const fall = under[i0 + 1]! - under[i0]!;
    if (ds > 1 && y <= -ds * sp + under[i0]! + fall * (i - i0)) {
      // (a little further and he would meet the next stretch of ground: the flatter of the two counts)
      const next = i0 + 2 < under.length ? under[i0 + 2]! - under[i0 + 1]! : fall;
      const gs = (Math.max(fall, next) - STEP * sp) / (STEP * cp);
      cameDown = ds;
      return Math.abs((-gs * vx + vy) / Math.hypot(gs, 1));
    }
  }
  return Infinity;
}

/** Builds each kicker of `laid` up to its bigger size (Feature.big) where `free` says its ground is open. */
export function growKickers(laid: Feature[], free: (f: Feature, self: Feature) => boolean): void {
  for (const f of laid) {
    const bigs = f.big;
    if (!bigs) continue;
    f.big = undefined;
    for (const big of bigs) if (free(big, f)) { Object.assign(f, big, { big: undefined, id: f.id }); break; }
  }
}

interface Spot { lip: number; l: number; score: number; q: number }

/**
 * Lays section k of face b its kickers, best spot first. `free` answers whether a footprint is
 * clear of everything laid so far, `seam` whether the next face's hits leave it room (dear: it may
 * lay that face out, so only what would be built asks); a kicker that passes is handed to `take`.
 */
export function designKickers(fp: FeaturePlacer, k: number, b: number, free: (f: Feature) => boolean, seam: (f: Feature) => boolean, take: (f: Feature) => void): void {
  const L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b);
  const rnd = (i: number): number => (fp.bandRand(b, 0x400000 + k * 4096 + i) >>> 8) / 16777216;
  const R = (s: number, l: number): number => fp.laidOffset(s, l);
  const tilt = (s: number, l: number): number => Math.abs(R(s, l + 6) - R(s, l - 6)) / 12;
  const spots: Spot[] = [];
  for (let i = 0; i < ROWS; i++) for (let j = 0; j <= COLUMNS.length; j++) {
    const q = i * (COLUMNS.length + 1) + j;
    // (the lip stands on a whole metre: a terrain vertex carries its full height)
    const lip = Math.round(s0 + LIP_FROM + (i + rnd(q)) * ((LIP_TO - LIP_FROM) / ROWS));
    // (the last column is the natural line down the face, the open fall line most riders take)
    const l = j === COLUMNS.length ? fp.corridorCenter(lip, b) + (2 * rnd(q + 1024) - 1) * 4 : bc + COLUMNS[j]! + (2 * rnd(q + 1024) - 1) * WANDER;
    // A dream spot is read off the terrain and the way riders flow down it, not off the gaps:
    // - a real rollover: the snow falls away under the flight much faster than on the approach,
    // - a landing that keeps falling long after the knuckle (no flat bottom to slam into),
    // - fed by the flow: on or right beside a line riders take, or the face's natural fall line.
    // (reading the ground is what costs here: each spot is read only as far as it still may do)
    const here = R(lip, l), above = (R(lip - 16, l) - here) / 16;
    // A booter is built where the approach is gentle enough for its lip to point up into the sky
    // (on a 35-degree face a wedge is only a bump nobody sees): the fall of the approach, run and
    // landforms together, rise per metre.
    const grade = Math.tan(fp.pitchAt(lip)) + above;
    if (grade > MAX_APPROACH) continue;
    const knuckle = R(lip + 30, l), below = (here - knuckle) / 30;
    if (below - above < MIN_BREAK) continue;
    const brk = below - Math.max(above, (R(lip - 32, l) - here) / 32);
    if (brk < MIN_BREAK) continue;
    const on = (knuckle - R(lip + 60, l)) / 30;
    const runout = Math.min(1, on / Math.max(0.05, 0.7 * below));
    if (runout < 0.2) continue;
    let line = Math.abs(l - fp.corridorCenter(lip, b));
    for (const x of FREE_LINES) line = Math.min(line, Math.abs(l - bc - x));
    const flow = Math.max(0, 1 - line / 24);
    spots.push({ lip, l, score: brk * runout + 0.05 * flow + 0.01 * rnd(q + 2048), q });
  }
  spots.sort((a, c) => c.score - a.score);
  let placed = 0;
  for (const c of spots) {
    if (placed >= KICKERS_PER_SECTION) break;
    const l = c.l, lip = c.lip;
    // Not on a real sidehill, at the take-off or where the flight comes down.
    if (tilt(lip - 2, l) > MAX_TILT || tilt(lip + 22, l) > MAX_LANDING_TILT) continue;
    const f: Feature = {
      kind: 'stepDown', id: 0, s: 0, lateral: l, length: 0, width: 0, height: 0, inRun: 0, deck: 1, landing: 0, knuckleHeight: 0,
      count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true, runIn: 0,
    };
    /** Gives f a wedge H high whose ramp is `per` metres long per metre of height; true if its ground is free. */
    const form = (g: Feature, H: number, per: number, landing: number): boolean => {
      const track = 8 + 1.5 * H, ramp = per * H;
      g.height = H; g.width = 8 + 1.8 * H; g.runIn = track; g.inRun = track + ramp; g.landing = landing; lengthen(g);
      g.s = lip - track - ramp; g.length = track + ramp + 1 + landing;
      // Its ground runs from the top of the run-in to past where the fastest rider comes down, all inside the section.
      return g.s >= s0 + TOP_CLEAR && g.s + g.length <= s0 + L - END_CLEAR;
    };
    const shape = (H: number, per: number, landing: number): boolean => form(f, H, per, landing) && free(f);
    // Room next: even the smallest kicker has to fit between what is there.
    const grade = Math.tan(fp.pitchAt(lip)) + (R(lip - 16, l) - R(lip, l)) / 16;
    if (!shape(MIN_H, rampFor(grade, LIP_UP[0]!), MIN_LANDING)) continue;
    const small = { ...f }, here = R(lip, l), above = (R(lip - 16, l) - here) / 16;
    const look = (): void => { for (let i = 0; i < under.length; i++) under[i] = i === 0 ? 0 : R(lip + i * STEP, l) - here; };
    look();
    // (laying the next face out designs kickers too, on the same scratch: the ground is read anew after it)
    const seamOpen = (): boolean => { const ok = seam(small) && seam(f); look(); return ok; };
    const below = -under[24 / STEP]! / 24, brk = below - above;
    // Size follows the landing: the harder the slope breaks away, the bigger the wedge it carries.
    const st = fp.stageAt(lip, l);
    // (big enough to read from a distance: a wedge a rider sees from the top of the pitch)
    const cap = st === 'steep' ? 5.5 : st === 'mellow' ? 3.6 : 4.5;
    const full = Math.min(cap, Math.max(MIN_H, (2.6 + 14 * brk + 4 * Math.max(0, below)) * (0.9 + 0.2 * rnd(c.q + 3072))));
    // Fly it before building it: slow, fast and flat out, the snow has to take the rider. Where
    // the full-size wedge would throw him too far or too hard, the crew builds a mellower lip,
    // then a smaller wedge.
    const pitch = fp.pitchAt(lip), sp = Math.sin(pitch), cp = Math.cos(pitch);
    let built = false;
    for (let t = 0; t < LIP_UP.length * 2 && !built; t++) {
      const per = rampFor(grade, LIP_UP[t % LIP_UP.length]!), H = t < LIP_UP.length ? full : MIN_H;
      if (t >= LIP_UP.length && full < MIN_H + 0.3) break; // (already the small one)
      let lands = true, reach = 0;
      for (let i = 0; i < SPEEDS.length && lands; i++) {
        lands = flight(SPEEDS[i]!, 2 / per - sp - above, H, sp, cp) <= INTO[i]!;
        reach = cameDown;
      }
      built = lands && shape(H, per, Math.max(MIN_LANDING, reach * 1.15 + 8)) && seamOpen();
      // How big the crew could stack it where the slope takes it: up to twice as high, the lip's
      // angle kept (a longer ramp), the lip where it is, the landing stretched downhill to where the
      // fastest rider comes down. Built only once everything else on the face is laid (growKickers),
      // so a bigger wedge never takes another hit's ground.
      if (built) for (const up of BUILD_UP) {
        if (f.big && f.big.length >= 3) break;
        const H2 = Math.min(cap * 2, H * up);
        if (H2 <= H + 0.2) continue;
        let ok = true, far = 0;
        for (let i = 0; i < SPEEDS.length && ok; i++) { ok = flight(SPEEDS[i]!, 2 / per - sp - above, H2, sp, cp) <= INTO[i]!; far = cameDown; }
        const big: Feature = { ...f, big: undefined };
        if (ok && form(big, H2, per, Math.max(f.landing, far * 1.15 + 8))) (f.big ??= []).push(big);
      }
    }
    if (!built) continue;
    f.id = 2 ** 43 + (k * 64 + placed) * 65536 + (b + 32768);
    take(f);
    placed++;
  }
}

/**
 * The big kicker at the head of a line (the way a film crew's line map starts every line, and a
 * contest venue opens with its jump at the top of the ridge): its run-in starts `top` metres into
 * the section at lateral l, and the whole of it (run-in, wedge and landing) fits in `room` metres.
 * As big as the snow below lands at 10, 15 and 20 m/s, 2.4 to 5.5 m; null where even the smallest
 * would not land or fit. The caller gives it its id.
 */
/** The shortest landing a line's head kicker keeps to itself, metres past the lip (the line's next hit starts just below). */
const HEAD_LANDING = 20;
/** The ground down a line, a metre at a time from the head kicker's run-in (designLineKicker). */
const lineG = new Float64Array(150);
export function designLineKicker(fp: FeaturePlacer, k: number, b: number, top: number, l: number, room: number): Feature | null {
  // (the ground down the line read once a metre: every size and lip is flown over the same snow)
  const s0 = k * fp.sectionLength, from = s0 + top;
  for (let m = 0; m < lineG.length; m++) lineG[m] = fp.laidOffset(from + m, l);
  const R = (s: number, _x: number): number => {
    const x = Math.max(0, Math.min(lineG.length - 1.001, s - from)), i = Math.floor(x);
    return lineG[i]! + (lineG[i + 1]! - lineG[i]!) * (x - i);
  };
  const f: Feature = {
    kind: 'stepDown', id: 0, s: s0 + top, lateral: l, length: 0, width: 0, height: 0, inRun: 0, deck: 1, landing: 0, knuckleHeight: 0,
    count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true, runIn: 0, head: true,
  };
  const pitch = fp.pitchAt(s0 + top + 40), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const cap = Math.min(5.5, Math.max(MIN_H, fp.stageAt(s0 + top + 40, l) === 'steep' ? 5.5 : fp.stageAt(s0 + top + 40, l) === 'mellow' ? 3.8 : 4.8));
  for (const H of [cap, (cap + MIN_H) / 2, MIN_H]) for (const up of LIP_UP) {
    // (a short track: the rider drops in from the line above, already moving)
    const track = 6 + H, lip = Math.round(s0 + top + track + 3 * H);
    const above = (R(lip - 16, l) - R(lip, l)) / 16, grade = Math.tan(pitch) + above, per = rampFor(grade, up);
    const ramp = per * H;
    if (track + ramp + 1 + HEAD_LANDING > room) continue;
    const at = s0 + top + track + ramp, here = R(at, l);
    for (let i = 0; i < under.length; i++) under[i] = i === 0 ? 0 : R(at + i * STEP, l) - here;
    // (its landing is kept to itself as far as a rider dropping in from the line above flies, 15 m/s;
    // a faster one still comes down soft, further on the line's own snow)
    let lands = true, reach = 0;
    for (let i = 0; i < SPEEDS.length && lands; i++) {
      lands = flight(SPEEDS[i]!, 2 / per - sp - above, H, sp, cp) <= INTO[i]!;
      if (i === 1) reach = cameDown;
    }
    const landing = Math.max(HEAD_LANDING, reach + 6);
    if (!lands || track + ramp + 1 + landing > room) continue;
    f.height = H; f.width = 8 + 1.8 * H; f.runIn = track; f.inRun = track + ramp; f.landing = landing; lengthen(f);
    f.length = track + ramp + 1 + landing;
    return f;
  }
  return null;
}

/** A built ramp runs this much longer than the one it was sized and flown as, its lip this share as steep. */
export const RAMP_LONGER = 1.35, LIP_KEEP = 0.89;
/** At the head of a line a little flatter still: whoever comes in at 20 m/s flies past its own landing, onto the line's next hits. */
const HEAD_KEEP = 0.78;
/** The shortest run-in track left once the ramp has grown up into it, m. */
const MIN_TRACK = 7;

/**
 * Grows the ramp uphill into its run-in track: the lip, the landing and the footprint stay put, the
 * transition gets long and smooth (gentler everywhere than the short one) and the lip a little
 * flatter, so the jump comes out a touch smaller and lands as softly.
 */
function lengthen(f: Feature): void {
  const ramp = f.inRun - f.runIn!, grow = Math.min((RAMP_LONGER - 1) * ramp, Math.max(0, f.runIn! - MIN_TRACK));
  f.runIn! -= grow;
  // (curve h = H (r/ramp)^p: its lip slope p H / ramp is LIP_KEEP of the short ramp's 2 H / ramp)
  f.rampPow = 2 * (f.head ? HEAD_KEEP : LIP_KEEP) * (ramp + grow) / ramp;
}

/** The straight lip at the top of a crew's transition, m: the last metres of a take-off do not bend, or they tip the rider backwards (a kick at the end). */
const LIP_STRAIGHT = 1.5;
/** Behind the lip the wedge is cut straight down, over this many metres. */
export const LIP_FACE = 0.35;

/**
 * The wedge along the run: 0 on the run-in track, one even bend up from it, then a short straight lip, cut
 * off behind it. The lip points where the curve h = height (r / ramp)^rampPow, which it was sized and flown
 * as, points at its end.
 */
export function kickerProfile(f: Feature, u: number): number {
  const r = u - f.runIn!, ramp = f.inRun - f.runIn!;
  if (r <= 0) return 0;
  if (r > ramp) return r < ramp + LIP_FACE ? f.height * (1 - (r - ramp) / LIP_FACE) : 0;
  // (a campaign track's own kickers keep the snow that medals, best runs and ghosts were ridden on, to the end: straight
  // from one whole metre of s to the next)
  if (f.wedge !== undefined) {
    const curve = (x: number): number => (x <= 0 ? 0 : f.height * (x / ramp) ** (f.rampPow ?? 2)), i = Math.floor(f.s + u) - f.s, a = curve(i - f.runIn!);
    return a + (curve(i + 1 - f.runIn!) - a) * (u - i);
  }
  // (`up` rise per metre at the lip; the bend is as long as brings the straight end up to it and to the height)
  const p = f.rampPow ?? 2, up = (p * f.height) / ramp, straight = Math.min(0.5 * (ramp / p), Math.max(LIP_STRAIGHT, (2 * ramp) / p - ramp)), bend = 2 * (ramp / p - straight), left = ramp - r;
  if (left <= straight) return f.height - up * left;
  const x = bend - (left - straight);
  return x <= 0 ? 0 : (up * x * x) / (2 * bend);
}

/** How much of a kicker's wedge stands `dl` metres off its middle, 0..1: all of it between its walls, which drop straight to the snow beside it. */
export function wedgeAcross(f: Feature, dl: number): number {
  const x = (wedgeHalf(f) - Math.abs(dl)) / wallFall(f);
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

/** A built landing's snow lies even this far to either side of the kicker's middle, m. */
export const LAND_HALF = 4.5;
/** Metres below the lip over which a landing opens out from the wedge's width to that. */
export const LAND_OPEN = 30;
/** Its sides ease off this much wider with every metre: slower, and on a cross slope it stands there as a wall; faster, and it rises like a step before whoever rides by. */
export const LAND_SIDES = 0.3;
/** The snow heaped up for f's landing v metres past its lip, along its middle, m. */
export function landingRise(f: Feature, v: number): number {
  const land = f.land;
  if (!land || v < 0 || v >= land.length - 1) return 0;
  const i = Math.floor(v);
  // (it comes up behind the wedge's cut face: whole at the lip it stood over it as a sharp comb)
  return (land[i]! + (land[i + 1]! - land[i]!) * (v - i)) * Math.min(1, v / LIP_FACE);
}

// --- Monster kickers ---------------------------------------------------------------------------

/**
 * Up to once a kilometre a face gives a section to one monster kicker (staggered from face to
 * face): of every three sections the first that will take one (too mellow, leaning across, or a
 * landform in every strip, and it is the next one's turn) gets it. 1..3 is the section's place in its three.
 */
export function monsterSlot(k: number, b: number): number {
  return k < 2 ? 0 : 1 + ((((k - b - 2) % 3) + 3) % 3);
}
/** Where it starts in its section, how long it is, and where its lip stands (metres along it). */
const M_START = 8, M_LEN = 246, M_LIP = 105;
/** Half widths of the shaped snow: the run-in track, the wedge, the landing; and how far it runs out into the face. */
export const M_TRACK = 8, M_WEDGE = 10, M_LAND = 16, M_EDGE = 28;
/** How far a monster's wedge walls fall away to the sides, metres. */
/** A monster wedge's side walls fall over the last M_WALL metres inside M_WEDGE (crisp, like a crew-cut kicker's). */
const M_WALL = 0.6;
/** The cut face under the lip, metres; the knuckle's first slope (rise per metre). */
const M_KNUCKLE = 0.25;
/**
 * The face under the lip: it drops from the lip down to the mountain over M_FACE metres, so the
 * landing starts at the level of the snow beside the wedge (a step-down gap, never a wall standing
 * in the snow beside the take-off).
 */
export const M_FACE = 3;
/** The run-out's slope is fitted to meet the mountain at the end, within these limits (rise per metre). */
const M_OUT_MIN = 0.12, M_OUT_MAX = 1.1;
/** The mellowest face a monster is built on: its run-in falls at least this much per metre. */
const M_STEEP = 0.36;
/** The furthest the shaped snow (the wedge aside) lies above or below the mountain, metres: a monster stands on a natural edge, it is not dug into a trench. */
const M_DIG = 10;
/** The most a monster's face may lean across (rise per metre, read 30 m to either side of its line). */
const M_LEAN = 0.25;
/** The steepest a landing is shaped (rise per metre of s, about 50 degrees where the face is steep): steeper does not hold snow. */
const M_LAND_MAX = 1;
/** A take-off: m/s along the lip, m/s of jump on top, the hardest it may land (m/s into the slope). */
type TakeOff = readonly [v: number, jump: number, into: number];
/** The take-offs a face is judged by, whether it takes a monster at all. */
const M_JUDGE: readonly TakeOff[] = [[14, 0, 13], [18, 0, 13], [22, 0, 14]];
/**
 * What riders really bring to a monster's lip, measured on the ridden physics at all 88 of them: v^2 = M_PULL times the
 * metres its run-in falls, from a slow start, M_FAST (m^2/s^2) more for who comes in fast; M_JUMP m/s of jump, with which
 * they leave about M_LEAVE radians steeper than the lip points; and the hardest any of them may land.
 */
const M_PULL = 8.5, M_FAST = 190, M_JUMP = 3.5, M_LEAVE = 0.12, M_HARDEST = 14.5;
/** How long the last monsterFlight() was in the air, seconds. */
let mAir = 0;
/**
 * How a flight is worked out while designing. Judging a face, simply: every metre of s a level metre, no air. For the
 * riders: `cp` metres of map in a metre of s, the air they meet, landings shaped for take-offs up to `fastest` (m/s)
 * that leave `leave` radians steeper than the lip.
 */
const mFly = { cp: 1, leave: 0, air: false, fastest: 26, steep: M_LAND_MAX, dig: M_DIG };
/** Monster profile: absolute snow height every metre (scratch while designing). */
const mT = new Float64Array(M_LEN + 1);
/** The mountain under it, every metre (scratch while designing). */
const mG = new Float64Array(M_LEN + 1);
/** The mountain under its run-in, evened out over 30 m (scratch while designing). */
const mB = new Float64Array(M_LEN + 1);

/**
 * Builds the profile into mT: a run-in packed down the mountain's own line (mB, smoothed: the
 * crew evens it out, it does not cut a trench); where it falls at gA, a wedge H high whose lip
 * points `up` out of the horizon; a face down to `lift` metres over the mountain (a knuckle built
 * up where the mountain falls away too fast for the flight); then a landing shaped to a constant
 * equivalent fall height (Hubbard, McNeil, Petrone: whatever the speed off the lip, the snow is hit
 * at E m/s straight into it); then a run-out graded to meet the mountain at the end. Returns the
 * run-out's grade (rise per metre); the landing's length is left in mLand.
 */
function monsterProfile(ground: (u: number) => number, gA: number, H: number, up: number, E: number, lift: number, out: number): number {
  // (a curved transition, then a short straight lip at its last angle: the cheese wedge builders shape, so the lip does not kick)
  const lr = transition(H, up, gA), rs = M_LIP - lr - M_STRAIGHT, ls = M_LIP - M_STRAIGHT;
  const lipTop = mB[M_LIP]! + H, k2 = (up + gA) / (2 * lr);
  const land0 = M_LIP + M_FACE, top0 = mB[land0]! + lift;
  for (let u = 0; u <= land0; u++) {
    let y: number;
    if (u <= rs) y = mB[u]!;
    else if (u <= ls) { const x = u - rs; y = mB[u]! + k2 * x * x; }
    else if (u <= M_LIP) y = mB[u]! + (up + gA) * (lr / 2 + u - ls);
    else y = lipTop + ((top0 - lipTop) * (u - M_LIP)) / M_FACE;
    mT[u] = y;
  }
  // The landing, a metre at a time: the flight that comes down here (the one take-off speed whose
  // arc passes through this point) meets snow laid at the slope that takes it at E.
  const cp = mFly.cp, rises = Math.tan(Math.atan(up / cp) + mFly.leave), ca = 1 / Math.hypot(1, rises), sa = rises * ca;
  let u = land0, y = top0 - lipTop, slope = -M_KNUCKLE;
  for (; u < M_LEN - out; u++) {
    const x = (u - M_LIP) * cp, rise = x * rises - y;
    let next = slope;
    if (rise > 0) {
      const v2 = (G * x * x) / (2 * ca * ca * rise);
      if (v2 > mFly.fastest * mFly.fastest) break;
      const vx = Math.sqrt(v2) * ca, vy = Math.sqrt(v2) * sa - (G * x) / vx;
      // (into the snow at E: (s vx - vy) / hypot(1, s) = E, for the slope s, found by halving)
      let lo = -mFly.steep / cp, hi = 0;
      for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if ((m * vx - vy) / Math.hypot(1, m) > E) hi = m; else lo = m; }
      next = ((lo + hi) / 2) * cp;
    }
    // (the knuckle rolls over: the slope steepens by at most 0.12 a metre, never flattens back)
    slope = Math.min(slope, Math.max(slope - 0.12, next));
    mT[u + 1] = mT[u]! + slope;
    y += slope;
  }
  const land1 = u, gL = -slope;
  mLand = land1 - land0;
  // (the run-out bends from the landing's last slope to gR over its first `bend` metres: gR is what brings it onto the mountain at the end)
  // (a face is judged with 20 m, as it always was: with less, one more giant passed on a road, and hits gave way to it for nothing)
  const at1 = mT[land1]!, rest = M_LEN - land1, bend = mFly.air ? Math.min(20, rest * 0.6) : 20;
  const gR = (at1 - ground(M_LEN) - (bend / 2) * gL) / (rest - bend / 2);
  for (let w = land1 + 1; w <= M_LEN; w++) {
    const z = w - land1;
    mT[w] = at1 - (z < bend ? gL * z + ((gR - gL) * z * z) / (2 * bend) : ((gL + gR) * bend) / 2 + gR * (z - bend));
  }
  // Eased onto the mountain: the first 14 m from the ground into the run-in, the last 20 m onto it.
  for (let w = 0; w <= M_LEN; w++) {
    const g = ground(w);
    if (w < 14) mT[w] = g + (mT[w]! - g) * smooth01(w / 14);
    else if (w > M_LEN - 20) mT[w] = mT[w]! + (g - mT[w]!) * smooth01((w - (M_LEN - 20)) / 20);
  }
  return gR;
}
/** The landing's length in the last monsterProfile(), metres. */
let mLand = 0;
/** The straight lip at the top of a monster's transition, metres (a crew's 1.5 m of flat-faced lip). */
const M_STRAIGHT = 1.5;
/** Length of the curved transition that, with the straight lip, stands H over the run-in's line and leaves at `up`. */
const transition = (H: number, up: number, gA: number): number => 2 * (H / (up + gA) - M_STRAIGHT);

const smooth01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Flies the monster; returns how hard the snow is hit (m/s into it), Infinity if it comes down on the knuckle or past the shape. */
function monsterFlight(v: number, jump: number, up: number): number {
  const a = Math.atan(up), cp = mFly.cp;
  let vx = v * Math.cos(a), vy = v * Math.sin(a) + jump, x = M_LIP, y = mT[M_LIP]!;
  if (mFly.air) vx *= 0.96; // (as ridden: the last metres of the lip cost a little)
  for (let t = 0; t < 10; t += DT) {
    vy -= G * DT;
    if (mFly.air) { // (the air drag of the ride: from 18 m/s on)
      const w = Math.hypot(vx, vy), keep = 1 - (Math.max(0, 0.012 * (w * w - 324)) * DT) / w;
      vx *= keep; vy *= keep;
    }
    x += (vx * DT) / cp; y += vy * DT;
    if (x >= M_LEN - 1) return Infinity;
    const i = Math.floor(x), h = mT[i]! + (mT[i + 1]! - mT[i]!) * (x - i);
    if (y <= h) {
      mAir = t;
      if (x < M_LIP + M_FACE + 5) return Infinity; // (on the knuckle)
      const gs = (mT[i + 1]! - mT[i]!) / cp;
      return Math.abs((-gs * vx + vy) / Math.hypot(gs, 1));
    }
  }
  return Infinity;
}

/** Heights tried, and how far the lips point up (rise per metre of s): out of a steep run-in one that points level still throws far. */
const M_HEIGHTS: readonly number[] = [9, 8, 6.5, 5], M_LIPS: readonly number[] = [0.3, 0.2, 0.1, 0.03], M_LOWER: readonly number[] = [0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.05, 0, -0.05, -0.1, -0.15, -0.2];
/** Metres left below a landing for its run-out, at least: a longer landing leaves less. */
const M_OUTS: readonly number[] = [30, 23];
/** Height, lip, landing, metres left for the run-out at least (see monsterProfile). */
type MonsterShape = readonly [H: number, up: number, E: number, lift: number, out: number];
/** Does every take-off land on the profile in mT? (mAir is then the second one's flight.) */
function landsAll(offs: readonly TakeOff[], up: number): boolean {
  let air = 0;
  for (let i = 0; i < offs.length; i++) {
    const [v, jump, into] = offs[i]!;
    if (monsterFlight(v, jump, up) > into) return false;
    if (i === 1) air = mAir;
  }
  mAir = air;
  return true;
}
/** Of the shapes the ground takes and that land every take-off, the one the second of them flies longest on; null where there is none. */
function fitMonster(ground: (u: number) => number, gA: number, heights: readonly number[], lips: readonly number[], outs: readonly number[], offs: readonly TakeOff[]): MonsterShape | null {
  let pick: MonsterShape | null = null, longest = 0;
  for (const H of heights) for (const up of lips) for (const E of [9, 10.5]) for (const lift of [0, 0.4 * H, 0.75 * H]) for (const out of outs) {
    // (under the wedge the ground is the run-in's line carried on: a hollow there would leave a trench beside the wedge)
    const lt = transition(H, up, gA);
    if (!(lt > 6 && lt < 60)) continue;
    const gR = monsterProfile(ground, gA, H, up, E, lift, out);
    if (gR < M_OUT_MIN || gR > M_OUT_MAX) continue;
    let dig = 0;
    const rs = M_LIP - lt - M_STRAIGHT;
    for (let u = 0; u <= M_LEN; u += 2) dig = Math.max(dig, Math.abs((u > rs && u <= M_LIP + M_FACE ? mB[u]! : mT[u]!) - ground(u)));
    if (dig > mFly.dig || !landsAll(offs, up)) continue;
    if (mAir > longest + 0.05) { longest = mAir; pick = [H, up, E, lift, out]; }
  }
  return pick;
}

/**
 * Designs section k of face b's monster kicker, or null where the face will not take one. The
 * shape is fitted to the mountain (the run-in's grade and the landing's length take up how much it
 * falls) and flown before it is built, at the speeds its own run-in brings riders to: of the shapes
 * that take every landing, the one that flies longest.
 */
export function designMonster(fp: FeaturePlacer, k: number, b: number, cost: (l: number) => number): Feature | null {
  const fs = k * fp.sectionLength + M_START, fall = fp.corridorCenter(fs + M_LIP, b);
  // (the strip with the fewest hits in it, the face's natural line where several tie, inside the face)
  let lc = NaN, best = Infinity;
  for (let d = 0; d <= 80; d += 8) for (const side of d ? [-1, 1] : [1]) {
    const l = fall + side * d;
    if (Math.abs(l - b * 200) > 100 - M_LAND - 12) continue; // (its landing stays on its own face; the snow it eases into may reach a little over the seam)
    // (on a face that leans across, the shaped strip would stand as a dam over the fall line beside it)
    let lean = 0;
    for (let u = 20; u <= M_LEN - 20; u += 25) lean = Math.max(lean, Math.abs(fp.laidOffset(fs + u, l + 30) - fp.laidOffset(fs + u, l - 30)) / 60);
    if (lean > M_LEAN) continue;
    const c = cost(l);
    if (c < best) { best = c; lc = l; }
  }
  if (Number.isNaN(lc)) return null;
  // (the face's own line, averaged across the shaped width so a rib or a gully does not set it)
  // (read once a metre: every shape tried is laid against the same ground)
  for (let u = 0; u <= M_LEN; u++) mG[u] = fp.runY(fs + u) + (fp.laidOffset(fs + u, lc - 8) + fp.laidOffset(fs + u, lc) + fp.laidOffset(fs + u, lc + 8)) / 3;
  const ground = (u: number): number => mG[u]!;
  for (let u = 0; u <= M_LEN; u++) {
    let sum = 0, n = 0;
    for (let v = Math.max(0, u - 15); v <= Math.min(M_LEN, u + 15); v++) { sum += mG[v]!; n++; }
    mB[u] = sum / n;
  }
  const A = ground(0);
  if ((A - ground(M_LIP)) / M_LIP < M_STEEP) return null; // (on a mellow face nobody brings the speed a monster wants)
  // (how steeply the run-in falls into the wedge: the transition curves up out of that)
  const gA = (mB[M_LIP - 30]! - mB[M_LIP]!) / 30;
  // Whether a monster stands here, a face was always judged by round numbers: that stays, so none goes and none moves.
  mFly.cp = 1; mFly.leave = 0; mFly.air = false; mFly.fastest = 26; mFly.steep = M_LAND_MAX; mFly.dig = M_DIG;
  const plain = fitMonster(ground, gA, M_HEIGHTS, M_LIPS, M_OUTS.slice(0, 1), M_JUDGE);
  if (!plain) return null;
  // Then the riders its own run-in sends fly it, and where they land it stays as it is. Else its lip is lowered until they
  // do, as tall as before where that will do (they came in faster than judged and flew past the landing onto level snow).
  let pick = plain;
  const v2 = M_PULL * (A - ground(M_LIP)), v = Math.sqrt(v2), fast = Math.sqrt(v2 + M_FAST);
  const riders: readonly TakeOff[] = [[0.8 * v, 0, M_HARDEST], [v, M_JUMP, M_HARDEST], [fast, 0, M_HARDEST], [fast, M_JUMP, M_HARDEST]];
  mFly.air = true;
  monsterProfile(ground, gA, ...plain);
  mFly.cp = Math.cos(fp.pitchAt(fs + M_LIP));
  if (!landsAll(riders, plain[1])) {
    mFly.leave = M_LEAVE; mFly.fastest = fast + 2; mFly.steep = 1.15; mFly.dig = 14;
    pick = fitMonster(ground, gA, [plain[0]], M_LOWER, M_OUTS, riders) ?? fitMonster(ground, gA, M_HEIGHTS.filter((H) => H > plain[0]), M_LOWER, M_OUTS, riders) ?? plain;
  }
  if (pick === plain) mFly.cp = 1, mFly.leave = 0, mFly.fastest = 26, mFly.steep = M_LAND_MAX, mFly.dig = M_DIG;
  {
    const [H, up] = pick;
    monsterProfile(ground, gA, ...pick);
    const ll = mLand;
    // Stored as the shaped ground (the run-in line carried on under the wedge) and, after it, the
    // wedge standing on it: the ground runs out wide into the face, the wedge has cut walls. Where
    // the landing is built up (lift), the ground beside the wedge rises to it along the transition,
    // a pad either side of the ramp: never a wall across the face for a rider passing beside it.
    const rs = M_LIP - transition(H, up, gA) - M_STRAIGHT, sculpt = new Float32Array(2 * (M_LEN + 1));
    const land0 = M_LIP + M_FACE, pad = mT[land0]! - mB[land0]!;
    for (let u = 0; u <= M_LEN; u++) {
      const under = u > rs && u <= land0 ? Math.min(mT[u]!, mB[u]! + pad * smooth01((u - rs) / (land0 - rs))) : mT[u]!;
      sculpt[u] = under;
      sculpt[M_LEN + 1 + u] = mT[u]! - under;
    }
    return {
      kind: 'stepDown', id: 2 ** 43 - 1 - (k * 65536 + (b + 32768)), s: fs, lateral: lc, length: M_LEN, width: 2 * M_LAND, height: H,
      inRun: M_LIP, deck: 1, landing: ll, knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0,
      huge: true, natural: true, runIn: rs, sculpt,
    };
  }
  return null;
}

/** How much of the ground at (u along, dl across) the monster shapes, 0..1: its track, the ground under its wedge, its landing, running out into the face. */
export function monsterBlend(f: Feature, u: number, dl: number): number {
  if (u <= 0 || u >= f.length) return 0;
  // (widening from the track to the wedge over the 12 m before the transition, and on to the landing past the face: no seam across the face)
  const half = u < f.runIn! - 12 ? M_TRACK : u < f.runIn! ? M_TRACK + (M_WEDGE + 4 - M_TRACK) * smooth01(1 - (f.runIn! - u) / 12)
    : u < f.inRun + M_FACE ? M_WEDGE + 4 : M_LAND + (u < f.inRun + 14 ? (M_WEDGE + 4 - M_LAND) * (1 - (u - f.inRun - M_FACE) / 11) : 0);
  const ad = Math.abs(dl);
  // (and eased in and out along its length: the snow it was designed on is not quite the snow that
  // is there at its ends once the hits and landforms around it are shaped, so a hard edge left a wall)
  // (and beside the landing over a longer way: where it stands over a gully its side else ended like a wall)
  const ends = smooth01(Math.min(1, (f.length - u) / (24 + 12 * smooth01((ad - 8) / 8))));
  return ends * (ad <= half ? 1 : ad >= half + M_EDGE ? 0 : smooth01(1 - (ad - half) / M_EDGE));
}

/** The monster's shaped ground at u metres along it (absolute height), and its wedge standing on it (cut walls). */
export function monsterGround(f: Feature, u: number): number {
  const t = f.sculpt!, i = Math.max(0, Math.min(M_LEN - 1, Math.floor(u)));
  return t[i]! + (t[i + 1]! - t[i]!) * (u - i);
}
export function monsterWedge(f: Feature, u: number, dl: number): number {
  const t = f.sculpt!, i = Math.max(0, Math.min(M_LEN - 1, Math.floor(u))), o = M_LEN + 1;
  const h = t[o + i]! + (t[o + i + 1]! - t[o + i]!) * (u - i), ad = Math.abs(dl);
  return h <= 0 || ad >= M_WEDGE ? 0 : h * wedgeAcross(f, dl);
}

/** Half the width of a kicker's wedge (a monster's landing is wider than its wedge). */
export function wedgeHalf(f: Feature): number {
  if (f.wedge !== undefined) return f.wedge; // (a campaign track's kicker, as wide as its track wants it)
  // (a crew shapes a take-off like a pro kicker: parallel side walls 6-9 m apart, wider for a bigger
  // one and each a little its own; the feature's width stays its footprint for the layout and the landing)
  if (f.sculpt) return M_WEDGE;
  return f.runIn === undefined ? f.width / 2 : Math.min(f.width / 2, 4.5, 2.4 + 0.3 * f.height + 0.4 * ((Math.imul(Math.round(f.s * 8) ^ Math.round(f.lateral * 8) * 0x9e3779b1, 0x85ebca6b) >>> 8) / 16777216));
}
/** How far inside wedgeHalf a kicker's snow starts falling to its walls (all of the fall is inside the drawn wall). */
export function wallFall(f: Feature): number {
  return f.sculpt ? M_WALL : KICKER_WALL;
}
/** A backcountry kicker's side walls fall over this many metres: cut with a shovel, near upright. */
export const KICKER_WALL = 0.3;
/** How high a kicker's wedge stands over the ground under it at u metres along it. */
export function wedgeRise(f: Feature, u: number): number {
  return f.sculpt ? monsterWedge(f, u, 0) : kickerProfile(f, u);
}
