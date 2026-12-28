import { describe, expect, it } from 'vitest';
import { lineOf } from '../../src/dream/Lines';
import type { Feature, FeaturePlacer } from '../../src/terrain/FeaturePlacer';
import { adoptStart, packStart, unpackStart } from '../../src/terrain/StartSections';
import { startMountain } from '../../tools/loading/startMountain';
import { lineRules } from './lineRules';
import { type RideWorld, rideWorld } from './lineRider';

describe('the sunset line', () => lineRules(0));

/** The side everybody knows: the line may add to it and change nothing. */
describe('the sunset side under its line', () => {
  const plan = lineOf(0)!, now = rideWorld(), was = rideWorld({});
  /** The line's own hits in section (k, b). */
  const own = (fp: FeaturePlacer, k: number, b: number): Feature[] => fp.section(k, b).filter((f) => f.dream);
  const under = (s: number, l: number): boolean => {
    for (let k = Math.max(1, Math.floor(s / 260) - 1); k <= Math.floor(s / 260); k++) for (let b = -3; b <= 0; b++) for (const f of own(now.features, k, b)) {
      if (s > f.s - 6 && s < f.s + f.length + 6 && Math.abs(l - f.lateral) < f.width / 2 + 12) return true;
    }
    // (a road is open in the landing of its kickers too, and what stood on the road's edge there stands up to 50 m beside it: RoadGaps)
    const n = now.roads.nearestRoad(s);
    if (now.roads.built(n) && Math.abs(s - now.roads.roadS(n, l)) < 45) for (let x = l - 60; x <= l + 60; x += 3) if (now.roads.gap!(n, x) !== was.roads.gap!(n, x)) return true;
    return false;
  };
  const compare = (a: RideWorld | ReturnType<typeof startMountain>, b: RideWorld | ReturnType<typeof startMountain>, to: number, skip: (s: number, l: number) => boolean): void => {
    for (let s = 180; s < to; s += 7) for (let l = plan.centre - 320; l <= plan.centre + 220; l += 9) {
      if (skip(s, l)) continue;
      expect(a.ground.heightLocal(s, l), `height at ${s}, ${l - plan.centre}`).toBe(b.ground.heightLocal(s, l));
      expect(a.features.snowDepth(s, l), `powder at ${s}, ${l - plan.centre}`).toBe(b.features.snowDepth(s, l));
      expect(a.features.surfaceAt(s, l), `snow at ${s}, ${l - plan.centre}`).toBe(b.features.surfaceAt(s, l));
    }
  };

  it('moves no snow, cuts no tree and packs nothing: a line of hits and paths only', () => {
    for (const p of plan.def.parts) {
      expect(p.snow).toBeUndefined();
      for (const w of p.part === 'leg' ? [p.way] : p.ways) expect([w.ease, w.firm, w.cut]).toEqual([undefined, undefined, undefined]);
    }
  });

  it('parts the same way every time: wild to the left, the crest straight on, calm to the right, and none crosses another', () => {
    plan.def.parts.forEach((p, i) => {
      if (p.part !== 'split') return;
      const [wild, big, calm] = (['wild', 'big', 'calm'] as const).map((kind) => plan.ways.find((w) => w.part === i && w.def.kind === kind)!);
      for (let s = wild!.from + 20; s < wild!.from + 150; s += 5) {
        expect(big!.off(s) - wild!.off(s), `${p.name}, wild at ${s}`).toBeGreaterThan(0);
        expect(calm!.off(s) - big!.off(s), `${p.name}, calm at ${s}`).toBeGreaterThan(0);
      }
    });
  });

  it('puts nothing into a chute: they are narrow, and are ridden as they are', () => {
    for (let k = 1; k * 260 < plan.to; k++) for (let b = -3; b <= 0; b++) for (const f of own(now.features, k, b)) {
      for (let q = Math.max(1, k - 1); q <= k; q++) for (let c = b - 1; c <= b + 1; c++) for (const g of was.features.section(q, c)) {
        if (g.kind !== 'couloir' && g.kind !== 'halfpipe') continue;
        const clear = f.s > g.s + g.length || f.s + f.length < g.s || Math.abs(f.lateral - g.lateral) > (f.width + g.width) / 2;
        expect(clear, `${f.kind} at ${f.s.toFixed(0)}, ${(f.lateral - plan.centre).toFixed(0)} in a ${g.kind} at ${g.s.toFixed(0)}`).toBe(true);
      }
    }
  });

  it('has the same snow to the last digit wherever no new hit stands', () => compare(now, was, plan.to + 60, under), 120000);

  it('is the same with the start the build laid out, which knows no line', () => {
    const packed = packStart(startMountain().features), given = rideWorld();
    adoptStart(given.features, packed);
    let hits = 0;
    for (const m of unpackStart(packed)) {
      expect(given.features.section(m.k, m.b), `section ${m.k}, band ${m.b}`).toEqual(now.features.section(m.k, m.b));
      expect(given.features.kickers(m.k, m.b), `kickers ${m.k}, band ${m.b}`).toEqual(now.features.kickers(m.k, m.b));
      hits += own(given.features, m.k, m.b).length;
    }
    expect(hits).toBeGreaterThan(5);
    compare(given, now, 1700, () => false);
  }, 120000);
});
