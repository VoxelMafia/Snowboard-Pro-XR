import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackParty } from '../src/campaign/TrackParty';
import { EventBus, type GameEvents, type LandingEvent } from '../src/core/EventBus';
import { Phase, RoomGames, type GameRider } from '../src/games/RoomGames';
import { copies, fuse, GAMES, Mini, rank, sigName, sigOf, type Row, type Sig } from '../src/games/Rules';
import { Doing, still } from '../src/net/Motion';
import { Room } from '../src/net/Room';
import { TrickTracker } from '../src/training/TrickTracker';
import { Air } from './air';

const HALF = Math.PI, FLIP = 2 * Math.PI, DT = 1 / 30;
const sig = (halves: number, flips = 0, grab = false): Sig => sigOf(halves * HALF, flips * FLIP, grab, { halves: 0, flips: 0, grab: false });

class Player {
  readonly bus = new EventBus<GameEvents>();
  readonly said: string[] = [];
  readonly at = { x: 0, z: 0 };
  readonly rider: GameRider = { riding: true, under: true, grounded: true, rail: false, crashed: false };
  readonly motion = still();
  readonly games: RoomGames;
  won = 0; rides = 0; ticks = 0; asleep = false;
  constructor(readonly room: Room) {
    const party = { get guest(): boolean { return room.state === 'in' && !room.host; } } as TrackParty;
    this.motion.doing = Doing.Riding;
    this.games = new RoomGames(room, party, new TrickTracker(this.bus, null as never, null), this.bus,
      { say: (a, b = '') => { this.said.push(b ? `${a}/${b}` : a); }, ride: () => { this.rides++; }, tick: () => { this.ticks++; }, prize: (n) => { this.won += n; }, at: () => this.at }, () => Date.now(), () => 0.4);
    room.onData = (f, d) => { this.games.hear(f, d); };
  }
  frame(): void { if (this.asleep) return; this.room.send(this.motion); this.games.frame(DT, true, this.rider); }
  /** Off the snow and down again: `metres` on, with these turns. */
  jump(metres: number, o: Partial<LandingEvent> = {}): void {
    this.bus.emit('takeoff', { time: 0, fromLip: true, popped: true });
    this.at.x += metres;
    this.bus.emit('land', { grade: 'stomp', impactSpeed: 1, misalignment: 0, rotation: 0, airTime: 1.5, grabTime: 0, switchLanding: false, switchTakeoff: false, flip: 0, grabKind: '', grabTweak: 0, x: this.at.x, z: this.at.z, time: 0, ...o });
  }
  get list(): string { const g = this.games; return Array.from({ length: g.listCount }, (_, i) => `${g.listRank[i]} ${g.listName[i]} ${g.listPoints[i]}`).join(', '); }
}
let all: Player[] = [], air: Air;
const run = async (seconds: number): Promise<void> => { for (let t = 0; t < seconds; t += DT) { for (const p of all) p.frame(); await vi.advanceTimersByTimeAsync(DT * 1000); } };
const until = async (f: () => boolean, most = 200): Promise<void> => { for (let t = 0; t < most && !f(); t += 0.2) await run(0.2); expect(f()).toBe(true); };
async function come(name: string): Promise<Player> {
  const r = new Room(air, 1337, () => Date.now()), p = new Player(r);
  r.name = name;
  const going = all.length === 0 ? r.create() : r.join(all[0]!.room.code);
  await vi.advanceTimersByTimeAsync(200);
  await going;
  all.push(p);
  await run(1.2);
  return p;
}
/** The host's bag holds only this game. */
const only = (p: Player, game: Mini): void => { (p.games as unknown as { bag: Mini[] }).bag = [game]; };
async function playing(game: Mini, ...names: string[]): Promise<Player[]> {
  for (const n of names) await come(n);
  only(all[0]!, game);
  all[0]!.games.play(true);
  await until(() => all.every((p) => p.games.phase === Phase.On));
  return all;
}
beforeEach(() => { vi.useFakeTimers(); air = new Air(); all = []; });
afterEach(() => { for (const p of all) p.room.leave(); vi.useRealTimers(); });

describe('the rules', () => {
  it('knows the same trick whichever way round and whichever grab', () => {
    expect(copies(sig(-2, 0, true), sig(2))).toBe(true);
    expect(copies(sig(2), sig(2, 0, true))).toBe(false);
    expect(copies(sig(3), sig(2))).toBe(false);
    expect(copies(sig(0, 1), sig(0, -1))).toBe(false);
    expect(copies(sig(3, 1), sig(4, 1))).toBe(true);
    expect(copies(sig(0, 1), sig(2, 1))).toBe(false);
    expect([sig(2), sig(2, 0, true), sig(0, 1), sig(1, -1), sig(4, 1, true), sig(0, 2), sig(0, 0, true)].map(sigName)).toEqual(['360', '360 + grab', 'Backflip', 'Frontflip', 'Cork 720 + grab', 'Double backflip', 'Any grab']);
  });
  it('gives less and less time, and ranks alike on every screen', () => {
    expect([0, 30, 60, 75].map(fuse)).toEqual([15, 11, 7, 7]);
    const rows: Row[] = [['Mia', 2], ['Leo', 5], ['Ana', 2]].map(([name, key]) => ({ name: name as string, key: key as number, me: false, text: '' }));
    rank(rows, 3);
    expect(rows.map((r) => r.name)).toEqual(['Leo', 'Ana', 'Mia']);
    // (what the big 3D letters cannot write would be a hole in the line)
    for (const g of GAMES) expect(`${g.name}${g.rule}`).toMatch(/^[\w, ]+$/);
  });
});

describe('mini games in a room', () => {
  it('waits until two are riding, says what comes, and never plays one game twice running', async () => {
    const a = await come('Ana'), b = await come('Mia');
    b.motion.doing = Doing.Standing; b.rider.under = false;
    a.games.play(true);
    await run(30);
    expect([a.games.phase, b.games.phase, b.rides]).toEqual([Phase.Waiting, Phase.Waiting, 1]);
    expect(b.games.words === null).toBe(true);
    b.motion.doing = Doing.Riding; b.rider.under = true;
    let last = Mini.None;
    for (let i = 0; i < 6; i++) {
      await until(() => b.games.phase === Phase.Called);
      await run(0.1);
      expect(b.games.game).toBe(a.games.game);
      expect(b.games.game).not.toBe(last);
      last = b.games.game;
      expect(b.games.pointsText).toBe(GAMES[last - 1]!.name);
      expect(b.games.comboText).toBe(`${GAMES[last - 1]!.rule}  8`);
      await until(() => b.games.phase === Phase.On, 9);
      expect(b.said.slice(-4).map((s) => s.split('/')[0])).toEqual(['3', '2', '1', 'Go!']);
      await until(() => b.games.phase === Phase.Waiting && a.games.phase === Phase.Waiting);
    }
  });

  it('longest jump: the lead changes hands, a jump in the air at the end counts, places pay', async () => {
    const [a, b, c] = await playing(Mini.Jump, 'Ana', 'Mia', 'Leo') as [Player, Player, Player];
    a.jump(20); await run(0.3);
    b.jump(31.4); await run(0.3);
    expect(a.said.at(-1)).toBe('Mia 31 m/leads');
    b.jump(12); b.jump(900); b.jump(60, { grade: 'bail' }); await run(1);
    for (const p of all) expect(p.list).toBe('1 Mia 31 m, 2 Ana 20 m, 3 Leo -');
    // Time runs out with Ana in the air.
    await until(() => a.games.comboText.endsWith('0:01'));
    a.bus.emit('takeoff', { time: 0, fromLip: true, popped: true }); a.rider.grounded = false;
    await run(2.5);
    expect(a.games.phase).toBe(Phase.On);
    a.at.x += 44; a.rider.grounded = true;
    a.bus.emit('land', { grade: 'stomp', airTime: 2.6, rotation: 0, flip: 0, grabTime: 0, x: a.at.x, z: 0 } as LandingEvent);
    await run(0.5);
    expect(all.map((p) => p.games.phase)).toEqual([Phase.Over, Phase.Over, Phase.Over]);
    expect(all.map((p) => p.said.at(-1))).toEqual(['You win/+3,000', 'Ana wins/44 m', 'Ana wins/44 m']);
    expect([a.won, b.won, c.won]).toEqual([3000, 1500, 0]);
  });

  it('last one standing: a new trick in time, or out; a latecomer watches', async () => {
    const [a, b, c] = await playing(Mini.Last, 'Ana', 'Mia', 'Leo') as [Player, Player, Player];
    await run(8);
    const d = await come('Late');
    expect([d.games.phase, d.games.pointsText]).toEqual([Phase.On, 'Watching']);
    c.bus.emit('bail', { reason: 'impact', time: 0 });
    a.jump(8, { rotation: 2 * HALF }); b.jump(8, { rotation: 2 * HALF });
    await run(5);
    expect(c.said).toContain('You are out/You fell');
    expect(a.said).toContain('Leo is out');
    b.jump(8, { rotation: 2 * HALF }); // (the same again does not count)
    a.jump(8, { flip: FLIP });
    await run(9);
    expect(b.said).toContain('You are out/Too slow');
    expect(b.ticks).toBe(3);
    expect(a.games.phase).toBe(Phase.Over);
    expect([a.won, b.won, c.won, d.won]).toEqual([3000, 1500, 750, 0]);
    expect(d.said.at(-1)).toBe('Ana wins');
  });

  it('copy my trick: two riders take turns, a miss pays the setter', async () => {
    const [a, b] = await playing(Mini.Copy, 'Ana', 'Mia') as [Player, Player];
    a.jump(8, { rotation: 2 * HALF, grabTime: 0.5, grabKind: 'Indy' });
    await run(0.3);
    expect(b.said.at(-1)).toBe('Copy Ana/360 + grab');
    expect(b.games.comboText).toMatch(/^Copy: 360 \+ grab {2}1\d$/);
    b.jump(8, { rotation: 2 * HALF }); await run(0.3);
    expect(b.said).not.toContain('Copied/+1');
    b.jump(8, { rotation: -2 * HALF, grabTime: 0.4, grabKind: 'Melon' }); await run(1);
    expect(b.said).toContain('Copied/+1');
    await until(() => b.said.at(-1) === 'Show a trick', 6);
    expect(a.said.at(-1)).toBe('Let them show one');
  });

  it('copy my trick: the setter waits for the other, scores on a miss, and the same trick is not set twice', async () => {
    const [a, b] = await playing(Mini.Copy, 'Ana', 'Mia') as [Player, Player];
    a.jump(8, { flip: FLIP }); await run(18); // nobody copies the backflip
    expect(a.said).toContain('Nobody copied it/+1');
    await until(() => a.said.at(-1) === 'Let them show one', 5);
    a.jump(8, { rotation: HALF }); await run(1);
    expect(b.said.at(-1)).toBe('Show a trick');
    b.jump(8, { flip: FLIP }); await run(0.5); // (has been set)
    expect(b.said.at(-1)).toBe('Show a trick');
    b.jump(8, { rotation: 3 * HALF }); await run(0.5);
    expect(a.said.at(-1)).toBe('Copy Mia/540');
    await until(() => a.games.phase === Phase.Over, 60);
    expect(a.list).toBe(b.list);
    expect([a.won, b.won]).toEqual([3000, 3000]);
  });

  it('goes on when the host leaves, and stops without a word when everybody has', async () => {
    const [a, b, c] = await playing(Mini.Copy, 'Ana', 'Mia', 'Leo') as [Player, Player, Player];
    b.jump(8, { rotation: 2 * HALF }); await run(2);
    a.room.leave(); all = [b, c];
    await until(() => b.room.host || c.room.host, 20);
    await until(() => b.games.phase === Phase.Over && c.games.phase === Phase.Over, 110);
    expect(b.list).toBe(c.list);
    await until(() => b.games.phase === Phase.Called && c.games.phase === Phase.Called, 60);
    c.room.leave(); all = [b];
    await run(1);
    expect(b.games.words === null).toBe(true);
  });

  it('ends by itself when the host is asleep, and with the games when the host turns them off', async () => {
    const [a, b] = await playing(Mini.Jump, 'Ana', 'Mia') as [Player, Player];
    b.jump(15);
    a.asleep = true;
    await run(95);
    expect(b.games.words === null).toBe(true);
    a.asleep = false;
    await until(() => a.games.phase === Phase.Waiting, 20);
    b.games.play(false);
    expect(b.games.on).toBe(true);
    a.games.play(false);
    await run(1.5);
    expect([a.games.on, b.games.on]).toEqual([false, false]);
  });
});
