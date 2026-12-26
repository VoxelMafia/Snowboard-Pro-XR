import { KEEP, LocalBook, type Entry, type Medal } from '../campaign/ScoreBook';
import { TRACKS } from '../campaign/Tracks';
import type { FlagStore } from '../flow/DreamPolicy';
import { cleanLine, cleanName } from '../net/Room';
import { joinBest, storedBest, type Best } from '../score/Competition';
import { joinLook, KINDS, lookIn, type Choice } from './Ladder';
import { MARKS_KM, Progress } from './Progress';

/**
 * What a rider has earned, as one line of text to carry to another device or another address of the game: medals, the
 * best results on every track, the rider's points, the car's level and the best of the free ride. (Ghosts are too big
 * for a line of text: SaveFile.)
 *
 * A code comes from strangers. It is only ever read as numbers within bounds, ids this game knows, and short cleaned
 * names that are shown as text; anything that does not add up is no code at all.
 */
export interface Save {
  readonly name: string;
  readonly points: number;
  readonly car: { readonly level: number; readonly saves: number; readonly bestSaved: number; readonly banked: number };
  readonly best: Best;
  readonly tracks: readonly SavedTrack[];
  /** What the rider chose to wear. */
  readonly look: Partial<Choice>;
}
export interface SavedTrack { readonly id: string; readonly medal: Medal; readonly landed: boolean; readonly finished: boolean; readonly top: readonly Entry[] }
/** Why a text is no save: 'none' (no code in it), 'cut' (its end is missing), 'broken', or 'newer' (made by a later version of the game). */
export type Refused = 'none' | 'cut' | 'broken' | 'newer';

/**
 * SPXR1.<bytes>. The bytes are in plain base64 (+ and /): chat programs take the _ and * of other spellings for italics and
 * swallow them. The full stop at the end tells a code cut short. Raise the number only when old games can't read the new
 * bytes: what is added goes at the end, and a game that doesn't know it reads what it knows.
 */
const FORMAT = 1, LONGEST = 40_000;
/** Bounds of what is believed. */
const MOST = 1e12, MOST_RESULT = 1e8, MOST_TRACKS = 200, MOST_NAMES = 2000;

/** What is kept in `store`. */
export function keptIn(store: FlagStore, name: string): Save {
  const book = new LocalBook(store), car = new Progress(store, []).data;
  return {
    name: cleanName(name), points: book.points, car, best: storedBest(store),
    tracks: TRACKS.map((t) => ({ id: t.id, medal: book.medal(t.id), landed: book.landed(t.id), finished: book.finished(t.id), top: book.top(t) })).filter((t) => t.finished || t.top.length > 0),
    look: lookIn(store).chosen,
  };
}

/**
 * What `store` would hold with the save's results joined to its own, as the entries that change (none: it has nothing
 * new). Of everything the better one stays, and nothing is added up, so loading a save twice changes nothing.
 */
export function joined(store: FlagStore, save: Save): Map<string, string> {
  const changes = new Map<string, string>();
  const over: FlagStore = { get: (k) => changes.get(k) ?? store.get(k), set: (k, v) => { changes.set(k, v); } };
  const book = new LocalBook(over);
  for (const t of save.tracks) {
    const def = TRACKS.find((d) => d.id === t.id);
    if (!def) continue;
    if (t.finished) book.award(t.id, t.medal, t.landed);
    // (one that is in both lists is the same run; two equal ones in one list are two)
    const own = book.top(def).slice();
    for (const e of t.top) {
      const same = own.findIndex((o) => o.value === e.value && o.me === e.me && o.name === e.name);
      if (same >= 0) own.splice(same, 1); else book.add(def, e);
    }
  }
  if (save.points > book.points) book.earn(save.points - book.points);
  new Progress(over, []).join(save.car);
  joinBest(over, save.best);
  joinLook(over, save.look);
  // (written anew but the same as before, or the nothing of a device that has none either: no change)
  const bare = new Map<string, string>(), none: FlagStore = { get: () => null, set: (k, v) => { bare.set(k, v); } };
  new Progress(none, []).join({ level: 0, saves: 0, bestSaved: 0, banked: 0 });
  joinBest(none, { score: 0, best: 0, trick: '', combo: 0 });
  for (const [k, v] of changes) if (v === (store.get(k) || bare.get(k))) changes.delete(k);
  return changes;
}

export function writeCode(s: Save): string {
  const w = new Writer();
  w.number(FORMAT);
  w.text(s.name);
  for (const n of [s.points, s.car.level, s.car.saves, s.car.bestSaved, s.car.banked, s.best.score, s.best.best, s.best.combo]) w.number(n);
  w.text(s.best.trick);
  const names = [...new Set(s.tracks.flatMap((t) => t.top.map((e) => e.name)))];
  w.number(names.length);
  for (const n of names) w.text(n);
  w.number(s.tracks.length);
  for (const t of s.tracks) {
    w.text(t.id);
    w.number(t.medal | (t.landed ? 4 : 0) | (t.finished ? 8 : 0));
    w.number(t.top.length);
    for (const e of t.top) { w.number(Math.min(e.value, MOST_RESULT)); w.number(names.indexOf(e.name) * 2 + (e.me ? 1 : 0)); }
  }
  for (const k of KINDS) w.text(s.look[k] ?? '');
  const sum = crc(w.bytes);
  for (let k = 0; k < 4; k++) w.bytes.push((sum >>> (8 * k)) & 255);
  let text = '';
  for (const b of w.bytes) text += String.fromCharCode(b);
  return `SPXR${FORMAT}.${btoa(text).replace(/=+$/, '')}.`;
}

/** The save in a text: the code alone, or a message it was sent in. */
export function readCode(text: string): Save | Refused {
  const at = text.search(/SPXR\d/);
  if (at < 0) return 'none';
  // (a messenger may have broken it into lines)
  const m = /^SPXR(\d{1,3})\.([A-Za-z0-9+/]*)(\.?)/.exec(text.slice(at, at + LONGEST).replace(/[\s\u200b\ufeff]+/g, ''));
  if (!m) return 'broken';
  if (Number(m[1]) > FORMAT) return 'newer';
  if (!m[3]) return 'cut';
  let b: number[];
  try { b = Array.from(atob(m[2]!), (c) => c.charCodeAt(0)); } catch { return 'broken'; }
  const n = b.length - 4;
  if (n < 1 || crc(b.slice(0, n)) !== ((b[n]! | (b[n + 1]! << 8) | (b[n + 2]! << 16) | (b[n + 3]! << 24)) >>> 0)) return 'broken';
  try { return read(new Reader(b.slice(0, n))); } catch { return 'broken'; }
}

function read(r: Reader): Save {
  if (r.number(FORMAT) !== FORMAT) throw new Error('format');
  const name = cleanName(r.text()), points = r.number();
  const car = { level: r.number(MARKS_KM.length), saves: r.number(), bestSaved: r.number(1e7), banked: r.number() };
  const score = r.number(), best = r.number(), combo = r.number(), trick = cleanLine(r.text(), 40);
  const names = Array.from({ length: r.number(MOST_NAMES) }, () => cleanName(r.text()) || 'Rider');
  const tracks: SavedTrack[] = [], seen = new Set<string>();
  for (let k = r.number(MOST_TRACKS); k > 0; k--) {
    const id = r.text(), bits = r.number(15);
    const top = Array.from({ length: r.number(KEEP) }, (): Entry => {
      const value = r.number(MOST_RESULT), who = r.number();
      const called = names[who >> 1];
      if (value < 1 || called === undefined) throw new Error('entry');
      return { name: called, value, me: (who & 1) === 1 };
    });
    if (seen.has(id)) throw new Error('twice');
    seen.add(id);
    // (a track of another version of the game: there is nothing to keep it for)
    if (TRACKS.some((t) => t.id === id)) tracks.push({ id, medal: (bits & 3) as Medal, landed: (bits & 4) > 0, finished: (bits & 11) > 0, top });
  }
  // (a code from before there were looks ends here)
  const look: Partial<Choice> = {};
  for (const k of KINDS) if (r.more) look[k] = r.text();
  return { name, points, car, best: { score, best, trick, combo }, tracks, look };
}

/** Whole numbers seven bits at a time, lowest first; texts as their length and UTF-8. */
class Writer {
  readonly bytes: number[] = [];
  number(v: number): void {
    let n = Math.min(MOST, Math.max(0, Math.floor(v))); // (down: a save never holds more than its device does)
    while (n > 127) { this.bytes.push((n % 128) | 128); n = Math.floor(n / 128); }
    this.bytes.push(n);
  }
  text(s: string): void { const b = new TextEncoder().encode(s); this.number(b.length); this.bytes.push(...b); }
}

class Reader {
  private at = 0;
  constructor(private readonly b: readonly number[]) {}
  get more(): boolean { return this.at < this.b.length; }
  number(most = MOST): number {
    for (let v = 0, k = 1; ; k *= 128) {
      const c = this.b[this.at++];
      if (c === undefined || k > MOST) throw new Error('end');
      v += (c & 127) * k;
      if (c < 128) { if (v > most) throw new Error('bounds'); return v; }
    }
  }
  text(): string {
    const n = this.number(200), from = this.at;
    if ((this.at += n) > this.b.length) throw new Error('end');
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(this.b.slice(from, this.at)));
  }
}

function crc(bytes: readonly number[]): number {
  let c = ~0;
  for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
