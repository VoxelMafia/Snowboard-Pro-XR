import { STEP, type RunLine } from '../progress/BestRun';
import { packRun, unpackRun, type Below } from '../progress/RunPack';
import { cleanName } from '../net/Room';
import type { Track, TrackDef } from './TrackBuilder';
import { timed } from './ScoreBook';
import { trackCode } from './TrackParty';
import { trackNo, TRACKS } from './Tracks';
import { OPEN, readOpen, type OpenDare } from './OpenDare';

/**
 * "Beat my run": a run on a track as a link. The whole ride is in the link itself (behind the #, which no browser sends
 * to a server), so it needs no server, works while the sender is away, and opens in a game that is offline.
 *
 * A link comes from strangers. It is only ever read as numbers within bounds and one cleaned name that is shown as text;
 * anything that does not add up is no link.
 */
export interface Dare {
  readonly track: TrackDef;
  readonly name: string;
  /** What is to be beaten: points, or milliseconds on a track ridden for time. */
  readonly value: number;
  /** The ride, in its real time from the drop on. */
  readonly run: RunLine;
}

/**
 * What a link turned out to be. 'other': it was ridden on a track that has changed (or that this game does not have);
 * `newer`: the sender's game is the newer one of the two. 'open': a ride on the open mountain (OpenDare).
 */
export type Heard =
  | { readonly kind: 'dare'; readonly dare: Dare }
  | { readonly kind: 'open'; readonly open: OpenDare }
  | { readonly kind: 'other'; readonly track: TrackDef | null; readonly name: string; readonly newer: boolean }
  | { readonly kind: 'broken' };

/** Height of the bare slope, and of a track's snow over it without asking the terrain (CampaignPlacer). */
export interface Ground { y(s: number): number; over(t: Track, s: number, l: number): number }

const HASH = '#beat=';
/** Raise it when the bytes mean something else, or when what is under every track changes unseen by `print`. */
const FORMAT = 1;
/** Longest link looked at, characters (a minute's ride takes about 750), and metres ridden on behind the finish. */
const LONGEST = 6000, RUN_OUT = 100;
/** Bytes before the name: checksum 3, format 1, sender's build 4, track 2, its print 3, value 4, first point 2, points 2, length of the name 1. */
const SUM = 3, HEAD = 22;
const CLIPPED = 1, STOOD = 2;

export const isDare = (hash: string): boolean => hash.startsWith(HASH);

/** FNV-1a over whole numbers, one byte at a time. */
export class Print {
  h = 0x811c9dc5;
  add(v: number): void { for (let k = 0; k < 4; k++) this.h = Math.imul(this.h ^ ((v >>> (8 * k)) & 255), 0x01000193) >>> 0; }
  /** A length in steps of 10 cm. (Off the round values it was written with, or two browsers' last digits could round apart.) */
  length(v: number): void { this.add(Math.round(v * 10 + 0.3137)); }
  get short(): number { return (this.h ^ (this.h >>> 24)) & 0xffffff; }
}

/** A track's ground and everything built on it, as one number: a run fits only where it is the same. */
export function trackPrint(t: Track, ground: Ground): number {
  const p = new Print();
  p.length(t.start); p.length(t.finish); p.length(t.centre);
  for (let s = t.start; s <= t.finish; s += 6) {
    const mid = t.centre + t.mid[Math.round(s - t.from)]!;
    for (let d = -10; d <= 10; d += 10) p.length(ground.over(t, s, mid + d));
  }
  for (const f of t.features) for (const v of [f.s, f.lateral, f.length, f.width, f.height, f.inRun, f.deck]) p.length(Number.isFinite(v) ? v : 0);
  for (const q of t.tunnels) for (const v of [q.sa, q.sb, q.l, q.hump]) p.length(v);
  return p.short;
}

const below = (t: Track, g: Ground): Below => ({ slope: (s) => g.y(s), over: (s, l) => g.over(t, s, l) });

/** What a kept run is worth: BestRun counts up, so a time is kept as what is left of 1000 s (Campaign.ghostScore). */
export const valueOf = (t: TrackDef, r: RunLine): number => (timed(t) ? 1e6 - r.score : r.score);

/** Seconds of the run at s. */
export function timeAt(r: RunLine, s: number): number {
  const f = Math.max(0, Math.min(r.n - 1, (s - r.s0) / STEP)), i = Math.min(r.n - 2, Math.floor(f));
  return r.t[i]! + (r.t[i + 1]! - r.t[i]!) * (f - i);
}

/**
 * The run in real time. A kept run leaves out the waiting after a fall (BestRun, MAX_WAIT); in a race that time counts:
 * it goes back in where the rider lay, so that the ghost is over the line when its rider was.
 */
export function realTime(r: RunLine, finish: number, ms: number | null): RunLine {
  const t = r.t.slice(0, r.n), out = { ...r, t };
  const wait = (i: number, sec: number): void => { for (let j = Math.max(0, i); j < t.length; j++) t[j]! += sec; };
  for (const a of r.notes ?? []) if (a.stood > STOOD) wait(a.i, a.stood - CLIPPED);
  if (ms === null) return out;
  const falls = (r.notes ?? []).filter((a) => a.stood === 0 && r.s0 + a.i * STEP < finish), left = ms / 1000 - timeAt(out, finish);
  if (left > 0 && falls.length > 0) for (const a of falls) wait(a.i, left / falls.length);
  else { const k = ms / 1000 / Math.max(1, timeAt(out, finish)); for (let j = 0; j < t.length; j++) t[j]! *= k; }
  return out;
}

/** The end of an address that dares a friend to beat this run. `made`: when the sender's game was built, ms (0: not known). */
export function writeDare(t: Track, kept: RunLine, name: string, ground: Ground, made = 0): string {
  const value = valueOf(t.def, kept), run = realTime(kept, t.finish, timed(t.def) ? value : null);
  const n = Math.min(run.n, Math.ceil((t.finish + RUN_OUT - run.s0) / STEP)), called = new TextEncoder().encode(cleanName(name));
  const ride = packRun(run, n, below(t, ground), t.centre), b = new Uint8Array(HEAD + called.length + ride.length), v = new DataView(b.buffer);
  const print = trackPrint(t, ground);
  b[3] = FORMAT;
  v.setUint32(4, Math.floor(made / 60000));
  v.setUint16(8, trackCode(t.def.id));
  v.setUint8(10, print >>> 16); v.setUint16(11, print & 0xffff);
  v.setUint32(13, value);
  v.setInt16(17, Math.round((run.s0 - t.start) / STEP));
  v.setUint16(19, n);
  b[21] = called.length;
  b.set(called, HEAD);
  b.set(ride, HEAD + called.length);
  return sealed(b);
}

/** Bytes as the end of an address, their checksum in the first three. */
export function sealed(b: Uint8Array): string {
  const sum = checksum(b);
  b[0] = sum >>> 16; b[1] = (sum >>> 8) & 255; b[2] = sum & 255;
  let text = '';
  for (const c of b) text += String.fromCharCode(c);
  return HASH + btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function checksum(b: Uint8Array): number {
  const p = new Print();
  for (let i = SUM; i < b.length; i++) p.add(b[i]!);
  return p.short;
}

const BROKEN: Heard = { kind: 'broken' };

/** What the end of an address says. `made`: when this game was built, ms (0: not known). */
export function readDare(hash: string, ground: Ground, made = 0): Heard {
  // (a messenger may have hung a full stop or a bracket on)
  const text = /^#beat=([\w-]+)[).,;:!?'"\]>]*$/.exec(hash.slice(0, LONGEST + 1))?.[1];
  if (!text || hash.length > LONGEST) return BROKEN;
  let b: Uint8Array;
  try { b = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)); } catch { return BROKEN; }
  if (b.length < HEAD) return BROKEN;
  if (b[3] === OPEN && ((b[0]! << 16) | (b[1]! << 8) | b[2]!) === checksum(b)) {
    const open = readOpen(b, (s) => ground.y(s));
    return open ? { kind: 'open', open } : BROKEN;
  }
  const v = new DataView(b.buffer), code = v.getUint16(8), called = b[21]!, at = HEAD + called;
  if (((b[0]! << 16) | v.getUint16(1)) !== checksum(b) || at > b.length) return BROKEN;
  const track = TRACKS.find((t) => trackCode(t.id) === code) ?? null, newer = made > 0 && v.getUint32(4) * 60000 > made;
  if (b[3] !== FORMAT) return { kind: 'other', track: null, name: 'A friend', newer: newer || b[3]! > FORMAT };
  const name = cleanName(new TextDecoder().decode(b.subarray(HEAD, at))) || 'A friend';
  const t = track && trackNo(TRACKS.indexOf(track));
  if (!t || trackPrint(t, ground) !== ((b[10]! << 16) | v.getUint16(11))) return { kind: 'other', track, name, newer };
  const value = v.getUint32(13), s0 = t.start + v.getInt16(17) * STEP, n = v.getUint16(19);
  const most = Math.ceil((t.finish + RUN_OUT - s0) / STEP);
  if (value < 1 || value >= (timed(t.def) ? 1e6 : 1e8) || s0 < t.start - 40 || s0 > t.finish || n < 2 || n > most) return BROKEN;
  const run = unpackRun(b.subarray(at), s0, n, below(t, ground), t.centre);
  run.score = value;
  return { kind: 'dare', dare: { track: t.def, name, value, run } };
}
