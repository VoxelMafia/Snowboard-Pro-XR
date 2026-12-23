import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, type Feature } from '../src/terrain/FeaturePlacer';
import { PARK_HALF, PARK_START_K } from '../src/terrain/ParkDesigner';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

const world = (seed: number) => {
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed, 260, 90, true);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate, surfaceAt: (s, l) => fp.surfaceAt(s, l) });
  terrain.getChunk(0);
  return { spline, fp, terrain };
};
const sets = (fp: FeaturePlacer, k: number, b = 0): Feature[] => fp.section(k, b).filter((f) => f.set);

describe('terrain park: a lane of themed zones beside every piste', () => {
  const { fp, terrain } = world(9);

  it('the park lane is groomed, clear of trees and rocks, and never under the lift', () => {
    for (const b of [-2, 0, 1, 4]) {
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
    const blue = line(0, kOf(0)), red = line(1, kOf(1)), black = line(-2, kOf(-2));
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

  it('deep winter: most of the off-piste is knee-deep powder', () => {
    let pow = 0, n = 0, depth = 0;
    for (let s = 800; s < 8000; s += 53) for (let l = -95; l <= 95; l += 7) {
      if (fp.groomed(s, l) > 0) continue;
      n++;
      depth += fp.snowDepth(s, l);
      if (fp.surfaceAt(s, l) === 'powder') pow++;
    }
    expect(pow / n).toBeGreaterThan(0.6);
    expect(depth / n).toBeGreaterThan(0.63);
    expect(depth / n).toBeLessThan(0.67);
  });
});

describe("if you can't see it, you can't hit it", () => {
  const { fp, spline, terrain } = world(11);
  const w = new Float64Array(2);

  it('no terrain row holds more boulders than a renderer tile can draw', async () => {
    const { ROCKS_PER_ROW } = await import('../src/terrain/FeaturePlacer');
    for (let c = 20; c < 80; c++) expect(fp.rocks(c, 0).length).toBeLessThanOrEqual(ROCKS_PER_ROW);
  });

  it('a boulder is a rock (not a tree) and only collides up to its visible top', () => {
    // (the open slopes have no loose boulders any more: a glacier's ice block is what lies about)
    const seed = 1337, sp = new SlopeSpline({ seed }), ice = new FeaturePlacer(seed);
    const ground = new ChunkGenerator(sp, { seed, decorate: ice.decorate });
    ground.getChunk(0);
    let rock = null as ReturnType<typeof fp.rocks>[number] | null;
    // (one standing on its own, so flying over it clears no taller neighbour)
    for (let c = 20; c < 400 && !rock; c++) for (let b = -3; b <= 3 && !rock; b++) {
      const row = ice.rocks(c, b);
      rock = row.find((r) => !r.stump && row.every((o) => o === r || Math.hypot(o.s - r.s, o.l - r.l) > o.r + r.r + 3)) ?? null;
    }
    expect(rock).not.toBeNull();
    sp.toWorldXZ(rock!.s, rock!.l, w);
    const base = ground.heightLocal(rock!.s, rock!.l);
    expect(ice.obstacleAt(w[0]!, w[1]!, 0.3, base + 0.1)).toBe('rock');
    expect(ice.obstacleAt(w[0]!, w[1]!, 0.3)).toBe('rock');
    expect(ice.touchedRock.ice).toBe(true); // (so a crash into it says ice, and granite says rock)
    expect(ice.obstacleAt(w[0]!, w[1]!, 0.3, base + rock!.sy + 1)).toBeNull(); // flying over it
  });

  it('a tree collides up to its crown and is cleared above it; towers and huts are obstacles', () => {
    const tree = fp.trees(6)[0]!;
    spline.toWorldXZ(tree.s, tree.l, w);
    const base = terrain.heightLocal(tree.s, tree.l);
    expect(fp.obstacleAt(w[0]!, w[1]!, 0.3, base + 2)).toBe('tree');
    expect(fp.obstacleAt(w[0]!, w[1]!, 0.3, base + 8 * tree.scale)).toBeNull();
    const tower = [0, 1, 2, 3, 4, 5].flatMap((k) => [...fp.resort(k)]).find((p) => p.kind === 'liftTower')!;
    spline.toWorldXZ(tower.s, tower.l, w);
    expect(fp.obstacleAt(w[0]!, w[1]!, 0.3, terrain.heightLocal(tower.s, tower.l) + 1)).toBe('obstacle');
  });

  it('the renderer draws every tree and boulder the physics can hit around the rider', async () => {
    // Headless: the snow material paints a canvas texture, so hand it a canvas that swallows drawing.
    const ctx: unknown = new Proxy({}, { get: () => () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }), set: () => true });
    (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
    const { TerrainRenderer } = await import('../src/render/TerrainRenderer');
    for (const riderS of [900, 6000, 9500]) {
      const view = new TerrainRenderer(terrain, fp, { seed: 11, ahead: 6, behind: 1, visualWidth: 380, treesPerChunk: 130 });
      for (let i = 0; i < 40; i++) view.update(riderS, 0);
      const v = view as unknown as { trees: { count: number }; treesFar: { count: number }; birches: { count: number }; birchesFar: { count: number }; rocks: { count: number }; rocksFar: { count: number }; iceBlocks: { count: number }; iceBlocksFar: { count: number }; stumps: { count: number }; stumpsFar: { count: number }; tileWidth: number };
      const c0 = Math.floor(riderS / 32), s0 = (c0 - 1) * 32, s1 = (c0 + 7) * 32;
      const li0 = Math.floor(-190 / v.tileWidth), l0 = li0 * v.tileWidth, l1 = l0 + 3 * v.tileWidth;
      let trees = 0, rocks = 0;
      for (const b of [-2, -1, 0, 1, 2]) {
        for (let k = Math.floor(s0 / 260); k <= Math.floor(s1 / 260); k++) trees += fp.trees(k, b).filter((t) => t.s >= s0 && t.s < s1 && t.l >= l0 && t.l < l1).length;
        for (let c = c0 - 1; c < c0 + 7; c++) rocks += fp.rocks(c, b).filter((r) => r.l >= l0 && r.l < l1).length;
      }
      expect(v.trees.count + v.treesFar.count + v.birches.count + v.birchesFar.count).toBe(trees); // (spruce and birch)
      expect(v.rocks.count + v.rocksFar.count + v.iceBlocks.count + v.iceBlocksFar.count + v.stumps.count + v.stumpsFar.count).toBe(rocks); // (granite, glacier ice, stumps)
      expect(trees).toBeGreaterThan(0);
    }
  }, 30000); // (a ring of tiles is built: slow on a busy machine)
});

describe('second pass: jibs on the piste, natural kickers in the freeride', () => {
  const { fp } = world(9);
  it('boxes sit just inside the blue piste edge, rails on the red; kickers ride the freeride lines', () => {
    let boxes = 0, rails = 0, kickers = 0;
    for (let k = 3; k < 24; k++) {
      for (const f of fp.section(k, 0)) {
        if (!f.set) continue;
        const cc = fp.corridorCenter(f.s + f.length / 2, 0);
        if (f.kind === 'box' && Math.abs(f.lateral - cc) < fp.corridorHalf(f.s)) boxes++;
        if (f.kind === 'roller' && f.width === 6) {
          kickers++;
          expect(fp.groomed(f.s + 6, f.lateral)).toBeLessThan(0.5);
        }
      }
      for (const f of fp.section(k, 1)) if (f.set && f.kind === 'rail' && Math.abs(f.lateral - fp.corridorCenter(f.s + f.length / 2, 1)) < fp.corridorHalf(f.s)) rails++;
    }
    expect(boxes).toBeGreaterThan(15);
    expect(rails).toBeGreaterThan(8);
    expect(kickers).toBeGreaterThan(25);
  });
});

describe('freeride faces: open powder between the pistes', () => {
  const { fp, spline, terrain } = world(9);

  it('every third band is a freeride face, the first one right beside the summit piste', () => {
    expect([-4, -1, 2, 5].every((b) => fp.isFreeride(b))).toBe(true);
    expect([-2, 0, 1, 3].some((b) => fp.isFreeride(b))).toBe(false);
    // A marked gate on the blue piste's edge towards the face, within the first 100 m of the run.
    const gate = [...fp.resort(0), ...fp.resort(1)].find((p) => p.kind === 'freerideGate' && p.seq === 2)!;
    expect(gate.s).toBeLessThan(300);
    expect(gate.l).toBeLessThan(fp.corridorCenter(gate.s));
  });

  it('no piste, lift, park or shaped builds: untracked deep powder with only natural features', () => {
    for (const b of [-1, 2]) {
      let pow = 0, n = 0, depth = 0;
      for (let s = 400; s < 8000; s += 61) for (let l = b * 200 - 95; l <= b * 200 + 95; l += 10) {
        expect(fp.groomed(s, l)).toBe(0);
        n++;
        depth += fp.snowDepth(s, l);
        if (fp.surfaceAt(s, l) === 'powder') pow++;
      }
      expect(pow / n).toBeGreaterThan(0.9);
      expect(depth / n).toBeGreaterThan(0.63);
      expect(depth / n).toBeLessThan(0.67);
      const kinds = new Set<string>();
      for (let k = 1; k < 30; k++) {
        expect(fp.resort(k, b).length).toBe(0);
        for (const f of fp.section(k, b)) if (!(f.set && f.kind === 'roller') && !f.natural) kinds.add(f.kind); // natural kickers stay
        for (const f of fp.section(k, b)) if (f.natural) { if (f.kind !== 'quarter' && f.kind !== 'rail') kinds.add(f.kind); expect(fp.paintAt(f.s + f.inRun - 1, f.lateral)).toBe(0); } // (natural snow walls are wall rides, natural rails fallen trees)
      }
      for (const x of ['roller', 'whoops', 'bank', 'sideHit', 'box', 'rail', 'berm', 'stepUp', 'quarter', 'catTrack']) expect(kinds.has(x)).toBe(false);
      for (const x of ['pillows', 'windLip', 'spine', 'cliff', 'glade']) expect(kinds.has(x)).toBe(true);
    }
  });

  it('the central fall line stays open (no trees or rocks), and glades are spaced to flow through', () => {
    const b = -1;
    for (let k = 2; k < 20; k++) for (const t of fp.trees(k, b)) expect(Math.abs(t.l - fp.corridorCenter(t.s, b))).toBeGreaterThan(fp.corridorHalf(t.s) + 4);
    for (let c = 20; c < 60; c++) for (const r of fp.rocks(c, b)) expect(Math.abs(r.l - fp.corridorCenter(r.s, b))).toBeGreaterThan(fp.corridorHalf(r.s) + 5);
    // Glade spacing: mean gap to the nearest neighbour is wider than on a piste band.
    const gap = (bb: number) => {
      let sum = 0, n = 0;
      for (let k = 6; k < 16; k++) {
        const g = fp.section(k, bb).find((f) => f.kind === 'glade');
        if (!g) continue;
        const ts = fp.trees(k, bb).filter((t) => t.s > g.s && t.s < g.s + g.length && Math.abs(t.l - g.lateral) < g.width / 2);
        for (const a of ts) {
          let best = Infinity;
          for (const o of ts) if (o !== a) best = Math.min(best, Math.hypot(a.s - o.s, a.l - o.l));
          if (best < Infinity) { sum += best; n++; }
        }
      }
      return sum / n;
    };
    expect(gap(-1)).toBeGreaterThan(gap(0) * 1.15);
    void spline; void terrain;
  });
});

describe('freeride bowls and the dream-run start', () => {
  const { fp, spline, terrain } = world(9);
  it('the face is scooped into bowls: heart well below the rims, seamless at the band edges, never uphill', () => {
    const b = -1, bc = b * 200;
    let deep = 0;
    for (let s = 1500; s < 6000; s += 50) deep = Math.max(deep, (terrain.heightLocal(s, bc - 98) + terrain.heightLocal(s, bc + 98)) / 2 - terrain.heightLocal(s, bc));
    expect(deep).toBeGreaterThan(18);
    for (let s = 1000; s < 4000; s += 173) for (const e of [bc + 100, bc - 100, 100, 300]) expect(Math.abs(fp.mountainRelief(s, e - 0.01) - fp.mountainRelief(s, e + 0.01))).toBeLessThan(0.05);
    // Down the open fall line the ground keeps falling over any 60 m.
    for (let s = 900; s < 9000; s += 60) {
      expect(terrain.heightLocal(s + 60, fp.corridorCenter(s + 60, b))).toBeLessThan(terrain.heightLocal(s, fp.corridorCenter(s, b)));
    }
  }, 20_000); // (builds 9 km of mountain: 2.5 to 5 s on a busy PC)

  it('dreamStart is on the freeride face at full difficulty, on clear snow over a headwall', () => {
    const d = fp.dreamStart();
    expect(fp.isFreeride(d.band)).toBe(true);
    expect(fp.bandOf(d.l)).toBe(d.band);
    expect(fp.difficultyAt(d.s)).toBe(1);
    expect(d.heading).toBeCloseTo(spline.heading(d.s), 9);
    const w = new Float64Array(2);
    for (let u = 0; u < 60; u += 2) {
      spline.toWorldXZ(d.s + u, fp.corridorCenter(d.s + u, d.band), w);
      expect(fp.obstacleAt(w[0]!, w[1]!, 0.5)).toBeNull();
    }
    expect(fp.surfaceAt(d.s, d.l)).toBe('powder');
    // Steeper ahead than the run's own pitch: it is a headwall.
    const drop = terrain.heightLocal(d.s, d.l) - terrain.heightLocal(d.s + 150, fp.corridorCenter(d.s + 150, d.band));
    expect(drop / 150).toBeGreaterThan(Math.sin(spline.pitch(d.s + 75)));
  });
});

describe('freeride zones: the terrain the films are shot on', () => {
  const { fp, terrain, spline } = world(9);
  const b = -1;
  it('the first face runs spine wall, then a packed backcountry course, then a cliff band', () => {
    expect([1, 2, 3, 4, 5, 6].map((k) => fp.freeZone(k, b))).toEqual(['spines', 'course', 'cliffs', 'pillows', 'course', 'gully']);
    expect(fp.freeZone(2, 0)).toBeNull();
  });

  it('spine wall: knife ribs across the face, several metres from crest to trough', () => {
    const s = 390;
    let lo = Infinity, hi = -Infinity, flips = 0, prev = 0;
    for (let l = -260; l <= -140; l += 1) {
      const h = terrain.heightLocal(s, l) - terrain.heightLocal(s, l - 1);
      if (prev !== 0 && Math.sign(h) !== Math.sign(prev)) flips++;
      if (h !== 0) prev = h;
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    expect(flips).toBeGreaterThanOrEqual(8); // at least four ribs in 120 m
    expect(hi - lo).toBeGreaterThan(0.8);
  });

  it('course: four different lines side by side, each a chain of five or so linked hits', () => {
    const fs = fp.section(2, b).filter((f) => f.natural && f.kind !== 'glade' && !f.stump); // (stumps stand between the lines)
    expect(fs.length).toBeGreaterThanOrEqual(17);
    const lines = new Map<number, typeof fs>();
    for (const f of fs) lines.set(f.lateral, [...(lines.get(f.lateral) ?? []), f]);
    expect(lines.size).toBe(4);
    const recipes = new Set<string>();
    for (const row of lines.values()) {
      row.sort((a, c) => a.s - c.s);
      recipes.add(row.map((f) => f.kind).join('>'));
      // Linked, not stacked: each hit starts after the last one's landing ends.
      for (let i = 1; i < row.length; i++) expect(row[i]!.s).toBeGreaterThanOrEqual(row[i - 1]!.s + row[i - 1]!.length - 0.01);
    }
    expect(recipes.size).toBe(4);
    const kinds = new Set<string>(fs.map((f) => f.kind));
    for (const x of ['pillows', 'cliff', 'spine']) expect(kinds.has(x)).toBe(true);
    for (const x of ['tabletop', 'hip', 'stepDown']) expect(kinds.has(x)).toBe(false); // nothing shaped
  });

  it('every takeoff comes down into the knee-deep powder layer', () => {
    for (let k = 1; k < 16; k++) for (const f of fp.section(k, b)) {
      if (!f.natural || !(['cliff', 'tabletop', 'stepDown', 'hip', 'rockBand'] as string[]).includes(f.kind)) continue;
      const s = f.s + f.inRun + (f.kind === 'stepDown' ? f.deck + 4 : f.kind === 'tabletop' ? f.deck + f.landing * 0.4 : 4 + f.landing * 0.4);
      const l = f.kind === 'rockBand' ? f.lateral + 40 : f.lateral;
      expect(fp.surfaceAt(s, l)).not.toBe('ice');
      expect(fp.snowDepth(s, l)).toBeGreaterThan(0.5);
      expect(fp.snowDepth(s, l)).toBeLessThan(0.8);
    }
  });

  it('every takeoff has a landing that works: flown at 10, 15 and 20 m/s, none comes down harder than powder forgives', () => {
    const cases: string[] = [];
    for (let k = 1; k <= 9; k++) for (const f of fp.section(k, b)) {
      if (!f.natural || !(['cliff', 'tabletop', 'stepDown', 'hip'] as string[]).includes(f.kind)) continue;
      const l = f.lateral, lipS = f.s + f.inRun - 0.05, cp = Math.cos(spline.pitch(lipS));
      const h = (s: number) => terrain.heightLocal(s, l);
      const slope = (s: number) => (h(s + 0.5) - h(s - 0.5)) / cp;
      for (const v of [10, 15, 20]) {
        const a = Math.atan(slope(lipS - 0.5));
        let x = 0, y = h(lipS), s = lipS;
        const vx = v * Math.cos(a);
        let vy = v * Math.sin(a);
        for (let t = 0; t < 8; t += 0.005) { vy -= 9.81 * 0.005; x += vx * 0.005; y += vy * 0.005; s = lipS + x / cp; if (t > 0.1 && y <= h(s)) break; }
        const gs = slope(s), into = Math.abs((-gs * vx + vy) / Math.hypot(gs, 1));
        // Physics bails above 9 m/s into the surface, 13.5 in powder, up to 18.9 with knees bent
        // to absorb: a flat-out 20 m/s approach is allowed to need the knees.
        if (into > (v === 20 ? 18.9 : 13.5)) cases.push(`k${k} ${f.kind} h=${f.height.toFixed(1)} v=${v}: ${into.toFixed(1)} m/s`);
      }
    }
    expect(cases).toEqual([]);
  });

  it('gully zone: twin natural halfpipes, undyed; cliff zone: a band with a way through', () => {
    const g = fp.section(6, b).filter((f) => f.kind === 'halfpipe');
    expect(g.length).toBe(2);
    expect(fp.heightAt(g[0]!, 100, g[0]!.lateral)).toBe(0);
    expect(fp.heightAt(g[0]!, 100, g[0]!.lateral + 14)).toBeCloseTo(g[0]!.height, 5);
    expect(fp.paintAt(g[0]!.s + 100, g[0]!.lateral + 9)).toBe(0);
    const band = fp.section(3, b).find((f) => f.kind === 'rockBand' && f.natural)!;
    const face = band.inRun + 0.4;
    expect(fp.heightAt(band, face, band.gapA)).toBeLessThan(fp.heightAt(band, face, band.gapA + 30) * 0.2);
  });
});
