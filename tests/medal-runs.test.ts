import { describe, expect, it } from 'vitest';
import { readDare, writeDare } from '../src/campaign/Dare';
import { MedalGhosts } from '../src/campaign/MedalGhosts';
import { MEDAL_RUNS } from '../src/campaign/medalRuns';
import { timed } from '../src/campaign/ScoreBook';
import type { TrackDef } from '../src/campaign/TrackBuilder';
import { medalFor } from '../src/campaign/TrackRun';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { BEND, dice, MedalHill, type Manner, type MedalRide } from './medalRider';

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const NAMES = ['Bronze', 'Silver', 'Gold'];

/** From where to where each kind of rider goes, in every trait. */
type Kind = Record<Exclude<keyof Manner, 'seed' | 'bold' | 'bends'>, readonly [number, number]>;
const KINDS: readonly Kind[] = [
  // Late into the turns, wide carves, checks its speed, now and then a grab.
  { look: [4, 9], carve: [2.6, 4.6], wave: [52, 72], pace: [-21, -8], spin: [1, 2], spins: [0.05, 0.6], grabs: [0.1, 0.6], wall: [28, 38] },
  // Clean, lets it run, a grab on most jumps and a turn on some.
  { look: [10, 18], carve: [2, 3.6], wave: [46, 62], pace: [-24, 4], spin: [1, 3], spins: [0.2, 0.9], grabs: [0.4, 1], wall: [34, 46] },
  // Sees the whole turn, stays low, spins whatever is big enough.
  { look: [18, 30], carve: [1, 2.2], wave: [42, 58], pace: [0.3, 1], spin: [2, 6], spins: [0.65, 1.05], grabs: [0.85, 1.05], wall: [42, 54] },
];
/** The bold way on a track that has two. */
const BOLD: Record<string, Manner['bold']> = { 'canyon-race': { from: 745, to: 995, l: -20 } };

function manner(k: Kind, seed: number, near: Manner | null, id: string, m: number): Manner {
  const roll = dice(seed * 7 + 3), at = (key: keyof Kind): number => {
    const [a, b] = k[key], x = a + (b - a) * roll();
    return near ? Math.max(a, Math.min(b, near[key] + (x - (a + b) / 2) * 0.35)) : x;
  };
  const out: Manner = { seed, look: at('look'), carve: at('carve'), wave: at('wave'), pace: at('pace'), spin: Math.round(at('spin')), spins: at('spins'), grabs: at('grabs'), wall: at('wall') };
  // Against the clock nobody carves about for the fun of it, or spins.
  if (m === 1) out.pace = out.pace > -12 ? Math.max(0, Math.min(0.8, out.pace / 5)) : out.pace;
  if (timed(TRACKS.find((d) => d.id === id)!)) { out.carve *= [0.7, 0.45, 0.25][m]!; out.spin = 0; if (m === 0) out.pace -= 10; if (m === 1) out.pace = 0.9 * roll(); if (m === 2) out.look *= 1.3; }
  if (out.pace > -7 && out.pace < 0) out.pace = 0;
  if (m === 2 && BOLD[id] && seed % 2) out.bold = BOLD[id];
  return out;
}

/** How far a ride is from just earning medal m (0 bronze): 0 right on it, 1 or more not it at all. */
function off(d: TrackDef, r: MedalRide, m: number): number {
  if (r.falls > 0 || !(r.time > 0) || !r.run) return 9;
  const time = d.times && d.scoring !== 'points' ? r.time / d.times[m]! : null, points = timed(d) || !d.points ? null : r.points / d.points[m]!;
  // (a hand below the time, a little above the points; far better than its medal is wrong as well)
  const t = time === null ? 0 : time > 1 ? 1 + (time - 1) * 20 : Math.max(0, 0.985 - time) * 6;
  const p = points === null ? 0 : points < 1 ? 1 + (1 - points) * 2 : Math.max(0, points - 1.12) * 0.8;
  return (medalFor(d, r.time, r.points) === m + 1 ? 0 : 1) + t + p + (r.landed || m === 0 ? 0 : 0.3);
}

const ids = env['MEDALS']?.split(','), part = Number(env['PART'] ?? 0), of = Number(env['OF'] ?? 1), most = Number(env['TRIES'] ?? 60);
/** Not a check but the maker of the ghosts: node tools/campaign/medals.mjs starts it. */
it.skipIf(!ids)('rides for the medals', () => {
  (ids ?? []).filter((_, k) => k % of === part).forEach((id) => {
    const t = trackNo(TRACKS.findIndex((d) => d.id === id))!, hill = new MedalHill(t), links: string[] = [];
    for (let m = 0; m < 3; m++) {
      let best: MedalRide | null = null, how: Manner | null = null, miss = Infinity, tries = 0, fell = 0;
      while (tries < most && miss > (tries < 60 ? 0.06 : 0.4)) {
        const near = how && miss < (tries > 40 ? 4 : 1.5) && tries > 12 && tries % 3 ? how : null;
        const way = manner(KINDS[m]!, m * 1000 + ++tries, near, id, m), r = hill.ride(way), x = off(t.def, r, m);
        if (r.falls || !(r.time > 0)) fell++;
        if (x < miss) { miss = x; best = r; how = way; }
      }
      // Gold against the clock and not there yet: practice. The line is shifted a little here or there, and what was faster is kept.
      if (m === 2 && timed(t.def) && how && miss >= 1) {
        const roll = dice(4000), n = Math.ceil((t.finish - t.start) / BEND) + 1;
        let mine: Manner = { ...(how as Manner), pace: 1, carve: 0.3 };
        for (let k = 0, step = 3; k < 12 * most && miss > 0.4; k++, step = Math.max(1.2, step * 0.995)) {
          const bends = Array.from({ length: n }, (_, x) => mine.bends?.[x] ?? 0), at = Math.floor(roll() * n), by = (roll() - 0.5) * 2 * step;
          bends[at]! += by;
          if (roll() < 0.5 && at + 1 < n) bends[at + 1]! += by * roll();
          const way: Manner = { ...mine, look: mine.look + (roll() < 0.15 ? (roll() - 0.5) * 3 : 0), bends }, r = hill.ride(way), x = off(t.def, r, m);
          tries++;
          if (r.falls || !(r.time > 0)) fell++;
          if (x < miss) { miss = x; best = r; how = mine = way; }
        }
      }
      if (best?.run && miss < 1) {
        const run = { ...best.run, score: timed(t.def) ? 1e6 - Math.round(best.time * 1000) : best.points };
        links.push(writeDare(t, run, NAMES[m]!, hill.ground).slice(6));
        if (env['TRACES']) console.log(`~s-${id}-${NAMES[m]!.toLowerCase()} ${best.trace.map((x) => x.map((y) => y.toFixed(3)).join(' ')).join(';')}`);
      } else links.push('');
      console.log(`# ${id} ${NAMES[m]} ${miss < 1 ? 'found' : 'NOT FOUND'} after ${tries} (${fell} fell or left the way): ${best?.time.toFixed(2)} s, ${best?.points} points (highlight ${best?.landed}; asks ${t.def.times?.[m] ?? '-'} s, ${t.def.points?.[m] ?? '-'}), off ${miss.toFixed(2)}, ${JSON.stringify(how)} ${best?.tricks.join(', ')}`);
    }
    console.log(`=${id} ${JSON.stringify(links)}`);
  });
}, 1800000);

describe('a ghost for every medal', () => {
  const ground = env['MEDALS'] ? null : new MedalHill(trackNo(0)!).ground;
  it.skipIf(!ground).each(TRACKS.map((d) => d.id))('%s: three that fit the track as it is now and earn their medals (else: node tools/campaign/medals.mjs)', (id) => {
    const t = trackNo(TRACKS.findIndex((d) => d.id === id))!;
    for (const [m, link] of (MEDAL_RUNS[id] ?? ['', '', '']).entries()) {
      const heard = readDare(`#beat=${link}`, ground!);
      expect(heard.kind, NAMES[m]).toBe('dare');
      if (heard.kind !== 'dare') return;
      const { value, run, track } = heard.dare;
      expect([track.id, heard.dare.name]).toEqual([id, NAMES[m]]);
      expect(timed(t.def) ? t.def.times![m]! * 1000 - value : value - t.def.points![m]!, NAMES[m]).toBeGreaterThanOrEqual(0);
      expect(run.s0 + run.n * 2).toBeGreaterThan(t.finish);
    }
  });

  it('comes from its own file, and stays away where the track has changed', async () => {
    if (!ground) return;
    const id = TRACKS[0]!.id, fetched = async (): Promise<{ MEDAL_RUNS: typeof MEDAL_RUNS }> => ({ MEDAL_RUNS });
    const now = new MedalGhosts(ground, fetched), later = new MedalGhosts({ ...ground, over: (t, s, l) => ground.over(t, s, l) + 0.4 }, fetched), offline = new MedalGhosts(ground, () => Promise.reject(new Error('offline')));
    expect(now.of(id)).toEqual([]);
    for (const g of [now, later, offline]) await g.load();
    expect(now.of(id).map((g) => [g.name, g.metal, g.strict])).toEqual([['Bronze', 1, false], ['Silver', 2, false], ['Gold', 3, false]]);
    expect([later.of(id), offline.of(id), now.of('nowhere')]).toEqual([[], [], []]);
  });
});
