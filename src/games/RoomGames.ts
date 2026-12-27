import type { TrackParty } from '../campaign/TrackParty';
import type { EventBus, GameEvents } from '../core/EventBus';
import { Doing } from '../net/Motion';
import { ROOM_SIZE, type Friend, type Room } from '../net/Room';
import { LIST, points as grouped, type Words } from '../score/Competition';
import type { TrickTracker } from '../training/TrickTracker';
import { copies, fuse, GAMES, gameDef, keyOf, Mini, placeOf, PRIZE, rank, resultText, setterScores, sigName, sigOf, worthCopying, type Row, type Sig } from './Rules';

/** First bytes of the room messages (1 riders, 2 and 3 snowballs, 9 the hour, 10 to 12 tracks): what is played, how a rider is doing in it. */
export const GAME_KIND = 13, SCORE_KIND = 14;
const GAME_BYTES = 18, SCORE_BYTES = 12;

export const enum Phase { Off, Waiting, Called, On, Over }
/** Seconds: with everybody riding until the first game and between two; its name is up this long before "Go"; the result stays this long. */
const FIRST = 12, BETWEEN = 25, CALLED = 8, OVER = 7;
/** When time is up a jump in the air may still land, seconds. */
const LANDING = 4;
/** Whoever starts to ride this late still plays last one standing, seconds. */
const LATE = 5;
/** Copy my trick, seconds: to show one, to copy it, and to see who did; no new trick is asked for with less than this left. */
const SHOW = 14, COPY = 16, TALLY = 3, LAST_TURN = 20;
/** A copy in the air as its time ran out may still land; the setter counts them after that. Seconds. */
const LATE_COPY = 1;
/** A host heard to be there who says nothing more (their page asleep): the game ends without them this long after its time, seconds. */
const LOST = 20;
/** Told again this often, seconds; and how often the places are looked at. */
const TELL = 1, LOOK = 0.25;

const enum Turn { Show, Copy, Tally }

export interface GameHooks {
  /** Big words in front of the rider for two seconds. */
  say(text: string, small?: string): void;
  /** Close the menu and ride: the games begin. */
  ride(): void;
  /** A second of the last three to land a trick in has passed. */
  tick(): void;
  /** Points won for the session. */
  prize(points: number): void;
  /** Where the board is this very moment (a frame old is a metre off). */
  at(): { readonly x: number; readonly z: number };
}
/** The rider in the frame just ridden. */
export interface GameRider { /** On the board and on the mountain (not walking, flying, dreaming). */ riding: boolean; /** Has dropped in. */ under: boolean; grounded: boolean; rail: boolean; crashed: boolean }

/** How one rider is doing in the game being played. */
interface Tally { id: string; round: number; value: number; plays: boolean; out: boolean; closed: boolean; tricks: number; sig: Sig; copied: number }
const tally = (): Tally => ({ id: '', round: 0, value: 0, plays: false, out: false, closed: false, tricks: 0, sig: { halves: 0, flips: 0, grab: false }, copied: 0 });

/** A rider's name on the wire. */
export function riderCode(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return (h % 65535) + 1;
}
const setBit = (on: boolean, bit: number): number => (on ? bit : 0);

/**
 * Mini games on the free mountain: while friends ride together the room is given a short game every
 * now and then, picked by chance. Nobody is moved or stopped: it is announced, counts for a minute
 * or so on the run everybody is on, and pays points into the session.
 *
 * Whoever minds the room's door says what is played and when, once a second, so a latecomer hears it
 * and the next host carries on from what everybody knows. Each rider counts their own game and tells
 * the others; every screen ranks the same numbers. The words go to the corner in place of the
 * session's points while a game is on (Competition.over).
 */
export class RoomGames implements Words {
  phase: Phase = Phase.Off;
  /** The game called, being played or just over, and its number, 1..255 and round again. */
  game: Mini = Mini.None;
  round = 0;

  version = 0;
  pointsText = '';
  comboText = '';
  readonly bestText = '';
  listCount = 0;
  listMine = -1;
  readonly listRank: string[] = new Array<string>(LIST).fill('');
  readonly listName: string[] = new Array<string>(LIST).fill('');
  readonly listPoints: string[] = new Array<string>(LIST).fill('');

  /** End of the phase and of the turn (copy my trick), ms on the page's own clock. */
  private until = 0;
  private turnUntil = 0;
  private turn = 0;
  private step: Turn = Turn.Show;
  private readonly set: Sig = { halves: 0, flips: 0, grab: false };
  /** Who set the trick (riderCode), 0 = nobody yet. */
  private setter = 0;
  private readonly me = tally();
  private readonly theirs = Array.from({ length: ROOM_SIZE - 1 }, tally);
  /** Tricks of each friend already looked at by the host (the last place is the host's own). */
  private readonly seen = new Int16Array(ROOM_SIZE);
  /** Tricks set in this game: none is asked for twice. */
  private readonly used: string[] = [];
  private bag: Mini[] = [];
  private heard = false;
  private greeted = false;
  private told = 0;
  private look = 0;
  /** Of this turn: riders beside the setter, and those who have copied. */
  private others = 0;
  private copied = 0;
  /** This turn's setter has had, or missed, the point. */
  private judged = true;
  /** Take-off of the jump in the air. */
  private up = false;
  private x0 = 0;
  private z0 = 0;
  private railed = false;
  private readonly rider: GameRider = { riding: false, under: false, grounded: true, rail: false, crashed: false };
  private readonly did: Sig = { halves: 0, flips: 0, grab: false };
  /** Last one standing: when the next trick must be down (s of play), and the last one. */
  private due = 0;
  private lastTrick = '';
  private ticked = 0;
  private lead = 0;
  private leader = '';
  private said = 0;
  private shownMain = NaN;
  private shownSub = NaN;
  private won = 0;
  private readonly rows: Row[] = Array.from({ length: ROOM_SIZE }, () => ({ name: '', me: false, key: 0, text: '' }));
  private players = 0;
  private readonly bytes = new Uint8Array(new ArrayBuffer(GAME_BYTES));
  private readonly view = new DataView(this.bytes.buffer);
  private readonly mine = new Uint8Array(new ArrayBuffer(SCORE_BYTES));
  private readonly mineView = new DataView(this.mine.buffer);

  constructor(private readonly room: Room, private readonly party: TrackParty, tracker: TrickTracker, bus: EventBus<GameEvents>, private readonly hooks: GameHooks,
    private readonly now: () => number = () => performance.now(), private readonly random: () => number = Math.random) {
    const named = tracker.onTrick;
    tracker.onTrick = (c) => { named?.(c); if (c.points > 0) this.trick(c.trick); };
    bus.on('takeoff', () => { this.up = this.rider.riding; this.railed = false; const p = this.hooks.at(); this.x0 = p.x; this.z0 = p.z; });
    bus.on('railLock', () => { this.railed = true; this.up = false; });
    bus.on('land', (e) => {
      const up = this.up;
      this.up = false;
      if (e.grade === 'bail') return;
      if (up) this.jumped(Math.hypot(e.x - this.x0, e.z - this.z0), e.airTime);
      const way = e.switchTakeoff ? -1 : 1;
      if (!this.railed) this.landed(sigOf(e.rotation, (e.flip ?? 0) * way, e.grabTime > 0.2 || !!e.superKind, this.did));
      this.railed = false;
    });
    bus.on('bail', () => { this.up = false; if (this.live(Mini.Last)) this.drop('You fell'); });
  }

  // --- The menu -----------------------------------------------------------------------------------

  /** The room plays mini games. */
  get on(): boolean { return this.phase !== Phase.Off; }
  /** The host wants them, or not. */
  play(on: boolean): void {
    if (this.party.guest || on === this.on) return;
    this.enter(on ? Phase.Waiting : Phase.Off, FIRST);
    this.greeted = false;
    this.tell();
  }
  /** The words for the corner: this while a game is called, played or just over. */
  get words(): Words | null { return this.phase >= Phase.Called ? this : null; }

  // --- Every frame --------------------------------------------------------------------------------

  /** `free`: the room rides the endless mountain, not a track. `rider` is copied. */
  frame(dt: number, free: boolean, rider: GameRider): void {
    Object.assign(this.rider, rider);
    if (!rider.riding) this.up = false;
    const { room } = this;
    if (room.state !== 'in') {
      // (picked before the room is open: kept; left: over)
      if (this.heard) { this.heard = false; this.enter(Phase.Off, 0); }
      return;
    }
    this.heard ||= room.host;
    if (!free && this.on) { if (room.host) this.play(false); else this.enter(Phase.Off, 0); }
    if (this.phase === Phase.Off) { if (room.host) this.tellAgain(dt); return; }
    // Two have found each other: off the menu and onto the board. (whoever has said where they stand has the mountain before them)
    if (!this.greeted && this.company() > 0) { this.greeted = true; this.hooks.ride(); }
    if (room.count === 0) { this.greeted = false; if (this.phase !== Phase.Waiting) this.enter(Phase.Waiting, FIRST); }

    const left = this.left;
    if (this.phase === Phase.Waiting) {
      // (time passes only while two are riding)
      if (room.host) { if (this.underway() < 2) this.until += dt * 1000; else if (left <= 0) this.call(); }
    } else if (this.phase === Phase.Called) {
      this.count(left);
      if (left <= 0) this.go();
    } else if (this.phase === Phase.On) this.playing(left);
    else if (left <= 0 && room.host) { this.enter(Phase.Waiting, BETWEEN); this.tell(); }
    if (!room.host) {
      const late = this.now() - this.until;
      if (this.phase === Phase.On && late > LOST * 1000) this.over(); else if (this.phase === Phase.Over && late > LANDING * 1000) this.enter(Phase.Waiting, BETWEEN);
    }
    if (room.host) this.tellAgain(dt);
    if (this.phase >= Phase.Called) this.write(dt);
  }

  private get left(): number { return Math.max(0, (this.until - this.now()) / 1000); }
  private get turnLeft(): number { return Math.max(0, (this.turnUntil - this.now()) / 1000); }
  /** Seconds since "Go". */
  private get played(): number { return (gameDef(this.game)?.seconds ?? 0) - (this.until - this.now()) / 1000; }
  private live(game: Mini): boolean { return this.phase === Phase.On && this.game === game && this.me.plays && !this.me.out; }

  /** Friends whose mountain is there. */
  private company(): number {
    let n = 0;
    for (const f of this.room.friends) if (f?.track.latest) n++;
    return n;
  }

  /** Riders who are on their way down, you included. */
  private underway(): number {
    let n = this.rider.riding && this.rider.under ? 1 : 0;
    const now = this.now();
    for (const f of this.room.friends) {
      const d = f?.track.latest?.doing;
      if (d !== undefined && d !== Doing.Standing && d <= Doing.Fallen && f!.track.silence(now) < 2000) n++;
    }
    return n;
  }

  private enter(phase: Phase, seconds: number): void {
    this.phase = phase;
    this.until = this.now() + seconds * 1000;
    this.shownMain = this.shownSub = NaN;
    if (phase === Phase.Off || phase === Phase.Waiting) this.listCount = 0;
    this.version++;
  }

  // --- The host's part ----------------------------------------------------------------------------

  /** The next game, by chance: each comes once before any comes again, and never twice running. */
  private call(): void {
    if (this.bag.length === 0) {
      this.bag = GAMES.map((g) => g.id);
      for (let i = this.bag.length - 1; i > 0; i--) { const j = Math.floor(this.random() * (i + 1)); [this.bag[i], this.bag[j]] = [this.bag[j]!, this.bag[i]!]; }
      if (this.bag[this.bag.length - 1] === this.game) this.bag.reverse();
    }
    this.announce(this.bag.pop()!, (this.round % 255) + 1, CALLED);
    this.tell();
  }

  private tellAgain(dt: number): void { if ((this.told += dt) >= TELL) this.tell(); }
  private tell(): void {
    this.told = 0;
    if (!this.room.host || this.room.count === 0) return;
    const v = this.view;
    v.setUint8(0, GAME_KIND);
    v.setUint8(1, this.phase);
    v.setUint8(2, this.round);
    v.setUint8(3, this.game);
    v.setUint16(4, Math.min(65535, Math.round(this.left * 100)));
    v.setUint8(6, this.turn);
    v.setUint8(7, this.step);
    v.setUint16(8, Math.round(this.turnLeft * 100));
    v.setUint16(10, this.setter);
    v.setUint8(12, this.set.halves);
    v.setInt8(13, this.set.flips);
    v.setUint8(14, this.set.grab ? 1 : 0);
    this.room.broadcast(this.bytes.slice(0));
  }

  /** Copy my trick: whose trick it is, and when the next one is asked for. */
  private turns(left: number): void {
    const turnLeft = this.turnLeft;
    if (this.step === Turn.Show) {
      let by = 0, from: Tally | null = null;
      const free = turnLeft <= 0; // (nobody showed one: whoever set the last may)
      for (let k = 0; k <= this.theirs.length; k++) {
        const t = this.tallyOf(k);
        if (!t || t.tricks === this.seen[k]) continue;
        const code = this.codeOf(k);
        if (code === this.setter && !free) continue; // (kept: it counts once nobody else has shown one)
        this.seen[k] = t.tricks;
        if (from || !worthCopying(t.sig) || this.used.includes(sigName(t.sig))) continue;
        by = code; from = t;
      }
      if (from) {
        this.take(this.turn, Turn.Copy, COPY, by, from.sig);
        this.tell();
      } else if (left <= 0) this.finish();
      return;
    }
    this.countCopies();
    if (this.step === Turn.Copy) {
      if (turnLeft > 0 && this.copied < this.others) return;
      this.take(this.turn, Turn.Tally, TALLY, this.setter, this.set);
      this.tell();
    } else if (turnLeft <= 0) {
      if (left < LAST_TURN) { this.finish(); return; }
      this.take((this.turn % 255) + 1, Turn.Show, SHOW, this.setter, this.set);
      this.tell();
    }
  }
  private finish(): void { this.over(); this.tell(); }

  // --- The game on every screen -------------------------------------------------------------------

  private announce(game: Mini, round: number, left: number): void {
    this.enter(Phase.Called, left);
    this.game = game;
    this.round = round;
    this.said = 4;
    this.listCount = 0;
    this.reset();
    const d = gameDef(game);
    if (d) this.hooks.say(d.name); // (the rule stands in the corner until "Go")
  }

  private reset(): void {
    const m = this.me;
    m.round = this.round; m.value = m.tricks = m.copied = 0;
    m.plays = m.out = m.closed = false;
    this.turn = 1; this.step = Turn.Show; this.setter = 0; this.judged = true;
    this.turnUntil = 0;
    this.used.length = 0;
    this.seen.fill(0);
    this.lead = 0; this.leader = '';
    this.lastTrick = '';
    this.due = fuse(0); this.ticked = 4;
    this.won = 0;
  }

  /** 3, 2, 1. */
  private count(left: number): void {
    const n = Math.ceil(left - 1e-6);
    if (n < this.said && n > 0) { this.said = n; this.hooks.say(String(n)); }
  }

  /** "Go", or (come in later) `left` seconds before the end. */
  private go(left = 99): void {
    const d = gameDef(this.game)!;
    this.enter(Phase.On, Math.min(d.seconds, left));
    this.turnUntil = this.now() + SHOW * 1000;
    this.up = false; // (a jump begun before "Go" is not one of these)
    if (left > d.seconds - 2) this.hooks.say('Go!', this.game === Mini.Copy ? 'Show a trick' : '');
    this.join();
    if (this.room.host) this.tell();
  }

  /** Whoever rides plays, also when they come in the middle; last one standing only from the start. */
  private join(): void {
    if (this.me.plays || this.me.out || !this.rider.riding || (this.game === Mini.Last && this.played > LATE)) return;
    this.me.plays = true;
    this.score();
  }

  private playing(left: number): void {
    const { me, rider, room } = this;
    this.join();
    const down = rider.grounded || rider.rail || rider.crashed || !rider.riding;
    if (this.live(Mini.Last)) {
      const wait = this.due - this.played;
      if (wait <= 0 && down && !rider.rail && left > 0) this.drop('Too slow');
      else { const n = Math.ceil(wait); if (n < this.ticked && n > 0 && n <= 3) this.hooks.tick(); this.ticked = n; }
    }
    if (this.game === Mini.Copy) {
      this.judge();
      if (room.host) this.turns(left);
      return;
    }
    if (left <= 0 && me.plays && !me.closed && (this.game !== Mini.Jump || !this.up || down)) { me.closed = true; this.score(); }
    if (!room.host) return;
    let all = 0, standing = 0, open = 0;
    for (let k = 0; k <= this.theirs.length; k++) {
      const t = this.tallyOf(k);
      if (!t) continue;
      all++;
      if (!t.out) standing++;
      if (!t.closed) open++;
    }
    const settled = this.game === Mini.Last && this.played > LATE && (all < 2 ? standing === 0 : standing < 2);
    if (settled || (left <= 0 && (open === 0 || this.now() - this.until > LANDING * 1000))) this.finish();
  }

  /** Everybody's numbers are in: who has won, and what it pays. */
  private over(): void {
    this.enter(Phase.Over, OVER);
    this.places();
    const n = this.players;
    let mine = -1, best = 0;
    for (let i = 0; i < n; i++) {
      const r = this.rows[i]!;
      if (r.me) mine = i;
      if (r.key > 0 && r.key === this.rows[0]!.key) best++;
    }
    const top = this.rows[0]!, place = mine < 0 ? -1 : placeOf(this.rows, mine);
    this.won = n > 1 && mine >= 0 && this.rows[mine]!.key > 0 ? PRIZE[place] ?? 0 : 0;
    if (this.won > 0) this.hooks.prize(this.won);
    const small = this.won > 0 ? `+${grouped(this.won)}` : '';
    if (n === 0 || best === 0) this.hooks.say('Nobody wins');
    else if (best > 1) this.hooks.say(place === 0 ? 'You share the win' : 'A draw', small);
    else this.hooks.say(top.me ? 'You win' : `${top.name} wins`, top.me ? small : this.game === Mini.Last ? small : top.text);
    this.version++;
  }

  // --- What the rider does ------------------------------------------------------------------------

  private jumped(metres: number, air: number): void {
    // (nothing rides that fast: moved to a friend, or the start, in between)
    if (!this.live(Mini.Jump) || this.me.closed || metres > air * 60 + 5) return;
    const cm = Math.round(metres * 100), { me } = this;
    if (metres < 3 || cm <= me.value) return;
    me.value = cm;
    this.score();
    if (cm > this.lead) { this.lead = cm; this.leader = ''; this.hooks.say(resultText(this.game, cm, false), 'You lead'); } else this.hooks.say(resultText(this.game, cm, false), 'Your best');
  }

  /** A trick named and counted, on snow or a rail. */
  private trick(name: string): void {
    if (!this.live(Mini.Last) || name === 'Air' || name === 'Edge save' || name === this.lastTrick) return;
    this.lastTrick = name;
    this.me.value++;
    this.due = this.played + fuse(this.played);
    this.score();
  }

  private drop(why: string): void {
    const { me } = this;
    me.out = me.closed = true;
    me.value = Math.max(1, Math.round(this.played * 1000));
    this.score();
    this.hooks.say('You are out', why);
  }

  private landed(t: Sig): void {
    const { me } = this;
    if (!this.live(Mini.Copy) || !worthCopying(t)) return;
    me.sig.halves = t.halves; me.sig.flips = t.flips; me.sig.grab = t.grab;
    me.tricks = (me.tricks % 255) + 1;
    const open = this.step === Turn.Copy || (this.step === Turn.Tally && this.turnLeft > TALLY - LATE_COPY);
    if (open && this.setter !== riderCode(this.room.id) && me.copied !== this.turn && copies(t, this.set)) {
      me.copied = this.turn;
      me.value++;
      this.hooks.say('Copied', '+1');
    }
    this.score();
  }

  /** Who plays this game: friend k, or you (after the last of them); null when they don't, or have left. */
  private tallyOf(k: number): Tally | null {
    const own = k === this.theirs.length, t = own ? this.me : this.theirs[k]!;
    return t.round === this.round && t.plays && (own || this.room.friends[k]?.id === t.id) ? t : null;
  }
  private codeOf(k: number): number { return riderCode(k === this.theirs.length ? this.room.id : this.theirs[k]!.id); }

  /** The others of this turn, and how many of them have copied its trick. */
  private countCopies(): void {
    this.others = this.copied = 0;
    for (let k = 0; k <= this.theirs.length; k++) {
      const t = this.tallyOf(k);
      if (!t || this.codeOf(k) === this.setter) continue;
      this.others++;
      if (t.copied === this.turn) this.copied++;
    }
  }

  /** The copies are in: everybody is told, and the setter counts their own point. */
  private judge(): void {
    if (this.judged || this.step !== Turn.Tally || this.turnLeft > TALLY - LATE_COPY - 0.5) return;
    this.judged = true;
    this.countCopies();
    const { others, copied } = this, mine = this.setter === riderCode(this.room.id), paid = setterScores(others, copied);
    if (mine && paid) { this.me.value++; this.score(); }
    if (others > 0) this.hooks.say(copied === 0 ? 'Nobody copied it' : copied === others ? (others === 1 ? 'Trick copied' : 'Everybody copied it') : `${copied} of ${others} copied it`, mine && paid ? '+1' : '');
  }

  /** Copy my trick has moved on (told by the host, or by being it). */
  private take(turn: number, step: Turn, seconds: number, setter: number, set: Sig): void {
    this.turn = turn; this.step = step; this.setter = setter;
    this.turnUntil = this.now() + seconds * 1000;
    this.set.halves = set.halves; this.set.flips = set.flips; this.set.grab = set.grab;
    this.shownSub = NaN;
    if (step === Turn.Show) {
      // (what was landed until now was for the last trick; every screen keeps count, any of them may be the next host)
      for (let k = 0; k < this.theirs.length; k++) this.seen[k] = this.theirs[k]!.tricks;
      this.seen[this.theirs.length] = this.me.tricks;
      this.hooks.say(setter === riderCode(this.room.id) ? 'Let them show one' : 'Show a trick');
      return;
    }
    if (step !== Turn.Copy) return;
    this.judged = false;
    this.used.push(sigName(set));
    const mine = setter === riderCode(this.room.id);
    this.hooks.say(mine ? 'They copy you' : `Copy ${this.nameOf(setter)}`, sigName(set));
  }
  private nameOf(code: number): string {
    for (const f of this.room.friends) if (f && riderCode(f.id) === code) return f.name;
    return 'it';
  }

  // --- The line -----------------------------------------------------------------------------------

  /** Tell the others how you are doing (again every second, with the look at the places). */
  private score(): void {
    this.look = LOOK;
    this.sinceScore = 0;
    const { me, mineView: v } = this;
    v.setUint8(0, SCORE_KIND);
    v.setUint8(1, me.round);
    v.setUint32(2, me.value);
    v.setUint8(6, setBit(me.plays, 1) | setBit(me.out, 2) | setBit(me.closed, 4) | setBit(me.sig.grab, 8));
    v.setUint8(7, me.tricks);
    v.setUint8(8, me.sig.halves);
    v.setInt8(9, me.sig.flips);
    v.setUint8(10, me.copied);
    v.setUint8(11, 0);
    this.room.broadcast(this.mine.slice(0));
  }
  private sinceScore = 0;

  /** A room message: true if it was one of these. */
  hear(f: Friend, d: DataView): boolean {
    const kind = d.getUint8(0);
    if (kind === SCORE_KIND) {
      if (d.byteLength < SCORE_BYTES) return true;
      const t = this.theirs[f.slot];
      if (!t) return true;
      const flags = d.getUint8(6), was = t.id === f.id && t.round === d.getUint8(1), out = was && t.out;
      t.id = f.id; t.round = d.getUint8(1); t.value = d.getUint32(2);
      t.plays = (flags & 1) !== 0; t.out = (flags & 2) !== 0; t.closed = (flags & 4) !== 0; t.sig.grab = (flags & 8) !== 0;
      t.tricks = d.getUint8(7); t.sig.halves = Math.min(20, d.getUint8(8)); t.sig.flips = Math.max(-9, Math.min(9, d.getInt8(9))); t.copied = d.getUint8(10);
      this.look = LOOK;
      if (this.phase !== Phase.On || t.round !== this.round) return true;
      if (this.game === Mini.Jump && t.value > this.lead) {
        // (said when the lead goes to somebody else, not each time they add to it)
        const over = this.leader !== f.id;
        this.lead = t.value; this.leader = f.id;
        if (over) this.hooks.say(`${f.name} ${resultText(this.game, t.value, false)}`, 'leads');
      }
      if (this.game === Mini.Last && t.out && !out) this.hooks.say(`${f.name} is out`);
      return true;
    }
    if (kind !== GAME_KIND) return false;
    if (d.byteLength < GAME_BYTES || this.room.host || (!f.minds && this.heard)) return true;
    this.heard = true;
    this.follow(d);
    return true;
  }

  /** What the host says is on. */
  private follow(d: DataView): void {
    const phase = d.getUint8(1) as Phase, round = d.getUint8(2), game = d.getUint8(3) as Mini, left = d.getUint16(4) / 100;
    if (phase > Phase.Over || (phase >= Phase.Called && !gameDef(game))) return;
    if (phase === Phase.Off || phase === Phase.Waiting) {
      if (phase !== this.phase) { if (phase === Phase.Off) this.greeted = false; this.enter(phase, left); }
      this.until = this.now() + left * 1000;
      this.round = round; this.game = game;
      return;
    }
    if (round !== this.round || this.phase < Phase.Called) {
      this.round = round; this.game = game;
      if (phase === Phase.Over) return; // (come in at the end: the next one)
      this.announce(game, round, phase === Phase.Called ? left : 0);
    }
    if (phase === Phase.On && this.phase === Phase.Called) this.go(left);
    if (phase === Phase.Over && this.phase === Phase.On) this.over();
    if (phase !== this.phase) return; // (a moment ahead of the host)
    // The host's clock is the one that counts, but a late message doesn't make this one jump.
    const until = this.now() + left * 1000;
    if (Math.abs(until - this.until) > 250) this.until = until;
    if (phase !== Phase.On || game !== Mini.Copy) return;
    const turn = d.getUint8(6), step = d.getUint8(7) as Turn, turnLeft = d.getUint16(8) / 100;
    if (step > Turn.Tally || (turn === this.turn && step === this.step)) return;
    this.take(turn, step, turnLeft, d.getUint16(10), { halves: Math.min(20, d.getUint8(12)), flips: Math.max(-9, Math.min(9, d.getInt8(13))), grab: d.getUint8(14) === 1 });
  }

  // --- The words ----------------------------------------------------------------------------------

  /** Texts are made anew only when what they say has changed. */
  private write(dt: number): void {
    if (this.phase === Phase.On && this.me.plays && (this.sinceScore += dt) >= TELL) this.score();
    if ((this.look += dt) >= LOOK) { this.look = 0; if (this.phase !== Phase.Called) this.places(); }
    const d = gameDef(this.game)!, { me } = this, left = Math.ceil(this.left);
    let main: number, sub: number;
    if (this.phase === Phase.Called) { main = -1; sub = left; }
    else if (this.phase === Phase.Over) { main = -2; sub = -this.won - 1; }
    else {
      const wait = this.game === Mini.Last ? Math.max(0, Math.ceil(this.due - this.played)) : 0;
      main = !me.plays ? -3 : me.out ? -4 : this.game === Mini.Last ? wait : me.value;
      sub = this.game === Mini.Copy ? this.step * 1000 + Math.ceil(this.turnLeft) : left;
    }
    if (main === this.shownMain && sub === this.shownSub) return;
    this.shownMain = main; this.shownSub = sub;
    this.version++;
    if (this.phase === Phase.Called) { this.pointsText = d.name; this.comboText = `${d.rule}  ${left}`; return; }
    if (this.phase === Phase.Over) { this.pointsText = d.name; this.comboText = this.won > 0 ? `+${grouped(this.won)} points` : 'Over'; return; }
    this.pointsText = !me.plays ? 'Watching' : me.out ? 'Out' : this.game === Mini.Last ? String(main) : this.game === Mini.Jump ? resultText(this.game, me.value, false) : grouped(me.value);
    const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (this.game !== Mini.Copy) this.comboText = `${this.game === Mini.Last && me.plays && !me.out ? 'New trick' : d.name}  ${clock}`;
    else {
      const t = Math.ceil(this.turnLeft), mine = this.setter === riderCode(this.room.id);
      this.comboText = this.step === Turn.Show ? `${mine ? 'They show one' : 'Show a trick'}  ${t}` : this.step === Turn.Copy ? `${mine ? 'They copy' : 'Copy'}: ${sigName(this.set)}  ${t}` : sigName(this.set);
    }
  }

  private places(): void {
    const { rows, room, me, game } = this;
    let n = 0;
    const put = (name: string, t: Tally, mine: boolean): void => {
      if (t.round !== this.round || !t.plays) return;
      const r = rows[n++]!;
      r.name = name; r.me = mine; r.key = keyOf(game, t.value, t.out); r.text = resultText(game, t.value, t.out);
    };
    put(room.name || 'You', me, true);
    for (let k = 0; k < this.theirs.length; k++) { const f = room.friends[k], t = this.theirs[k]!; if (f && f.id === t.id) put(f.name, t, false); }
    rank(rows, n);
    this.players = n;
    let mine = -1;
    const shown = Math.min(LIST, n);
    for (let i = 0; i < n; i++) if (rows[i]!.me) mine = i;
    for (let i = 0; i < shown; i++) {
      // (further down the list than it is long: the last line is yours)
      const at = i === shown - 1 && mine >= shown ? mine : i, r = rows[at]!, place = String(placeOf(rows, at) + 1);
      if (this.listName[i] !== r.name || this.listPoints[i] !== r.text || this.listRank[i] !== place) this.version++;
      this.listRank[i] = place; this.listName[i] = r.name; this.listPoints[i] = r.text;
    }
    const line = mine < 0 ? -1 : Math.min(mine, shown - 1);
    if (shown !== this.listCount || line !== this.listMine) { this.listCount = shown; this.listMine = line; this.version++; }
  }
}
