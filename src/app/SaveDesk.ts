import type { LocalBook } from '../campaign/ScoreBook';
import type { FlagStore } from '../flow/DreamPolicy';
import type { BestRun } from '../progress/BestRun';
import type { Wardrobe } from '../progress/Ladder';
import { carPoints, levelOf } from '../progress/Level';
import type { Progress } from '../progress/Progress';
import { joined, keptIn, readCode, writeCode, type Refused, type Save } from '../progress/SaveCode';
import { joinedRuns, readFile, writeFile, type SaveFile } from '../progress/SaveFile';
import type { Competition } from '../score/Competition';

/** A save looked at but not loaded yet: what it holds, and what loading it would change here. */
export interface Offer { readonly file: SaveFile; readonly changes: ReadonlyMap<string, string>; readonly ghosts: number }

/** What the game keeps in memory of the things a save changes. */
interface Live { book: LocalBook; car: Progress; scores: Competition; runs: BestRun; looks: Wardrobe; name: () => string; /** The run being ridden is written down first. */ keep: () => void }

/**
 * Carrying medals, level and best runs to another device or address: the code and the file to take along, and loading one.
 * Loading only ever joins (SaveCode.joined, SaveFile.joinedRuns), it can be undone, and nothing happens before the player says so.
 */
export class SaveDesk {
  private undo: { before: Map<string, string>; after: ReadonlyMap<string, string> } | null = null;

  constructor(private readonly store: FlagStore, private readonly storage: Storage | null, private readonly live: Live) {}

  get mine(): Save { return keptIn(this.store, this.live.name()); }
  code(): string { return writeCode(this.mine); }
  file(): string { this.live.keep(); return this.storage ? writeFile(this.mine, this.storage) : this.code(); }

  /** What a code or the text of a file would bring. */
  look(text: string, file = false): Offer | Refused {
    const save = file ? readFile(text) : readCode(text);
    if (typeof save === 'string') return save;
    const got: SaveFile = 'runs' in save ? save : { save, runs: new Map() };
    if (got.runs.size > 0) this.live.keep();
    const changes = got.save ? joined(this.store, got.save) : new Map<string, string>(), runs = joinedRuns(this.store, got.runs);
    for (const [k, v] of runs.changes) changes.set(k, v);
    return { file: got, changes, ghosts: runs.more };
  }

  /** Load it. False: this device's storage is full, and nothing changed. */
  load(offer: Offer): boolean {
    // (looked at again: a run may have been kept since)
    this.live.keep();
    const changes = offer.file.save ? joined(this.store, offer.file.save) : new Map<string, string>();
    for (const [k, v] of joinedRuns(this.store, offer.file.runs).changes) changes.set(k, v);
    const before = new Map([...changes.keys()].map((k) => [k, this.store.get(k) ?? '']));
    const done = this.write(changes);
    if (done) this.undo = { before, after: changes }; else this.write(before);
    this.refresh();
    return done;
  }

  /** Can the last loading still be taken back? Not once something was ridden on top of it. */
  get canUndo(): boolean { return this.undo !== null && [...this.undo.after].every(([k, v]) => this.store.get(k) === v); }
  takeBack(): void {
    if (this.canUndo) this.write(this.undo!.before);
    this.undo = null;
    this.refresh();
  }

  private write(entries: ReadonlyMap<string, string>): boolean {
    let all = true;
    for (const [k, v] of entries) { this.store.set(k, v); all &&= (this.store.get(k) ?? '') === v; }
    return all;
  }

  private refresh(): void {
    const { book, car, scores, runs, looks } = this.live;
    book.load(); car.load(); scores.load(); runs.refresh(); looks.load();
  }
}

/** The browser's storage, null where it is blocked. */
export function deviceStorage(): Storage | null { try { return localStorage; } catch { return null; } }

/** "Level 4, 9 medals, 31 results". */
export function told(s: Save): string {
  const medals = s.tracks.filter((t) => t.medal > 0).length, results = s.tracks.reduce((n, t) => n + t.top.filter((e) => e.me).length, 0);
  return [`Level ${levelOf(s.points + carPoints(s.car))}`, count(medals, 'medal'), count(results, 'track result')].join(', ');
}
export const count = (n: number, what: string): string => `${n || 'no'} ${what}${n === 1 ? '' : 's'}`;
