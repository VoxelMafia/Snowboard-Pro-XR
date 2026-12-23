import type { FlagStore } from '../flow/DreamPolicy';
import { type Earlier, blendL, fitting, forgetOlder, isLeap, leap, leapOf, pointsOf } from '../progress/BestRun';

/** Metres of fall line between two stored points. */
const STEP = 2;
/** Longest line kept: a whole day's run, 24 km. */
const MAX = 12000;
/** Runs remembered per start. */
const KEEP = 3;
/** Versioned with the terrain, as BestRun's runs are: old lines from a mountain that has changed are dropped.
 * (v3: lines from before 2026-12-21 had their tunnel stretches on the spur's top; v4: the flow lines' new hits.) */
const KEY = 'sbx.tracks.v4.', BEFORE = 'sbx.tracks.v3.';
export const forgetAllTracks = (storage: Pick<Storage, 'length' | 'key' | 'removeItem'>): number => forgetOlder(storage, 'sbx.tracks.');
export const forgetOldTracks = (storage: Pick<Storage, 'length' | 'key' | 'removeItem'>): number => forgetOlder(storage, 'sbx.tracks.', KEY, BEFORE);
/** One character per point: lateral step in units of 5 cm (offset), times two, plus 1 while on the snow. */
const UNIT = 0.05, ZERO = 0x2000, REACH = 0x0fff;
/** How far ahead of the rider old tracks are laid into the snow, and how much is laid at a time, metres. */
const AHEAD = 46, BATCH = 8;

interface OldLine { s0: number; n: number; l: Float32Array; down: Uint8Array }

/**
 * The mountain remembers: the lines of the last runs from a start stay in the snow. The newest is
 * still a clear trench; older ones are shallower and wider, as if it had snowed on them since.
 * A line is one lateral value every two metres of fall line (about 0.5 kB per kilometre stored).
 * The old tracks are laid into the snow just ahead of the rider, a few metres at a time, as marks
 * in the same track map the board cuts, so they cost no draw call of their own.
 * Recording uses one fixed buffer: riding never allocates.
 */
export class TrackMemory {
  /** Lines in the snow from earlier runs, newest first. */
  lines: OldLine[] = [];
  /** Marks laid since the start (tests, debug). */
  laid = 0;
  private key = '';
  private readonly rec: OldLine = { s0: 0, n: 0, l: new Float32Array(MAX), down: new Uint8Array(MAX) };
  private started = false;
  private kept = false;
  private atS = 0;
  private atL = 0;
  private fedTo = -Infinity;
  private readonly a = new Float64Array(2);
  private readonly b = new Float64Array(2);

  constructor(private readonly store: FlagStore) {}

  /** A new drop from `key` (the start): loads what earlier runs left there (`earlier`: and those under another name, see BestRun). */
  begin(key: string, earlier: Earlier | null = null): void {
    this.key = KEY + key;
    this.started = false;
    this.kept = false;
    this.rec.n = 0;
    this.fedTo = -Infinity;
    this.lines = decode(this.store.get(this.key));
    if (earlier && this.lines.length < KEEP) this.lines = [...this.lines, ...decode(this.store.get(KEY + earlier.key)).filter((r) => fitting(r, STEP, earlier.fits))].slice(0, KEEP);
  }

  /** Where the rider is now (slope coordinates); `down` = the board is marking the snow. */
  record(s: number, l: number, down: boolean): void {
    const r = this.rec;
    if (!this.started) {
      this.started = true;
      r.s0 = Math.ceil(s / STEP) * STEP;
      r.n = 0;
    } else if (s > this.atS) {
      for (let p = r.s0 + r.n * STEP; p <= s && r.n < MAX; p += STEP) {
        const i = r.n++;
        r.l[i] = blendL(this.atL, l, (p - this.atS) / (s - this.atS));
        r.down[i] = down && Math.abs(l - this.atL) < 4 ? 1 : 0;
      }
    } else return;
    this.atS = s;
    this.atL = l;
  }

  /** The run so far joins the remembered lines (run over, page closing). Safe to call any number of times; not while riding. */
  keep(): void {
    const r = this.rec;
    if (!this.key || r.n < 20) return;
    const mine: OldLine = { s0: r.s0, n: r.n, l: r.l.slice(0, r.n), down: r.down.slice(0, r.n) };
    const stored = decode(this.store.get(this.key));
    // Kept before in this run: the longer line replaces it.
    if (this.kept) stored.shift();
    this.kept = true;
    try { this.store.set(this.key, encode([mine, ...stored].slice(0, KEEP))); } catch { /* storage full: the tracks are only for looks */ }
  }

  /**
   * Lay the old tracks into the snow ahead of the rider at fall-line position `riderS`.
   * `mark` cuts one stretch (world XZ from, to, half width m, depth 0..1).
   */
  feed(riderS: number, toWorldXZ: (s: number, l: number, out: Float64Array) => Float64Array,
    mark: (x0: number, z0: number, x1: number, z1: number, halfWidth: number, depth: number) => void): void {
    if (this.lines.length === 0) return;
    const to = riderS + AHEAD;
    if (this.fedTo === -Infinity) this.fedTo = riderS - 20;
    if (to - this.fedTo < BATCH) return;
    // (a jump far down the hill: start again from there)
    if (to - this.fedTo > 200) this.fedTo = riderS - 20;
    const from = Math.ceil(this.fedTo / STEP) * STEP, end = Math.floor(to / STEP) * STEP;
    for (let k = 0; k < this.lines.length; k++) {
      const line = this.lines[k]!;
      // Snow since: each run older is shallower and wider.
      const depth = 0.5 / (1 + k * 0.7), half = 0.17 + k * 0.07;
      for (let s = from; s < end; s += 2 * STEP) {
        const i = Math.round((s - line.s0) / STEP);
        if (i < 0 || i + 2 >= line.n || !line.down[i] || !line.down[i + 1] || !line.down[i + 2]) continue;
        const p = toWorldXZ(s, line.l[i]!, this.a), q = toWorldXZ(s + 2 * STEP, line.l[i + 2]!, this.b);
        mark(p[0]!, p[1]!, q[0]!, q[1]!, half, depth);
        this.laid++;
      }
    }
    this.fedTo = end;
  }
}

export function encode(lines: readonly OldLine[]): string {
  return JSON.stringify(lines.map((r) => {
    let was = 0, str = '';
    for (let i = 0; i < r.n; i++) {
      let d = Math.round(r.l[i]! / UNIT) - was;
      // (over a ridge the next face counts from its own middle: a step far past one character's reach)
      if (Math.abs(d) > 2 * REACH) { was += d; str += leap(d); continue; }
      d = Math.max(-REACH, Math.min(REACH, d));
      was += d;
      str += String.fromCharCode(ZERO + (d + REACH) * 2 + (r.down[i] ? 1 : 0));
    }
    return { s0: r.s0, p: str };
  }));
}

export function decode(raw: string | null): OldLine[] {
  if (!raw) return [];
  try {
    const o = JSON.parse(raw) as { s0: number; p: string }[];
    return o.filter((e) => Number.isFinite(e.s0) && typeof e.p === 'string' && e.p.length >= 2).map((e) => {
      const n = pointsOf(e.p), l = new Float32Array(n), down = new Uint8Array(n);
      for (let i = 0, k = 0, q = 0; i < n; i++, k++) {
        if (isLeap(e.p, k)) { q += leapOf(e.p, k); k += 2; l[i] = q * UNIT; continue; } // (never on the snow just there)
        const c = e.p.charCodeAt(k) - ZERO;
        q += (c >> 1) - REACH;
        l[i] = q * UNIT;
        down[i] = c & 1;
      }
      return { s0: e.s0, n, l, down };
    });
  } catch { return []; }
}
