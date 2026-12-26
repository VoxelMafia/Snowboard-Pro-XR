import { TRACKS } from '../campaign/Tracks';
import type { FlagStore } from '../flow/DreamPolicy';
import { GRAB_KINDS } from '../render/CrewModel';
import { BUDGET, KEY, TOP, decode, encode, sameRun, type RunLine } from './BestRun';
import { readCode, writeCode, type Refused, type Save } from './SaveCode';

/**
 * A save as a file: the save code, and with it the kept runs that ride along as ghosts. Files come from strangers as
 * codes do: a run is only taken when every one of its points could have been ridden.
 */
export interface SaveFile {
  /** Null in a file of ghosts alone (Settings > Export ghosts). */
  readonly save: Save | null;
  /** The runs by the start they were ridden from (BestRun's keys). */
  readonly runs: ReadonlyMap<string, readonly RunLine[]>;
}

const NAME = 'sbx-save';
/** Largest file looked at (all a browser keeps for a page is about 15 MB written out), and starts in it. */
export const LARGEST = 40e6;
const MOST_STARTS = 300;

type Kept = Pick<Storage, 'length' | 'key' | 'getItem'>;

export function writeFile(save: Save, storage: Kept): string {
  const runs: Record<string, string> = {};
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i), raw = k?.startsWith(KEY) ? storage.getItem(k) : null;
    if (k && raw) runs[k] = raw;
  }
  return JSON.stringify({ file: NAME, version: 1, save: writeCode(save), runs });
}

export function readFile(text: string): SaveFile | Refused {
  if (text.length > LARGEST) return 'broken';
  if (!text.trimStart().startsWith('{')) { const save = readCode(text); return typeof save === 'string' ? save : { save, runs: new Map() }; }
  let o: Record<string, unknown>;
  try { o = JSON.parse(text) as Record<string, unknown>; } catch { return 'broken'; }
  const ghosts = o['file'] === 'sbx-ghosts';
  if (!ghosts && o['file'] !== NAME) return 'none';
  if (typeof o['version'] !== 'number') return 'broken';
  if (o['version'] > 1) return 'newer';
  let save: Save | null = null;
  if (!ghosts) {
    const s = typeof o['save'] === 'string' ? readCode(o['save']) : 'broken';
    if (typeof s === 'string') return s;
    save = s;
  }
  const runs = new Map<string, readonly RunLine[]>(), kept = o[ghosts ? 'kept' : 'runs'];
  if (typeof kept !== 'object' || kept === null) return 'broken';
  for (const [k, raw] of Object.entries(kept).slice(0, MOST_STARTS)) {
    // (runs of a mountain that has changed since would ride through its snow)
    if (!k.startsWith(KEY) || !aStart(k.slice(KEY.length)) || typeof raw !== 'string' || raw.length > 2 * BUDGET) continue;
    const good = decode(raw).filter(ridden);
    if (good.length > 0) runs.set(k, good);
  }
  return { save, runs };
}

/** A place runs start from: a campaign track, or a spot on a mountain (WhichMountain.runsFrom). */
const aStart = (k: string): boolean => (k.startsWith('track.') ? TRACKS.some((t) => t.id === k.slice(6)) : /^\d{1,10}(m\d{1,3})?\.-?\d{1,7}\.-?\d{1,7}$/.test(k));

/** Could this have been ridden? One bad number in a ghost can black out the whole picture. */
function ridden(r: RunLine): boolean {
  if (r.n > 7500 || !(r.score > 0 && r.score < 1e9) || !Number.isInteger(r.s0) || r.s0 < 0 || r.s0 > 5e5) return false;
  for (let i = 0; i < r.n; i++) {
    if (!(Math.abs(r.l[i]!) < 2e5 && Math.abs(r.y[i]!) < 1e4 && Math.abs(r.yaw[i]!) < 1e5 && Math.abs(r.flip[i]!) < 1e5 && Math.abs(r.edge[i]!) < 7)) return false;
    if (!(r.t[i]! >= (i > 0 ? r.t[i - 1]! : 0) && r.t[i]! < 1e5) || !whole(r.down[i]!, 1) || !whole(r.rail[i]!, 2) || !whole(r.grab[i]!, GRAB_KINDS.length)) return false;
  }
  return (r.notes ?? []).every((a) => whole(a.i, r.n) && a.stood >= 0 && a.stood < 1e6);
}
const whole = (v: number, most: number): boolean => Number.isInteger(v) && v >= 0 && v <= most;

/** What is kept for each start with the file's runs among this device's own, the best TOP of both; only what changes. */
export function joinedRuns(store: FlagStore, runs: SaveFile['runs']): { changes: Map<string, string>; more: number } {
  const changes = new Map<string, string>();
  let more = 0;
  for (const [k, theirs] of runs) {
    const own = decode(store.get(k)), had = new Set(own.map(sameRun));
    const fresh = theirs.filter((r) => !had.has(sameRun(r)));
    // (behind an equal score: this device's own)
    const top = [...own, ...fresh].sort((a, b) => b.score - a.score).slice(0, TOP);
    let text = encode(top);
    while (text.length > BUDGET && top.length > 1) { top.pop(); text = encode(top); }
    const come = top.filter((r) => fresh.includes(r)).length;
    if (come > 0) { changes.set(k, text); more += come; }
  }
  return { changes, more };
}
