import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { GuardRails } from '../src/progress/GuardRails';
import { GAP_EASE, GAP_HALF } from '../src/progress/RoadGaps';
import { makeRoads } from '../src/progress/RoadWorld';
import { LOT_SPACING } from '../src/progress/Roads';
import { type Feature, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { hitsIn, makeGround, ride } from '../tools/proof/headless/ride';

/** Kickers and natural drops above a mountain road: it leaves their landing open, and stays everything else it was. */
const LIMITS = { stopFrom: 7, stopShare: 0.5, stopTime: 0.1, jump: 0.5, lift: 0.3, under: 1.5, stuckRound: 8, stuckFor: 12, heldFor: 40, againRound: 45, againFalls: 4, railStill: 3, relock: 4, fling: 12 };
const FACES = [-200, 39800, 79800, 119800];

describe('a road in the landing of a kicker', () => {
  const g = makeGround({});
  // (lip s / l; every one threw its riders onto the level road at 20 to 27 m/s into the snow, the first two all of them, 2026-12-28)
  it.each([[7149, -555], [7154, 189], [8143, 120470], [6146, -550], [3148, -329], [8190, 119924], [4144, -550], [20156, 142]])('%i / %i: rolled in slowly or fast, nobody comes down too hard', (lip, l) => {
    const f = hitsIn(g, lip - 60, lip + 3, l, 5).find((x: Feature) => x.runIn !== undefined && Math.abs(x.s + x.inRun - lip) < 1.5 && Math.abs(x.lateral - l) < 1.5)!;
    expect(f, 'the kicker stands where it always stood').toBeDefined();
    for (const v of [10, 16, 22]) {
      const run = ride(g, { limits: LIMITS, who: 'straight', seed: 3, line: f.lateral, from: { s: f.s - 25, l: f.lateral, v, yaw: 0 }, to: f.s + f.inRun + 170, seconds: 20, once: true });
      expect(run.falls.filter((x) => x.why === 'impact'), `in at ${v} m/s`).toEqual([]);
    }
  }, 60_000);

  // (the same below lips the wind and the mountain made: 20 to 26 m/s into the road, 2026-12-28)
  it.each([[7160, -30], [7160, 170], [8096, -22], [8108, 40560], [8111, 80008], [4132, 120550]])('nor off the natural lip at %i / %i', (lip, l) => {
    const f = [-1, 0, 1].flatMap((d) => [...g.features.section(Math.floor(lip / g.features.sectionLength) + d, g.features.bandOf(l))]).find((x: Feature) => Math.abs(x.s + x.inRun - lip) < 1.5 && Math.abs(x.lateral - l) < 1.5)!;
    expect(f, 'the lip is where it always was').toBeDefined();
    for (const v of [14, 20, 26]) {
      const run = ride(g, { limits: LIMITS, who: 'straight', seed: 3, line: f.lateral, from: { s: f.s + f.inRun - 12, l: f.lateral, v, yaw: 0 }, to: f.s + f.inRun + 130, seconds: 12, once: true });
      expect(run.falls.filter((x) => x.why === 'impact'), `in at ${v} m/s`).toEqual([]);
    }
  }, 60_000);
});

describe('the roads themselves', () => {
  const { spline, features } = campaignWorld(1337, true), { roads, reference } = makeRoads(1337, spline, features, features.peaks, SPAWN_S);
  reference.heightLocal(700, 0);

  it('keep their pull-outs whole, and most of their length', () => {
    let open = 0, all = 0;
    for (const c of FACES) for (let n = 1; n <= 8; n++) for (let l = c - 600; l <= c + 600; l += 3) {
      const gap = roads.gap!(n, l);
      all++;
      if (gap > 0) open++;
      if (roads.lotWidth(n, l) >= 1) expect(gap, `road ${n} at ${l}, ${LOT_SPACING} m from pull-out to pull-out`).toBe(0);
    }
    expect(open).toBeGreaterThan(0);
    expect(open / all).toBeLessThan(0.08);
  });

  it('come back beside a gap to exactly what they were', () => {
    const gap = roads.gap!, l = -555, n = 7, s = roads.roadS(n, l), at = (x: number): number => roads.shape(s, l + x, reference.heightLocal(s, l + x) - spline.y(s));
    expect(gap(n, l)).toBe(1);
    const open = [0, GAP_HALF + GAP_EASE + 1, -GAP_HALF - GAP_EASE - 1].map(at);
    roads.gap = null;
    const whole = [0, GAP_HALF + GAP_EASE + 1, -GAP_HALF - GAP_EASE - 1].map(at);
    roads.gap = gap;
    expect(whole[0]! - open[0]!).toBeGreaterThan(2);
    expect(open.slice(1)).toEqual(whole.slice(1));
  });

  it('know where their snow is another than it was: there a run kept before rides on the snow that is there', () => {
    const gap = roads.gap!, at: [number, number][] = [];
    for (const c of FACES) for (let n = 1; n <= 4; n++) for (let l = c - 600; l <= c + 600; l += 6) for (let u = -30; u <= 40; u += 5) at.push([roads.roadS(n, l) + u, l]);
    const snow = (): number[] => at.map(([s, l]) => roads.shape(s, l, reference.heightLocal(s, l) - spline.y(s)));
    const now = snow(), told = at.map(([s, l]) => roads.changed(s, l));
    roads.gap = null;
    const before = snow();
    roads.gap = gap;
    const other = at.filter((_, i) => Math.abs(now[i]! - before[i]!) > 0.05), missed = at.filter((_, i) => Math.abs(now[i]! - before[i]!) > 0.05 && !told[i]);
    expect(other.length).toBeGreaterThan(100);
    expect(missed).toEqual([]);
  });

  it('keep every small jump on their edge, each on whole road', () => {
    for (const c of FACES) for (let n = 1; n <= 8; n++) for (let i = Math.floor((c - 600) / 80); i <= (c + 600) / 80; i++) {
      const at = roads.rampL(n, i);
      expect(at === null, `road ${n}, jump ${i}`).toBe(roads.kickerL(n, i) === null);
      if (at !== null) expect(roads.gap!(n, at), `road ${n}, jump ${i}`).toBe(0);
    }
  });

  it('keep every guard rail: one in a landing moves along the road, and none onto another', () => {
    const laid = (): Map<string, { l0: number; l1: number }> => {
      const rails = new GuardRails(1337, roads, spline), out = new Map<string, { l0: number; l1: number }>();
      for (const c of FACES) for (let n = 1; n <= 8; n++) for (let i = Math.floor((c - 600) / 130); i <= (c + 600) / 130; i++) { const g = rails.stretch(n, i); if (g) out.set(`${n}/${i}`, g); }
      return out;
    };
    const now = laid(), gap = roads.gap;
    roads.gap = null;
    const before = laid();
    roads.gap = gap;
    expect([...now.keys()]).toEqual([...before.keys()]);
    for (const [key, a] of now) {
      const [n, i] = key.split('/').map(Number) as [number, number], next = now.get(`${n}/${i + 1}`);
      if (next) expect(next.l0, key).toBeGreaterThan(a.l1);
      for (let l = a.l0; l <= a.l1; l++) expect(gap!(n, l), `${key} at ${l.toFixed(0)}`).toBe(0);
    }
  });
});
