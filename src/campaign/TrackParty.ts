import type { Friend, Room } from '../net/Room';

/** First bytes of the room messages (1 riders, 2 and 3 snowballs, 9 the hour): what is ridden, a result, ready for the next round. */
export const TRACK_KIND = 10, RESULT_KIND = 11, READY_KIND = 12;
/** Seconds from "ride" to the drop: the snow at the start is made and everybody looks up, then 3, 2, 1. */
export const COUNT = 6;
/** The host tells the room again this often, seconds (whoever just came hears it then). */
const TELL = 1;
/** Everybody in and somebody ready: the next round waits this long for the rest, seconds; and at most this long for one still riding. */
const PATIENCE = 8, LIMIT = 30;
/** A friend is connected while their mountain is still being built: the first round waits until they can see it, this long at most, seconds. */
const LOADING = 45;

export interface Result { round: number; ms: number; points: number; landed: boolean }

/** A track's name on the wire: its id as a number that stays the same when tracks are added. */
export function trackCode(id: string | null): number {
  if (id === null) return 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return (h % 65535) + 1;
}

export interface PartyHooks {
  /** The room rides this track from now on (null: the endless mountain). */
  chosen(code: number): void;
  /** To the start line. `count` seconds to the drop, 0: whoever is late drops in when they like. */
  round(count: number): void;
  /** A friend is over the line. */
  result(f: Friend, r: Result): void;
}

/**
 * Riding a track together. Whoever minds the room's door says what is ridden and when; each rider
 * times their own run and tells the others. Nobody is needed to finish a round: when the host
 * leaves, the next one carries on from what everybody already knows.
 */
export class TrackParty {
  /** Code of the track ridden (trackCode), 0 for the endless mountain. */
  code = 0;
  /** Somebody said what this room rides, be it the endless mountain: then no track starts by itself. */
  decided = false;
  /** The round last started, 1..255 and round again (0 = none yet), and whether it is on. */
  round = 0;
  running = false;
  /** When the drop opens, ms on the page's own clock: a slow machine drops in with the others. */
  private dropAt = 0;
  readonly results = new Map<string, Result>();
  private readonly ready = new Set<string>();
  private mine = false;
  private meReady = false;
  private readySince = 0;
  private told = 0;
  private friendsWere = 0;
  private waited = 0;
  private inRoom = false;
  private readonly bytes = new Uint8Array(new ArrayBuffer(12));
  private readonly view = new DataView(this.bytes.buffer);

  constructor(private readonly room: Room, private readonly hooks: PartyHooks, private readonly now: () => number = () => performance.now()) {}

  /** Seconds to the drop, 0 when it is open. */
  get count(): number { return this.dropAt > 0 ? Math.max(0, (this.dropAt - this.now()) / 1000) : 0; }

  get online(): boolean { return this.room.state === 'in' && this.room.count > 0; }
  /** Somebody else in the room says what is ridden. */
  get guest(): boolean { return this.room.state === 'in' && !this.room.host; }

  /** The host has picked a track. */
  choose(code: number): void {
    this.code = code;
    this.decided = true;
    this.running = false;
    this.results.clear();
    this.tell();
  }

  /** The host starts a round for everybody. */
  start(): void {
    this.round = (this.round % 255) + 1;
    this.open(COUNT);
    this.tell();
  }

  private open(count: number): void {
    this.running = true;
    this.results.clear();
    this.ready.clear();
    this.mine = this.meReady = false;
    this.readySince = 0;
    this.dropAt = this.now() + count * 1000;
    this.hooks.round(count);
  }

  /** You are over the line. */
  finished(ms: number, points: number, landed: boolean): void {
    this.mine = true;
    if (!this.online) return;
    const v = this.view;
    v.setUint8(0, RESULT_KIND);
    v.setUint8(1, this.round);
    v.setUint32(2, ms);
    v.setUint32(6, points);
    v.setUint8(10, landed ? 1 : 0);
    v.setUint8(11, 0);
    this.room.broadcast(this.bytes.slice(0, 12));
  }

  /** You are over the line and wait for the next round. */
  get waiting(): boolean { return this.meReady; }

  /**
   * You want another round. `down`: you are past the line, though your run did not count (you had jumped to a friend).
   * False: ride on your own (nobody here, no round, or you haven't finished this one).
   */
  again(down = false): boolean {
    if (!this.online || this.code === 0 || !(this.mine || down)) return false;
    if (!this.meReady) {
      this.meReady = true;
      this.room.broadcast(Uint8Array.of(READY_KIND, this.round) as Uint8Array<ArrayBuffer>);
    }
    return true;
  }

  /** Once a frame. `first`: the track to start with when the first friend arrives and nothing is picked. */
  frame(dt: number, first: () => number): void {
    const { room } = this;
    if (room.state !== 'in') {
      if (this.inRoom) { this.inRoom = this.running = this.decided = false; this.round = 0; this.friendsWere = this.dropAt = this.waited = 0; this.results.clear(); }
      return;
    }
    this.inRoom = true;
    // (whoever has said where they stand has the mountain before them: connected alone, they would miss 3, 2, 1 behind the start picture)
    let friends = 0;
    this.waited = room.count > 0 ? this.waited + dt : 0;
    for (const f of room.friends) if (f && (f.track.latest || this.waited > LOADING)) friends++;
    if (room.host && room.count > 0) {
      if (this.friendsWere === 0 && friends > 0 && !this.running) {
        // Two riders have found each other: off they go.
        if (!this.decided) { const code = first(); this.decided = true; if (code !== 0) { this.code = code; this.hooks.chosen(code); } }
        if (this.code !== 0) this.start(); else this.tell();
      }
      if ((this.told += dt) >= TELL) this.tell();
      this.next(dt);
    }
    this.friendsWere = friends;
    // Whoever has left waits for nothing, and nobody waits for them: the last one here rides again at once.
    if (this.ready.size > 0) for (const id of this.ready) if (!room.friends.some((f) => f?.id === id)) this.ready.delete(id);
    if (this.meReady && room.count === 0) {
      this.mine = this.meReady = false;
      this.results.clear();
      this.hooks.round(0);
    }
  }

  /** All in and ready: the next round. */
  private next(dt: number): void {
    if (this.code === 0 || (!this.meReady && this.ready.size === 0)) { this.readySince = 0; return; }
    this.readySince += dt;
    let all = this.meReady, home = this.mine;
    for (const f of this.room.friends) if (f) { all &&= this.ready.has(f.id); home &&= this.results.has(f.id); }
    if (all || (home && this.readySince > PATIENCE) || this.readySince > LIMIT) this.start();
  }

  private tell(): void {
    this.told = 0;
    const v = this.view;
    v.setUint8(0, TRACK_KIND);
    v.setUint8(1, this.running ? this.round : 0);
    v.setUint16(2, this.code);
    v.setUint16(4, Math.round(this.count * 1000));
    this.room.broadcast(this.bytes.slice(0, 6));
  }

  /** A room message: true if it was one of these. */
  hear(f: Friend, d: DataView): boolean {
    const kind = d.getUint8(0);
    if (kind === TRACK_KIND && d.byteLength >= 6) {
      if (this.room.host || (!f.minds && this.round !== 0)) return true;
      this.decided = true;
      const round = d.getUint8(1), code = d.getUint16(2), left = d.getUint16(4) / 1000;
      if (code !== this.code) { this.code = code; this.running = false; this.hooks.chosen(code); }
      if (round !== 0 && (round !== this.round || !this.running)) { this.round = round; this.open(Math.min(COUNT, left)); }
      return true;
    }
    if (kind === RESULT_KIND && d.byteLength >= 11) {
      if (d.getUint8(1) !== this.round) return true;
      const r: Result = { round: this.round, ms: d.getUint32(2), points: d.getUint32(6), landed: d.getUint8(10) === 1 };
      const before = this.results.get(f.id);
      this.results.set(f.id, r);
      if (!before) this.hooks.result(f, r);
      return true;
    }
    if (kind === READY_KIND && d.byteLength >= 2) {
      if (d.getUint8(1) === this.round) this.ready.add(f.id);
      return true;
    }
    return false;
  }
}
