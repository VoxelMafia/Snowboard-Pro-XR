import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Dares, told, trackKey } from '../src/app/Dares';
import { Campaign, type CampaignHooks, type Card } from '../src/campaign/Campaign';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { readDare, realTime, timeAt, trackPrint, writeDare, type Dare, type Ground } from '../src/campaign/Dare';
import { LocalBook } from '../src/campaign/ScoreBook';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { BestRun, decode, STEP, type RunLine } from '../src/progress/BestRun';
import { Odds, RangeReader, RangeWriter } from '../src/progress/RangeCoder';
import { GhostRiders } from '../src/render/GhostRiders';
import type { Room } from '../src/net/Room';

const { spline, features } = campaignWorld(1337, true);
const ground: Ground = { y: (s) => spline.y(s), over: (t, s, l) => features.over(t, s, l) };
const no = (id: string): number => TRACKS.findIndex((t) => t.id === id);
const RACE = no('canyon-race'), POINTS = no('skylight');
const memory = (): { get(k: string): string | null; set(k: string, v: string): void } => { const m = new Map<string, string>(); return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) }; };

/** A made-up ride down track n: carving on its snow, a flight with a spin, a flip and a grab every 200 m, a rail now and then. */
function ridden(n: number, score: number, falls = 0, store = memory()): { run: RunLine; runs: BestRun } {
  const t = trackNo(n)!, runs = new BestRun(store);
  runs.begin(trackKey(t.def.id), null, trackPrint(t, ground));
  const floor = (s: number): number => ground.over(t, s, t.centre + t.mid[Math.round(s - t.from)]! + 4 * Math.sin(s / 17));
  let time = 0, fell = 0, yaw = 0, flip = 0;
  for (let s = t.start; s < t.finish + 150; s += 0.35) {
    const v = Math.min(22, 2 + (s - t.start) / 4), u = (s - t.start) % 200, air = u > 150 && u < 185, rail = u > 60 && u < 80;
    time += 0.35 / v;
    const l = t.centre + t.mid[Math.round(s - t.from)]! + 4 * Math.sin(s / 17), snow = ground.over(t, s, l), f = (u - 150) / 35;
    if (air) { yaw += 0.35 / 35 * Math.PI * 2; flip += 0.35 / 35 * Math.PI * 2; }
    const crashed = falls > fell && s > t.start + 300 * (fell + 1);
    if (crashed) { runs.record({ s, l, down: false, time, y: snow, yaw, flip, edge: 0, rail: 0, grab: 0, crashed }); time += 1.7; fell++; }
    runs.record({ s, l, down: !air && !rail, time, y: air ? floor(s - u + 150) * (1 - f) + floor(s - u + 185) * f + 14 * f * (1 - f) : rail ? snow + 0.8 : snow, yaw: yaw + 0.3 * Math.cos(s / 17), flip, edge: air ? 0 : 0.5 * Math.sin(s / 17), rail: rail ? 2 : 0, grab: air && u > 160 && u < 175 ? 3 : 0, crashed: false });
  }
  runs.keep(score);
  return { run: runs.kept(trackKey(t.def.id))[0]!, runs };
}
const link = (n: number, run: RunLine, name = 'Alba', made = 0): string => writeDare(trackNo(n)!, run, name, ground, made);
const heard = (hash: string): Dare => { const h = readDare(hash, ground); if (h.kind !== 'dare') throw new Error(h.kind); return h.dare; };

describe('the range coder', () => {
  it('gives back every number, and few bytes for what it can foresee', () => {
    const v = Array.from({ length: 4000 }, (_, i) => (i % 97 === 0 ? 3_000_000 * (i % 2 ? 1 : -1) : i % 5 === 0 ? (i % 11) - 5 : 0));
    const w = new RangeWriter(), a = new Odds();
    for (const x of v) w.write(x, a);
    const b = w.done(), r = new RangeReader(b), c = new Odds();
    expect(v.map(() => r.read(c))).toEqual(v);
    expect(b.length).toBeLessThan(900);
  });
});

describe('a run in a link', () => {
  it('is short enough for any messenger, and rides the same way again', () => {
    const { run } = ridden(POINTS, 12400), hash = link(POINTS, run), d = heard(hash), g = d.run;
    expect(hash.length).toBeLessThan(1500); // (Discord takes 2,000 characters a message, the shortest of all)
    expect(hash).toMatch(/^#beat=[\w-]+$/);
    expect([d.track.id, d.name, d.value, g.s0]).toEqual(['skylight', 'Alba', 12400, run.s0]);
    const worst = { l: 0, t: 0, y: 0, yaw: 0, flip: 0 };
    for (let i = 0; i < g.n; i++) {
      for (const c of ['l', 't', 'y', 'yaw', 'flip'] as const) worst[c] = Math.max(worst[c], Math.abs(g[c][i]! - run[c][i]!));
      expect([g.down[i], g.rail[i], g.grab[i]]).toEqual([run.down[i], run.rail[i], run.grab[i]]);
    }
    expect(worst.l).toBeLessThan(0.3);
    expect(worst.t).toBeLessThan(0.1);
    // (where the made-up rider leaves the snow or drops over an edge, the corner may be cut by a little)
    const off = Array.from({ length: g.n }, (_, i) => Math.abs(g.y[i]! - run.y[i]!)).sort((a, b) => a - b);
    expect(off[Math.floor(g.n * 0.97)]).toBeLessThan(0.25);
    expect(worst.y).toBeLessThan(1.5);
    expect(worst.yaw).toBeLessThan(0.3);
    expect(worst.flip).toBeLessThan(0.3);
  });

  it('is over the line of a race when its rider was, waiting where they fell', () => {
    const t = trackNo(RACE)!, ms = 83450, { run } = ridden(RACE, 1e6 - ms, 2);
    expect(timeAt(run, t.finish)).toBeLessThan(ms / 1000 - 3); // (the kept run leaves the falls out)
    const d = heard(link(RACE, run));
    expect(d.value).toBe(ms);
    expect(timeAt(d.run, t.finish)).toBeCloseTo(ms / 1000, 1);
    const early = realTime(run, t.finish, ms), before = t.start + 200;
    expect(timeAt(early, before)).toBeCloseTo(timeAt(run, before), 3);
  });

  it('survives what messengers do to it, and nothing else', () => {
    const hash = link(POINTS, ridden(POINTS, 900).run);
    expect(readDare(`${hash}.`, ground).kind).toBe('dare');
    expect(readDare(`${hash})`, ground).kind).toBe('dare');
    for (const bad of [hash.slice(0, -1), hash.slice(0, 200), hash.slice(0, 12), `${hash}A`, '#beat=', '#beat=%00<script>', `#beat=${'A'.repeat(50000)}`, hash.replace(/.(?=.{40}$)/, (c) => (c === 'A' ? 'B' : 'A'))]) expect(readDare(bad, ground).kind, bad.slice(0, 40)).toBe('broken');
  });

  it('never yields more than a finite run within bounds, whatever a stranger writes into it', () => {
    // The bytes of the ride replaced by noise, and a checksum that fits: what somebody would do on purpose.
    const t = trackNo(POINTS)!, hash = link(POINTS, ridden(POINTS, 900).run);
    const raw = Uint8Array.from(atob(hash.slice(6).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    let seed = 7, dares = 0;
    const sign = (b: Uint8Array): string => {
      let h = 0x811c9dc5;
      for (let i = 3; i < b.length; i++) for (let k = 0; k < 4; k++) h = Math.imul(h ^ (k ? 0 : b[i]!), 0x01000193) >>> 0;
      h = (h ^ (h >>> 24)) & 0xffffff;
      b[0] = h >>> 16; b[1] = (h >>> 8) & 255; b[2] = h & 255;
      return '#beat=' + btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };
    expect(readDare(sign(raw.slice()), ground).kind).toBe('dare');
    for (let round = 0; round < 60; round++) {
      const b = raw.slice(), from = round % 3 === 0 ? 13 : 26;
      for (let i = from; i < b.length; i++) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; if (round % 2 || seed % 7 === 0) b[i] = seed >>> 16; }
      const h = readDare(sign(b), ground);
      if (h.kind !== 'dare') continue;
      dares++;
      const { run, name } = h.dare;
      expect(name.length).toBeLessThanOrEqual(16);
      expect(run.n).toBeLessThanOrEqual((t.finish - t.start + 200) / STEP);
      for (let i = 0; i < run.n; i++) {
        for (const c of ['l', 't', 'y', 'yaw', 'flip', 'edge', 'grab', 'rail', 'down'] as const) if (!Number.isFinite(run[c][i]!)) throw new Error(`${c} ${run[c][i]}`);
        if (Math.abs(run.l[i]! - t.centre) > 2000 || (i > 0 && run.t[i]! < run.t[i - 1]! - 1e-3)) throw new Error(`point ${i}: ${run.l[i]! - t.centre}, ${run.t[i]}`);
      }
    }
    expect(dares).toBeGreaterThan(20);
  });

  it('says so when the track has changed since, or the friend rides a newer game', () => {
    const hash = link(POINTS, ridden(POINTS, 900).run, 'Alba', 2e12);
    const moved: Ground = { ...ground, over: (t, s, l) => ground.over(t, s, l) + (s > trackNo(POINTS)!.start + 500 ? 1.5 : 0) };
    const old = readDare(hash, moved, 3e12), young = readDare(hash, moved, 1e12);
    expect(old).toMatchObject({ kind: 'other', name: 'Alba', newer: false });
    expect(young).toMatchObject({ kind: 'other', newer: true });
    expect(told(old).text).toContain('Skylight has changed since Alba rode it');
    expect(told(young).text).toContain('newer version');
  });

  it('finds the same ground on every mountain and for every track', () => {
    const flat = campaignWorld(99, false), other: Ground = { y: (s) => flat.spline.y(s), over: (t, s, l) => flat.features.over(t, s, l) };
    const prints = TRACKS.map((_, n) => trackPrint(trackNo(n)!, ground));
    expect(TRACKS.map((_, n) => trackPrint(trackNo(n)!, other))).toEqual(prints);
    expect(new Set(prints).size).toBe(TRACKS.length);
  });
});

describe('sending and opening', () => {
  const at = (hostname: string): void => { (globalThis as { location?: unknown }).location = { hostname, origin: `https://${hostname}`, pathname: '/game/' }; };

  it('sends the best run ridden on the track as it is now', () => {
    at('ride.example');
    const store = memory(), { runs } = ridden(POINTS, 5000, 0, store), id = 'skylight', campaign = { rival: null, open: () => undefined };
    const dares = new Dares(campaign, runs, ground, () => 'Alba');
    expect([dares.has(id), dares.has('canyon-race'), dares.has(null)]).toEqual([true, false, false]);
    const l = dares.link(id)!;
    expect(l.url).toMatch(/^https:\/\/ride\.example\/game\/#beat=/);
    expect(l.text).toBe('Beat my 5,000 on Skylight!');
    // The same from another start (read from the storage), and never one from before the track changed.
    runs.begin('elsewhere');
    expect(heard(dares.link(id)!.url.slice(l.url.indexOf('#'))).value).toBe(5000);
    const changed = new Dares(campaign, runs, { ...ground, over: (t, s, x) => ground.over(t, s, x) + 1 }, () => 'Alba');
    expect(changed.has(id)).toBe(false);
    expect(decode(store.get(`sbx.best.v3.${trackKey(id)}`))[0]!.ground).toBe(dares.print(id));
  });

  it('opens the track with the rival waiting, and names who is ahead, who won, and what to send back', () => {
    const t = trackNo(RACE)!, cards: Card[] = [], said: string[] = [];
    const room = { state: 'off', name: 'Bo', friends: [], count: 0, host: false, onChange: null, broadcast: () => undefined } as unknown as Room;
    const hooks: CampaignHooks = { say: (a) => said.push(a), lift: () => undefined, restart: () => undefined, ride: () => undefined, result: (c) => { if (c) cards.push(c); }, friendAt: () => 0, place: () => null, flying: () => false };
    const c = new Campaign(room, new LocalBook(memory()), hooks), dares = new Dares(c, new BestRun(memory()), ground, () => 'Bo');
    dares.open(link(RACE, ridden(RACE, 1e6 - 80000).run));
    expect([c.current, c.dared?.name]).toEqual(['canyon-race', 'Alba']);
    expect(dares.notice).toEqual({ title: 'Beat Alba', text: '1:20.00 on Canyon Race. The ghost of that run rides with you.' });
    const ride = (seconds: number): void => {
      c.begin();
      const long = t.finish - t.start + 1;
      for (let i = 0; i <= 200; i++) {
        c.step(seconds / 200, { s: t.start + (long * i) / 200, l: c.run!.middle(t.start + (long * i) / 200), holding: false, grounded: true, onRail: false, crashed: false, score: 0 });
        if (i === 100) { c.frame(0.1, ''); expect(c.bestText).toMatch(seconds > 80 ? /^\d+\.\d s behind Alba$/ : /^\d+\.\d s ahead of Alba$/); }
      }
    };
    ride(95);
    expect([said.at(-1), cards.at(-1)!.back]).toEqual(['Alba stays ahead', '']);
    expect(cards.at(-1)!.stats).toContain('Alba: 1:20.00');
    ride(60);
    expect([said.at(-1), cards.at(-1)!.back]).toEqual(['You beat Alba!', 'Alba']);
    c.pick(null);
    expect(c.dared).toBeNull();
  });

  it('opens the track without a ghost when the link no longer fits, and nothing at all for half a link', () => {
    const opened: string[] = [], campaign = { rival: null as Dare | null, open: (id: string | null) => void opened.push(String(id)) }, hash = link(POINTS, ridden(POINTS, 900).run);
    const changed = new Dares(campaign, new BestRun(memory()), { ...ground, over: (t, s, l) => ground.over(t, s, l) + 1 }, () => '');
    changed.open(hash);
    expect([opened, campaign.rival, changed.notice?.title]).toEqual([['skylight'], null, 'Old link']);
    const half = new Dares(campaign, new BestRun(memory()), ground, () => '');
    half.open(hash.slice(0, 300));
    expect([opened.length, half.notice?.title]).toEqual([1, 'Half a link']);
    const plain = new Dares(campaign, new BestRun(memory()), ground, () => '');
    plain.open('#something');
    expect(plain.notice).toBeNull();
  });
});

describe('the rival on the mountain', () => {
  it('rides its own time, neither waiting for the rider nor hurrying after them', () => {
    const d = heard(link(RACE, ridden(RACE, 1e6 - 70000).run)), t = trackNo(RACE)!;
    const g = new GhostRiders(spline, { sample: (_x, _z, out) => { out.height = -1e4; return out; } });
    for (const speed of [4, 40]) {
      g.show([], t.start, t.centre, [{ run: d.run, name: 'Alba', strict: true }]);
      const o = new THREE.Vector3();
      for (let i = 1; i <= 60 * 30; i++) g.update(1 / 60, 1 / 60, t.start + (speed * i) / 60, o, true, true);
      let s = t.start; while (timeAt(d.run, s) < 30) s += 1;
      expect(Math.abs(g.at(0) - s)).toBeLessThan(4);
      expect(g.at(1)).toBeNaN();
    }
  });
});
