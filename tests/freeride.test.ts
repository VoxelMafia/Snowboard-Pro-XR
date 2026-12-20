import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SUMMIT_S, type Feature } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { ProfileGround, run } from './helpers';

const world = (seed: number) => {
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed, 260, 90, true);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate, surfaceAt: (s, l) => fp.surfaceAt(s, l) });
  terrain.getChunk(0); // attaches the spline/terrain to the placer
  return { spline, fp, terrain };
};

const allFeatures = (fp: FeaturePlacer, k0: number, k1: number): Feature[] => {
  const out: Feature[] = [];
  for (let k = k0; k <= k1; k++) out.push(...fp.section(k));
  return out;
};

describe('open-world mix: groomer corridor + freeride side by side', () => {
  it('the corridor is groomed; freeride around it mixes powder, crud, wind crust and ice', () => {
    const { fp } = world(3);
    const seen = new Set<string>();
    for (let s = 200; s < 8000; s += 37) {
      expect(fp.surfaceAt(s, fp.corridorCenter(s))).toBe('groomer');
      for (let l = -85; l <= 85; l += 9) if (fp.groomed(s, l) < 0.01) seen.add(fp.surfaceAt(s, l));
    }
    expect([...seen].sort()).toEqual(['crud', 'ice', 'powder', 'windcrust']);
  });

  it('park and freeride features share every stretch of the run (not separate zones)', () => {
    const { fp } = world(4);
    const PARK = ['roller', 'whoops', 'bank', 'sideHit', 'tabletop', 'stepDown', 'box', 'rail'];
    for (let k = 6; k <= 40; k += 4) {
      const kinds = allFeatures(fp, k, k + 3).map((f) => f.kind);
      expect(kinds.some((x) => PARK.includes(x))).toBe(true);
      expect(kinds.some((x) => !PARK.includes(x))).toBe(true);
    }
  });

  it('escalates: narrower groomer, more trees, bigger drops, huge park builds in the end zone', () => {
    const { fp } = world(5);
    expect(fp.corridorHalf(100)).toBeGreaterThan(fp.corridorHalf(9000) + 4);
    const trees = (k0: number) => [0, 1, 2, 3].reduce((n, i) => n + fp.trees(k0 + i).length, 0);
    expect(trees(36)).toBeGreaterThan(trees(2) * 1.5);
    const cliffs = (a: number, b: number) => allFeatures(fp, a, b).filter((f) => f.kind === 'cliff').map((f) => f.height);
    const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(avg(cliffs(30, 60))).toBeGreaterThan(avg(cliffs(2, 16)) * 1.4);
    const endZone = allFeatures(fp, 24, 60).filter((f) => f.huge);
    expect(endZone.length).toBeGreaterThan(10);
    const booters = endZone.filter((f) => f.kind === 'tabletop' || f.kind === 'stepDown');
    expect(Math.max(...booters.map((f) => f.height))).toBeGreaterThan(7);
    expect(allFeatures(fp, 1, 20).some((f) => f.huge)).toBe(false);
  });
});

describe('freeride features', () => {
  const fp = new FeaturePlacer(1, 260, 90, true);
  const cliff = (D: number): Feature => {
    const f = allFeatures(fp, 10, 40).find((g) => g.kind === 'cliff')!;
    const c = { ...f, height: D, inRun: 10 + D * 3, landing: 10 + D * 4, deck: 10 + D * 3 };
    c.length = c.inRun + 0.8 + c.landing + c.deck;
    return c;
  };

  it('a cliff is a near-vertical face onto a landing steeper than the slope', () => {
    const c = cliff(5);
    const face = (fp.dropProfile(c, c.inRun) - fp.dropProfile(c, c.inRun + 0.8)) / 0.8;
    expect(face).toBeGreaterThan(5); // ~80 degrees
    const mid = c.inRun + 0.8 + c.landing / 2;
    const landingSlope = (fp.dropProfile(c, mid - 0.5) - fp.dropProfile(c, mid + 0.5)) / 1;
    expect(landingSlope).toBeGreaterThan(0.2); // extra fall on top of the base slope
    expect(fp.landingZone(c, c.s + c.inRun + 0.8 + 2)).toBe('sweet');
  });

  it('dropping a cliff onto its steep landing rides away; the same drop to the flat bails', () => {
    const c = cliff(5);
    const go = (pitch: number, profile: (d: number) => number) => {
      const bus = new EventBus();
      const grades: string[] = [];
      bus.on('land', (e) => grades.push(e.grade));
      const p = new SnowboardPhysics(new ProfileGround(pitch, profile), undefined, bus);
      p.reset(0, 0, 0, -1, 9);
      run(p, createInput(), 120 * 5, undefined, () => grades.length > 0);
      return { grades, crashed: p.state.crashed, reason: p.state.crashReason };
    };
    const at = 5;
    const good = go(24, (d) => (d > at && d < at + c.length ? fp.dropProfile(c, d - at) : 0));
    expect(good.reason).toBe(null);
    expect(good.grades[0]).not.toBe('bail');
    const flat = go(0, (d) => (d < at + c.inRun ? 5 : 0)); // 5 m ledge onto flat ground
    expect(flat.reason).toBe('impact');
  });

  it('rock bands leave a walk-around gap on the groomer; couloirs are a channel between walls', () => {
    const band = allFeatures(fp, 5, 60).find((f) => f.kind === 'rockBand')!;
    const faceDrop = (l: number) => fp.heightAt(band, band.inRun - 0.01, l) - fp.heightAt(band, band.inRun + 0.8, l);
    expect(Math.abs(faceDrop(band.gapB))).toBeLessThan(0.05); // the groomer gets a way down
    const away = band.lateral + (band.gapB > band.lateral ? -1 : 1) * band.width * 0.3;
    if (Math.abs(away - band.gapA) > 12) expect(faceDrop(away)).toBeGreaterThan(band.height * 0.7);
    const c = allFeatures(fp, 6, 60).find((f) => f.kind === 'couloir')!;
    const mid = c.length / 2;
    expect(fp.heightAt(c, mid, c.lateral)).toBe(0);
    expect(fp.heightAt(c, mid, c.lateral + c.width / 2 + 8)).toBeGreaterThan(c.height * 0.8);
  });
});

describe('trees as obstacles', () => {
  it('hitting a trunk bails; the groomed corridor is kept clear', () => {
    const { fp, spline } = world(6);
    let found = 0;
    for (let k = 3; k < 40; k++) {
      for (const t of fp.trees(k)) {
        expect(Math.abs(t.l - fp.corridorCenter(t.s))).toBeGreaterThan(fp.corridorHalf(t.s) + 4);
        found++;
      }
    }
    expect(found).toBeGreaterThan(500);
    const t = fp.trees(10)[0]!;
    const w = new Float64Array(2);
    spline.toWorldXZ(t.s, t.l, w);
    expect(fp.hitObstacle(w[0]!, w[1]!, 0.3)).toBe(true);
    spline.toWorldXZ(t.s, fp.corridorCenter(t.s), w);
    expect(fp.hitObstacle(w[0]!, w[1]!, 0.3)).toBe(false);
  });

  it('physics bails with reason "tree" on contact', () => {
    const { fp, spline, terrain } = world(6);
    const t = fp.trees(10).find((x) => Math.abs(x.l) < 80)!;
    const bus = new EventBus();
    const bails: string[] = [];
    bus.on('bail', (e) => bails.push(e.reason));
    const p = new SnowboardPhysics(terrain, undefined, bus, fp, fp);
    const w = new Float64Array(2);
    spline.toWorldXZ(t.s - 3, t.l, w);
    const h = spline.heading(t.s);
    p.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), 8);
    run(p, createInput(), 120);
    expect(bails).toEqual(['tree']);
  });
});

describe('level design: lines, pacing, sightlines', () => {
  const { fp } = world(7);
  const BLIND = ['cliff', 'rockBand', 'stepDown', 'windLip'];

  it('freeride features are strung along two lines either side of the groomer', () => {
    const free = allFeatures(fp, 2, 60).filter((f) => ['cliff', 'pillows', 'couloir'] /* crest features step off the line onto the ridge beside it */.includes(f.kind));
    const onLine = free.filter((f) => Math.min(Math.abs(f.lateral - fp.laneCenter(f.s, -1)), Math.abs(f.lateral - fp.laneCenter(f.s, 1))) <= 34); // line jitter + snapping to its crest or gully
    expect(onLine.length / free.length).toBeGreaterThan(0.6);
    for (let s = 300; s < 15000; s += 97) {
      expect(fp.laneCenter(s, 1)).toBeGreaterThan(fp.corridorCenter(s) + fp.corridorHalf(s));
      expect(fp.laneCenter(s, -1)).toBeLessThan(fp.corridorCenter(s) - fp.corridorHalf(s));
    }
  });

  it('every wave ends in a breather section with no cliffs, bands, couloirs, step-downs or rails', () => {
    for (let k = 4; k < 60; k++) {
      if (!fp.isBreather(k)) continue;
      const kinds = fp.section(k).filter((f) => !f.stash).map((f) => f.kind);
      expect(fp.section(k).filter((f) => !f.stash && !f.set).length).toBeLessThanOrEqual(2);
      // The park's breather zone is flow only: rollers, lazy banks and side hits.
      for (const f of fp.section(k)) if (f.set) expect(['roller', 'berm', 'sideHit', 'box']).toContain(f.kind);
      for (const x of ['cliff', 'rockBand', 'couloir', 'stepDown', 'rail']) expect(kinds).not.toContain(x);
    }
  });

  it('blind drops keep a clear 30 m approach in their line', () => {
    for (let k = 1; k < 60; k++) {
      const list = fp.section(k);
      for (const d of list.filter((f) => BLIND.includes(f.kind))) {
        for (const u of list) {
          if (u === d || u.kind === 'glade' || u.s > d.s) continue;
          const sameLine = Math.abs(u.lateral - d.lateral) < (u.width + d.width) / 2 + 6;
          if (sameLine) expect(u.s + u.length + 30).toBeLessThanOrEqual(d.s + 1e-6);
        }
      }
    }
  });
});

describe('endless mountain: downhill and sideways', () => {
  const { fp, spline, terrain } = world(8);

  it('(s, lateral) stays a true grid kilometres off to the side', () => {
    const w = new Float64Array(2), loc = new Float64Array(2);
    for (const l of [-4000, -700, 0, 950, 6000]) {
      spline.toWorldXZ(1200, l, w);
      spline.project(w[0]!, w[1]!, 1190, loc);
      expect(loc[0]).toBeCloseTo(1200, 3);
      expect(loc[1]).toBeCloseTo(l, 3);
    }
  });

  it('height is continuous across lateral chunk columns, with no valley walls', () => {
    const edge = terrain.width / 2; // boundary between columns 0 and 1
    for (let s = 100; s < 2000; s += 113) {
      expect(Math.abs(terrain.heightLocal(s, edge - 0.01) - terrain.heightLocal(s, edge + 0.01))).toBeLessThan(0.05);
      // Far sideways the slope is still a slope, not a wall: within relief of the centreline.
      expect(Math.abs(terrain.offsetAt(s, 3000))).toBeLessThan(25);
    }
  });

  it('every band sideways has its own groomer, lines, features and trees', () => {
    for (const b of [-8, -2, 1, 4, 24]) {
      const feats: Feature[] = [];
      for (let k = 5; k < 25; k++) feats.push(...fp.section(k, b));
      expect(feats.length).toBeGreaterThan(30);
      for (const f of feats) expect(Math.abs(f.lateral - b * 200)).toBeLessThan(100);
      expect(fp.surfaceAt(3000, fp.corridorCenter(3000, b))).toBe('groomer');
      const trees = fp.trees(12, b);
      expect(trees.length).toBeGreaterThan(10);
      const t = trees[0]!;
      const w = new Float64Array(2);
      spline.toWorldXZ(t.s, t.l, w);
      expect(fp.hitObstacle(w[0]!, w[1]!, 0.3)).toBe(true);
    }
    // Bands differ from each other.
    expect(fp.section(10, 3).map((f) => f.kind)).not.toEqual(fp.section(10, 4).map((f) => f.kind));
  });
});

describe('real mountain: landforms and resort', () => {
  const { fp, spline } = world(9);

  it('drainage relief is big and grows down the mountain; pistes are smoothed into it', () => {
    const range = (s: number) => {
      let lo = Infinity, hi = -Infinity;
      for (let l = -400; l <= 400; l += 4) { const h = fp.mountainRelief(s, l); lo = Math.min(lo, h); hi = Math.max(hi, h); }
      return hi - lo;
    };
    expect(range(600)).toBeGreaterThan(15); // big from just below the summit
    expect(range(7000)).toBeGreaterThan(range(2500)); // (at 600 the summit ridge itself is still in view)
    expect(range(7000)).toBeGreaterThan(12);
    // Across a groomer the relief varies far less than across the same width of freeride.
    let piste = 0, free = 0;
    for (let s = 2000; s < 6000; s += 50) {
      const cc = fp.corridorCenter(s);
      piste += Math.abs(fp.mountainRelief(s, cc - 6) - fp.mountainRelief(s, cc + 6));
      free += Math.abs(fp.mountainRelief(s, cc + 60) - fp.mountainRelief(s, cc + 72));
    }
    expect(piste).toBeLessThan(free * 0.7);
  });

  it('cornices and spines ride the crests; glades and pillows sit in gullies', () => {
    const fs = allFeatures(fp, 2, 60);
    const avgRidge = (kinds: string[]) => {
      const xs = fs.filter((f) => kinds.includes(f.kind)).map((f) => fp.ridge(f.s + f.length / 2, f.lateral));
      return xs.reduce((a, x) => a + x, 0) / xs.length;
    };
    expect(avgRidge(['windLip', 'spine'])).toBeGreaterThan(avgRidge(['glade', 'pillows']) + 0.15);
  });

  it('trees grow in sheltered gullies, not on crests, and never under a lift', () => {
    let gully = 0, crest = 0;
    for (let k = 10; k < 30; k++) for (const t of fp.trees(k, 1)) {
      expect(fp.inLiftLine(t.s, t.l)).toBe(false);
      const r = fp.ridge(t.s, t.l);
      if (r < 0.3) gully++;
      else if (r > 0.7) crest++;
    }
    expect(gully).toBeGreaterThan(crest * 2);
  });

  it('every band has a straight lift with stations, piste markers on both edges, towers as obstacles', () => {
    for (const b of [0, -3, 6]) {
      const props: ReturnType<typeof fp.resort>[number][] = [];
      for (let k = 1; k < 12; k++) props.push(...fp.resort(k, b));
      const towers = props.filter((p) => p.kind === 'liftTower');
      expect(towers.length).toBeGreaterThan(10);
      for (const t of towers) expect(t.l).toBe(fp.liftLateral(b));
      expect(props.filter((p) => p.kind === 'hut').length).toBeGreaterThanOrEqual(2);
      const markers = props.filter((p) => p.kind === 'pisteMarker');
      expect(markers.some((m) => m.l > fp.corridorCenter(m.s, b))).toBe(true);
      expect(markers.some((m) => m.l < fp.corridorCenter(m.s, b))).toBe(true);
      const t = towers[3]!;
      const w = new Float64Array(2);
      spline.toWorldXZ(t.s, t.l, w);
      expect(fp.hitObstacle(w[0]!, w[1]!, 0.3)).toBe(true);
    }
  });
});

describe('lessons from snowboard games: braids, stashes, momentum', () => {
  const { fp, terrain } = world(10);

  it('freeride lines peel off and merge back to the groomer (regroup points)', () => {
    let merged = 0, apart = 0;
    for (let s = 300; s < 9000; s += 25) {
      const gap = fp.laneCenter(s, 1) - (fp.corridorCenter(s) + fp.corridorHalf(s));
      if (gap < 28) merged++;
      if (gap > 40) apart++;
    }
    expect(merged).toBeGreaterThan(20);
    expect(apart).toBeGreaterThan(20);
  });

  it('glades hide stashes in tree-free clearings', () => {
    const fs = allFeatures(fp, 2, 60);
    const stashes = fs.filter((f) => f.stash);
    expect(stashes.length).toBeGreaterThan(3);
    for (const st of stashes) {
      expect(fp.stashAt(st.s + st.length / 2, st.lateral)).toBe(st);
      const k = Math.floor(st.s / fp.sectionLength);
      for (const t of [...fp.trees(k), ...fp.trees(k + 1)]) {
        const inside = t.s > st.s && t.s < st.s + st.length && Math.abs(t.l - st.lateral) < st.width / 2;
        expect(inside).toBe(false);
      }
    }
  });

  it('momentum: the fall line never tips uphill into a basin', () => {
    for (let l = -300; l <= 300; l += 150) {
      for (let s = 200; s < 8000; s += 45) {
        // Compare 30 m apart, away from built features (jumps legitimately rise).
        if (fp.nearFeature(s, l, 30) || fp.nearFeature(s + 30, l, 30)) continue;
        expect(terrain.heightLocal(s + 30, l)).toBeLessThan(terrain.heightLocal(s, l) + 0.5);
      }
    }
  }, 30000);
});

describe('summit start', () => {
  const { fp, terrain } = world(11);
  it('the run starts on a peak: higher than everything around it, flat on top, steep drop-in below', () => {
    // The true peak stands over the freeride face (lateral -200); the lift's shoulder at 0 is lower.
    const top = terrain.heightLocal(SUMMIT_S, -200);
    expect(terrain.heightLocal(SUMMIT_S, 0)).toBeLessThan(top - 40);
    for (const [ds, l] of [[0, 400], [0, -700], [250, -200], [-150, -200], [250, 0], [-150, 0]] as const) {
      expect(terrain.heightLocal(SUMMIT_S + ds, l)).toBeLessThan(top - 8);
    }
    // Below the peak the face breaks away at once and stays steep for hundreds of metres.
    expect((terrain.heightLocal(SUMMIT_S + 40, -200) - terrain.heightLocal(SUMMIT_S + 80, -200)) / 40).toBeGreaterThan(0.45);
    expect((terrain.heightLocal(SUMMIT_S + 100, -200) - terrain.heightLocal(SUMMIT_S + 600, -200)) / 500).toBeGreaterThan(0.5);
    const plat = Math.abs(terrain.heightLocal(SUMMIT_S + 6, 0) - terrain.heightLocal(SUMMIT_S - 6, 0)) / 12;
    expect(plat).toBeLessThan(0.25); // a platform to stand on
    const drop = (terrain.heightLocal(SUMMIT_S + 130, 0) - terrain.heightLocal(SUMMIT_S + 170, 0)) / 40;
    expect(drop).toBeGreaterThan(0.6); // > 30 degrees
    // A top lift station and hut stand on the summit.
    const huts = [...fp.resort(0), ...fp.resort(1)].filter((p) => p.kind === 'hut' && Math.abs(p.s - SUMMIT_S) < 40);
    expect(huts.length).toBeGreaterThan(0);
  });
});

describe('routes and deep powder', () => {
  const { fp } = world(12);
  it('graded pistes with signs, freeride gates and trail maps; powder deepest in gullies', () => {
    expect([fp.grade(0), fp.grade(1), fp.grade(-1)]).toEqual(['blue', 'red', 'black']);
    const props = [] as ReturnType<typeof fp.resort>[number][];
    for (let k = 0; k < 20; k++) props.push(...fp.resort(k, 1));
    const signs = props.filter((p) => p.kind === 'routeSign' && p.seq === 0);
    expect(signs.length).toBeGreaterThan(5);
    for (const sg of signs) expect(sg.grade).toBe('red');
    expect(props.filter((p) => p.kind === 'freerideGate').length).toBeGreaterThan(3);
    expect(props.some((p) => p.kind === 'trailMap')).toBe(true);
    expect(fp.snowDepth(3000, fp.corridorCenter(3000))).toBeLessThan(0.1);
    let gully = 0, crest = 0, ng = 0, nc = 0;
    for (let s = 1000; s < 6000; s += 23) for (let l = -90; l <= 90; l += 11) {
      if (fp.groomed(s, l) > 0) continue;
      const r = fp.ridge(s, l);
      if (r < 0.25) { gully += fp.snowDepth(s, l); ng++; } else if (r > 0.75) { crest += fp.snowDepth(s, l); nc++; }
    }
    expect(gully / ng).toBeGreaterThan(0.60);
    expect(gully / ng).toBeLessThan(0.70);
    expect(crest / nc).toBeGreaterThan(0.60);
    expect(crest / nc).toBeLessThan(0.70);
  });
});

describe('rocks are solid', () => {
  it('no loose boulders lie on the open slopes (only glacier ice), and hitting what is there bails', () => {
    // (the backcountry mountain, where a glacier's icefall is all that lies about since the stumps went)
    const spline = new SlopeSpline({ seed: 13 });
    const fp = new FeaturePlacer(13);
    const terrain = new ChunkGenerator(spline, { seed: 13, decorate: fp.decorate, surfaceAt: (s, l) => fp.surfaceAt(s, l) });
    terrain.getChunk(0);
    const all = [] as ReturnType<typeof fp.rocks>[number][];
    for (let k = 2; k < 80 && all.length < 20; k++) for (let b = -4; b <= 4 && all.length < 20; b++) {
      if (fp.freeZone(k, b) !== 'glacier') continue;
      const c0 = Math.floor(k * fp.sectionLength / terrain.chunkLength), c1 = Math.floor((k + 1) * fp.sectionLength / terrain.chunkLength);
      for (let c = c0; c <= c1 && all.length < 20; c++) all.push(...fp.rocks(c, b));
    }
    for (let c = 10; c < 300 && all.length < 20; c++) for (const b of [-1, 0, 1]) all.push(...fp.rocks(c, b));
    expect(all.length).toBeGreaterThan(5);
    // (what lies about is glacier ice: never a granite boulder, and no burnt stumps since 2026-12-20)
    for (const r of all) expect(r.ice === true && r.stump === undefined, JSON.stringify(r)).toBe(true);
    const r = all[0]!;
    const w = new Float64Array(2);
    spline.toWorldXZ(r.s, r.l, w);
    expect(fp.hitObstacle(w[0]!, w[1]!, 0.3)).toBe(true);
  });
});
