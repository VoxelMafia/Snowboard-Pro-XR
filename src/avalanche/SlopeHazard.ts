import { Vector3 } from 'three';
import type { Ground, GroundSample } from '../terrain/Ground';
import type { FreeZone } from '../terrain/FreerideDesigner';
import { sectorOf, type Snowpack } from './Snowpack';

/**
 * How likely a slope is to release today, and what happens if it does. Pure: a measured slope
 * profile plus the day's snowpack in, a hazard out. The whole mountain pitches 33-36 degrees, so
 * angle alone barely separates lines: aspect against the loaded sectors, convex rollovers and the
 * terrain trap below are what make one line a GO and its neighbour a NO-GO.
 */
export type TerrainTrap = 'none' | 'gully' | 'cliff' | 'trees';

/** The one idea a run teaches; the debrief names exactly one. */
export type Concept = 'danger scale' | '30 degree rule' | 'aspect and wind loading' | 'warning signs' | 'terrain traps' | 'escape routes';

export interface SlopeProfile {
  /** Steepest sustained pitch on the upper line, degrees. */
  steepestDeg: number;
  /** Compass sector the slope faces (0 N .. 7 NW). */
  aspect: number;
  /** 0 planar .. 1 sharp convex rollover. */
  convexity: number;
  /** What a slide would carry the rider into. */
  trap: TerrainTrap;
  /** A ridge or flat to ski out to the side if it moves. */
  escape: boolean;
}

export interface SlopeHazard {
  /** 0..1 chance-like score that the slope releases under a rider today. */
  likelihood: number;
  /** 0..1 how bad it is if it does (trap, no escape). */
  consequence: number;
  /** 0..1 combined; below GO_LIMIT the right call is GO. */
  hazard: number;
  go: boolean;
  /** The factor that decided the call: the lesson for a run on this line. */
  concept: Concept;
}

/** The right call is GO below this. */
export const GO_LIMIT = 0.3;

const DANGER_BASE = [0, 0.18, 0.36, 0.62, 0.85, 1];

/** Release likelihood from slope angle: low under 30 degrees, peaking near 38, sluffing off past 50. */
export function angleFactor(deg: number): number {
  if (deg < 25) return 0.05;
  if (deg < 30) return 0.05 + ((deg - 25) / 5) * 0.2;
  if (deg < 38) return 0.25 + ((deg - 30) / 8) * 0.75;
  if (deg <= 45) return 1;
  if (deg <= 50) return 1 - ((deg - 45) / 5) * 0.45;
  return 0.45; // too steep to hold much: it sluffs as it loads
}

export function rateSlope(sp: Snowpack, p: SlopeProfile): SlopeHazard {
  const loaded = sp.loaded[p.aspect] ?? false;
  // A loaded aspect is where today's problem lives; elsewhere the snow is much better bonded.
  const aspectF = loaded ? 1 : sp.problem === 'storm slab' ? 0.7 : 0.3;
  const angleF = angleFactor(p.steepestDeg);
  const convexF = 0.75 + 0.5 * Math.min(1, Math.max(0, p.convexity));
  const signsF = 1 + 0.12 * sp.signs.length;
  const likelihood = Math.min(1, DANGER_BASE[sp.danger]! * angleF * aspectF * convexF * signsF);
  const trapF = p.trap === 'cliff' ? 1 : p.trap === 'gully' ? 0.85 : p.trap === 'trees' ? 0.7 : 0.3;
  const consequence = Math.min(1, trapF * (p.escape ? 0.65 : 1));
  const hazard = likelihood * (0.55 + 0.45 * consequence);
  const go = hazard < GO_LIMIT;
  return { likelihood, consequence, hazard, go, concept: decidingConcept(sp, p, loaded, angleF, go) };
}

function decidingConcept(sp: Snowpack, p: SlopeProfile, loaded: boolean, angleF: number, go: boolean): Concept {
  if (p.steepestDeg < 30) return '30 degree rule';
  if (sp.signs.length >= 2 && !go) return 'warning signs';
  if (loaded && sp.problem !== 'storm slab') return 'aspect and wind loading';
  if (!go && p.trap !== 'none') return 'terrain traps';
  if (go && p.escape) return 'escape routes';
  if (angleF >= 0.9) return '30 degree rule';
  return 'danger scale';
}

// --- Measuring a slope on the real mountain --------------------------------------------------------

/** What the survey needs from the world: the fall line mapping, the ground, and the freeride world. */
export interface SlopeWorld {
  /** World (x, z) of (s, lateral) on the fall line. */
  toWorldXZ(s: number, lateral: number, out: Float64Array): Float64Array;
  ground: Ground;
  /** Is the ground at (s, lateral) there to read? If not it is on its way. */
  ask?(s: number, lateral: number): boolean;
  /** Freeride world at (s, lateral), or null off the freeride faces. */
  zoneAt(s: number, lateral: number): FreeZone | null;
}

const gs: GroundSample = { heightOnly: true, height: 0, normal: new Vector3(0, 1, 0), surface: 'powder' };
const w = new Float64Array(2);
const DEG = 180 / Math.PI;

/** Ground height at (s, lateral). */
function heightAt(world: SlopeWorld, s: number, l: number): number {
  world.toWorldXZ(s, l, w);
  return world.ground.sample(w[0]!, w[1]!, gs).height;
}

/** Sustained pitch over the 20 m below (s, l), degrees: the angle an inclinometer pole would read. */
function pitchAt(world: SlopeWorld, s: number, l: number): number {
  return Math.atan2(heightAt(world, s, l) - heightAt(world, s + 20, l), 20) * DEG;
}

/** Lateral offsets surveySlope reads beside its line (gully walls 14 m, aspect and way out 20 m). */
const SURVEY_SIDES = [0, -14, 14, -20, 20];

/**
 * Is all the ground surveySlope(world, s0, lateral, length) reads there? The first piece missing is
 * asked for (it comes in a later frame) and the answer is false: survey only once this is true, or
 * the survey makes whole chunks of snow on the spot and the frame stalls (15 to 90 ms a chunk).
 */
export function surveyReady(world: SlopeWorld, s0: number, lateral: number, length = 260): boolean {
  if (!world.ask) return true;
  // (pitchAt reads 20 m below its point; 16 m steps never skip a 32 m chunk row)
  for (let d = 0; d <= length + 20; d += 16) {
    for (let i = 0; i < SURVEY_SIDES.length; i++) if (!world.ask(s0 + d, lateral + SURVEY_SIDES[i]!)) return false;
  }
  return world.ask(s0 + length + 20, lateral);
}

/**
 * Measure the line from (s0, lateral) down `length` metres the way a rider would size it up:
 * sustained pitch (not every spine flank), a rollover where the upper slope steepens, the aspect,
 * and what lies below (a cliff step, a gully, trees) and whether there is a way out to the side.
 */
export function surveySlope(world: SlopeWorld, s0: number, lateral: number, length = 260): SlopeProfile {
  let steepest = 0, upper = 0, mid = 0, nu = 0, nm = 0, cliff = false, gully = false;
  for (let d = 0; d <= length; d += 10) {
    const p = pitchAt(world, s0 + d, lateral);
    if (d <= 150) steepest = Math.max(steepest, p);
    if (d < 40) { upper += p; nu++; } else if (d <= 100) { mid += p; nm++; }
    if (d >= 100 && Math.atan2(heightAt(world, s0 + d, lateral) - heightAt(world, s0 + d + 6, lateral), 6) * DEG > 56) cliff = true;
    if (d >= 150 && d % 30 === 0) {
      const c = heightAt(world, s0 + d, lateral);
      if (heightAt(world, s0 + d, lateral - 14) > c + 2 && heightAt(world, s0 + d, lateral + 14) > c + 2) gully = true;
    }
  }
  const convexity = Math.min(1, Math.max(0, (mid / Math.max(1, nm) - upper / Math.max(1, nu)) / 6));
  // Aspect from the height gradient over the upper line.
  const sA = s0 + 40;
  world.toWorldXZ(sA, lateral, w); const x0 = w[0]!, z0 = w[1]!;
  world.toWorldXZ(sA + 20, lateral, w); const fx = w[0]! - x0, fz = w[1]! - z0;
  world.toWorldXZ(sA, lateral + 20, w); const rx = w[0]! - x0, rz = w[1]! - z0;
  const h0 = heightAt(world, sA, lateral);
  const dF = (h0 - heightAt(world, sA + 20, lateral)) / 20, dR = (h0 - heightAt(world, sA, lateral + 20)) / 20;
  const aspect = sectorOf(fx * dF + rx * dR, fz * dF + rz * dR);
  // A way out: a flatter rib within 20 m to either side of the upper line.
  const p40 = pitchAt(world, s0 + 40, lateral);
  const escape = pitchAt(world, s0 + 40, lateral - 20) < p40 - 4 || pitchAt(world, s0 + 40, lateral + 20) < p40 - 4;
  const zone = world.zoneAt(s0 + length * 0.7, lateral);
  const trap: TerrainTrap = cliff ? 'cliff' : gully ? 'gully' : zone === 'glades' || zone === 'japan' ? 'trees' : 'none';
  return { steepestDeg: steepest, aspect, convexity, trap, escape };
}

export const TRAP_TEXT: Record<TerrainTrap, string> = {
  none: 'open run-out',
  gully: 'gully below: debris piles deep',
  cliff: 'cliffs below',
  trees: 'trees below',
};
