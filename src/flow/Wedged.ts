import type { GroundSample } from '../terrain/Ground';
import { openRun, type GetUpWorld } from './GetUp';

/** Trying this long (s) without getting further than ROUND (m): nobody gets out of there by themselves. */
export const TRIES = 4;
/** ...and this long (s) for one whom rock stops: held against it by the slope, no shove gets a board out. */
export const TRIES_AT_ROCK = 3;
const ROUND = 6;

/**
 * Watches a free rider: step() is true once they have tried to get going for too long without getting anywhere,
 * shut in between a wall of ice and the steep snow above it, or in a hollow too small to have been let out.
 */
export class Wedged {
  private s = NaN;
  private l = NaN;
  private tried = 0;
  step(dt: number, s: number, l: number, trying: boolean, atRock = false): boolean {
    if (!(Math.hypot(s - this.s, l - this.l) < ROUND)) { this.s = s; this.l = l; this.tried = 0; }
    if (!trying) return false;
    this.tried += dt;
    if (this.tried <= (atRock ? TRIES_AT_ROCK : TRIES)) return false;
    this.tried = 0;
    return true;
  }
}

/** Slower than this (m/s) and touched by the ice within this long (s): the slope holds them against it. */
const STILL = 2, TOUCHED = 0.25;

/** Watches a rider at the walls of ice: step() is true while the slope holds one there who neither brakes nor falls. No key has to be pressed for it: nobody stands still on a slope of their own will without braking. */
export class Pinned {
  private touched = 0;
  step(dt: number, touching: boolean, speed: number, state: { grounded: boolean; crashed: boolean; holding: boolean }): boolean {
    this.touched = touching ? TOUCHED : this.touched - dt;
    return this.touched > 0 && speed < STILL && state.grounded && !state.crashed && !state.holding;
  }
}

/** How far a way out may lie, how much lower, and how much its snow has to fall away from there, metres. */
const REACH = 64, STEP = 4, LOWER = 2, FALLS = 3, RUN = 18;
const xz = new Float64Array(2);

/**
 * The nearest open snow lower down that runs on downhill, for a rider wedged at (s, l): writes (s, l, angle off the
 * fall line) into `out`. False if there is none near.
 */
export function wayOut(w: GetUpWorld, s: number, l: number, g: GroundSample, out: Float64Array): boolean {
  const height = (a: number, b: number): number => { w.toWorldXZ(a, b, xz); g.probeY = undefined; return w.ground.sample(xz[0]!, xz[1]!, g).height; };
  const here = height(s, l);
  for (let r = STEP; r <= REACH; r += STEP) {
    const n = Math.ceil((Math.PI * r) / STEP);
    // Straight down first, then further and further round to both sides.
    for (let i = 0; i <= n; i++) {
      const round = ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI * 1.2) / n, a = s + r * Math.cos(round), b = l + r * Math.sin(round);
      const h = height(a, b);
      if (h > here - LOWER) continue;
      for (const angle of [0, 0.6, -0.6]) {
        if (h - height(a + RUN * Math.cos(angle), b + RUN * Math.sin(angle)) < FALLS || openRun(w, a, b, angle, g) <= RUN) continue;
        out[0] = a; out[1] = b; out[2] = angle;
        return true;
      }
    }
  }
  return false;
}
