import { makeCode } from './RoomCode';
import { MotionTrack, PACKET, pack, type Motion } from './Motion';
import { NetworkError, type Network, type NetworkProblem, type Station, type Wire } from './Network';

/** Riders in a room, you included. Everybody sends to everybody, so this is about as many as a home line should carry. */
export const ROOM_SIZE = 8;
/** Bump when riders of two versions can no longer understand each other: they then never meet. */
const DOOR = 'snowboard-pro-xr-1-';
/** ms between two positions sent, and between two looks after the room (name, score, who minds the door). */
const SEND_EVERY = 33, TICK = 1000;
/** A place at the door is held this long for somebody on the way in, ms. */
const ARRIVAL = 20000;
/** After a change to your score the others are told at once, but no more often than this, ms. */
const TELL_EVERY = 500;
/** How long the door may go unminded before another rider takes it over, ms. */
const DOOR_GRACE = 6000;

export interface Friend {
  readonly id: string;
  /** Place among the friends (0 .. ROOM_SIZE - 2), kept while they stay. */
  readonly slot: number;
  name: string;
  /** Competition: their points this session, their best single trick (points and name) and their best combo. */
  score: number;
  best: number;
  trick: string;
  combo: number;
  /** Their place in the line-up at the start. */
  spot: number;
  readonly track: MotionTrack;
  readonly wire: Wire;
  minds: boolean;
}

export type RoomState = 'off' | 'busy' | 'in';
export type RoomProblem = NetworkProblem | 'full' | 'noRoom' | 'version' | 'older';

/**
 * A handful of riders joined by a room code, each connected to every other. The code is an address
 * on the network (the door) that one of them minds: it only tells newcomers who is here. When that
 * rider leaves the others ride on, and one of them minds the door from then on.
 */
export class Room {
  state: RoomState = 'off';
  code = '';
  problem: RoomProblem | null = null;
  /** On the way in: the friend's newer version of the game is being fetched first. */
  updating = false;
  /** Friends connected, by slot. */
  readonly friends: (Friend | null)[] = new Array<Friend | null>(ROOM_SIZE - 1).fill(null);
  name = '';
  /** Yours, for the others' leaderboards: see Friend. */
  score = 0;
  best = 0;
  trick = '';
  combo = 0;
  /** Your place in the line-up at the start: nobody else in the room has it. */
  spot = 0;
  /** Something the room panel shows has changed. */
  onChange: (() => void) | null = null;
  /** Any other binary message from a friend (snowballs: src/foot/OnFoot). */
  onData: ((f: Friend, data: DataView) => void) | null = null;
  /** The room is on another mountain (world seed): the page moves there. False: it can't, it is there already. */
  onOtherMountain: ((seed: number, code: string, faces: boolean) => boolean) | null = null;
  /** The game this page is: a name for the ground it lays out ('': not known, then nobody minds), and when it was made. */
  version = { world: '', made: 0 };
  /** The room plays a newer game on other ground: the page gets it and comes back. False: it can't. */
  onNewerGame: ((code: string, wanted: () => boolean) => Promise<boolean>) | null = null;

  /** This page's ground is none that friends share: it goes where they are, into room `code` or ('') to open one. False: it stays. */
  elsewhere: ((code: string) => boolean) | null = null;

  private me: Station | null = null;
  private door: Station | null = null;
  private claiming = false;
  /** Newcomers let in who haven't connected yet: their start spot, and until when it is held. */
  private readonly arriving = new Map<string, { until: number; spot: number }>();
  private doorSeen = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private sent = -Infinity;
  private told = -Infinity;
  private readonly bytes = new Uint8Array(PACKET);
  private readonly view = new DataView(this.bytes.buffer);
  /** Counts visits: whatever an earlier one was still waiting for is dropped. */
  private visit = 0;

  constructor(private readonly network: Network, private readonly seed: number, private readonly now: () => number = () => performance.now(),
    /** This page rides the mountain with every face (?mountain=1), not the one slope. */
    private readonly faces = false) {}

  get count(): number {
    let n = 0;
    for (const f of this.friends) if (f) n++;
    return n;
  }

  /** Open a new room and wait in it. */
  async create(): Promise<void> {
    if (this.elsewhere?.('')) return;
    await this.enter(async (mine) => {
      for (let i = 0; ; i++) {
        const code = makeCode();
        try { await this.mindDoor(code, mine); this.code = code; return; } catch (e) {
          if (!(e instanceof NetworkError && e.problem === 'taken') || i >= 4) throw e;
        }
      }
    });
  }

  async join(code: string): Promise<void> {
    if (this.elsewhere?.(code)) return;
    await this.enter(async (mine, me) => {
      const wire = await me.connect(DOOR + code, me.address).catch((e: unknown) => {
        throw e instanceof NetworkError && e.problem === 'missing' ? new RoomError('noRoom') : e;
      });
      const answer = await new Promise<Answer>((resolve, reject) => {
        const timer = setTimeout(() => reject(new NetworkError('blocked')), 8000);
        wire.onMessage = (d) => { const a = readAnswer(d); if (a) { clearTimeout(timer); resolve(a); } };
        wire.onClose = () => { clearTimeout(timer); reject(new NetworkError('blocked')); };
      });
      wire.onMessage = wire.onClose = null;
      wire.close();
      if (!mine()) return;
      if (answer.full) throw new RoomError('full');
      if (answer.world && this.version.world && answer.world !== this.version.world) {
        // (on other ground they would ride through each other's hills)
        if (answer.made <= this.version.made) throw new RoomError('older');
        this.updating = true;
        this.onChange?.();
        if (!await this.onNewerGame?.(code, mine) && mine()) throw new RoomError('version');
        return;
      }
      if ((answer.seed !== this.seed || answer.faces !== this.faces) && this.onOtherMountain) {
        // (there already, by its own account: the two play different versions of the game)
        if (!this.onOtherMountain(answer.seed, code, answer.faces)) throw new RoomError('version');
        return;
      }
      this.code = code;
      this.spot = answer.spot;
      const met = await Promise.all(answer.riders.map((id) => me.connect(id, code).then((w) => {
        if (mine()) this.welcome(w); else w.close();
        return true;
      }, () => false)));
      if (mine() && answer.riders.length > 0 && !met.includes(true)) throw new NetworkError('blocked');
    });
  }

  leave(): void {
    this.visit++;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const f of this.friends) f?.wire.close();
    this.friends.fill(null);
    this.door?.close();
    this.me?.close();
    this.door = this.me = null;
    this.arriving.clear();
    this.code = '';
    this.spot = 0;
    this.state = 'off';
    this.updating = false;
    this.problem = null;
    this.onChange?.();
  }

  /** What the friends know you by (their Friend.id for you); '' outside a room. */
  get id(): string { return this.me?.address ?? ''; }

  /** You mind the room's door: the game host (picks the time of day for everyone). */
  get host(): boolean { return this.door !== null; }

  /**
   * Tell the others where you are; call every frame. `at`: when you were there, ms, the frame's own clock. (Stamped as it
   * was sent, a slow device's friend sped up and slowed down on the others' screens with the time each frame took to draw.)
   */
  send(m: Motion, at = this.now()): void {
    const now = this.now();
    if (this.count === 0 || now - this.sent < SEND_EVERY) return;
    this.sent = now;
    pack(m, at, this.view);
    for (const f of this.friends) f?.wire.send(this.bytes, false);
  }

  /** Something every friend must get (not dropped when the line is busy). */
  broadcast(bytes: Uint8Array<ArrayBuffer>): void {
    for (const f of this.friends) f?.wire.send(bytes, true);
  }

  /** Your score has changed: tell the others now rather than at the next look after the room (at most twice a second). */
  tell(): void {
    const now = this.now();
    if (this.count === 0 || now - this.told < TELL_EVERY) return;
    this.told = now;
    const about = this.about();
    for (const f of this.friends) f?.wire.send(about, false);
  }

  /** The friend to jump to after `last` (a slot, -1 = none yet): each in turn, skipping whoever isn't being heard from. */
  after(last: number): Friend | null {
    const n = this.friends.length, now = this.now();
    for (let k = 1; k <= n; k++) {
      const f = this.friends[(last + k + n) % n];
      if (f?.track.latest && f.track.silence(now) < 2000) return f;
    }
    return null;
  }

  private async enter(how: (mine: () => boolean, me: Station) => Promise<void>): Promise<void> {
    this.leave();
    const visit = this.visit, mine = (): boolean => this.visit === visit;
    this.state = 'busy';
    this.onChange?.();
    try {
      const me = await this.network.open();
      if (!mine()) { me.close(); return; }
      this.me = me;
      me.onWire = (w, hello) => { if (hello === this.code && this.code) this.welcome(w); else w.close(); };
      await how(mine, me);
      if (!mine()) return;
      this.state = 'in';
      this.doorSeen = this.now();
      this.timer = setInterval(() => this.tick(), TICK);
      this.onChange?.();
    } catch (e) {
      if (!mine()) return;
      this.leave();
      this.problem = e instanceof RoomError || e instanceof NetworkError ? e.problem : 'offline';
      this.onChange?.();
    }
  }

  private async mindDoor(code: string, mine: () => boolean): Promise<void> {
    const door = await this.network.open(DOOR + code);
    if (!mine()) { door.close(); return; }
    this.door = door;
    door.onLost = () => { this.door = null; };
    door.onWire = (w, id) => {
      const now = this.now();
      for (const [who, a] of this.arriving) if (a.until < now) this.arriving.delete(who);
      this.arriving.delete(id);
      const here = this.friends.filter((f) => f !== null).map((f) => f.id);
      const riders = [this.me!.address, ...here, ...this.arriving.keys()];
      const full = riders.length >= ROOM_SIZE;
      const spot = full ? 0 : this.freeSpot();
      w.send(JSON.stringify({ seed: this.seed, faces: this.faces, ...this.version, full, spot, riders: full ? [] : riders } satisfies Answer));
      if (!full) this.arriving.set(id, { until: now + ARRIVAL, spot });
      // They hang up once they have read it.
    };
  }

  private freeSpot(): number {
    let spot = 0;
    const taken = (n: number): boolean => n === this.spot || this.friends.some((f) => f?.spot === n) || [...this.arriving.values()].some((a) => a.spot === n);
    while (taken(spot)) spot++;
    return spot;
  }

  private welcome(wire: Wire): void {
    const held = this.arriving.get(wire.peer);
    this.arriving.delete(wire.peer);
    const slot = this.friends.indexOf(null);
    if (slot < 0 || this.friends.some((f) => f?.id === wire.peer)) { wire.close(); return; }
    const f: Friend = { id: wire.peer, slot, name: 'Rider', score: 0, best: 0, trick: '', combo: 0, spot: held?.spot ?? -1, track: new MotionTrack(), wire, minds: false };
    this.friends[slot] = f;
    wire.onMessage = (d) => {
      if (typeof d !== 'string') {
        const v = new DataView(d);
        if (v.byteLength > 0 && v.getUint8(0) !== 1) this.onData?.(f, v); else f.track.push(v, this.now());
        return;
      }
      this.hear(f, d);
    };
    wire.onClose = () => { if (this.friends[slot] === f) { this.friends[slot] = null; this.onChange?.(); } };
    wire.send(this.about());
    this.onChange?.();
  }

  private about(): string {
    return JSON.stringify({ name: this.name, score: this.score, best: this.best, trick: this.trick, combo: this.combo, spot: this.spot, door: this.door !== null });
  }

  private hear(f: Friend, text: string): void {
    if (text.length > 500) return;
    let o: { name?: unknown; score?: unknown; best?: unknown; trick?: unknown; combo?: unknown; spot?: unknown; door?: unknown };
    try { o = JSON.parse(text) as typeof o; } catch { return; }
    if (typeof o !== 'object' || o === null) return;
    const name = typeof o.name === 'string' ? cleanName(o.name) || 'Rider' : f.name;
    const score = points(o.score, f.score), best = points(o.best, f.best), combo = points(o.combo, f.combo);
    const trick = typeof o.trick === 'string' ? cleanLine(o.trick, 40) : f.trick;
    f.minds = o.door === true;
    if (Number.isInteger(o.spot) && (o.spot as number) >= 0 && (o.spot as number) < ROOM_SIZE) f.spot = o.spot as number;
    // Given the same spot twice (two doors for a moment): one of the two moves over.
    if (f.spot === this.spot && this.me && f.id < this.me.address) this.spot = this.freeSpot();
    if (name === f.name && score === f.score && best === f.best && combo === f.combo && trick === f.trick) return;
    f.name = name;
    f.score = score;
    f.best = best;
    f.trick = trick;
    f.combo = combo;
    this.onChange?.();
  }

  /** Once a second: tell the others your name and score, and see that somebody minds the door. */
  private tick(): void {
    const about = this.about(), now = this.now();
    let minded = this.door !== null;
    for (const f of this.friends) if (f) { f.wire.send(about, false); minded ||= f.minds; }
    if (minded) this.doorSeen = now;
    if (now - this.doorSeen < DOOR_GRACE || this.claiming) return;
    // The network gives the address to one of those who ask; the rest see them mind it a moment later.
    const visit = this.visit;
    this.claiming = true;
    void this.mindDoor(this.code, () => this.visit === visit).catch(() => { this.doorSeen = this.now() + Math.random() * 4000; }).finally(() => { this.claiming = false; });
  }
}

class RoomError extends Error {
  constructor(readonly problem: RoomProblem) { super(problem); }
}

interface Answer { seed: number; faces: boolean; world: string; made: number; full: boolean; spot: number; riders: string[] }
function readAnswer(d: string | ArrayBuffer): Answer | null {
  if (typeof d !== 'string' || d.length > 2000) return null;
  try {
    const a = JSON.parse(d) as Partial<Answer> | null;
    if (!a || !Number.isFinite(a.seed) || !Array.isArray(a.riders) || a.riders.length >= ROOM_SIZE || !a.riders.every((r) => typeof r === 'string')) return null;
    return { seed: a.seed! >>> 0, faces: a.faces === true, world: typeof a.world === 'string' ? a.world : '', made: Number.isFinite(a.made) ? a.made! : 0, full: a.full === true, spot: Number.isInteger(a.spot) ? Math.max(0, Math.min(ROOM_SIZE - 1, a.spot!)) : 0, riders: a.riders };
  } catch { return null; }
}

/** A name as it is shown to others: one short line. */
export function cleanName(text: string): string {
  return cleanLine(text, 16);
}

export function cleanLine(text: string, max: number): string {
  return text.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, max);
}

/** Points from another rider: a whole number from 0 up, or what was known before. */
function points(v: unknown, before: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.round(v as number)) : before;
}
