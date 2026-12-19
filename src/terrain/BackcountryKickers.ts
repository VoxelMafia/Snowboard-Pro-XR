import type { Feature, FeaturePlacer } from './FeaturePlacer';
import { FREE_LINES } from './FreerideDesigner';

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

interface Spot { lip: number; l: number; score: number; q: number }

/**
 * Lays section k of face b its kickers, best spot first. `free` answers whether a footprint is
 * clear of everything laid so far; a kicker that passes is handed to `take`.
 */
export function designKickers(fp: FeaturePlacer, k: number, b: number, free: (f: Feature) => boolean, take: (f: Feature) => void): void {
  const L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b);
  const rnd = (i: number): number => (fp.bandRand(b, 0x400000 + k * 4096 + i) >>> 8) / 16777216;
  const R = (s: number, l: number): number => fp.groundOffset(s, l);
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
    const here = R(lip, l), above = (R(lip - 16, l) - here) / 16, far = (R(lip - 32, l) - here) / 32;
    const below = (here - R(lip + 30, l)) / 30, on = (R(lip + 30, l) - R(lip + 60, l)) / 30;
    const brk = below - Math.max(above, far);
    // A booter is built where the approach is gentle enough for its lip to point up into the sky
    // (on a 35-degree face a wedge is only a bump nobody sees): the fall of the approach, run and
    // landforms together, rise per metre.
    const grade = Math.tan(fp.pitchAt(lip)) + above;
    if (grade > MAX_APPROACH || brk < MIN_BREAK) continue;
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
    const shape = (H: number, per: number, landing: number): boolean => {
      const track = 8 + 1.5 * H, ramp = per * H;
      f.height = H; f.width = 8 + 1.8 * H; f.runIn = track; f.inRun = track + ramp; f.landing = landing;
      f.s = lip - track - ramp; f.length = track + ramp + 1 + landing;
      // Its ground runs from the top of the run-in to past where the fastest rider comes down, all inside the section.
      return f.s >= s0 + TOP_CLEAR && f.s + f.length <= s0 + L - END_CLEAR && free(f);
    };
    // Room next: even the smallest kicker has to fit between what is there.
    const grade = Math.tan(fp.pitchAt(lip)) + (R(lip - 16, l) - R(lip, l)) / 16;
    if (!shape(MIN_H, rampFor(grade, LIP_UP[0]!), MIN_LANDING)) continue;
    const here = R(lip, l), above = (R(lip - 16, l) - here) / 16;
    for (let i = 0; i < under.length; i++) under[i] = i === 0 ? 0 : R(lip + i * STEP, l) - here;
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
      built = lands && shape(H, per, Math.max(MIN_LANDING, reach * 1.15 + 8));
    }
    if (!built) continue;
    f.id = 2 ** 43 + (k * 64 + placed) * 65536 + (b + 32768);
    take(f);
    placed++;
  }
}

/** The wedge along the run: 0 on the run-in track, curving up to the lip, cut off behind it. */
export function kickerProfile(f: Feature, u: number): number {
  const r = u - f.runIn!, ramp = f.inRun - f.runIn!;
  if (r <= 0) return 0;
  if (r < ramp) return f.height * (r / ramp) ** 2;
  return r < ramp + 0.8 ? f.height * (1 - (r - ramp) / 0.8) : 0;
}
