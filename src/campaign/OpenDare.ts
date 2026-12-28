import { cleanName } from '../net/Room';
import { STEP, type RunLine } from '../progress/BestRun';
import { packRun, unpackRun, type Below } from '../progress/RunPack';
import { Print, sealed } from './Dare';

/**
 * "Beat my run" on the open mountain: any ride from where it began to where its rider stopped, as a link (see Dare).
 * A friend begins at the same place, the ghost of that ride beside them, and has until the place it ended to make more points.
 *
 * The snow out there is made on other threads and only round the rider, so nothing in the link leans on it: the ride's
 * heights are all its own, and what lies on the mountain is told by the name its kept runs go by (`ground`).
 */
export interface OpenDare {
  readonly name: string;
  /** Points to beat. */
  readonly value: number;
  readonly run: RunLine;
  /** Where the ride began, and the fall-line metre it ended at. */
  readonly start: { readonly s: number; readonly l: number };
  readonly end: number;
  /** The mountain it was ridden on: its number, whether it has every face, and what lay there (groundPrint). */
  readonly seed: number;
  readonly faces: boolean;
  readonly ground: number;
  /** When the sender's game was built, ms (0: not known). */
  readonly made: number;
}

/** The byte that tells such a link from one for a track. Raise both together when the bytes mean something else. */
export const OPEN = 2;
/** checksum 3, OPEN 1, sender's build 4, faces 1, seed 4, ground 3, points 4, start 4 + 4, first point 4, points 2, apart 1, length of the name 1. */
const HEAD = 36;
/** Characters a link should stay under (a message on Discord holds 2,000), and may take at the very most (Telegram: 4,096). */
const SHORT = 1850, LONG = 3900;
/** Points of the line between two that are kept: as fine as goes into a short link, else as fine as goes into a long one. */
const APART = [3, 4, 6] as const;
/** Bounds for what comes from outside. */
const MOST_S = 200_000, MOST_L = 200_000, MOST_N = 7500, NEAR = 400;

/** What the mountain's kept runs are called, as a number: another one, and the ride no longer fits the snow. */
export function groundPrint(name: string): number {
  const p = new Print();
  for (let i = 0; i < name.length; i++) p.add(name.charCodeAt(i));
  return p.short;
}

const below = (y: (s: number) => number, apart: number): Below => ({ slope: y, over: () => 0, open: true, apart });

/** A ride to send: its line, and the points its rider had at each of these places on it (`i`: point of the line), rising. */
export interface OpenRide { readonly run: RunLine; readonly start: { readonly s: number; readonly l: number }; readonly marks: readonly { readonly i: number; readonly points: number }[] }

/** The points made by point `n` of the line. */
export function pointsBy(ride: OpenRide, n: number): number {
  let p = 0;
  for (const m of ride.marks) if (m.i <= n) p = m.points;
  return p;
}

/**
 * The end of an address that dares a friend to beat this ride. One too long for any message is sent up to where it
 * fits, with the points its rider had by then: `value` and `end` say what the link really holds. null: nothing to beat.
 */
export function writeOpen(ride: OpenRide, name: string, world: { seed: number; faces: boolean; ground: number; y(s: number): number }, made = 0): { hash: string; value: number; end: number; whole: boolean } | null {
  const { run, start } = ride;
  const link = (n: number, apart: number): string => {
    const called = new TextEncoder().encode(cleanName(name)), line = packRun(run, n, below(world.y, apart), start.l), b = new Uint8Array(HEAD + called.length + line.length), v = new DataView(b.buffer);
    b[3] = OPEN;
    v.setUint32(4, Math.floor(made / 60000));
    b[8] = world.faces ? 1 : 0;
    v.setUint32(9, world.seed);
    b[13] = world.ground >>> 16; v.setUint16(14, world.ground & 0xffff);
    v.setUint32(16, pointsBy(ride, n));
    v.setInt32(20, Math.round(start.s * 10)); v.setInt32(24, Math.round(start.l * 10));
    v.setUint32(28, Math.round(run.s0 / STEP));
    v.setUint16(32, n);
    b[34] = apart; b[35] = called.length;
    b.set(called, HEAD); b.set(line, HEAD + called.length);
    return sealed(b);
  };
  const done = (hash: string, n: number) => { const value = pointsBy(ride, n); return value > 0 ? { hash, value, end: run.s0 + (n - 1) * STEP, whole: n === run.n } : null; };
  for (const most of [SHORT, LONG]) for (const apart of APART) {
    const hash = link(run.n, apart);
    if (hash.length <= most) return done(hash, run.n);
  }
  // Cut where points were made last before the room runs out.
  const apart = APART[APART.length - 1]!;
  let n = run.n;
  for (let k = 0; k < 12; k++) {
    const hash = link(n, apart);
    if (hash.length <= LONG) return done(hash, n);
    n = Math.max(2, Math.floor(n * Math.min(0.97, LONG / hash.length)));
  }
  return null;
}

/**
 * The ride in these bytes (whose checksum and format are right), or null if they don't add up. `y`: this page's slope; on
 * another mountain (`seed`, `faces`) the ride means nothing yet, the page has to go there first.
 */
export function readOpen(b: Uint8Array, y: (s: number) => number): OpenDare | null {
  if (b.length < HEAD) return null;
  const v = new DataView(b.buffer), called = b[35]!, at = HEAD + called, apart = b[34]!;
  const value = v.getUint32(16), start = { s: v.getInt32(20) / 10, l: v.getInt32(24) / 10 }, s0 = v.getUint32(28) * STEP, n = v.getUint16(32);
  if (at > b.length || apart < 1 || apart > 50 || value < 1 || value >= 1e8 || n < 2 || n > MOST_N || start.s < 0 || start.s > MOST_S || Math.abs(start.l) > MOST_L || Math.abs(s0 - start.s) > NEAR) return null;
  const run = unpackRun(b.subarray(at), s0, n, below(y, apart), start.l);
  run.score = value;
  return {
    name: cleanName(new TextDecoder().decode(b.subarray(HEAD, at))) || 'A friend', value, run, start, end: s0 + (n - 1) * STEP,
    seed: v.getUint32(9), faces: (b[8]! & 1) === 1, ground: (b[13]! << 16) | v.getUint16(14), made: v.getUint32(4) * 60000,
  };
}
