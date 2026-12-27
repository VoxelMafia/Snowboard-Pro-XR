import { TrickTracker } from '../training/TrickTracker';

/** The mini games a room plays, by their number on the wire. 0 = none. */
export const enum Mini { None, Jump, Last, Copy }
export interface GameDef { readonly id: Mini; readonly name: string; /** The whole rule in one line. */ readonly rule: string; readonly seconds: number }
export const GAMES: readonly GameDef[] = [
  { id: Mini.Jump, name: 'Longest jump', rule: 'Land the farthest', seconds: 60 },
  { id: Mini.Last, name: 'Last one standing', rule: 'New trick in time or out', seconds: 75 },
  { id: Mini.Copy, name: 'Copy my trick', rule: 'First trick, all copy it', seconds: 90 },
];
export const gameDef = (id: number): GameDef | null => GAMES.find((g) => g.id === id) ?? null;

/** Last one standing: seconds to land the next trick, from the first one down to the shortest, reached after so long. */
const FUSE = 15, FUSE_MIN = 7, FUSE_OVER = 60;
export function fuse(t: number): number {
  return FUSE - (FUSE - FUSE_MIN) * Math.max(0, Math.min(1, t / FUSE_OVER));
}

/**
 * A trick as it is set and copied: what turns and whether there is a grab. Which grab, and which way
 * round, is each rider's own: on a phone, a pad and in a headset it must be the same trick.
 */
export interface Sig { halves: number; /** + = back. */ flips: number; grab: boolean }
export function sigOf(rotation: number, flip: number, grab: boolean, out: Sig): Sig {
  out.flips = Math.max(-9, Math.min(9, Math.round(flip / (2 * Math.PI)))) || 0;
  out.halves = Math.min(20, Math.round(Math.abs(rotation) / Math.PI));
  // (a flip with half a turn in it is still a flip: rotationName)
  if (out.flips !== 0 && out.halves < 2) out.halves = 0;
  out.grab = grab;
  return out;
}
/** Something to copy at all. */
export const worthCopying = (t: Sig): boolean => t.halves > 0 || t.flips !== 0 || t.grab;
/** Is `did` the trick `set`? A grab on top is welcome; a cork may be half a turn off. */
export function copies(did: Sig, set: Sig): boolean {
  if (did.flips !== set.flips || (set.grab && !did.grab)) return false;
  return Math.abs(did.halves - set.halves) <= (set.flips !== 0 && set.halves > 0 && did.halves > 0 ? 1 : 0);
}
/** "360 + grab", "Backflip", "Cork 720". */
export function sigName(t: Sig): string {
  const turn = TrickTracker.rotationName(t.halves * Math.PI, t.flips * 2 * Math.PI).replace(/^[FB]S /, '');
  const name = turn ? turn[0]!.toUpperCase() + turn.slice(1) : '';
  return !t.grab ? name : name ? `${name} + grab` : 'Any grab';
}
/** Does whoever set the trick get the point? When at least half of the others missed it. */
export const setterScores = (others: number, copied: number): boolean => others > 0 && (others - copied) * 2 >= others;

/** Points a place in a mini game adds to the session. */
export const PRIZE: readonly number[] = [3000, 1500, 750];

/** One rider in the ranking. `key`: higher is better, 0 or less = nothing done. */
export interface Row { name: string; me: boolean; key: number; text: string }
/** Best first; equal on all screens the same way round. */
export function rank(rows: Row[], n: number): void {
  for (let i = 1; i < n; i++) {
    const r = rows[i]!;
    let j = i - 1;
    while (j >= 0 && (rows[j]!.key < r.key || (rows[j]!.key === r.key && rows[j]!.name > r.name))) { rows[j + 1] = rows[j]!; j--; }
    rows[j + 1] = r;
  }
}
/** Place from 0, shared by equals. */
export function placeOf(rows: readonly Row[], i: number): number {
  while (i > 0 && rows[i - 1]!.key === rows[i]!.key) i--;
  return i;
}
/** Still in counts above every time ridden: the tricks landed decide between those. */
export const STANDING = 1e6;
export function keyOf(game: number, value: number, out: boolean): number {
  return game === Mini.Last && !out ? STANDING + value : value;
}
/** How a rider's result reads in the list. */
export function resultText(game: number, value: number, out: boolean): string {
  if (game === Mini.Jump) return value > 0 ? `${Math.round(value / 100)} m` : '-';
  if (game === Mini.Last) return out ? `${Math.floor(value / 1000)} s` : 'in';
  return String(value);
}
