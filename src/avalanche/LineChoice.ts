import { FREE_LINES } from '../terrain/FreerideDesigner';
import { Rng } from '../core/Rng';
import { rateSlope, surveySlope, type Concept, type SlopeHazard, type SlopeProfile, type SlopeWorld } from './SlopeHazard';
import type { Snowpack } from './Snowpack';

/**
 * The summit decision: two or three named lines down from the hold, each measured on the real
 * mountain and rated against today's snowpack. Every day has at least one line whose right call
 * is GO (the most sheltered of the face's lines), so turning the others down is always possible.
 */
export interface Line {
  readonly name: string;
  /** Lateral on the fall line where the line starts (the rider is placed there on commit). */
  readonly lateral: number;
  readonly profile: SlopeProfile;
  readonly hazard: SlopeHazard;
}

const NAMES: Record<string, readonly string[]> = {
  cliff: ['Granite Chute', 'Cliff Band', 'Eagle Spine'],
  gully: ['The Gutter', 'Trough Run', 'Funnel'],
  trees: ['Timber Line', 'Glade Drop', 'Forest Rib'],
  none: ['Open Face', 'Big Apron', 'Summit Bowl'],
};

/** Pick the day's lines from the face below the hold at (s0, centre lateral). */
export function chooseLines(world: SlopeWorld, sp: Snowpack, s0: number, centre: number, band: number, seed: number): Line[] {
  const r = new Rng(seed ^ 0x11e5).fork(sp.day + 7);
  // Candidates: the summit's own drop-in plus the face's four lines.
  const laterals = [centre, ...FREE_LINES.map((o) => band + o)].filter((l) => Math.abs(l - centre) <= 80);
  const all = laterals.map((l) => {
    const profile = surveySlope(world, s0, l);
    return { lateral: l, profile, hazard: rateSlope(sp, profile) };
  });
  all.sort((a, b) => a.hazard.hazard - b.hazard.hazard);
  // On a bad day the face's lines may all be NO-GO: look along the summit for a sheltered,
  // lower-angle way down (a ridge shoulder) so there is always a line worth taking.
  if (!all[0]!.hazard.go) {
    for (let off = -84; off <= 84; off += 12) {
      const l = centre + off;
      if (all.some((a) => Math.abs(a.lateral - l) < 10)) continue;
      const profile = surveySlope(world, s0, l);
      const hazard = rateSlope(sp, profile);
      if (hazard.hazard < all[0]!.hazard.hazard) all.unshift({ lateral: l, profile, hazard });
    }
  }
  const safest = all[0]!;
  const rest = all.slice(1).filter((a) => Math.abs(a.lateral - safest.lateral) >= 20);
  // Two more, drawn by seed, so the board is not always "the safe one plus the two worst".
  const picked = [safest];
  const want = rest.length >= 2 && r.next() < 0.7 ? 2 : 1;
  while (picked.length < 1 + want && rest.length) picked.push(rest.splice(Math.floor(r.next() * rest.length), 1)[0]!);
  // Left to right as the rider sees them (lateral +X is to the right when facing downhill).
  picked.sort((a, b) => a.lateral - b.lateral);
  const used = new Set<string>();
  return picked.map((p) => {
    const pool = NAMES[p.profile.trap]!;
    let name = pool[Math.floor(r.next() * pool.length)]!;
    for (let i = 0; used.has(name) && i < pool.length; i++) name = pool[(pool.indexOf(name) + 1) % pool.length]!;
    used.add(name);
    return { name, ...p };
  });
}

/** True when some line on offer is a right GO. */
export function hasReasonableLine(lines: readonly Line[]): boolean {
  return lines.some((l) => l.hazard.go);
}

// --- Hover --------------------------------------------------------------------------------------

/**
 * The line nearest a look direction: `bearings` are each line's world yaw from the rider, `look`
 * the gaze (head in VR, mouse on desktop). Null when the look is more than `maxOff` from all.
 */
export function pickByBearing(bearings: readonly number[], look: number, maxOff = 0.35): number | null {
  let best: number | null = null, bestOff = maxOff;
  for (let i = 0; i < bearings.length; i++) {
    const off = Math.abs(wrap(look - bearings[i]!));
    if (off <= bestOff) { bestOff = off; best = i; }
  }
  return best;
}

/**
 * Gamepad: the left stick steers a pointer across the lines (radians of yaw per second at full
 * tilt), so the middle line is as easy to reach as the outer ones and a released stick stays put.
 * Returns the new pointer yaw, kept within the lines' span.
 */
export function stickPointer(pointer: number, stickX: number, dt: number, bearings: readonly number[], rate = 1.1): number {
  if (!bearings.length) return pointer;
  let lo = Infinity, hi = -Infinity;
  for (const b of bearings) { lo = Math.min(lo, b); hi = Math.max(hi, b); }
  // Yaw grows to the left; the stick pushes right for +x.
  const x = Math.abs(stickX) < 0.2 ? 0 : stickX;
  return Math.max(lo, Math.min(hi, pointer - x * rate * dt));
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// --- Debrief ------------------------------------------------------------------------------------

export interface Debrief {
  /** 'right': rode a GO (or turned a NO-GO down for a GO); 'wrong': rode a NO-GO. */
  call: 'right' | 'wrong';
  headline: string;
  concept: Concept;
  lesson: string;
}

export const LESSONS: Record<Concept, string> = {
  'danger scale': 'The bulletin number is the start: each level up roughly doubles the chance of a slide.',
  '30 degree rule': 'Slab avalanches need about 30 degrees. Under that, the snow rarely moves.',
  'aspect and wind loading': 'Wind strips the windward side and dumps slabs on the lee. Check which way a slope faces.',
  'warning signs': 'Whumpfs, cracks and fresh slides are the snow telling you to stay off steep terrain.',
  'terrain traps': 'Ask what it would carry you into: a gully buries deep, cliffs and trees injure.',
  'escape routes': 'A ridge or flat to the side gives a way out if the slope moves.',
};

export function debrief(chosen: Line, offered: readonly Line[]): Debrief {
  const go = chosen.hazard.go;
  const concept = chosen.hazard.concept;
  if (go) {
    const turnedDown = offered.filter((l) => l !== chosen && !l.hazard.go).length;
    return {
      call: 'right',
      headline: turnedDown ? `Right call: ${chosen.name}, and ${turnedDown === 1 ? 'one line' : `${turnedDown} lines`} turned down` : `Right call: ${chosen.name} was a GO`,
      concept,
      lesson: LESSONS[concept],
    };
  }
  return { call: 'wrong', headline: `Wrong call: ${chosen.name} was a NO-GO today`, concept, lesson: LESSONS[concept] };
}

/** A line measured where the rider stands (when no summit call was made, e.g. ?slide=1 with tooling). */
export function lineAt(world: SlopeWorld, sp: Snowpack, s: number, lateral: number): Line {
  const profile = surveySlope(world, s, lateral);
  return { name: 'This slope', lateral, profile, hazard: rateSlope(sp, profile) };
}
