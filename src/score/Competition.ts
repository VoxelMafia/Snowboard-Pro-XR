import type { FlagStore } from '../flow/DreamPolicy';
import { ROOM_SIZE, type Room } from '../net/Room';
import type { Callout, TrickTracker } from '../training/TrickTracker';
import { Leaderboard } from './Leaderboard';
import { COMBO } from './Scoring';

const KEY = 'sbx.scoreBest';
/** Lines of the leaderboard shown while riding. */
export const LIST = 5;
/** Seconds between two looks at the room for the leaderboard. */
const LOOK = 0.25;

/** 12,345. (By hand: the first toLocaleString loads the browser's language tables, 25 ms in the middle of a landing.) */
export const points = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');

/** What the display writes in its corner. `version` moves whenever any of it changes. */
export interface Words {
  readonly version: number;
  readonly pointsText: string;
  readonly comboText: string;
  readonly bestText: string;
  readonly listCount: number;
  readonly listMine: number;
  readonly listRank: readonly string[];
  readonly listName: readonly string[];
  readonly listPoints: readonly string[];
}

export interface Best { score: number; best: number; trick: string; combo: number }

/** The best a device has seen. */
export function storedBest(store: FlagStore): Best {
  const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  try {
    const o = JSON.parse(store.get(KEY) ?? '{}') as Partial<Record<keyof Best, unknown>>;
    return { score: n(o.score), best: n(o.best), trick: typeof o.trick === 'string' ? o.trick.slice(0, 40) : '', combo: n(o.combo) };
  } catch { return { score: 0, best: 0, trick: '', combo: 0 }; } // damaged: no best yet
}

/** Another device's best joins this one's: of each the better. */
export function joinBest(store: FlagStore, o: Best): void {
  const p = storedBest(store);
  store.set(KEY, JSON.stringify({ score: Math.max(p.score, o.score), best: Math.max(p.best, o.best), trick: o.best > p.best ? o.trick : p.trick, combo: Math.max(p.combo, o.combo) }));
}

/**
 * The competition every ride is: points from the first drop-in to the end of the session, counted
 * the same alone and in a room. In a room each rider tells the others their own numbers (Room
 * carries them) and every screen sorts the same board; there is no referee to lose when somebody
 * leaves. Entering a room starts everybody's session from zero.
 *
 * It also holds the words the display shows. They are built here when something happens (a trick,
 * a bank, a change on the board), never per frame: update() only compares numbers.
 */
export class Competition implements Words {
  /** Somebody else's words in the corner instead (a campaign track: its clock and places); null = these. */
  over: Words | null = null;
  readonly board = new Leaderboard(ROOM_SIZE);
  /** This session: points banked, best single trick (and its name), best combo. */
  score = 0;
  best = 0;
  trick = '';
  combo = 0;
  /** The best this device has seen, over all sessions. */
  readonly personal: Best = { score: 0, best: 0, trick: '', combo: 0 };
  online = false;

  /** The words on screen. `version` moves when any but the trick line changes; `trickSeq` with each new trick line. */
  version = 0;
  pointsText = '0';
  /** The chain being built, e.g. "x3  1,240"; '' when there is none. */
  comboText = '';
  /** Alone: the personal best to beat; '' in a room. */
  bestText = '';
  trickSeq = 0;
  trickText = '';
  trickPoints = '';
  /** The multiplier it brought the chain to, "x3"; '' for a trick on its own. */
  trickChain = '';
  /** What the line is: a trick, a small thing (an edge saved, a hop), a fall, or a call that is no trick (a countdown, a finish). */
  trickKind: 'trick' | 'small' | 'fall' | 'call' = 'trick';
  /** Moves with every chain of two tricks or more that is banked: "Combo x3" and what it brought, "+4,530". */
  bankSeq = 0;
  bankName = '';
  bankText = '';
  /** Seconds left before the chain banks, as a share of the whole (0 without a chain). */
  get chainLeft(): number {
    const c = this.tracker.chain;
    return c.links > 1 ? Math.max(0, Math.min(1, c.timer / COMBO.window)) : 0;
  }
  /** The short leaderboard: `listCount` lines, the local rider's at `listMine` (-1: none). */
  listCount = 0;
  listMine = -1;
  readonly listRank: string[] = new Array<string>(LIST).fill('');
  readonly listName: string[] = new Array<string>(LIST).fill('');
  readonly listPoints: string[] = new Array<string>(LIST).fill('');

  private code = '';
  private soloBest = '';
  private acc = LOOK;
  /** Your numbers changed: the room is told at the next update. */
  private news = true;
  private readonly places = new Int8Array(LIST);

  constructor(private readonly tracker: TrickTracker, private readonly store: FlagStore) {
    this.load();
    tracker.onTrick = (c) => this.onTrick(c);
    tracker.onBank = (p, links) => this.onBank(p, links);
    tracker.onDrop = () => { this.comboText = ''; this.version++; };
  }

  /** Read this device's best (again: a save code was loaded). */
  load(): void {
    Object.assign(this.personal, storedBest(this.store));
    this.soloBest = this.personal.score > 0 ? `Best ${points(this.personal.score)}` : '';
    this.news = true;
  }

  /** Once a frame. Allocates nothing unless the board or the room changed. */
  update(room: Room, dt: number): void {
    const online = room.state === 'in';
    if (online !== this.online || (online && room.code !== this.code)) {
      this.online = online;
      this.code = room.code;
      if (online) this.restart();
      this.news = true;
    }
    this.acc += dt;
    if (this.acc < LOOK && !this.news) return;
    this.acc = 0;
    if (online) {
      room.score = this.score; room.best = this.best; room.trick = this.trick; room.combo = this.combo;
      if (this.news) room.tell();
    }
    this.news = false;
    const b = this.board;
    b.begin();
    b.put('', room.name || 'You', this.score, this.best, this.trick, this.combo, true);
    if (online) for (let i = 0; i < room.friends.length; i++) {
      const f = room.friends[i];
      if (f) b.put(f.id, f.name, f.score, f.best, f.trick, f.combo, false);
    }
    const best = online ? '' : this.soloBest;
    if (!b.end() && best === this.bestText) return;
    this.bestText = best;
    // Alone the points say it all: the list is for a room.
    const n = online ? b.shortList(LIST, this.places) : 0;
    this.listCount = n;
    this.listMine = -1;
    for (let i = 0; i < n; i++) {
      const place = this.places[i]!, r = b.rows[place]!;
      this.listRank[i] = String(place + 1);
      this.listName[i] = r.name;
      this.listPoints[i] = points(r.score);
      if (r.me) this.listMine = i;
    }
    this.version++;
  }

  /** A new session from zero (on entering a room). The personal best stays. */
  restart(): void {
    this.score = this.best = this.combo = 0;
    this.trick = '';
    this.pointsText = '0';
    this.comboText = '';
    this.news = true;
    this.version++;
  }

  /** The whole board as lines of text: the result card between runs. */
  summary(): string {
    const b = this.board, lines: string[] = [];
    lines.push(`Session ${points(this.score)} points${this.best ? `  ·  best trick ${this.trick} ${points(this.best)}` : ''}${this.combo ? `  ·  best combo ${points(this.combo)}` : ''}`);
    if (this.online && b.count > 1) for (let i = 0; i < b.count; i++) lines.push(`${i + 1}. ${b.rows[i]!.name}  ${points(b.rows[i]!.score)}`);
    else if (this.personal.score > 0) lines.push(`Personal best ${points(this.personal.score)}`);
    return lines.join('\n');
  }

  /** Points won beside the tricks (a mini game). */
  prize(won: number): void {
    this.score += won;
    this.pointsText = points(this.score);
    this.news = true;
    this.version++;
  }

  /** Nothing counts (the dream line rides by itself). */
  paused = false;

  /** Big words that are no trick (a countdown, a finish). */
  call(text: string, small = ''): void {
    this.trickText = text;
    this.trickPoints = small.toUpperCase();
    this.trickChain = '';
    this.trickKind = 'call';
    this.trickSeq++;
  }

  private onTrick(c: Callout): void {
    if (this.paused) return;
    this.trickText = c.trick;
    this.trickPoints = c.points > 0 ? `+${points(c.points)}` : '';
    this.trickSeq++;
    if (c.points > this.best) { this.best = c.points; this.trick = c.trick.slice(0, 40); this.news = true; }
    this.trickKind = c.verdict === 'BAIL' ? 'fall' : c.points > 0 && c.points < 150 ? 'small' : c.points > 0 ? 'trick' : 'call';
    const chain = this.tracker.chain;
    this.trickChain = c.points > 0 && chain.multiplier > 1 ? `x${chain.multiplier}` : '';
    if (chain.links > 0) this.chainTimes = chain.multiplier;
    const combo = chain.links > 1 ? `x${chain.multiplier}  ${points(chain.value)}` : '';
    if (combo !== this.comboText) { this.comboText = combo; this.version++; }
  }

  private chainTimes = 1;
  private onBank(banked: number, links: number): void {
    if (this.paused) return;
    if (links > 1) { this.bankName = this.chainTimes > 1 ? `Combo x${this.chainTimes}` : 'Combo'; this.bankText = `+${points(banked)}`; this.bankSeq++; }
    this.score += banked;
    if (banked > this.combo) this.combo = banked;
    this.pointsText = points(this.score);
    this.comboText = '';
    this.news = true;
    this.version++;
    const p = this.personal;
    if (this.score <= p.score && this.best <= p.best && this.combo <= p.combo) return;
    if (this.best > p.best) { p.best = this.best; p.trick = this.trick; }
    p.score = Math.max(p.score, this.score);
    p.combo = Math.max(p.combo, this.combo);
    this.soloBest = `Best ${points(p.score)}`;
    this.store.set(KEY, JSON.stringify(p));
  }
}
