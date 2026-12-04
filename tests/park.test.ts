import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, type Feature } from '../src/terrain/FeaturePlacer';
import { PARK_HALF, PARK_START_K } from '../src/terrain/ParkDesigner';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

const world = (seed: number) => {
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate, surfaceAt: (s, l) => fp.surfaceAt(s, l) });
  terrain.getChunk(0);
  return { spline, fp, terrain };
};
const sets = (fp: FeaturePlacer, k: number, b = 0): Feature[] => fp.section(k, b).filter((f) => f.set);

describe('terrain park: a lane of themed zones beside every piste', () => {
  const { fp, terrain } = world(9);

  it('the park lane is groomed, clear of trees and rocks, and never under the lift', () => {
    for (const b of [-1, 0, 1, 4]) {
      const P = fp.parkLateral(b);
      expect(Math.abs(P - fp.liftLateral(b))).toBeGreaterThan(100);
      for (let s = PARK_START_K * 260 + 10; s < 6000; s += 41) expect(fp.surfaceAt(s, P)).toBe('groomer');
      for (let k = PARK_START_K; k < 16; k++) for (const t of fp.trees(k, b)) expect(Math.abs(t.l - P)).toBeGreaterThan(PARK_HALF);
    }
    for (let c = 30; c < 60; c++) for (const r of fp.rocks(c, 0)) expect(Math.abs(r.l - fp.parkLateral(0))).toBeGreaterThan(PARK_HALF);
    expect(fp.zone(1)).toBeNull(); // the summit face stays clean
  });

  it('opens with a boardercross, then cycles jump line, jib line, banked slalom, halfpipe and flow', () => {
    expect([3, 4, 5, 6, 8, 9].map((k) => fp.zone(k))).toEqual(['bx', 'jumps', 'jib', 'slalom', 'pipe', 'flow']);
    const zones = new Set<string>();
    for (let k = 3; k < 30; k++) zones.add(fp.zone(k, 1)!);
    expect(zones.size).toBe(6);
  });

  it('boardercross: start gate, rollers, alternating banked turns and a step-up', () => {
    const fs = sets(fp, 3);
    const berms = fs.filter((f) => f.kind === 'berm');
    expect(berms.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < berms.length; i++) expect(berms[i]!.side).toBe(-berms[i - 1]!.side);
    expect(fs.filter((f) => f.kind === 'roller' && f.lateral === fp.parkLateral(0)).length).toBeGreaterThanOrEqual(4);
    expect(fs.some((f) => f.kind === 'stepUp')).toBe(true);
    expect(fp.resort(3).some((p) => p.kind === 'freerideGate' && p.l === fp.parkLateral(0))).toBe(true);
    // A berm banks the outside of the turn: higher outside the riding line than on it.
    const bm = berms[0]!, mid = bm.length / 2;
    expect(fp.heightAt(bm, mid, bm.lateral + bm.side * (bm.inRun + 5))).toBeGreaterThan(1.2);
    expect(fp.heightAt(bm, mid, bm.lateral + bm.side * (bm.inRun - 1))).toBe(0);
    // A step-up lands on a deck higher than its lip.
    const su = fs.find((f) => f.kind === 'stepUp')!;
    expect(fp.stepUpProfile(su, su.inRun + 4 + 1)).toBeGreaterThan(fp.stepUpProfile(su, su.inRun - 0.01) * 1.5);
    expect(fp.landingZone(su, su.s + su.inRun + 6)).toBe('sweet');
  });

  it('jump lines come in two sizes side by side, bigger on harder pistes, in sequences that never overlap', () => {
    const line = (b: number, k: number) => {
      const fs = sets(fp, k, b).filter((f) => ['tabletop', 'stepUp', 'hip'].includes(f.kind) && Math.abs(f.lateral - fp.parkLateral(b)) === 7);
      const lats = [...new Set(fs.map((f) => f.lateral))];
      expect(lats.length).toBe(2);
      for (const lat of lats) {
        const row = fs.filter((f) => f.lateral === lat).sort((a, c) => a.s - c.s);
        expect(row.length).toBeGreaterThanOrEqual(2);
        for (let i = 1; i < row.length; i++) expect(row[i]!.s).toBeGreaterThan(row[i - 1]!.s + row[i - 1]!.length + 10);
      }
      return Math.max(...fs.map((f) => f.height));
    };
    const kOf = (b: number) => { for (let k = 3; ; k++) if (fp.zone(k, b) === 'jumps') return k; };
    const blue = line(0, kOf(0)), red = line(1, kOf(1)), black = line(-1, kOf(-1));
    expect(red).toBeGreaterThan(blue * 1.2);
    expect(black).toBeGreaterThan(red * 1.2);
    expect(fp.resort(4).filter((p) => p.kind === 'routeSign' && p.seq === 1).length).toBeGreaterThanOrEqual(3);
  });

  it('jib line has boxes and rails; the banked slalom is gated; the halfpipe has two walls and a flat bottom', () => {
    const jib = sets(fp, 5);
    expect(jib.filter((f) => f.kind === 'box').length).toBeGreaterThanOrEqual(4);
    expect(jib.filter((f) => f.kind === 'rail').length).toBeGreaterThanOrEqual(2);
    const sl = sets(fp, 6).filter((f) => f.kind === 'berm');
    expect(sl.length).toBeGreaterThanOrEqual(6);
    expect(fp.resort(6).filter((p) => p.kind === 'pisteMarker' && Math.abs(p.l - fp.parkLateral(0)) < PARK_HALF).length).toBe(sl.length);
    const pipe = sets(fp, 8).find((f) => f.kind === 'halfpipe')!;
    expect(pipe.length).toBeGreaterThan(100);
    const mid = pipe.length / 2;
    expect(fp.heightAt(pipe, mid, pipe.lateral)).toBe(0);
    expect(fp.heightAt(pipe, mid, pipe.lateral + 8.5)).toBeCloseTo(pipe.height, 5);
    expect(fp.heightAt(pipe, mid, pipe.lateral - 8.5)).toBeCloseTo(pipe.height, 5);
    const flow = sets(fp, 9).map((f) => f.kind);
    for (const kind of ['quarter', 'hip', 'spine']) expect(flow).toContain(kind);
  });

  it('side hits line the piste edges, and cat tracks cross the band with a gap jump over them', () => {
    let hits = 0, cats = 0;
    for (let k = 2; k < 30; k++) {
      const fs = fp.section(k);
      for (const f of fs.filter((x) => x.kind === 'sideHit' && x.set)) {
        hits++;
        const edge = fp.corridorCenter(f.s + 8) + f.side * (fp.corridorHalf(f.s + 8) + 3);
        expect(f.lateral).toBeCloseTo(edge, 6);
      }
      const cat = fs.find((f) => f.kind === 'catTrack');
      if (!cat) continue;
      cats++;
      // The road is level: height drops by nothing across its 7 m shelf.
      const P = fp.parkLateral(0) + 8;
      expect(Math.abs(terrain.heightLocal(cat.s + 6, P) - terrain.heightLocal(cat.s + 11, P))).toBeLessThan(1.0);
      const gap = fs.find((f) => f.kind === 'stepDown' && f.set)!;
      expect(gap.s + gap.inRun).toBeLessThan(cat.s + 5); // lip before the road
      expect(gap.s + gap.inRun + gap.deck).toBeGreaterThan(cat.s + 12); // landing past it
      expect(Math.abs(gap.lateral - fp.parkLateral(0))).toBeGreaterThan(4); // half the lane rides around
    }
    expect(hits).toBeGreaterThan(60);
    expect(cats).toBeGreaterThan(5);
  });

  it('deep winter: most of the off-piste is powder, and it is deep', () => {
    let pow = 0, n = 0, depth = 0;
    for (let s = 800; s < 8000; s += 53) for (let l = -95; l <= 95; l += 7) {
      if (fp.groomed(s, l) > 0) continue;
      n++;
      depth += fp.snowDepth(s, l);
      if (fp.surfaceAt(s, l) === 'powder') pow++;
    }
    expect(pow / n).toBeGreaterThan(0.6);
    expect(depth / n).toBeGreaterThan(1.2);
  });
});
