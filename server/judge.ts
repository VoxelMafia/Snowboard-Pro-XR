import { unpackRun, type Below } from '../src/progress/RunPack';
import type { RunLine } from '../src/progress/BestRun';
import { COMBO, flipPoints, POINTS, spinPoints } from '../src/score/Scoring';

/** What the service has to know of a track (tables.ts writes it from the game itself). */
export interface TrackFacts {
  readonly id: string;
  /** Its number in a link, and the print of what lies on it (Dare.trackPrint). */
  readonly code: number;
  readonly print: number;
  /** Metres down the mountain, and the middle of its column. */
  readonly start: number;
  readonly finish: number;
  readonly centre: number;
  /** Ridden for the clock. */
  readonly timed: boolean;
  /** Milliseconds or points gold takes. */
  readonly gold: number;
}

export type Fault = 'broken' | 'version' | 'unlikely';
export type Verdict = { readonly value: number; readonly ride: Uint8Array } | Fault;

/** The bytes before the ride itself, as Dare.writeDare lays them. */
const HEAD = 22, FORMAT = 1, STEP = 2, RUN_OUT = 100;
/** (The heights in a run are told from the snow under it. They are not judged, so any snow will do.) */
const FLAT: Below = { slope: () => 0, over: () => 0 };
/** Nobody rides a whole track faster than this, m/s, nor in less than this part of the gold time. */
const FASTEST = 45, OF_GOLD = 0.6;

function checksum(b: Uint8Array): number {
  let h = 0x811c9dc5;
  for (let i = 3; i < b.length; i++) for (let k = 0; k < 4; k++) h = Math.imul(h ^ ((b[i]! >>> (8 * k)) & 255), 0x01000193) >>> 0;
  return (h ^ (h >>> 24)) & 0xffffff;
}

/**
 * Is this a run on that track, and can it be worth what it says? The game runs on the player's own computer, so nobody can
 * prove from here that it was really ridden. What can be told: it is whole, it was ridden on today's snow, the clock in it
 * and the one it claims are the same, and its flights and rails could be worth that many points at the very best.
 */
export function judge(text: string, t: TrackFacts): Verdict {
  let b: Uint8Array;
  try { b = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)); } catch { return 'broken'; }
  if (b.length <= HEAD) return 'broken';
  const v = new DataView(b.buffer), print = (b[10]! << 16) | v.getUint16(11);
  if (((b[0]! << 16) | v.getUint16(1)) !== checksum(b)) return 'broken';
  if (b[3] !== FORMAT || v.getUint16(8) !== t.code || print !== t.print) return 'version';
  // (a name typed by a player is never taken: names here are made up by the game, see WorldName)
  if (b[21] !== 0) return 'broken';
  const value = v.getUint32(13), s0 = t.start + v.getInt16(17) * STEP, n = v.getUint16(19);
  if (value < 1 || value >= (t.timed ? 1e6 : 1e8) || s0 < t.start - 40 || s0 > t.start + 60) return 'broken';
  const over = Math.ceil((t.finish - s0) / STEP);
  if (n < over - 20 || n > over + RUN_OUT / STEP + 1) return 'broken';
  const ride = b.subarray(HEAD), run = unpackRun(ride, s0, n, FLAT, t.centre);
  const end = run.t[Math.min(n - 1, over)]!;
  if (end < (t.finish - t.start) / FASTEST) return 'unlikely';
  if (t.timed ? Math.abs(end - value / 1000) > 1.5 || value < t.gold * OF_GOLD : value > most(run, t.gold)) return 'unlikely';
  return { value, ride };
}

/** More points than a run with these flights and rails can have brought, everything about it at its best. */
export function most(r: RunLine, gold: number): number {
  let sum = 0, stretches = 0;
  for (let i = 1; i < r.n; i++) {
    if (r.down[i]! > 0.5) continue;
    let e = i, spin = 0, flip = 0, rail = 0;
    for (; e < r.n && r.down[e]! < 0.5; e++) { spin += Math.abs(r.yaw[e]! - r.yaw[e - 1]!); flip += Math.abs(r.flip[e]! - r.flip[e - 1]!); if (r.rail[e]! > 0) rail++; }
    const air = r.t[Math.min(r.n - 1, e)]! - r.t[i - 1]!;
    let p = (spinPoints(Math.ceil(spin / Math.PI)) + flipPoints(Math.ceil(flip / (2 * Math.PI)))) * POINTS.offAxis * POINTS.superSpin;
    p += 2 * (POINTS.grab + POINTS.grabPerSecond * Math.min(air, POINTS.grabHoldMax));
    if (air > 0.5) p += POINTS.boardOff + POINTS.boardOffPerSecond * Math.min(air, POINTS.superHoldMax);
    p = p * POINTS.switchTakeoff + air * POINTS.airPerSecond;
    if (rail > 0) p += POINTS.railOn + rail * STEP * POINTS.railMetre + POINTS.railLine + POINTS.railTransfer + POINTS.railAcross + 4 * POINTS.railChange + Math.ceil(spin / (Math.PI / 2)) * POINTS.railSpinQuarter;
    sum += p * POINTS.switchLanding * POINTS.stomp * POINTS.sweetSpot;
    stretches++;
    i = e;
  }
  // (butters and saved edges leave no trace in a run: some room for those, and for the highlight's bonus)
  const chain = Math.min(COMBO.maxMultiplier, stretches + 3);
  return (sum + 3000) * chain + gold * 0.2;
}
