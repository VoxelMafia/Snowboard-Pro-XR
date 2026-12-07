import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

/** The game's world: the whole mountain is backcountry. */
function world(seed: number) {
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate });
  terrain.getChunk(0);
  return { spline, fp, terrain };
}

describe('the whole mountain is backcountry', () => {
  const { fp, spline, terrain } = world(1337);
  const BUILT = ['whoops', 'bank', 'sideHit', 'box', 'rail', 'berm', 'stepUp', 'catTrack'];
  /** Snow-shaped hits: only the shredverse has them, and only shaped from snow (no dye). */
  const SNOW_SHAPED = ['tabletop', 'hip', 'stepDown', 'quarter'];

  it('no band has a piste, lift, park, hut, sign or fence, from the summit down', () => {
    for (const b of [-6, -2, -1, 0, 1, 2, 3, 7]) {
      expect(fp.isFreeride(b)).toBe(true);
      for (let k = 0; k < 40; k++) {
        expect(fp.resort(k, b).length).toBe(0);
        expect(fp.zone(k, b)).toBeNull();
        for (const f of fp.section(k, b)) {
          expect(BUILT).not.toContain(f.kind);
          if (SNOW_SHAPED.includes(f.kind)) {
            expect(f.natural, `${f.kind} b=${b} k=${k}`).toBe(true);
            expect(fp.freeZone(k, b)).toBe('shredverse');
          }
        }
      }
      for (let s = 100; s < 9000; s += 97) for (let l = b * 200 - 100; l < b * 200 + 100; l += 9) {
        expect(fp.groomed(s, l)).toBe(0);
        expect(fp.parkLane(s, l)).toBe(0);
        expect(fp.surfaceAt(s, l)).not.toBe('groomer');
      }
    }
  });

  it('every band cycles the freeride zones; it is extreme from the first section', () => {
    for (const b of [-3, 0, 1, 4]) {
      const zones = new Set<string>();
      for (let k = 1; k < 40; k++) zones.add(fp.freeZone(k, b)!);
      for (const z of ['spines', 'course', 'cliffs', 'pillows', 'gully', 'glades']) expect(zones.has(z)).toBe(true);
    }
    expect(fp.difficultyAt(SPAWN_S)).toBeGreaterThan(0.5);
    expect(fp.difficultyAt(3600)).toBe(1);
  });

  it('no forced tree section every fourth; the zone order changes from lap to lap; cliffs are bare rock', () => {
    let glades = 0;
    for (let k = 3; k < 40; k += 4) if (fp.freeZone(k, -1) === 'glades') glades++;
    expect(glades).toBeLessThan(5);
    const lap = (n: number) => [1, 2, 3, 4, 5, 6, 7].map((i) => fp.freeZone(n * 7 + i, -1)).join();
    expect(new Set([0, 1, 2, 3, 4, 5].map(lap)).size).toBeGreaterThan(2);
    const c = fp.section(3, -1).find((f) => f.kind === 'cliff')!;
    expect(fp.rockFaceAt(c.s + c.inRun + 0.5, c.lateral)).toBeGreaterThan(0.5);
    expect(fp.rockFaceAt(c.s + c.inRun - 8, c.lateral)).toBe(0);
    expect(fp.rockFaceAt(c.s + c.inRun + c.landing, c.lateral)).toBe(0);
  });

  it('the long run keeps changing: pitch over 300 m swings by more than 8 degrees between 2 and 10 km', () => {
    let lo = Infinity, hi = -Infinity;
    for (let s = 2000; s < 10000; s += 150) {
      const p = Math.atan((terrain.heightLocal(s, 0) - terrain.heightLocal(s + 300, 0)) / (300 * Math.cos(spline.pitch(s + 150))));
      lo = Math.min(lo, p); hi = Math.max(hi, p);
    }
    expect(((hi - lo) * 180) / Math.PI).toBeGreaterThan(8);
    expect(lo).toBeGreaterThan(0.2);
  }, 60000);

  it('twelve worlds: all come round on every face within 10 km, never the same one twice running', () => {
    for (const b of [-3, -1, 0, 2]) {
      const seen = new Set<string>();
      for (let k = 1; k < 40; k++) {
        const z = fp.freeZone(k, b)!;
        seen.add(z);
        expect(z, `b=${b} k=${k}`).not.toBe(fp.freeZone(k + 1, b));
      }
      expect(seen.size, `b=${b}`).toBe(12);
    }
  });

  it('the mountain decides the world: steep worlds on headwalls, tree and pillow worlds on shelves', () => {
    const STEEP = ['spines', 'couloirs', 'cliffs', 'course'], MELLOW = ['pillows', 'japan', 'glades'];
    let checked = 0;
    for (const b of [-1, 0, 3]) for (let k = 6; k < 40; k++) {
      const st = fp.stageAt(k * 260 + 130, b * 200), z = fp.freeZone(k, b)!;
      if (st === 'steep') { expect(STEEP, `b=${b} k=${k}`).toContain(z); checked++; }
      if (st === 'mellow') { expect(MELLOW, `b=${b} k=${k}`).toContain(z); checked++; }
    }
    expect(checked).toBeGreaterThan(30);
    // Headwalls really are steeper than shelves.
    let steep = 0, ns = 0, mellow = 0, nm = 0;
    for (let s = 1500; s < 10000; s += 40) {
      const g = (terrain.heightLocal(s, -200) - terrain.heightLocal(s + 40, -200)) / 40;
      const st = fp.stageAt(s + 20, -200);
      if (st === 'steep') { steep += g; ns++; } else if (st === 'mellow') { mellow += g; nm++; }
    }
    expect(steep / ns).toBeGreaterThan((mellow / nm) * 1.15);
  }, 60000);

  it('couloirs have granite walls; tree powder is deepest, wooded and rock-free; bowls and ridges are treeless', () => {
    const find = (z: string) => { for (let k = 1; k < 60; k++) if (fp.freeZone(k, -1) === z) return k; throw new Error(z); };
    const kc = find('couloirs'), c = fp.section(kc, -1).find((f) => f.kind === 'couloir')!;
    expect(fp.heightAt(c, 70, c.lateral)).toBe(0);
    expect(fp.heightAt(c, 70, c.lateral + c.width / 2 + 8)).toBeGreaterThan(6);
    expect(fp.rockFaceAt(c.s + 70, c.lateral + c.width / 2 + 4)).toBeGreaterThan(0.5);
    expect(fp.rockFaceAt(c.s + 70, c.lateral)).toBe(0);
    const kj = find('japan'), kb = find('bowl'), kr = find('ridge'), kg = find('gully');
    const depth = (k: number) => { let d = 0, n = 0; for (let s = k * 260 + 10; s < k * 260 + 250; s += 17) for (let l = -290; l < -110; l += 13) { d += fp.snowDepth(s, l); n++; } return d / n; };
    expect(depth(kj)).toBeGreaterThan(depth(kg) + 0.2);
    expect(fp.trees(kj, -1).length).toBeGreaterThan(60);
    expect(fp.trees(kb, -1).length).toBe(0);
    expect(fp.trees(kr, -1).length).toBe(0);
    for (let c2 = Math.ceil((kj * 260) / 32); c2 < Math.floor(((kj + 1) * 260) / 32); c2++) expect(fp.rocks(c2, -1).length).toBe(0);
    const ridge = fp.section(kr, -1).find((f) => f.kind === 'spine')!;
    expect(fp.heightAt(ridge, 120, ridge.lateral)).toBeGreaterThan(8);
  }, 60000);

  it('a glacier: the bergschrund and crevasses are open slots with snow bridges, seracs are blue ice, no trees or rock', () => {
    let kg = 0;
    for (let k = 1; k < 60 && !kg; k++) if (fp.freeZone(k, -1) === 'glacier') kg = k;
    expect(kg).toBeGreaterThan(0);
    const fs = fp.section(kg, -1), cr = fs.filter((f) => f.kind === 'crevasse'), sr = fs.filter((f) => f.ice);
    expect(cr.length).toBeGreaterThanOrEqual(6);
    expect(sr.length).toBe(4);
    const berg = cr.reduce((a, f) => (f.height > a.height ? f : a));
    expect(berg.height).toBeGreaterThan(3); // the bergschrund steps down onto the glacier
    for (const f of cr) {
      const lip = terrain.heightLocal(f.s + f.inRun - 1.5, f.lateral), far = terrain.heightLocal(f.s + f.inRun + f.slot! + 1.5, f.lateral);
      expect(terrain.heightLocal(f.s + f.inRun + f.slot! / 2, f.lateral)).toBeLessThan(Math.min(lip, far) - 6); // a real slot
      expect(fp.iceAt(f.s + f.inRun + f.slot! / 2, f.lateral)).toBeGreaterThan(0.9);
      // Its ends pinch shut: a snow bridge beyond them, no hole.
      expect(fp.heightAt(f, f.inRun + f.slot! / 2, f.lateral + f.width / 2 + 1)).toBeGreaterThan(-1);
      expect(fp.landingZone(f, f.s + f.inRun + f.slot! / 2)).toBe('gap');
    }
    for (const f of sr) {
      expect(fp.iceAt(f.s + f.inRun + 1, f.lateral)).toBeGreaterThan(0.6);
      expect(fp.rockFaceAt(f.s + f.inRun + 1, f.lateral)).toBe(0); // ice, not granite
    }
    expect(fp.trees(kg, -1).length).toBe(0);
    for (let c = Math.ceil((kg * 260) / 32); c < Math.floor(((kg + 1) * 260) / 32); c++) expect(fp.rocks(c, -1).length).toBe(0);
    expect(fp.iceAt(kg * 260 - 40, -200)).toBe(0); // only glaciers carry ice
  }, 60000);

  it('the shredverse: booters, kickers, hips and a wall-ride corridor of snow walls you really ride', () => {
    let ks = 0;
    for (let k = 6; k < 60 && !ks; k++) if (fp.freeZone(k, -1) === 'shredverse') ks = k;
    expect(ks).toBeGreaterThan(0);
    const fs = fp.section(ks, -1), count = (kind: string) => fs.filter((f) => f.kind === kind).length;
    expect(count('stepDown')).toBe(3); // booters
    expect(count('tabletop')).toBe(4); // kickers
    expect(count('hip')).toBe(2);
    expect(count('quarter')).toBe(5); // walls
    for (const f of fs) expect(fp.paintAt(f.s + f.inRun - 1, f.lateral)).toBe(0); // snow, never dye
    expect(Math.max(...fs.filter((f) => f.kind === 'stepDown').map((f) => f.height))).toBeGreaterThan(2.5);
    expect(fp.trees(ks, -1).length).toBe(0);
    // The deepest snow on the mountain.
    expect(fp.snowDepth(ks * 260 + 130, -200)).toBeGreaterThan(fp.snowDepth((ks - 1) * 260 + 130, -200) + 0.2);
    // Carve into each wall at an angle: the rider rides up onto its steep face and away again
    // without a fall (straight and flat-based into a 70-degree wall still catches an edge).
    const physics = new SnowboardPhysics(terrain, undefined, new EventBus(), fp, fp);
    for (const f of fs.filter((g) => g.kind === 'quarter')) {
      const s = f.s + 4, line = f.lateral - f.side * 8;
      const a = new Float64Array(2), c = new Float64Array(2), loc = new Float64Array(2);
      spline.toWorldXZ(s, line, a);
      spline.toWorldXZ(s, line + f.side, c);
      const h = spline.heading(s), dx = Math.sin(h), dz = -Math.cos(h), lx = c[0]! - a[0]!, lz = c[1]! - a[1]!;
      const ang = 0.45; // about 25 degrees off the fall line, toward the wall
      physics.reset(a[0]!, a[1]!, dx * Math.cos(ang) + lx * Math.sin(ang), dz * Math.cos(ang) + lz * Math.sin(ang), 13);
      const input = createInput();
      input.edge = 0.4 * f.side; // carving toward the wall
      let up = 0; // how far onto the wall (0 at its foot, the steep face ends at f.inRun)
      for (let i = 0; i < 120 * 2.5 && !physics.state.crashed; i++) {
        physics.step(input, 1 / 120);
        const p = physics.state.position;
        spline.project(p.x, p.z, s, loc);
        up = Math.max(up, (loc[1]! - f.lateral) * f.side + f.width / 2);
      }
      const at = `wall at u=${Math.round(f.s - ks * 260)}`;
      expect(physics.state.crashed, `${at}: ${physics.state.crashReason}`).toBe(false);
      expect(up, at).toBeGreaterThan(f.inRun);
    }
  }, 60000);

  it('powder everywhere: over 90 percent of the surface, knee-deep or more on average', () => {
    let pow = 0, n = 0, depth = 0;
    for (let s = 300; s < 9000; s += 53) for (let l = -700; l <= 700; l += 23) {
      n++; depth += fp.snowDepth(s, l);
      if (fp.surfaceAt(s, l) === 'powder') pow++;
    }
    expect(pow / n).toBeGreaterThan(0.9);
    expect(depth / n).toBeGreaterThan(0.55);
  });

  it('the terrain is continuous across band edges and never climbs down the open fall line', () => {
    for (let s = 300; s < 6000; s += 137) for (const e of [-300, -100, 100, 300]) {
      expect(Math.abs(terrain.heightLocal(s, e - 0.05) - terrain.heightLocal(s, e + 0.05)), `seam s=${s} l=${e}`).toBeLessThan(0.3);
    }
    for (const b of [-1, 0]) for (let s = 900; s < 9000; s += 60) {
      expect(terrain.heightLocal(s + 60, fp.corridorCenter(s + 60, b)), `uphill b=${b} s=${s}`).toBeLessThan(terrain.heightLocal(s, fp.corridorCenter(s, b)));
    }
  }, 60000);

  it('the start stands on the peak over a face that breaks away at once', () => {
    const top = terrain.heightLocal(SPAWN_S, SPAWN_L);
    expect(terrain.heightLocal(SPAWN_S + 300, SPAWN_L)).toBeLessThan(top - 150);
    const w = new Float64Array(2);
    for (let u = 0; u < 80; u += 2) {
      spline.toWorldXZ(SPAWN_S + u, SPAWN_L, w);
      expect(fp.obstacleAt(w[0]!, w[1]!, 1)).toBeNull();
    }
  });

  it('every takeoff has a landing that works at full size: flown at 10, 15 and 20 m/s', () => {
    const cases: string[] = [];
    for (const b of [-1, 0]) for (let k = 1; k <= 20; k++) for (const f of fp.section(k, b)) {
      if (!f.natural || !(['cliff', 'tabletop', 'stepDown', 'hip', 'crevasse'] as string[]).includes(f.kind)) continue;
      // (A crevasse's near wall is sheer and the 1 m heightfield smears it over a cell, so the
      // rider leaves from the snow lip a metre above it.)
      const l = f.lateral, lipS = f.s + f.inRun - (f.kind === 'crevasse' ? 1 : 0.05), cp = Math.cos(spline.pitch(lipS));
      const h = (s: number) => terrain.heightLocal(s, l);
      const slope = (s: number) => (h(s + 0.5) - h(s - 0.5)) / cp;
      for (const v of [10, 15, 20]) {
        const a = Math.atan(slope(lipS - 0.5));
        let x = 0, y = h(lipS), s = lipS;
        const vx = v * Math.cos(a);
        let vy = v * Math.sin(a);
        for (let t = 0; t < 8; t += 0.005) { vy -= 9.81 * 0.005; x += vx * 0.005; y += vy * 0.005; s = lipS + x / cp; if (t > 0.1 && y <= h(s)) break; }
        const gs = slope(s), into = Math.abs((-gs * vx + vy) / Math.hypot(gs, 1));
        if (into > (v === 20 ? 18.9 : 13.5)) cases.push(`b${b} k${k} ${f.kind} h=${f.height.toFixed(1)} v=${v}: ${into.toFixed(1)}`);
      }
    }
    expect(cases).toEqual([]);
  });
});
