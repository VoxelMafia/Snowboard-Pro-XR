/** One rider on the board. */
export interface Standing {
  id: string;
  name: string;
  score: number;
  /** Their best single trick this session, and what it was. */
  best: number;
  trick: string;
  /** Their best combo this session. */
  combo: number;
  me: boolean;
}

const blank = (): Standing => ({ id: '', name: '', score: 0, best: 0, trick: '', combo: 0, me: false });

/**
 * The riders of a session in order of their points. Filled anew whenever somebody's numbers may
 * have changed (begin, put for each rider, end); `version` moves only when the board really differs,
 * so whoever draws it knows when to. Nothing is allocated after the constructor.
 */
export class Leaderboard {
  /** Sorted: rows[0] leads. Only the first `count` are riders. */
  rows: Standing[];
  count = 0;
  version = 0;
  private next: Standing[];
  private n = 0;

  constructor(readonly size: number) {
    this.rows = Array.from({ length: size }, blank);
    this.next = Array.from({ length: size }, blank);
  }

  begin(): void {
    this.n = 0;
  }

  put(id: string, name: string, score: number, best: number, trick: string, combo: number, me: boolean): void {
    if (this.n >= this.size) return;
    const r = this.next[this.n++]!;
    r.id = id; r.name = name; r.me = me; r.trick = trick;
    r.score = clean(score); r.best = clean(best); r.combo = clean(combo);
  }

  /** Sort what was put and take it over. True if the board changed. */
  end(): boolean {
    const a = this.next, n = this.n;
    // Insertion sort: a handful of riders, nearly in order already.
    for (let i = 1; i < n; i++) {
      const r = a[i]!;
      let j = i - 1;
      while (j >= 0 && ahead(r, a[j]!)) { a[j + 1] = a[j]!; j--; }
      a[j + 1] = r;
    }
    let same = n === this.count;
    for (let i = 0; same && i < n; i++) {
      const x = a[i]!, y = this.rows[i]!;
      same = x.id === y.id && x.name === y.name && x.score === y.score && x.best === y.best && x.trick === y.trick && x.combo === y.combo && x.me === y.me;
    }
    if (same) return false;
    this.next = this.rows;
    this.rows = a;
    this.count = n;
    this.version++;
    return true;
  }

  /** The local rider's place, from 0; -1 if not on the board. */
  get mine(): number {
    for (let i = 0; i < this.count; i++) if (this.rows[i]!.me) return i;
    return -1;
  }

  /**
   * Which rows a short list of `max` lines shows: the leaders, with the last line given to the
   * local rider when they are further down. Writes the places (from 0) into `out`; returns how many.
   */
  shortList(max: number, out: Int8Array): number {
    const n = Math.min(max, this.count, out.length), mine = this.mine;
    for (let i = 0; i < n; i++) out[i] = i;
    if (n > 0 && mine >= n) out[n - 1] = mine;
    return n;
  }
}

/** Points first; equal on points, the same order on every rider's screen. */
function ahead(a: Standing, b: Standing): boolean {
  if (a.score !== b.score) return a.score > b.score;
  if (a.name !== b.name) return a.name < b.name;
  return a.id < b.id;
}

function clean(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
