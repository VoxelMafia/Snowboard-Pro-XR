import { describe, expect, it, vi } from 'vitest';
import { Campaign, type Card } from '../src/campaign/Campaign';
import { type CampaignMountain, CampaignPlacer, campaignWorld } from '../src/campaign/CampaignPlacer';
import { REACH } from '../src/campaign/Region';
import { levelOf, LocalBook, timed } from '../src/campaign/ScoreBook';
import { COUNT, trackCode } from '../src/campaign/TrackParty';
import { clock, medalFor, TrackRun } from '../src/campaign/TrackRun';
import { HEAD, SECTION, TAIL } from '../src/campaign/TrackBuilder';
import { LEVELS, trackNo, trackOn, TRACKS } from '../src/campaign/Tracks';
import { hintFor } from '../src/campaign/StartHint';
import { still } from '../src/net/Motion';
import { Room } from '../src/net/Room';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import type { SlopeSpline } from '../src/terrain/SlopeSpline';
import type { MountainShape } from '../src/terrain/MountainShape';
import { makeWorld } from '../src/terrain/MountainWorld';
import { Air } from './air';
import { rideTrack } from './trackRider';

const store = (): { get(k: string): string | null; set(k: string, v: string): void } => { const m = new Map<string, string>(); return { get: (k) => m.get(k) ?? null, set: (k, v) => { m.set(k, v); } }; };
const ground = (seed: number, mountain = true): { terrain: ChunkGenerator; features: CampaignPlacer | CampaignMountain; shape: MountainShape | null; spline: SlopeSpline } => {
  const { spline, features, shape, finish } = campaignWorld(seed, mountain), terrain = new ChunkGenerator(spline, { seed, seam: shape, decorate: (c, g) => { features.decorate(c, g); finish(c, g); }, surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l), lipAt: (s, l) => features.lipAt(s, l) });
  features.attach(terrain);
  return { terrain, features, shape, spline };
};

describe.each(TRACKS.map((d, n) => [d.id, n] as const))('%s', (_, n) => {
  const t = trackNo(n)!, d = t.def;

  it('is ridden to the finish without a fall, fast, slow and off the middle', () => {
    for (const o of [{}, { keep: 14 }, { weave: 0.3 }, { lane: -5 }, { lane: 5 }]) {
      const r = rideTrack(t, o);
      expect(r.falls, JSON.stringify(o)).toEqual([]);
      expect(r.time, JSON.stringify(o)).toBeGreaterThan(25);
      expect(r.time, JSON.stringify(o)).toBeLessThan(150);
      // (a rider thrown off a wall comes down where nobody laid a landing)
      for (const a of r.airs) if (Math.abs(a.dl) < 9) expect(a.hit, `landing after ${Math.round(a.s)} m, ${JSON.stringify(o)}`).toBeLessThan(15);
    }
  }, 120000);

  it('has its highlight, a goal for every medal, and room for eight at the start', () => {
    expect(t.zones.filter((z) => z.kind === 'highlight')).toHaveLength(1);
    expect(d.highlight.length).toBeGreaterThan(10);
    if (d.scoring !== 'time' && d.scoring !== 'race') expect(d.points![0] < d.points![1] && d.points![1] < d.points![2]).toBe(true);
    if (d.scoring !== 'points') expect(d.times![0] > d.times![1] && d.times![1] > d.times![2]).toBe(true);
    const { terrain, features, spline } = ground(1337), at = new Float64Array(2), y = terrain.heightLocal(t.start, t.centre);
    for (const x of [-12, -9, -6, -3, 3, 6, 9, 12]) {
      expect(Math.abs(terrain.heightLocal(t.start, t.centre + x) - y)).toBeLessThan(1.2);
      spline.toWorldXZ(t.start, t.centre + x, at);
      expect(features.obstacleAt(at[0]!, at[1]!, 1)).toBeNull();
    }
  });

  it('the mountain runs on over its edges: no wall across the face or down its sides', () => {
    const { features } = ground(1337), step = (s0: number, l0: number, s1: number, l1: number): number => Math.abs(features.mountainRelief(s0, l0) - features.mountainRelief(s1, l1));
    const top = Math.floor((t.start - HEAD) / SECTION + 1) * SECTION, end = Math.floor((t.finish + TAIL) / SECTION + 1) * SECTION;
    // (10 m from one metre to the next at the ends, 20 m down the sides)
    for (const s of [top - SECTION, top, end - SECTION, end]) for (let x = -290; x <= 290; x += 29) expect(step(s - 0.05, t.centre + x, s + 0.05, t.centre + x), `across at ${s}, ${x} m off the middle`).toBeLessThan(0.5);
    for (const side of [-REACH, REACH]) for (let s = t.start; s < t.finish; s += 31) expect(step(s, t.centre + side - 0.05, s, t.centre + side + 0.05), `down its side at ${s}`).toBeLessThan(0.5);
    // The same height whatever was asked before it (the threads ask in their own order).
    for (const x of [-REACH + 1, REACH - 1]) for (let s = t.start; s < t.finish; s += 173) {
      features.mountainRelief(s + 900, t.centre + 5000); const a = features.mountainRelief(s, t.centre + x);
      features.mountainRelief(s - 700, t.centre - 4000); expect(features.mountainRelief(s, t.centre + x)).toBe(a);
    }
  }, 60000);

  it('is the same on every mountain, and on the slope without an end', () => {
    const a0 = ground(1337), a = a0.terrain;
    for (const b of [ground(99).terrain, ground(1337, false).terrain]) for (let s = t.start - 20; s < t.finish; s += 37) for (const x of [-20, 0, 7, 40]) {
      const l = t.centre + t.mid[Math.round(s - t.from)]! + x;
      expect(Math.abs(b.heightLocal(s, l) - a.heightLocal(s, l))).toBeLessThan(a0.features.kickerPacked(s, l) > 0 ? 0.7 : 0.05); // (beside the middle of a kicker the mountain's own ripple stays in)
    }
  }, 60000);

  it('lies alone on its ground, clear of the ridges and of the free ride', () => {
    for (let s = t.start - HEAD; s <= t.finish + TAIL; s += 50) for (const x of [-REACH, 0, REACH]) expect(trackOn(s, t.centre + x)).toBe(t);
    expect(Math.floor((t.finish + TAIL) / SECTION) * SECTION + SECTION - t.from).toBeLessThan(2220);
    expect([1, 2, 3]).toContain(d.face);
    expect(Math.abs(d.off % 200)).toBe(0);
    for (const seed of [1337, 1, 99, 4242]) {
      const { shape } = ground(seed);
      for (let s = t.start - 20; s < t.finish; s += 40) {
        const i = s - t.from;
        for (const x of [-1, 1]) expect(shape!.onRidge(s, t.centre + t.mid[i]! + x * (t.half[i]! + 12)), `${s - t.start} m, seed ${seed}`).toBe(false);
      }
    }
    // (the line swings only as far as the track's own snow goes)
    for (const m of t.mid) expect(Math.abs(m)).toBeLessThan(95);
  });
});

describe('the mountain round the tracks', () => {
  it('is the endless one, unchanged', () => {
    const a = new FeaturePlacer(1337), b = new CampaignPlacer(1337);
    for (const s of [900, 2300, 4100]) for (const l of [-400, 0, 390, 700]) expect(b.mountainRelief(s, l)).toBe(a.mountainRelief(s, l));
    expect(b.section(6, 0)).toEqual(a.section(6, 0));
    const c = makeWorld(1337, true).features, d = campaignWorld(1337, true).features;
    for (let k = 1; k < 40; k += 3) for (let l = -3000; l <= 3000; l += 200) expect(trackOn(k * SECTION, l)).toBeNull();
    expect(c.section(6, 0)).toEqual(d.section(6, 0));
  });
});

describe('a run', () => {
  const t = trackNo(0)!, h = t.zones.find((z) => z.kind === 'highlight')!, at = { s: t.start, l: t.centre, holding: true, grounded: true, onRail: false, crashed: false, score: 0 };
  const down = (run: TrackRun, over: (s: number) => Partial<typeof at> = () => ({})): string[] => {
    const news: string[] = [];
    run.begin();
    for (let i = 0; i < 100; i++) run.step(0.01, at);
    for (let s = t.start; s < t.finish + 5 && run.phase !== 'done'; s += 0.2) { run.step(0.01, { ...at, holding: false, s, l: run.middle(s), ...over(s) }); if (run.news) news.push(run.news); }
    return news;
  };

  it('starts the clock at the drop and stops it on the line', () => {
    const run = new TrackRun(t);
    expect(down(run)).toEqual(['start', 'finish']);
    expect(run.time).toBeCloseTo((t.finish - t.start) / 20, 1);
  });
  it('counts the highlight only when it was flown and nobody fell', () => {
    const fly = (s: number): Partial<typeof at> => ({ grounded: !(s > h.s0 + 5 && s < h.s0 + 60), score: 900 });
    const run = new TrackRun(t);
    expect(down(run, fly)).toEqual(['start', 'landed', 'finish']);
    expect(run.points).toBeGreaterThan(900);
    expect(down(run, (s) => ({ ...fly(s), crashed: s > h.s0 + 60 && s < h.s0 + 62 }))).toEqual(['start', 'finish']);
    expect(run.falls).toBe(1);
  });
  it('does not count when the rider leaves the track', () => {
    const run = new TrackRun(t);
    expect(down(run, (s) => (s > t.start + 100 ? { l: t.centre + 300 } : {}))).toEqual(['start', 'lost']);
    expect(run.phase).toBe('void');
  });
  it('lifts out whoever drops into a deep gap, once, without the highlight', () => {
    const gap = { kind: 'gap' as const, s0: h.s0 + 10, s1: h.s0 + 40, name: 'Crack' }, run = new TrackRun({ ...t, zones: [h, gap] });
    const go = (s: number, grounded: boolean, n: number): string[] => { const news: string[] = []; for (let k = 0; k < n; k++) { run.step(0.01, { ...at, holding: false, s, grounded }); if (run.news) news.push(run.news); } return news; };
    run.begin();
    expect(go(gap.s0 + 5, false, 150)).toEqual(['start']); // (long in the air, then on the bottom)
    expect(go(gap.s0 + 15, true, 160)).toEqual(['stuck']);
    expect(go(gap.s1 + 2, true, 300)).toEqual([]);
    expect(go(h.s1 + 5, true, 10)).toEqual([]);
    expect(run.landed).toBe(false);
  });
  it('gives medals by points, by time or by both', () => {
    const p = TRACKS.find((d) => d.scoring === 'points')!, r = TRACKS.find(timed)!;
    expect([0, 1, 2].map((i) => medalFor(p, 999, p.points![i]!))).toEqual([1, 2, 3]);
    expect([0, 1, 2].map((i) => medalFor(r, r.times![i]!, 0))).toEqual([1, 2, 3]);
    expect(medalFor({ ...r, scoring: 'both', points: [1, 2, 3] }, r.times![2], 1)).toBe(1);
  });
  it('writes times', () => { expect([clock(5), clock(83.456), clock(83.456, true), clock(59.999)]).toEqual(['0:05.0', '1:23.4', '1:23.45', '0:59.9']); });
});

describe('the score book', () => {
  it('keeps ten, best first, and remembers them, the medals and the points', () => {
    const s = store(), book = new LocalBook(s), p = TRACKS.find((d) => d.scoring === 'points')!, r = TRACKS.find(timed)!;
    for (let i = 1; i <= 12; i++) { book.add(p, { name: `R${i}`, value: i * 100, me: i % 2 === 0 }); book.add(r, { name: `R${i}`, value: i * 100, me: false }); }
    expect(book.add(p, { name: 'late', value: 1200, me: false })).toBe(1);
    expect(book.add(r, { name: 'slow', value: 5000, me: false })).toBe(-1);
    book.award(p.id, 2, true); book.award(p.id, 1, false); book.earn(4000);
    const again = new LocalBook(s);
    expect(again.top(p).map((e) => e.value)).toEqual([1200, 1200, 1100, 1000, 900, 800, 700, 600, 500, 400]);
    expect(again.top(r)[0]!.value).toBe(100);
    expect([again.finished(p.id), again.finished('else')]).toEqual([true, false]);
    expect([again.medal(p.id), again.landed(p.id), again.points, levelOf(again.points)]).toEqual([2, true, 4000, 2]);
  });
  it('lives with damaged storage', () => {
    const s = store(); s.set('sbx.track.career', '{'); s.set(`sbx.track.top.${TRACKS[0]!.id}`, '[{"value":"x"},3]');
    const b = new LocalBook(s);
    expect([b.points, b.top(TRACKS[0]!)]).toEqual([0, []]);
  });
});

describe('a room on a track', () => {
  const seat = (room: Room): { c: Campaign; log: string[]; cards: Card[]; room: Room } => {
    const log: string[] = [], cards: Card[] = [];
    const c = new Campaign(room, new LocalBook(store()), { say: (t) => log.push(t), lift: () => log.push('lift'), restart: () => { log.push('restart'); c.startPoint(); c.begin(); }, ride: () => log.push('ride'), result: (card) => { if (card) cards.push({ ...card }); }, friendAt: () => 0, place: () => ({ s: 3000, l: 40 }), flying: () => false });
    room.onData = (f, d) => { c.party.hear(f, d); };
    return { c, log, cards, room };
  };
  const pass = async (seats: { c: Campaign; room: Room }[], ms: number): Promise<void> => { for (let t = 0; t < ms; t += 50) { await vi.advanceTimersByTimeAsync(50); for (const s of seats) { s.c.frame(0.05, ''); s.room.send(still()); } } };
  const finish = (c: Campaign, score: number): void => { const t = c.track!; c.step(0.01, { s: t.start, l: t.centre, holding: false, grounded: true, onRail: false, crashed: false, score }); c.step(0.01, { s: t.finish + 1, l: t.centre, holding: false, grounded: true, onRail: false, crashed: false, score }); };

  it('starts by itself when two meet, takes latecomers along, shares results and rides again when all are ready', async () => {
    vi.useFakeTimers();
    try {
      const air = new Air(), rooms = [0, 1, 2].map((i) => { const r = new Room(air, 7); r.name = 'ABC'[i]!; return r; }), [a, b, late] = rooms.map(seat) as [ReturnType<typeof seat>, ReturnType<typeof seat>, ReturnType<typeof seat>];
      void rooms[0]!.create();
      await pass([a], 300);
      expect(a.c.current).toBeNull();
      void rooms[1]!.join(rooms[0]!.code);
      await pass([a, b], 1500);
      expect([a.c.current, b.c.current]).toEqual([TRACKS[0]!.id, TRACKS[0]!.id]);
      expect(Math.abs(a.c.party.count - b.c.party.count)).toBeLessThan(0.1);
      const held = { edge: 1, foreAft: 1, pop: 1, windup: 1 };
      b.c.gate(held, true);
      expect(held.pop).toBe(0);
      expect([a.c.canPick, b.c.canPick]).toEqual([true, false]);
      await pass([a, b], COUNT * 1000);
      expect(b.log.slice(-4)).toEqual(['3', '2', '1', 'Go!']);
      b.c.gate(held, true);
      expect(held.pop).toBe(1);

      void rooms[2]!.join(rooms[0]!.code);
      await pass([a, b, late], 3000);
      expect([late.c.current, late.c.party.count, late.c.party.round]).toEqual([TRACKS[0]!.id, 0, 1]);

      finish(b.c, 500);
      await pass([a, b, late], 100);
      expect(a.c.again()).toBe(false); // still riding: a restart is only your own
      finish(a.c, 900); finish(late.c, 100);
      await pass([a, b, late], 300);
      expect(b.cards.at(-1)!.board.split('\n').map((x) => x.split(' ')[1])).toEqual(['A', 'B', 'C']);
      expect(b.c.top(TRACKS[0]!.id).map((e) => e.name)).toEqual(['A', 'B', 'C']);
      for (const s of [a, b, late]) expect(s.c.again()).toBe(true);
      await pass([a, b, late], 400);
      expect([a, b, late].map((s) => s.c.party.round)).toEqual([2, 2, 2]);
      expect(late.c.party.count).toBeGreaterThan(COUNT - 1);

      // The host leaves: the round goes on, and somebody else picks from now on.
      rooms[0]!.leave();
      await pass([b, late], 16000);
      expect([b.c.canPick, late.c.canPick].filter(Boolean)).toHaveLength(1);
      expect(b.c.party.round).toBe(2);
      const host = b.c.canPick ? b : late, other = host === b ? late : b;
      host.c.pick(null);
      await pass([b, late], 300);
      expect([other.c.current, other.c.startPoint()]).toEqual([null, null]);
      for (const r of rooms) r.leave();
    } finally { vi.useRealTimers(); }
  });

  it('waits for nobody who has left, and lets a rider who had jumped to a friend be ready too', async () => {
    vi.useFakeTimers();
    try {
      const air = new Air(), rooms = [0, 1, 2].map((i) => { const r = new Room(air, 7); r.name = 'ABC'[i]!; return r; }), [a, b, c] = rooms.map(seat) as [ReturnType<typeof seat>, ReturnType<typeof seat>, ReturnType<typeof seat>];
      void rooms[0]!.create();
      await pass([a], 300);
      void rooms[1]!.join(rooms[0]!.code);
      await pass([a, b], COUNT * 1000 + 1500);
      const ride = (x: Campaign, s: number): void => x.step(0.01, { s, l: x.track!.centre, holding: false, grounded: true, onRail: false, crashed: false, score: 0 });

      // B jumps to A and comes down with them: no result, but ready like A.
      ride(b.c, b.c.track!.start); b.c.spoil(); ride(b.c, b.c.track!.finish - 1);
      expect(b.c.again()).toBe(false); // (not down yet: a restart is their own)
      ride(b.c, b.c.track!.finish + 5);
      finish(a.c, 900);
      await pass([a, b], 300);
      expect([a.c.again(), b.c.again()]).toEqual([true, true]);
      await pass([a, b], 400);
      expect([a.c.party.round, b.c.party.round]).toEqual([2, 2]);

      // One is ready and leaves: the others ride on, long past the longest wait.
      void rooms[2]!.join(rooms[0]!.code);
      await pass([a, b, c], COUNT * 1000 + 1000);
      finish(c.c, 100);
      await pass([a, b, c], 300);
      expect(c.c.again()).toBe(true);
      await pass([a, b, c], 300);
      rooms[2]!.leave();
      await pass([a, b], 40000);
      expect([a.c.party.round, b.c.party.round]).toEqual([2, 2]);

      // B waits and A leaves: B is back at the start at once.
      finish(b.c, 300);
      await pass([a, b], 300);
      expect(b.c.again()).toBe(true);
      const n = b.log.length;
      rooms[0]!.leave();
      await pass([b], 300);
      expect(b.log.slice(n)).toContain('restart');
      expect([b.c.party.waiting, b.c.run!.phase]).toEqual([false, 'wait']);
      for (const r of rooms) r.leave();
    } finally { vi.useRealTimers(); }
  });

  it('waits with the countdown for a friend whose mountain is still being built, but not for ever', async () => {
    vi.useFakeTimers();
    try {
      for (const loads of [12000, Infinity]) {
        const air = new Air(), rooms = [0, 1].map(() => new Room(air, 7)), [a, b] = rooms.map(seat) as [ReturnType<typeof seat>, ReturnType<typeof seat>];
        void rooms[0]!.create();
        await pass([a], 300);
        void rooms[1]!.join(rooms[0]!.code);
        await pass([a], Math.min(loads, 40000)); // (connected, but not a frame drawn yet)
        expect([rooms[0]!.count, a.c.party.round, a.c.party.running]).toEqual([1, 0, false]);
        if (loads === Infinity) { await pass([a], 6000); expect(a.c.party.round).toBe(1); }
        else {
          await pass([a, b], 500);
          expect([a.c.party.round, b.c.party.round]).toEqual([1, 1]);
          expect(b.c.party.count).toBeGreaterThan(COUNT - 1);
        }
        for (const r of rooms) r.leave();
      }
    } finally { vi.useRealTimers(); }
  });

  it('gives the same result the same place, on every screen', async () => {
    vi.useFakeTimers();
    try {
      const air = new Air(), rooms = [0, 1, 2].map((i) => { const r = new Room(air, 7); r.name = 'ABC'[i]!; return r; }), seats = rooms.map(seat);
      void rooms[0]!.create();
      await pass(seats, 300);
      for (const r of rooms.slice(1)) void r.join(rooms[0]!.code);
      await pass(seats, 1500 + COUNT * 1000);
      seats.forEach((s, i) => finish(s.c, i < 2 ? 900 : 100));
      await pass(seats, 300);
      for (const s of seats) expect(s.cards.at(-1)!.board.split('\n').map((x) => x.split(' ').slice(0, 2).join('')).sort()).toEqual(['1.A', '1.B', '3.C']);
      for (const r of rooms) r.leave();
    } finally { vi.useRealTimers(); }
  });

  it.each(['picked the free ride', 'took the helicopter in their room', 'is up in the helicopter', 'left a track by helicopter'])('never pulls a host into a track who %s', async (how) => {
    vi.useFakeTimers();
    try {
      const air = new Air(), rooms = [0, 1].map(() => new Room(air, 7)), [a, b] = rooms.map(seat) as [ReturnType<typeof seat>, ReturnType<typeof seat>];
      if (how === 'left a track by helicopter') { a.c.pick(TRACKS[0]!.id); a.c.fly(); }
      if (how === 'is up in the helicopter') (a.c as unknown as { hooks: { flying(): boolean } }).hooks.flying = () => true;
      else if (how !== 'left a track by helicopter') expect(a.c.next).toBe(TRACKS[0]!.id);
      void rooms[0]!.create();
      await pass([a], 300);
      if (how === 'picked the free ride') a.c.pick(null);
      if (how === 'took the helicopter in their room') a.c.fly();
      expect(a.c.next).toBeNull(); // (what the lobby says)
      a.log.length = 0;
      void rooms[1]!.join(rooms[0]!.code);
      await pass([a, b], 9000);
      expect([a.c.current, b.c.current, a.c.party.round, a.log]).toEqual([null, null, 0, []]);
      // The friend goes and comes again, or minds the room alone and somebody else comes: still nobody is pulled away.
      rooms[1]!.leave();
      await pass([a], 3000);
      void rooms[1]!.join(rooms[0]!.code);
      await pass([a, b], 3000);
      expect([a.c.current, a.log]).toEqual([null, []]);
      a.c.pick(TRACKS[1]!.id);
      expect(a.c.play()).toBe(true);
      await pass([a, b], 500);
      expect(b.c.current).toBe(TRACKS[1]!.id);
      for (const r of rooms) r.leave();
      // What was said counts for that room only: in the next one two riders who meet start a track again.
      a.c.pick(null);
      void rooms[0]!.create();
      await pass([a, b], 300);
      void rooms[1]!.join(rooms[0]!.code);
      await pass([a, b], 1500);
      expect([a.c.current, a.c.party.running]).toEqual([null, false]);
      for (const r of rooms) r.leave();
      await pass([a, b], 300);
      expect(b.c.next).toBe(TRACKS[0]!.id);
    } finally { vi.useRealTimers(); }
  });

  it('names the medal to ride for: up with the points, down when its time is over', () => {
    const { c } = seat(new Room(new Air(), 7)), d = TRACKS.find((t) => t.scoring === 'both')!;
    c.allOpen = true;
    c.pick(d.id);
    const says = (points: number, time: number): string => { const run = c.run as unknown as { points: number; time: number }; run.points = points; run.time = time; c.frame(0.05, ''); return /Bronze|Silver|Gold/.exec(c.bestText)![0]; };
    expect([says(0, 0), says(d.points![0]!, 5), says(d.points![1]!, 6), says(d.points![2]!, 7)]).toEqual(['Bronze', 'Silver', 'Gold', 'Gold']);
    expect([says(d.points![2]!, d.times![2]! + 0.1), says(d.points![2]!, d.times![1]! + 0.1), says(0, d.times![0]! + 9)]).toEqual(['Silver', 'Bronze', 'Bronze']);
  });

  it('brings the rider back to where they left the mountain', () => {
    const { c } = seat(new Room(new Air(), 7));
    c.pick(TRACKS[0]!.id);
    expect(c.startPoint()!.l).toBe(trackNo(0)!.centre);
    let back: unknown;
    (c as unknown as { hooks: { restart(): void } }).hooks.restart = () => { back = c.startPoint(); };
    c.pick(null);
    expect(back).toEqual({ s: 3000, l: 40 });
  });

  it('says before the drop how a pipe is ridden', () => {
    expect(TRACKS.filter((d) => hintFor(d.id)).map((d) => d.id)).toEqual(['glow-pipe', 'double-barrel']);
    expect(hintFor(null)).toBe('');
  });

  it('opens the second level with two tracks finished, the others with medals in the one before, and links name the track', () => {
    const { c } = seat(new Room(new Air(), 7)), first = TRACKS[0]!, next = TRACKS.find((d) => d.level > first.level)!;
    expect(c.locked(first)).toBe('');
    // The first level only has to be ridden to the finish, from the second on medals count.
    const start = TRACKS.filter((o) => o.level === first.level), second = TRACKS.filter((o) => o.level === next.level), third = TRACKS.find((d) => d.level > next.level)!;
    expect(c.locked(next)).toBe(`Finish 2 more tracks in ${LEVELS[first.level - 1]}`);
    c.book.award(start[0]!.id, 0, false); c.book.award(start[0]!.id, 0, false);
    expect(c.locked(next)).toBe(`Finish 1 more track in ${LEVELS[first.level - 1]}`);
    c.book.award(start[2]!.id, 1, true);
    expect(c.locked(next)).toBe('');
    for (const d of second) c.book.award(d.id, 0, true);
    expect(c.locked(third)).toBe(`Win 2 more medals in ${LEVELS[next.level - 1]}`);
    for (const d of second.slice(1)) c.book.award(d.id, 1, false);
    expect(c.locked(third)).toBe('');
    c.open(first.id);
    expect(c.address('https://x.y/?room=ABCD')).toBe(`https://x.y/?room=ABCD&track=${first.id}`);
    expect(new Set(TRACKS.map((d) => trackCode(d.id))).size).toBe(TRACKS.length);
  });
});
