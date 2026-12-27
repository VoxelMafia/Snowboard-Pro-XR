import { describe, expect, it } from 'vitest';
import { KICKERS_PER_SECTION, LIP_KEEP, M_FACE, RAMPS } from '../src/terrain/BackcountryKickers';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, type Feature } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { rideBench } from './rideBench';

/** The game's world, with the snowpack on top of the ground as the rider and the picture get it. */
function world(seed: number) {
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate, depthAt: (s, l) => fp.snowDepth(s, l) });
  terrain.getChunk(0);
  return { spline, fp, terrain };
}

const BANDS = [-2, -1, 0, 1], LAST = 40;

describe('backcountry kickers', () => {
  const { fp, spline, terrain } = world(1337);
  const all: { f: Feature; k: number; b: number }[] = [];
  for (const b of BANDS) for (let k = 1; k <= LAST; k++) for (const f of fp.section(k, b)) if (f.runIn !== undefined && !f.sculpt && !f.head && !f.flow) all.push({ f, k, b }); // (monsters, line heads and the flow lines' poppers have suites of their own)
  const tiltAt = (s: number, l: number): number => Math.abs(fp.groundOffset(s, l + 6) - fp.groundOffset(s, l - 6)) / 12;
  const tag = (f: Feature): string => `kicker s=${f.s.toFixed(0)} l=${f.lateral.toFixed(0)} h=${f.height.toFixed(1)}`;

  it('ramps are long and smooth: no tighter anywhere than the short one, lip a touch flatter, air close to it', () => {
    let lost = 0, flown = 0;
    for (const { f } of all) {
      const ramp = f.inRun - f.runIn!, p = f.rampPow!;
      expect(p, tag(f)).toBeGreaterThan(1.7);
      // (curvature at the lip p(p-1)H/ramp^2 against the short ramp's 2H/short^2, short = ramp 2 LIP_KEEP / p)
      const short = (ramp * 2 * LIP_KEEP) / p;
      expect((p * (p - 1)) / ramp ** 2, tag(f)).toBeLessThan(2 / short ** 2 + 1e-9);
      // Flown straight: the long ramp's lip angle against the short one's, as time in the air of a ballistic hop.
      const a1 = Math.atan((p * f.height) / ramp), a0 = Math.atan((2 * f.height) / short);
      lost += Math.sin(a0) - Math.sin(a1); flown += Math.sin(a0);
    }
    expect(lost / flown).toBeLessThan(0.15);
  });

  it('stand all over the mountain: in every world, on every face, most sections, never crowded', () => {
    const perSection = new Map<string, number>(), worlds = new Map<string, number>();
    for (const { k, b } of all) perSection.set(`${b}/${k}`, (perSection.get(`${b}/${k}`) ?? 0) + 1);
    // (a world counts a monster kicker as one of its kickers)
    for (const b of BANDS) for (let k = 1; k <= LAST; k++) for (const f of fp.section(k, b)) {
      if (f.runIn === undefined) continue;
      const z = fp.freeZone(k, b)!;
      worlds.set(z, (worlds.get(z) ?? 0) + 1);
    }
    const sections = BANDS.length * LAST;

    expect(all.length / sections).toBeGreaterThan(0.26); // (only where the terrain throws a real rollover with a landing for a big wedge: about one every 800 m down a face)
    // Some right on the natural line down the middle, where most riders go.
    expect(all.filter(({ f, b }) => Math.abs(f.lateral - fp.corridorCenter(f.s + f.inRun, b)) < 5).length).toBeGreaterThan(0);
    expect(perSection.size / sections).toBeGreaterThan(0.18); // (they gather where the hill is good)
    for (const n of perSection.values()) expect(n).toBeLessThanOrEqual(KICKERS_PER_SECTION);
    for (const z of ['japan', 'pillows', 'bowl', 'shredverse', 'ridge', 'gully', 'glades']) {
      expect(worlds.get(z) ?? 0, z).toBeGreaterThan(0); // (not in the cliffs world: every rollover there drops off a cliff)
    }
    // Sizes follow the mountain: small ones on shelves, the big ones where it breaks away hardest.
    const hs = all.map((x) => x.f.height);
    expect(Math.min(...hs)).toBeGreaterThanOrEqual(2.4);
    expect(Math.max(...hs)).toBeGreaterThan(3);
    expect(Math.max(...hs)).toBeLessThanOrEqual(11); // (built up to twice the designed wedge where the slope takes it)
  });

  it('are freeride builds: shaped from snow, no dye, no park piece, and the same on the picture thread', () => {
    for (const { f } of all) {
      expect(f.kind).toBe('stepDown');
      expect(f.natural).toBe(true);
      expect(f.knuckleHeight).toBe(0); // no built landing hill
      for (let u = 0; u < f.length; u += 1.5) expect(fp.paintAt(f.s + u, f.lateral)).toBe(0);
      // The wedge stays white however steep its back is.
      expect(fp.snowShapedAt(f.s + f.inRun, f.lateral), tag(f)).toBe(true);
    }
    // Another thread's world of the same seed lays the same ones, even if it was asked before it knew the run.
    const other = new FeaturePlacer(1337);
    other.section(9, 0);
    other.attach(terrain);
    for (const b of BANDS) for (const k of [3, 9, 17, 33]) {
      expect(other.section(k, b).filter((f) => f.runIn !== undefined)).toEqual(fp.section(k, b).filter((f) => f.runIn !== undefined));
    }
    // The resort layout (kept for its tests) has none.
    const resort = new FeaturePlacer(1337, 260, 90, true);
    for (let k = 1; k < 30; k++) for (const b of [-1, 0, 2]) expect(resort.section(k, b).some((f) => f.runIn !== undefined)).toBe(false);
  });

  it('sit where the mountain throws you: on a rollover, square to the fall line, clear of every other hit', () => {
    let steeper = 0;
    for (const { f, k, b } of all) {
      const lip = f.s + f.inRun, l = f.lateral, R = (s: number, x = l): number => fp.groundOffset(s, x);
      // The slope breaks away under the lip: it falls faster below than on the approach.
      // (a real rollover, read on the scale of the hill: the approach above it and 30 m of landing)
      const above = Math.max((R(lip - 16) - R(lip)) / 16, (R(lip - 32) - R(lip)) / 32), below = (R(lip) - R(lip + 30)) / 30;
      expect(below - above, tag(f)).toBeGreaterThan(0.014);
      if (below - above > 0.04) steeper++;
      // Never on a real sidehill; and whatever lean the face has, the crew has dug the run-in
      // and the take-off level across.
      expect(tiltAt(lip - 2, l), tag(f)).toBeLessThan(0.451);
      expect(tiltAt(lip + 22, l), tag(f)).toBeLessThan(0.351);
      for (const s of [f.s + f.runIn! * 0.6, lip - 1]) {
        expect(Math.abs(terrain.heightLocal(s, l + 1) - terrain.heightLocal(s, l - 1)), tag(f)).toBeLessThan(0.2);
      }
      // Its footprint lies inside its own section, between the face's lines (or on the seam to
      // the next face), on ground no other feature shapes.
      expect(f.s).toBeGreaterThan(k * 260);
      expect(f.s + f.length).toBeLessThan((k + 1) * 260);
      expect(l - b * 200).toBeGreaterThanOrEqual(-91); // (inside its own face, or on the seam to the next)
      expect(l - b * 200).toBeLessThanOrEqual(99);
      for (const g of [...fp.section(k, b), ...fp.section(k, b + 1), ...fp.section(k - 1, b), ...fp.section(k + 1, b)]) {
        if (g.id === f.id || g.kind === 'glade') continue;
        const apart = g.s >= f.s + f.length || f.s >= g.s + g.length || Math.abs(g.lateral - l) >= (g.width + f.width) / 2;
        expect(apart, `${tag(f)} on ${g.kind} s=${g.s.toFixed(0)} l=${g.lateral.toFixed(0)}`).toBe(true);
      }
    }
    expect(steeper / all.length).toBeGreaterThan(0.6);
  }, 60_000);

  it('have a packed run-in cut into the powder, a real wedge, and the deepest snow to land in', () => {
    for (const { f } of all) {
      const l = f.lateral, lip = f.s + f.inRun, track = f.runIn!;
      // (the ramp grows up into the track: a shorter flat run-in, a long packed approach all the same)
      expect(track).toBeGreaterThan(6.9);
      expect(f.inRun).toBeGreaterThan(14);
      // Run-in: a firm trench, lower than the untouched snow either side of it.
      const mid = f.s + track * 0.6;
      expect(fp.snowDepth(mid, l), tag(f)).toBeLessThan(0.25);
      expect(fp.snowDepth(mid, l + 6)).toBeGreaterThan(0.5);
      // Wedge: the lip stands its full height over the line of the run-in, about 24 degrees over the slope.
      expect(fp.heightAt(f, f.inRun, l)).toBeCloseTo(f.height, 5);
      expect((f.inRun - track) / f.height).toBeGreaterThanOrEqual(2 - 1e-9);
      expect(Math.abs(lip - Math.round(lip)), 'the lip sits on a terrain vertex').toBeLessThan(1e-9);
      expect(fp.lipAt(lip, l)).toBe(true);
      // Behind it the wedge is cut off: nothing built under the flight.
      for (let v = 2; v < f.landing; v += 3) expect(fp.heightAt(f, f.inRun + v, l)).toBe(0);
      // Landing: deeper than the untouched slope beside it, and scored as a clean landing.
      const land = lip + f.landing * 0.5;
      // (against the side that lies in the same world: a seam kicker has another face beside it)
      const beside = Math.min(fp.snowDepth(land, l + f.width / 2 + 12), fp.snowDepth(land, l - f.width / 2 - 12));
      expect(fp.snowDepth(land, l), tag(f)).toBeGreaterThan(beside + 0.2);
      expect(fp.landingZone(f, land)).toBe('sweet');
      expect(fp.landingZone(f, lip - 3)).toBeNull();
    }
  });

  it('the snow changes without a step: no kink where the track, the wedge or the landing begin', () => {
    for (const { f } of all.slice(0, 60)) {
      for (const dl of [0, 1.5, f.width / 2, f.width / 2 + 4]) {
        let last = fp.snowDepth(f.s - 2, f.lateral + dl);
        for (let u = -2 + 0.25; u < f.length + 2; u += 0.25) {
          const d = fp.snowDepth(f.s + u, f.lateral + dl);
          // (right under the lip's cut face the powder is back within a good metre)
          const under = u > f.inRun && u <= f.inRun + 1.5;
          expect(Math.abs(d - last), `${tag(f)} u=${u} dl=${dl}`).toBeLessThan(under ? 0.4 : 0.16);
          last = d;
        }
      }
    }
  });

  it('nothing stands in the line: no tree and no rock from the top of the run-in to the end of the landing', () => {
    const w = new Float64Array(2);
    for (const { f, k, b } of all.filter((_, i) => i % 3 === 0)) {
      fp.trees(k, b);
      for (let u = 0; u < f.length; u += 1) for (const dl of [-f.width / 2, 0, f.width / 2]) {
        spline.toWorldXZ(f.s + u, f.lateral + dl, w);
        expect(fp.obstacleAt(w[0]!, w[1]!, 1), `${tag(f)} u=${u}`).toBeNull();
      }
    }
  }, 120_000);

  it('in a wood the trees stand back: a run-in lane and a landing clearing between the trunks', () => {
    let wooded = 0;
    for (const { f, k, b } of all) {
      let beside = 0;
      for (const t of [...fp.trees(k, b), ...fp.trees(k, b + 1)]) {
        if (t.s <= f.s || t.s >= f.s + f.length) continue;
        expect(Math.abs(t.l - f.lateral), tag(f)).toBeGreaterThan(f.width / 2 + 4);
        if (Math.abs(t.l - f.lateral) < f.width / 2 + 12) beside++; // (a wood just past the clearing, however wide the wedge)
      }
      if (beside >= 4) wooded++;
    }
    // (3 of the sample: the railyard shares the faces, tube lanes run through bowls, gullies and the shredverse,
    // and the line heads take a few wooded spots, keeping the trees back just the same, see below)
    expect(wooded).toBeGreaterThanOrEqual(3);
  }, 120_000);

  it('every one lands: flown at 10, 15 and 20 m/s the rider comes down on snow that takes the hit', () => {
    const cases: string[] = [];
    for (const { f } of all) {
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
        if (into > (v === 20 ? 18.9 : 13.5)) cases.push(`${tag(f)} v=${v}: ${into.toFixed(1)} after ${(s - lipS).toFixed(0)} m`);
      }
    }
    // (the designer flies each kicker over the bare landforms; one seam of features it cannot see yet may leave a single one a little hard at 20 m/s)
    expect(cases.length, cases.join('\n')).toBeLessThanOrEqual(2); // (of several hundred, at the top speed)
  }, 120_000);

  it('ridden straight down the run-in the board leaves the lip, flies and rides away', () => {
    // (on ground that lies level; where the face leans the rider has to hold the line himself)
    const picks = all.filter(({ f }) => tiltAt(f.s + f.inRun - 2, f.lateral) < 0.12 && tiltAt(f.s + 6, f.lateral) < 0.12).slice(0, 14);
    expect(picks.length).toBeGreaterThan(3);
    const bad: string[] = [];
    let flown = 0;
    for (const { f } of picks) {
      const airLog: string[] = [];
      const r = rideBench({ s: f.s + 1, l: f.lateral, amp: 0, seconds: 9, airLog });
      const off = airLog.some((a) => Math.abs(Number(/^s=(\d+)/.exec(a)?.[1] ?? 0) - f.s - f.inRun) < 5);
      if (off) flown++;
      if (!off || r.bail) bad.push(`${tag(f)}: ${off ? '' : 'no air '}${r.bail} ${airLog.join(' | ')}`);
    }
    expect(bad).toEqual([]);
    expect(flown).toBe(picks.length);
  });

  it('asking about the snow costs next to nothing and makes no garbage on the ride', () => {
    // (the physics asks many times a step: one short list per section, no searching, no new objects)
    const f = all[10]!.f;
    for (let i = 0; i < 2000; i++) fp.snowDepth(f.s + (i % 80), f.lateral + (i % 7) - 3);
    const t0 = performance.now();
    let sum = 0;
    for (let i = 0; i < 200000; i++) sum += fp.snowDepth(f.s + (i % 80) + 0.37, f.lateral + (i % 7) - 3);
    const us = ((performance.now() - t0) / 200000) * 1000;
    expect(sum).toBeGreaterThan(0);
    expect(us).toBeLessThan(5); // (whole suite in parallel on the PC: about 1 to 3.5)
  });
});

describe('monster kickers', () => {
  const { fp, spline, terrain } = world(1337);
  const monsters: { f: Feature; k: number; b: number }[] = [];
  for (const b of BANDS) for (let k = 1; k <= LAST; k++) for (const f of fp.section(k, b)) if (f.sculpt) monsters.push({ f, k, b });
  const tag = (f: Feature): string => `monster s=${f.s.toFixed(0)} l=${f.lateral.toFixed(0)}`;

  it('the snow runs out of the packed track past a giant lip without a step, also beside it', () => {
    let worst = 0;
    for (const { f } of monsters) for (let dl = -f.width / 2 - 4; dl <= f.width / 2 + 4; dl += 2) for (let u = f.inRun - 1; u < f.inRun + 12; u += 0.05) {
      worst = Math.max(worst, Math.abs(fp.snowDepth(f.s + u + 0.05, f.lateral + dl) - fp.snowDepth(f.s + u, f.lateral + dl)));
    }
    expect(worst).toBeLessThan(0.06); // (it was a wall of 0.85 m, and whoever rode off beside the lip was thrown up it in one step)
  });

  it('rides in off the powder with no step up: the snow under a monster run-in bends in gently', () => {
    const bad: string[] = [];
    for (const { f } of monsters) for (const dl of [0, -2, 2]) {
      const r: number[] = [];
      for (let u = -10; u < f.runIn! + 2; u += 1) { const s = f.s + u, l = f.lateral + dl; r.push(terrain.heightLocal(s, l) - fp.snowDepth(s, l)); }
      // (the grade may only turn up by so much from one metre to the next: 0.25 m/m, a step up was 0.66)
      for (let i = 2; i < r.length; i++) { const c = r[i]! - 2 * r[i - 1]! + r[i - 2]!; if (c > 0.25) bad.push(`${tag(f)} dl=${dl} u=${i - 10}: ${c.toFixed(2)}`); }
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('no wall where it ends or starts: the shaped snow eases into the mountain (rides over, never into a step)', () => {
    const bad: string[] = [];
    for (const { f } of monsters) for (const u of [-6, -2, 2, 6, f.length - 30, f.length - 20, f.length - 10, f.length - 4, f.length, f.length + 4]) {
      for (let dl = -40; dl <= 40; dl += 4) {
        const s = f.s + u, l = f.lateral + dl, rise = terrain.heightLocal(s + 2, l) - terrain.heightLocal(s, l);
        if (rise > 1.2) bad.push(`${tag(f)} u=${u.toFixed(0)} dl=${dl}: ${rise.toFixed(2)} m up in 2 m`);
      }
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('every kilometre or two down every face, each in a section of its own, nothing designed moved for it', () => {
    expect(monsters.length).toBeGreaterThan(BANDS.length * 5); // (one every 1.5 to 2 km down a face over 40 sections: a mellow or leaning stretch has none)
    for (const b of BANDS) expect(monsters.filter((m) => m.b === b).length).toBeGreaterThan(3);
    for (const { f, k, b } of monsters) {
      expect(f.height).toBeGreaterThanOrEqual(5);
      expect(f.landing).toBeGreaterThanOrEqual(50);
      for (const g of fp.section(k, b)) {
        if (g.id === f.id || g.kind === 'glade') continue;
        const crosses = Math.abs(g.lateral - f.lateral) < g.width / 2 + 16 && g.s < f.s + f.length && g.s + g.length > f.s;
        expect(crosses, `${tag(f)}: ${g.kind} at ${g.s.toFixed(0)}/${g.lateral.toFixed(0)}`).toBe(false);
      }
    }
  });

  it('the snow is shaped for it: a smooth run-in, a lip H metres over it, a face down from the lip and a long steep landing', () => {
    for (const { f } of monsters) {
      const lip = f.s + f.inRun, h = (s: number) => terrain.heightLocal(s, f.lateral);
      // (no step anywhere along it but the face under the lip: the snow changes by less than its own steepest grade allows)
      for (let s = f.s + 1; s < f.s + f.length - 1; s += 1) if (s < lip - 1 || s > lip + M_FACE + 1) expect(Math.abs(h(s + 1) - h(s)), `${tag(f)} at ${(s - f.s).toFixed(0)}`).toBeLessThan(1.5);
      // (nor beside it, where a rider passes the kicker: a built-up landing rises out of the face as a pad, never a wall)
      for (const dl of [-24, -18, 18, 24]) {
        const g = (s: number) => terrain.heightLocal(s, f.lateral + dl);
        for (let s = f.s + 1; s < f.s + f.length - 1; s += 1) expect(Math.abs(g(s + 1) - g(s)), `${tag(f)} beside ${dl} at ${(s - f.s).toFixed(0)}`).toBeLessThan(1.6); // (the end of a pad falls off at up to 57 degrees for a few metres: ridden, no fall)
      }
      // the wedge stands out of the snow beside it and the landing falls away steeply
      const beside = (terrain.heightLocal(lip, f.lateral - 16) + terrain.heightLocal(lip, f.lateral + 16)) / 2;
      expect(h(lip) - beside, tag(f)).toBeGreaterThan(1.5);
      expect((h(lip + 20) - h(lip + 50)) / 30, tag(f)).toBeGreaterThan(0.25); // (shaped to the flight: gentle where the slow ones come down, steep further out)
    }
  }, 120_000);

  it('no tree stands on it', () => {
    for (const { f, k, b } of monsters) for (const t of [...fp.trees(k, b), ...fp.trees(k, b + 1)]) {
      if (t.s <= f.s || t.s >= f.s + f.length) continue;
      expect(Math.abs(t.l - f.lateral), tag(f)).toBeGreaterThan(10);
    }
  });

  it('ridden straight down the run-in the rider flies far and rides the landing away', () => {
    const bad: string[] = [], short: string[] = [];
    let big = 0;
    for (const { f } of monsters.slice(0, 6)) {
      const airLog: string[] = [];
      const r = rideBench({ s: f.s + 3, l: f.lateral, amp: 0, seconds: 14, airLog });
      const at = airLog.findIndex((a) => Math.abs(Number(/^s=(\d+)/.exec(a)?.[1] ?? 0) - f.s - f.inRun) < 6), off = airLog[at];
      const t = Number(/(\d+\.\d)s/.exec(airLog[at + 1] ?? '')?.[1] ?? 0); // (each flight is logged as where it left, then how long it flew)
      if (r.bail) bad.push(`${tag(f)}: ${r.bail} ${airLog.join(' | ')}`);
      else if (off && t >= 1.8) big++;
      else short.push(`${tag(f)}: ${airLog.join(' | ')}`);
    }
    expect(bad).toEqual([]);
    // (dropped in from a standstill at the top of the run-in; a rider coming down the face brings more)
    expect(big, short.join('\n')).toBeGreaterThanOrEqual(4);
  }, 120_000);
  void spline;
});

describe('a kicker at the head of a line', () => {
  const { fp, spline, terrain } = world(1337);
  const heads: { f: Feature; k: number; b: number }[] = [];
  for (const b of BANDS) for (let k = 2; k <= LAST; k++) for (const f of fp.section(k, b)) if (f.head) heads.push({ f, k, b });
  const tag = (f: Feature): string => `head s=${f.s.toFixed(0)} l=${f.lateral.toFixed(0)} h=${f.height.toFixed(1)}`;

  it('opens many lines of the pillow and tree-powder worlds, wherever the snow below lands one, 2.4 to 5.5 m high', () => {
    // (counted per section of a world: every new world on the mountain leaves fewer sections to the others)
    const zones = new Map<string, number>(), sections = new Map<string, number>();
    for (const { k, b } of heads) zones.set(fp.freeZone(k, b)!, (zones.get(fp.freeZone(k, b)!) ?? 0) + 1);
    for (const b of BANDS) for (let k = 2; k <= LAST; k++) { const z = fp.freeZone(k, b)!; sections.set(z, (sections.get(z) ?? 0) + 1); }
    expect(zones.get('pillows')! / sections.get('pillows')!).toBeGreaterThan(1);
    expect(zones.get('japan')! / sections.get('japan')!).toBeGreaterThan(0.9);
    expect(heads.length).toBeGreaterThan(40);
    for (const { f } of heads) {
      expect(f.height).toBeGreaterThanOrEqual(2.4);
      expect(f.height).toBeLessThanOrEqual(5.5);
    }
  });

  it("the line's own hits follow below it, all still there, inside the section, none in its way", () => {
    for (const { f, k, b } of heads) {
      const s0 = k * fp.sectionLength;
      expect(f.s, tag(f)).toBeGreaterThanOrEqual(s0);
      const others = fp.section(k, b).filter((g) => g.id !== f.id && g.kind !== 'glade');
      // (it may sit up to 10 m to the side of its line, where the snow lands it)
      expect(others.some((g) => g.s >= f.s + f.length && Math.abs(g.lateral - f.lateral) < g.width / 2 + 28), tag(f)).toBe(true);
      for (const g of others.filter((o) => Math.abs(o.lateral - f.lateral) < (o.width + f.width) / 2)) {
        expect(g.s, `${tag(f)}: ${g.kind} at ${g.s.toFixed(0)}`).toBeGreaterThanOrEqual(f.s + f.length);
        expect(g.s + g.length, `${tag(f)}: ${g.kind}`).toBeLessThanOrEqual(s0 + fp.sectionLength);
      }
    }
  });

  it('the trees stand back from it as from any kicker', () => {
    for (const { f, k, b } of heads) {
      for (const t of [...fp.trees(k, b), ...fp.trees(k, b + 1)]) {
        if (t.s > f.s && t.s < f.s + f.length) expect(Math.abs(t.l - f.lateral), tag(f)).toBeGreaterThan(f.width / 2 + 4);
      }
    }
  });

  it('every one lands: flown at 10, 15 and 20 m/s the rider comes down on snow that takes the hit', () => {
    const cases: string[] = [];
    for (const { f } of heads) {
      // (flown the way the backcountry kickers above are)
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
        if (into > (v === 20 ? 18.9 : 13.5)) cases.push(`${tag(f)} v=${v}: ${into.toFixed(1)} after ${(s - lipS).toFixed(0)} m`);
      }
    }
    expect(cases.length, cases.join('\n')).toBeLessThanOrEqual(Math.ceil(heads.length * 0.05));
  }, 120_000);
});
