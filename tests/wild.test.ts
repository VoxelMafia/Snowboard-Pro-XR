import { describe, expect, it } from 'vitest';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, ROCKS_PER_ROW, type Feature } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TRAIL_CLEAR, TRAIL_LINING, trailAt } from '../src/terrain/WildLines';
import { rideBench } from './rideBench';

/** The game's world, with the snowpack on top as the rider gets it. */
function world(seed: number) {
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate, depthAt: (s, l) => fp.snowDepth(s, l) });
  terrain.getChunk(0);
  return { spline, fp, terrain };
}

const BANDS = [-2, -1, 0, 1], LAST = 30;

describe('the wild layer: a Natural Selection face everywhere', () => {
  const { fp, spline, terrain } = world(1337);
  const sections: { k: number; b: number; all: readonly Feature[] }[] = [];
  for (const b of BANDS) for (let k = 1; k <= LAST; k++) sections.push({ k, b, all: fp.section(k, b) });
  const wild = (all: readonly Feature[]) => all.filter((f) => f.wild);

  it('fills every world but the two parks: jibs, jumps and tree trails, about a Natural Selection course of hits a section', () => {
    const per = new Map<string, { n: number; hits: number; rails: number; jumps: number; trails: number }>();
    for (const { k, b, all } of sections) {
      const z = fp.freeZone(k, b)!;
      const e = per.get(z) ?? { n: 0, hits: 0, rails: 0, jumps: 0, trails: 0 };
      per.set(z, e);
      e.n++;
      for (const f of wild(all)) {
        if (f.trail) { e.trails++; continue; }
        if (f.line && f.piece !== 0) continue;
        e.hits++;
        if (f.kind === 'rail') e.rails++;
        else if (f.kind !== 'roller') e.jumps++;
      }
    }
    for (const z of ['shredverse', 'railyard']) expect(per.get(z)?.hits ?? 0, z).toBe(0);
    let all = 0, n = 0;
    for (const [z, e] of per) {
      if (z === 'shredverse' || z === 'railyard') continue;
      expect(e.hits, z).toBeGreaterThan(0);
      expect(e.jumps, z).toBeGreaterThan(0);
      all += e.hits; n += e.n;
    }
    // (5.5: the burn stumps are gone since 2026-12-20, everything else is as laid out before)
    expect(all / n).toBeGreaterThan(5.5);
    // Rails in the timber and on the open slopes; a trail in most tree sections.
    for (const z of ['japan', 'glades', 'pillows', 'cliffs', 'bowl', 'ridge']) expect(per.get(z)!.rails, z).toBeGreaterThan(0);
    for (const z of ['japan', 'glades', 'pillows', 'cliffs']) expect(per.get(z)!.trails / per.get(z)!.n, z).toBeGreaterThan(0.5);
    // No rails where the face is too steep to fence or the ice too bare for a tree.
    for (const z of ['spines', 'couloirs', 'glacier']) expect(per.get(z)!.rails, z).toBe(0);
  });

  it('only adds: every hit on ground no other feature uses, inside its face, the open fall line left open', () => {
    for (const { k, b, all } of sections) for (const f of wild(all)) {
      if (f.trail) continue;
      expect(f.natural).toBe(true);
      expect(f.s).toBeGreaterThanOrEqual(k * 260);
      expect(f.s + f.length).toBeLessThanOrEqual((k + 1) * 260);
      expect(Math.abs(f.lateral - b * 200) + f.width / 2).toBeLessThanOrEqual(92);
      for (let u = 0; u <= f.length; u += 4) expect(Math.abs(f.lateral - fp.corridorCenter(f.s + u, b))).toBeGreaterThan(fp.corridorHalf(f.s + u) + f.width / 2);
      for (const g of all) {
        if (g === f || g.kind === 'glade' || (g.line !== undefined && g.line === f.line)) continue;
        const apart = g.s >= f.s + f.length || f.s >= g.s + g.length || Math.abs(g.lateral - f.lateral) >= (g.width + f.width) / 2;
        expect(apart, `${f.kind} ${f.s.toFixed(0)}/${f.lateral.toFixed(0)} on ${g.kind} ${g.s.toFixed(0)}/${g.lateral.toFixed(0)}`).toBe(true);
      }
    }
  });

  it('every take-off lands: flown at 10, 15 and 20 m/s, none comes down harder than powder forgives', () => {
    const cases: string[] = [];
    for (const { b, all } of sections) for (const f of wild(all)) {
      if (f.kind !== 'cliff' && f.kind !== 'tabletop' && f.kind !== 'hip') continue;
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
        if (into > (v === 20 ? 18.9 : 13.5)) cases.push(`b${b} ${f.kind} s=${f.s.toFixed(0)} h=${f.height.toFixed(1)} v=${v}: ${into.toFixed(1)}`);
      }
    }
    expect(cases).toEqual([]);
  }, 60_000);

  it('ridden straight over hands-off, a table or hip throws the rider into the air off its lip', () => {
    // (as tests/cruise.test.ts does for the other jumps, on the mountain the game lays out: with the run attached)
    const jumps = fp.featuresIn(300, 4000, [], -500, 300).filter((f) => f.wild && (f.kind === 'tabletop' || f.kind === 'hip')).slice(0, 16);
    expect(jumps.length).toBe(16);
    const flat = jumps.filter((f) => {
      const airLog: string[] = [];
      rideBench({ s: f.s + f.inRun - 14, l: f.lateral, amp: 0, seconds: 3, airLog });
      return !airLog.some((a) => Math.abs(Number(/^s=(\d+)/.exec(a)?.[1] ?? 0) - f.s - f.inRun) < 4);
    });
    expect(flat.map((f) => `${f.kind} s=${f.s.toFixed(0)} l=${f.lateral.toFixed(0)}`)).toEqual([]);
  }, 120_000);

  it('a tree trail: its cut is clear of trunks, close timber lines it, a hit on its straights', () => {
    let trails = 0, lining = 0, hits = 0;
    for (const { k, b, all } of sections) for (const g of all) {
      if (!g.trail) continue;
      trails++;
      for (const t of fp.trees(k, b)) {
        if (t.s <= g.s || t.s >= g.s + g.length) continue;
        const d = Math.abs(t.l - trailAt(g.trail, t.s - g.s));
        expect(d, `tree in the trail at ${t.s.toFixed(0)}/${t.l.toFixed(0)}`).toBeGreaterThan(TRAIL_CLEAR - 0.01);
        if (d < TRAIL_LINING) lining++;
      }
      hits += all.filter((f) => f.wild && !f.trail && f.s >= g.s && f.s < g.s + g.length && Math.abs(f.lateral - g.lateral) < g.width / 2).length;
      expect(g.length).toBeGreaterThan(99);
    }
    expect(trails).toBeGreaterThan(20);
    expect(lining / trails).toBeGreaterThan(15);
    expect(hits / trails).toBeGreaterThan(2);
  });

  it('rails lie above the snow and ride as wood; stumps stay inside the boulder budget; the birch wood stays rock-free', () => {
    const loc = new Float64Array(2);
    for (const { k, b, all } of sections) {
      for (const f of wild(all)) {
        if (f.kind !== 'rail' || f.stump) continue;
        const r = fp.railFor(f)!;
        expect(r.surface).toBe(f.look === 'avyFence' ? 'metal' : 'wood');
        for (let j = 1; j <= 8; j++) {
          const u = j / 8, x = r.a.x + (r.b.x - r.a.x) * u, z = r.a.z + (r.b.z - r.a.z) * u;
          spline.project(x, z, f.s, loc);
          expect(r.a.y + (r.b.y - r.a.y) * u - terrain.heightLocal(loc[0]!, loc[1]!), `rail ${f.s.toFixed(0)}/${f.lateral.toFixed(0)}`).toBeGreaterThan(0.02);
        }
      }
      if (fp.freeZone(k, b) === 'japan') expect(wild(all).some((f) => f.stump)).toBe(false);
    }
    for (const b of BANDS) for (let c = 8; c < (LAST * 260) / 32; c++) expect(fp.rocks(c, b).length).toBeLessThanOrEqual(ROCKS_PER_ROW);
  }, 120_000);

  it('the picture thread lays the very same layer', () => {
    const other = world(1337).fp;
    for (const { k, b, all } of sections.slice(0, 40)) {
      const a = wild(all).map((f) => `${f.id}:${f.kind}:${f.s.toFixed(2)}:${f.lateral.toFixed(2)}`);
      const c = wild(other.section(k, b)).map((f) => `${f.id}:${f.kind}:${f.s.toFixed(2)}:${f.lateral.toFixed(2)}`);
      expect(c).toEqual(a);
    }
  });
});
