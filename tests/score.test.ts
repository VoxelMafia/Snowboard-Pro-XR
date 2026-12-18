import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { Competition } from '../src/score/Competition';
import { Leaderboard } from '../src/score/Leaderboard';
import { COMBO, Combo, POINTS, butterPoints, flipPoints, grabPoints, spinPoints, trickPoints, type TrickFacts } from '../src/score/Scoring';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TrickTracker } from '../src/training/TrickTracker';
import type { Room } from '../src/net/Room';

const P = Math.PI;
const land = (over: Partial<LandingEvent>): LandingEvent => ({
  grade: 'stomp', impactSpeed: 2, misalignment: 0, rotation: 0, airTime: 0.8, grabTime: 0,
  switchLanding: false, switchTakeoff: false, flip: 0, grabKind: '', grabTweak: 0, x: 0, z: -50, time: 1, ...over,
});
const facts = (over: Partial<TrickFacts>): TrickFacts => ({
  halves: 0, flips: 0, grabTime: 0, tweak: 0, airTime: 0, switchTakeoff: false, switchLanding: false, rail: 0, stomped: true, sweetSpot: false, stash: false, ...over,
});
const tracker = (): { bus: EventBus; t: TrickTracker } => {
  const bus = new EventBus();
  return { bus, t: new TrickTracker(bus, new SlopeSpline({ seed: 1 }), null) };
};
const memory = (): { get(k: string): string | null; set(k: string, v: string): void } => {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => { m.set(k, v); } };
};

describe('trick names', () => {
  const name = (over: Partial<LandingEvent>): string => {
    const { bus, t } = tracker();
    bus.emit('land', land(over));
    return t.last!.trick;
  };
  it('spins, flips, corks and grabs', () => {
    expect(name({ rotation: 2 * P })).toBe('FS 360');
    expect(name({ rotation: -3 * P })).toBe('BS 540');
    expect(name({ flip: 2 * P })).toBe('Backflip');
    expect(name({ rotation: 4 * P, flip: 2 * P })).toBe('FS Cork 720');
    expect(name({ rotation: 6 * P, flip: 4 * P, grabTime: 0.5, grabKind: 'Mute' })).toBe('FS Double Cork 1080 Mute');
    expect(name({ rotation: -2 * P, grabTime: 0.6, grabKind: 'Method', grabTweak: 0.9 })).toBe('BS 360 Tweaked Method');
    expect(name({ airTime: 1.4 })).toBe('Big air');
    expect(name({ rotation: P, switchLanding: true })).toBe('FS 180 (switch)');
  });
  it('from switch, frontside and backside go by the line of travel: a switch frontside spin is a Cab', () => {
    // The board's nose trails, so what turns backside against the nose is frontside down the hill:
    // a regular rider's Cab turns clockwise seen from above (negative), the way their backside spin turns riding forward.
    expect(name({ switchTakeoff: true, rotation: -2 * P })).toBe('Cab 360');
    expect(name({ switchTakeoff: true, rotation: -3 * P, grabTime: 0.5 })).toBe('Cab 540 Indy');
    expect(name({ switchTakeoff: true, rotation: 2 * P })).toBe('Switch BS 360');
    expect(name({ switchTakeoff: true })).toBe('Switch Air');
    expect(name({ switchTakeoff: true, flip: -2 * P })).toBe('Switch Backflip');
  });
  it('rails, logs and butters', () => {
    const { bus, t } = tracker();
    bus.emit('railLock', { kind: 'rail', style: 'boardslide', time: 1, trick: 'Lipslide' });
    bus.emit('railTrick', { trick: 'Nose press', time: 2 });
    bus.emit('railExit', { kind: 'rail', style: 'fiftyFifty', distance: 6, time: 3 });
    bus.emit('land', land({ airTime: 0.2, time: 3.2 }));
    expect(t.last!.trick).toBe('Lipslide to Nose press rail');
    expect(t.last!.points).toBe(Math.round((POINTS.railOn + POINTS.railAcross + POINTS.railChange + 6 * POINTS.railMetre + 0.2 * POINTS.airPerSecond) * POINTS.stomp));
    t.update(0.3, false, 1); // pressed for 0.3 s: too short to be a butter
    t.update(0.1, false, 0);
    expect(t.last!.trick).not.toBe('Butter');
    for (let i = 0; i < 10; i++) t.update(0.1, false, 1);
    t.update(0.1, false, 0);
    expect(t.last!.trick).toBe('Butter');
    expect(t.last!.points).toBe(butterPoints(1));
    expect(t.combo).toBe(2);
  });
});

describe('points', () => {
  it('rotation grows faster than its degrees', () => {
    expect([1, 2, 3, 4, 6].map(spinPoints)).toEqual([100, 250, 450, 700, 1350]);
    expect([1, 2, 3].map(flipPoints)).toEqual([500, 1200, 2100]);
    // A cork is worth more than its spin and its flip apart.
    expect(trickPoints(facts({ halves: 4, flips: 1 }))).toBe(Math.round((700 + 500) * POINTS.offAxis * POINTS.stomp));
  });
  it('grabs pay for the hold (up to a limit) and the tweak', () => {
    expect(grabPoints(0, 1)).toBe(0);
    expect(grabPoints(1, 0)).toBe(250);
    expect(grabPoints(1, 1)).toBe(500);
    expect(grabPoints(9, 0)).toBe(grabPoints(POINTS.grabHoldMax, 0));
  });
  it('air time, switch, the landing and where it came down', () => {
    const base = facts({ halves: 2, airTime: 1 });
    const clean = trickPoints(base);
    expect(clean).toBe(Math.round((250 + 100) * POINTS.stomp));
    expect(trickPoints({ ...base, stomped: false })).toBe(Math.round(350 * POINTS.sketchy));
    expect(trickPoints({ ...base, switchTakeoff: true })).toBe(Math.round((250 * POINTS.switchTakeoff + 100) * POINTS.stomp));
    expect(trickPoints({ ...base, switchLanding: true })).toBeGreaterThan(clean);
    expect(trickPoints({ ...base, sweetSpot: true })).toBe(Math.round(350 * POINTS.stomp * POINTS.sweetSpot));
    expect(trickPoints({ ...base, stash: true })).toBe(clean * 2);
    expect(trickPoints({ ...base, airTime: 2 })).toBe(clean + Math.round(100 * POINTS.stomp));
  });
  it('is the same every time', () => {
    const f = facts({ halves: 3, flips: 2, grabTime: 0.7, tweak: 0.4, airTime: 1.3, switchTakeoff: true });
    expect(trickPoints(f)).toBe(trickPoints({ ...f }));
  });
  it('a crash scores nothing and names no trick', () => {
    const { bus, t } = tracker();
    bus.emit('land', land({ grade: 'bail', rotation: 4 * P }));
    expect(t.last).toBeNull();
    expect(t.combo).toBe(0);
  });
});

describe('combo', () => {
  it('multiplies by the number of different tricks, and banks after the window', () => {
    const c = new Combo();
    c.add('FS 360', 300);
    expect(c.multiplier).toBe(1);
    c.add('Indy', 200);
    c.add('Backflip', 600);
    expect([c.links, c.distinct, c.points, c.value]).toEqual([3, 3, 1100, 3300]);
    expect(c.tick(COMBO.window - 0.1, false)).toBe(false);
    expect(c.tick(0.2, false)).toBe(true);
    expect(c.bank()).toBe(3300);
    expect([c.links, c.value]).toEqual([0, 0]);
  });
  it('the same trick again is worth less each time and adds nothing to the multiplier', () => {
    const c = new Combo();
    expect([c.add('FS 360', 1000), c.add('FS 360', 1000), c.add('FS 360', 1000), c.add('FS 360', 1000), c.add('FS 360', 1000)]).toEqual([1000, 600, 350, 200, 200]);
    expect(c.multiplier).toBe(1);
    // Variety pays: two different tricks beat the same one twice.
    const d = new Combo();
    d.add('FS 360', 1000); d.add('BS 360', 1000);
    expect(d.value).toBe(4000);
    // The memory is short: after enough other tricks it is fresh again.
    for (let i = 0; i < COMBO.memory; i++) c.add(`other ${i}`, 1);
    expect(c.add('FS 360', 1000)).toBe(1000);
  });
  it('the multiplier is capped', () => {
    const c = new Combo();
    for (let i = 0; i < 30; i++) c.add(`trick ${i}`, 10);
    expect(c.multiplier).toBe(COMBO.maxMultiplier);
  });
  it('the clock stands still in the air, on a rail and in a butter', () => {
    const { bus, t } = tracker();
    bus.emit('land', land({ rotation: 2 * P }));
    t.update(2, false);
    bus.emit('takeoff', { time: 3, fromLip: true, popped: true });
    t.update(5, false); // a long air
    expect(t.combo).toBe(1);
    bus.emit('land', land({ rotation: -2 * P, time: 8 }));
    expect(t.combo).toBe(2);
    bus.emit('railLock', { kind: 'box', style: 'fiftyFifty', time: 9 });
    t.update(6, false);
    expect(t.score).toBe(0);
    bus.emit('railExit', { kind: 'box', style: 'fiftyFifty', distance: 4, time: 15 });
    bus.emit('land', land({ airTime: 0.2, time: 15.2 }));
    expect(t.combo).toBe(3);
    const worth = t.chain.value;
    expect(t.comboMultiplier).toBe(3);
    t.update(3.1, false);
    expect(t.score).toBe(worth);
  });
  it('a crash loses the chain and what was banked stays', () => {
    const { bus, t } = tracker();
    let banked = 0, lost = 0;
    t.onBank = (p) => { banked += p; };
    t.onDrop = () => { lost++; };
    bus.emit('land', land({ rotation: 2 * P }));
    t.update(3.1, false);
    expect(banked).toBe(t.score);
    expect(banked).toBeGreaterThan(0);
    bus.emit('land', land({ rotation: 4 * P, time: 6 }));
    bus.emit('bail', { reason: 'edgeCatch', time: 7 });
    expect([t.combo, t.comboPoints, lost]).toEqual([0, 0, 1]);
    t.update(5, false);
    expect(t.score).toBe(banked);
  });
});

describe('leaderboard', () => {
  const fill = (b: Leaderboard, riders: [string, string, number, boolean?][]): boolean => {
    b.begin();
    for (const [id, name, score, me] of riders) b.put(id, name, score, 0, '', 0, me === true);
    return b.end();
  };
  it('sorts by points, the same way on every screen', () => {
    const a = new Leaderboard(8), b = new Leaderboard(8);
    fill(a, [['x', 'Ann', 500], ['y', 'Bob', 900], ['', 'Cy', 500, true]]);
    fill(b, [['', 'Cy', 500], ['y', 'Bob', 900], ['x', 'Ann', 500, true]]);
    expect(a.rows.slice(0, a.count).map((r) => r.name)).toEqual(['Bob', 'Ann', 'Cy']);
    expect(b.rows.slice(0, b.count).map((r) => r.name)).toEqual(['Bob', 'Ann', 'Cy']);
    expect(a.mine).toBe(2);
  });
  it('only counts as changed when it is', () => {
    const b = new Leaderboard(8);
    expect(fill(b, [['x', 'Ann', 1], ['', 'Me', 2, true]])).toBe(true);
    const v = b.version;
    expect(fill(b, [['', 'Me', 2, true], ['x', 'Ann', 1]])).toBe(false);
    expect(b.version).toBe(v);
    expect(fill(b, [['', 'Me', 2, true], ['x', 'Ann', 3]])).toBe(true);
    expect(b.rows[0]!.name).toBe('Ann');
    // Somebody left.
    expect(fill(b, [['', 'Me', 2, true]])).toBe(true);
    expect(b.count).toBe(1);
  });
  it('bad numbers from the line count as nothing, and the room size is the limit', () => {
    const b = new Leaderboard(2);
    fill(b, [['a', 'A', NaN], ['b', 'B', -5], ['c', 'C', 99]]);
    expect(b.count).toBe(2);
    expect(b.rows.slice(0, 2).map((r) => r.score)).toEqual([0, 0]);
  });
  it('the short list always has the local rider', () => {
    const b = new Leaderboard(8), out = new Int8Array(5);
    fill(b, [['a', 'A', 80], ['b', 'B', 70], ['c', 'C', 60], ['d', 'D', 50], ['e', 'E', 40], ['f', 'F', 30], ['', 'Me', 10, true], ['g', 'G', 20]]);
    expect(b.shortList(5, out)).toBe(5);
    expect([...out]).toEqual([0, 1, 2, 3, 7]);
    fill(b, [['a', 'A', 80], ['', 'Me', 75, true], ['c', 'C', 60]]);
    expect(b.shortList(5, out)).toBe(3);
    expect([...out.subarray(0, 3)]).toEqual([0, 1, 2]);
  });
});

describe('competition', () => {
  const fakeRoom = (): Room => ({ state: 'off', code: '', name: 'Dee', friends: new Array(7).fill(null), score: 0, best: 0, trick: '', combo: 0, tell: () => { told++; } }) as unknown as Room;
  let told = 0;
  const friend = (id: string, name: string, score: number): unknown => ({ id, name, score, best: 0, trick: '', combo: 0 });

  it('counts the session over the runs, keeps a personal best, and shows it in words', () => {
    const { bus, t } = tracker(), store = memory(), c = new Competition(t, store), room = fakeRoom();
    c.update(room, 0.016);
    expect([c.pointsText, c.listCount, c.bestText]).toEqual(['0', 0, '']);
    bus.emit('land', land({ rotation: 2 * P }));
    expect(c.trickText).toBe('FS 360');
    expect(c.trickPoints).toBe(`+${t.last!.points}`);
    expect(c.comboText).toBe('');
    bus.emit('land', land({ rotation: -2 * P, time: 2 }));
    expect(c.comboText).toBe(`x2  ${t.chain.value.toLocaleString('en-US')}`);
    expect(c.score).toBe(0); // nothing counts until it is ridden out
    t.update(3.1, false);
    const first = c.score;
    expect(first).toBe(t.score);
    expect(c.comboText).toBe('');
    expect(c.combo).toBe(first);
    t.reset(); // next run: the session goes on
    bus.emit('land', land({ flip: 2 * P, time: 1 }));
    t.update(3.1, false);
    expect(c.score).toBe(first + t.score);
    expect(c.trick).toBe('Backflip');
    c.update(room, 1);
    expect(c.bestText).toBe(`Best ${c.score.toLocaleString('en-US')}`);
    // The next visit knows the best.
    const again = new Competition(tracker().t, store);
    expect(again.personal).toEqual({ score: c.score, best: c.best, trick: 'Backflip', combo: c.combo });
    expect(c.summary()).toContain('best trick Backflip');
  });

  it('in a room: starts from zero, tells the others, and lists the riders with you always among them', () => {
    const { bus, t } = tracker(), c = new Competition(t, memory()), room = fakeRoom() as unknown as { state: string; code: string; friends: unknown[]; score: number; best: number; trick: string };
    bus.emit('land', land({ rotation: 2 * P }));
    t.update(3.1, false);
    c.update(room as unknown as Room, 1);
    expect(c.score).toBeGreaterThan(0);
    room.state = 'in'; room.code = 'KRTB';
    for (let i = 0; i < 6; i++) room.friends[i] = friend(`f${i}`, `Rider ${i}`, 1000 * (i + 1));
    told = 0;
    c.update(room as unknown as Room, 0.016);
    expect([c.score, c.pointsText, c.online]).toEqual([0, '0', true]);
    expect(told).toBe(1);
    expect(c.listCount).toBe(5);
    expect(c.listName).toEqual(['Rider 5', 'Rider 4', 'Rider 3', 'Rider 2', 'Dee']);
    expect(c.listRank).toEqual(['1', '2', '3', '4', '7']);
    expect(c.listMine).toBe(4);
    // Land something big and ride it out: up the board, and the room hears of it.
    bus.emit('land', land({ rotation: 6 * P, flip: 4 * P, grabTime: 1, airTime: 2, time: 20 }));
    t.update(3.1, false);
    c.update(room as unknown as Room, 0.016);
    expect(room.score).toBe(c.score);
    expect(room.trick).toBe('FS Double Cork 1080 Indy');
    expect(told).toBe(2);
    expect(c.listMine).toBeLessThan(4);
    // A friend leaves: gone from the board.
    const v = c.version;
    room.friends[5] = null;
    c.update(room as unknown as Room, 1);
    expect(c.version).toBeGreaterThan(v);
    expect(c.board.count).toBe(6);
    // Nothing changed: nothing rewritten.
    const w = c.version;
    c.update(room as unknown as Room, 1);
    expect(c.version).toBe(w);
  });
});

describe('the view button', () => {
  it('steps: own eyes clear, own eyes with points, behind clear, behind with points, and round again', async () => {
    const { uiAfterPress, viewAfterPress } = await import('../src/score/ViewCycle');
    let view: 'first' | 'third' = 'first', ui = false;
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      seen.push(`${view} ${ui ? 'ui' : 'clear'}`);
      const next = viewAfterPress(view, ui);
      ui = uiAfterPress(ui);
      view = next;
    }
    expect(seen).toEqual(['first clear', 'first ui', 'third clear', 'third ui', 'first clear']);
    // Started the usual way (from behind, points on): the next press is own eyes with a clear screen.
    expect([viewAfterPress('third', true), uiAfterPress(true)]).toEqual(['first', false]);
  });
});
