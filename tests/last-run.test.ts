import { describe, expect, it } from 'vitest';
import { Dares, type OpenWorld } from '../src/app/Dares';
import { Rivalry } from '../src/app/Rivalry';
import type { Campaign } from '../src/campaign/Campaign';
import { readDare, type Ground } from '../src/campaign/Dare';
import { groundPrint, pointsBy, writeOpen, type OpenDare } from '../src/campaign/OpenDare';
import { LastRun, type Spot } from '../src/progress/LastRun';
import type { Result } from '../src/score/ResultCard';

const y = (s: number): number => -0.4 * s + 3 * Math.sin(s / 300);
const ground: Ground = { y, over: () => 0 };
const world = { seed: 1337, faces: true, ground: groundPrint('here'), y };
const memory = (): { m: Map<string, string>; get(k: string): string | null; set(k: string, v: string): void } => { const m = new Map<string, string>(); return { m, get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) }; };

/** Rides `metres` down from `start`, carving, a flight with a spin every 200 m that brings 500 points where it lands. */
function ride(last: LastRun, start: Spot, metres: number, from = 0, score = 0): number {
  for (let d = from; d < metres; d += 0.3) {
    const air = d % 200 > 150 && d % 200 < 185, was = (d - 0.3) % 200 < 185;
    if (d > from && !air && was && d % 200 >= 185) score += 500;
    last.record({ s: start.s + d, l: start.l + 6 * Math.sin(d / 18), down: !air, time: d / 17, y: 20 + 2 * Math.sin(d / 40) + (air ? 12 * ((d % 200) - 150) * (185 - (d % 200)) / 35 ** 2 : 0), yaw: 0.3 * Math.cos(d / 18), flip: 0, edge: 0.4 * Math.cos(d / 18), rail: 0, grab: air ? 2 : 0, crashed: false }, score);
  }
  return score;
}
const START: Spot = { s: 212, l: -120 };
function ridden(metres: number, store = memory()): LastRun {
  const last = new LastRun(store, () => true);
  last.begin(START, null, world.ground);
  ride(last, START, metres);
  last.stop();
  return last;
}
const heard = (hash: string): OpenDare => { const h = readDare(hash, ground); if (h.kind !== 'open') throw new Error(h.kind); return h.open; };

describe('the last run', () => {
  it('is kept the moment its rider stops, and is there again on the next visit', () => {
    const store = memory(), last = ridden(1500, store), again = new LastRun(store, () => true);
    expect([last.fresh, last.kept!.run.score, last.kept!.run.n]).toEqual([true, 3500, 750]);
    expect([again.fresh, again.kept!.run.score, again.kept!.run.n, again.kept!.start]).toEqual([false, 3500, 750, START]);
    expect(again.kept!.marks).toEqual(last.kept!.marks);
    expect(new LastRun(store, () => false).kept).toBeNull(); // (the mountain has changed)
    store.set([...store.m.keys()][0]!, '{"track":null,"start":5}');
    expect(new LastRun(store, () => true).kept).toBeNull();
  });

  it('stays while the next one is no run yet: too short, or without a point', () => {
    const last = ridden(1500);
    last.begin(START, null, world.ground);
    ride(last, START, 60, 0, 0);
    expect(last.stop()).toBe(false);
    last.begin(START, null, world.ground);
    ride(last, START, 140);
    expect(last.stop()).toBe(false);
    expect(last.kept!.run.score).toBe(3500);
  });

  it('counts on where a rest in the headset sets the tricks back to zero, and not what was won before it began', () => {
    const last = new LastRun(memory(), () => true);
    last.begin(START, null, world.ground, 9000);
    const score = ride(last, START, 400, 0, 9000);
    expect(last.points).toBe(1000);
    expect(score).toBe(10000);
    ride(last, START, 800, 400, 0);
    expect(last.points).toBe(2000);
  });

  it('knows a rider put down elsewhere from one lifted over a gap', () => {
    const last = ridden(1500), at = { l: START.l, down: true, time: 0, y: 0, yaw: 0, flip: 0, edge: 0, rail: 0, grab: 0, crashed: false };
    expect(last.leapt({ ...at, s: START.s + 1540 })).toBe(false);
    expect(last.leapt({ ...at, s: START.s + 1000 })).toBe(true);
    expect(last.leapt({ ...at, s: START.s + 1500, l: 40000 })).toBe(true);
  });
});

describe('a ride on the open mountain in a link', () => {
  it('is ridden the same way again, from the same start to the same end, for the same points', () => {
    const { kept } = ridden(2000), sent = writeOpen(kept!, 'Alba', world)!, d = heard(sent.hash);
    expect(sent.hash.length).toBeLessThan(1900);
    expect([d.name, d.value, d.start, d.seed, d.faces, d.ground, d.end]).toEqual(['Alba', 5000, START, 1337, true, world.ground, sent.end]);
    expect([sent.whole, d.run.n, d.run.s0]).toEqual([true, kept!.run.n, kept!.run.s0]);
    let l = 0, h = 0, t = 0;
    for (let i = 0; i < d.run.n; i++) {
      l = Math.max(l, Math.abs(d.run.l[i]! - kept!.run.l[i]!)); h = Math.max(h, Math.abs(d.run.y[i]! - kept!.run.y[i]!)); t = Math.max(t, Math.abs(d.run.t[i]! - kept!.run.t[i]!));
      expect([d.run.down[i], d.run.grab[i]]).toEqual([kept!.run.down[i], kept!.run.grab[i]]);
    }
    expect(l).toBeLessThan(0.3); expect(h).toBeLessThan(0.4); expect(t).toBeLessThan(0.1);
  });

  it('too long for any message goes as far as it fits, for the points made by there', () => {
    const { kept } = ridden(14000), sent = writeOpen(kept!, 'Alba', world)!, d = heard(sent.hash);
    expect(sent.hash.length).toBeLessThan(4000);
    expect(d.value).toBe(pointsBy(kept!, d.run.n));
    if (!sent.whole) expect(d.value).toBeLessThan(kept!.run.score);
    expect(d.run.n).toBeGreaterThan(2000);
  });

  it('is no link once a letter is lost or changed, whatever it says', () => {
    const { hash } = writeOpen(ridden(1200).kept!, 'Alba', world)!;
    for (const h of [hash.slice(0, -5), hash.slice(0, 60) + (hash[60] === 'A' ? 'B' : 'A') + hash.slice(61)]) expect(readDare(h, ground).kind).toBe('broken');
  });

  it('opens on the mountain it was ridden on, and says so where the snow has changed since', () => {
    const hash = writeOpen(ridden(1200).kept!, 'Alba', world)!.hash, gone: Spot[] = [], away: string[] = [];
    Object.assign(globalThis, { location: { search: '', hash: '' } });
    const page = (own: Partial<OpenWorld>): Dares => { const d = new Dares({ open: () => undefined, rival: null } as unknown as Campaign, { kept: () => [] }, ground, () => '', 0, { seed: 1337, faces: true, print: () => world.ground, go: (s) => gone.push(s), ...own }); d.open(hash, (q) => away.push(q)); return d; };
    const right = page({});
    expect([right.notice!.title, right.notice!.text]).toEqual(['Beat Alba', '3,000 points in 1.2 km down the mountain. The ghost of that run rides with you.']);
    expect(gone).toEqual([START]);
    expect(right.begin(gone[0]!)).toBe(right.rival);
    expect(right.begin({ ...START })).toBeNull();
    expect(page({ print: () => 5 }).notice!.title).toBe('Old link');
    page({ seed: 4 });
    page({ faces: false });
    expect(away).toEqual(['?seed=1337&mountain=1', '?seed=1337&mountain=1']);
    location.search = '?seed=1337&mountain=1';
    expect(page({ faces: false, print: () => 5 }).notice!.title).toBe('Old link');
    expect([gone.length, away.length]).toEqual([1, 2]);
  });
});

describe('against a friend\'s ride', () => {
  function against(value: number): { last: LastRun; r: Rivalry; said: string[]; cards: (Result | null)[]; go(metres: number, from?: number, score?: number): number } {
    const d = { ...heard(writeOpen(ridden(1000).kept!, 'Alba', world)!.hash), value }, said: string[] = [], cards: (Result | null)[] = [], last = new LastRun(memory(), () => true);
    const r = new Rivalry(last, { say: (t) => said.push(t), bank: () => undefined, result: (c) => cards.push(c) });
    last.begin(d.start, null, world.ground);
    r.begin(d, d.start);
    let score = 0;
    return { last, r, said, cards, go: (metres, from = 0) => { for (let a = from; a < metres; a += 10) { score = ride(last, START, a + 10, a, score); r.frame(START.s + a + 10, ''); } return score; } };
  }

  it('the points decide at the place where the friend stopped', () => {
    const w = against(2100);
    w.go(500);
    expect([w.r.words, w.r.bestText]).toEqual([w.r, 'Beat Alba: 2,100  \u00B7  500 m left']);
    w.go(1000, 500);
    expect(w.said).toEqual(['Beat Alba', 'Ahead of Alba', 'You beat Alba!']);
    expect([w.cards.length, w.cards[0]!.title, w.cards[0]!.dare, w.r.done]).toEqual([1, 'You win', 'Send it back to Alba', true]);
    expect(w.last.kept!.run.score).toBe(w.last.points); // (what is sent back is this very ride)
    w.go(1300, 1000);
    expect([w.cards.at(-1), w.r.done, w.r.words]).toEqual([null, false, null]);
  });

  it('fewer points, or as many, and the friend stays ahead', () => {
    const w = against(2500);
    w.go(1010);
    expect([w.said.at(-1), w.cards[0]!.dare]).toEqual(['Alba stays ahead', '']);
  });

  it('is off once the rider is carried somewhere else', () => {
    const w = against(2100);
    w.go(500);
    w.last.begin({ s: 300, l: 0 }, null, world.ground);
    w.r.frame(305, '');
    expect([w.r.words, w.cards.length]).toEqual([null, 0]);
  });
});
