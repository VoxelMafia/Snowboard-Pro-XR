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
  const BUILT = ['whoops', 'bank', 'sideHit', 'box', 'berm', 'stepUp', 'catTrack'];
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
          if (f.kind === 'rail') expect(f.natural, 'a rail out here is a fallen tree').toBe(true);
          // (a backcountry kicker is shovelled from snow on any face: tests/kickers.test.ts)
          // (and the wild layer's snow tables and hips: tests/wild.test.ts)
          if (SNOW_SHAPED.includes(f.kind) && f.runIn === undefined && !f.wild) {
            expect(f.natural, `${f.kind} b=${b} k=${k}`).toBe(true);
            // (a snag kicker is powder drifted against a dead tree: the tree powder world has those)
            expect(fp.freeZone(k, b)).toBe(f.snag ? 'japan' : 'shredverse');
          }
        }
      }
      for (let s = 100; s < 9000; s += 97) for (let l = b * 200 - 100; l < b * 200 + 100; l += 9) {
        expect(fp.groomed(s, l)).toBe(0);
        expect(fp.parkLane(s, l)).toBe(0);
        expect(fp.surfaceAt(s, l)).not.toBe('groomer');
      }
    }
  }, 60000); // (lays every section of 8 faces down to 10 km: slow since the kickers search each face)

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

  it('thirteen worlds: all come round on every face within 5 km and keep coming round evenly, never one twice running', () => {
    for (const b of [-3, -1, 0, 2]) {
      const seen = new Set<string>();
      for (let k = 1; k * 260 < 5000; k++) seen.add(fp.freeZone(k, b)!); // (it took up to 9 km)
      expect(seen.size, `b=${b} first 5 km`).toBe(13);
      // Over 50 km every world gets its share, and each comes back every 3 to 4 km on average, and
      // never more than 10 km away (glacier and shredverse need a rollover, so they can wait longest).
      const count = new Map<string, number>(), last = new Map<string, number>();
      for (let k = 1; k < 200; k++) {
        const z = fp.freeZone(k, b)!;
        expect(z, `b=${b} k=${k}`).not.toBe(fp.freeZone(k + 1, b));
        if (last.has(z)) expect((k - last.get(z)!) * 260, `b=${b} ${z} gap`).toBeLessThan(10000);
        last.set(z, k);
        count.set(z, (count.get(z) ?? 0) + 1);
      }
      expect(Math.min(...count.values()) / Math.max(...count.values()), `b=${b}`).toBeGreaterThan(0.6); // (it was 0.3)
    }
  });

  it('the mountain decides the world: steep worlds on headwalls, tree and pillow worlds on shelves', () => {
    const STEEP = ['spines', 'couloirs', 'cliffs', 'course', 'ridge'], MELLOW = ['pillows', 'japan', 'glades', 'bowl', 'gully', 'railyard'];
    let checked = 0;
    for (const b of [-1, 0, 3]) for (let k = 6; k < 40; k++) {
      const st = fp.stageAt(k * 260 + 130, b * 200), z = fp.freeZone(k, b)!;
      if (st === 'steep') { expect(STEEP, `b=${b} k=${k}`).toContain(z); checked++; }
      if (st === 'mellow') { expect(MELLOW, `b=${b} k=${k}`).toContain(z); checked++; }
      // Headwall-only worlds never sit on a shelf, tree worlds never on a headwall.
      if (st === 'mellow') expect(['spines', 'couloirs'], `b=${b} k=${k}`).not.toContain(z);
      if (st === 'steep') expect(['japan', 'glades', 'pillows'], `b=${b} k=${k}`).not.toContain(z);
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
    // No granite: what lies about on a glacier is ice.
    for (let c = Math.ceil((kg * 260) / 32); c < Math.floor(((kg + 1) * 260) / 32); c++) for (const r of fp.rocks(c, -1)) expect(r.ice).toBe(true);
    expect(fp.iceAt(kg * 260 - 40, -200)).toBe(0); // only glaciers carry ice
  }, 60000);

  it('an icefall: tumbled serac blocks heaped between the lines, every line and landing left clear', () => {
    const at = new Float64Array(2);
    const xz = (s: number, l: number): [number, number] => (spline.toWorldXZ(s, l, at), [at[0]!, at[1]!]);
    let fields = 0;
    for (const b of [-1, 0, 1]) {
      for (let k = 1; k < 60; k++) {
        if (fp.freeZone(k, b) !== 'glacier') continue;
        fields++;
        const blocks = [];
        for (let c = Math.ceil((k * 260) / 32); c < Math.floor(((k + 1) * 260) / 32); c++) blocks.push(...fp.rocks(c, b));
        expect(blocks.length, `glacier b=${b} k=${k}`).toBeGreaterThan(20);
        expect(blocks.some((r) => r.scale > 2.5), 'some house-sized blocks').toBe(true);
        expect(blocks.filter((r) => r.scale < 1.5).length).toBeGreaterThan(blocks.length / 3); // mostly knee to shoulder high
        for (const r of blocks) {
          expect(r.ice).toBe(true);
          // Solid where it stands, and over a small one you can jump.
          expect(fp.obstacleAt(...xz(r.s, r.l), 0.3)).toBe('rock');
          // (over the highest block close by, in this band or the next: they heap up)
          let top = -Infinity;
          for (let c = Math.floor(r.s / 32) - 1; c <= Math.floor(r.s / 32) + 1; c++) for (let bb = b - 1; bb <= b + 1; bb++) {
            for (const o of fp.rocks(c, bb)) if (Math.hypot(o.s - r.s, o.l - r.l) < 9) top = Math.max(top, terrain.heightLocal(o.s, o.l) + o.sy);
          }
          expect(fp.obstacleAt(...xz(r.s, r.l), 0.3, top + 1)).toBeNull();
        }
        // Ride straight down every line of the section: nothing to hit.
        for (const f of fp.section(k, b)) {
          if (f.width > 40 || f.runIn !== undefined) continue; // (a kicker is no line: its footprint is checked below)
          for (let s = k * 260 + 2; s < (k + 1) * 260 - 2; s += 1.5) expect(fp.obstacleAt(...xz(s, f.lateral), 0.4), `line l=${f.lateral.toFixed(0)} s=${s}`).toBeNull();
        }
        // And every feature keeps its footprint (takeoff, landing, pool) clear.
        for (const f of fp.section(k, b)) {
          for (let s = f.s; s < f.s + f.length; s += 2) for (const dl of [-1, 0, 1]) {
            expect(fp.obstacleAt(...xz(s, f.lateral + dl * (f.width / 2)), 0.4)).toBeNull();
          }
        }
      }
    }
    expect(fields).toBeGreaterThan(3);
  }, 120000);

  it('an icefall stays inside the Quest budget: few triangles drawn, a small instance pool', async () => {
    const ctx: unknown = new Proxy({}, { get: () => () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }), set: () => true });
    (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
    const { TerrainRenderer } = await import('../src/render/TerrainRenderer');
    const { QUEST } = await import('../src/vr/QualityProfile');
    const { setModelDetail } = await import('../src/render/Models');
    setModelDetail(false); // (as the Quest build does)
    type Inst = { count: number; instanceMatrix: { count: number }; geometry: { getAttribute(n: string): { count: number }; index: { count: number } | null } };
    const tris = (m: Inst) => m.count * ((m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3);
    let worst = 0, iceWorst = 0, shots = 0;
    for (let k = 1; k < 60 && shots < 4; k++) {
      if (fp.freeZone(k, 0) !== 'glacier') continue;
      shots++;
      const view = new TerrainRenderer(terrain, fp, {
        seed: 11, ahead: QUEST.nearAhead, cell: QUEST.nearCell, visualWidth: QUEST.nearWidth, treesPerChunk: QUEST.nearTrees,
        tileSplit: QUEST.nearTileSplit, rowsPerTile: QUEST.nearRowsPerTile, groundShadows: false,
      });
      // Ride the whole field, down the middle where the blocks heap thickest either side.
      for (let s = k * 260; s < (k + 1) * 260; s += 16) {
        for (let i = 0; i < 6; i++) view.update(s, 0);
        const v = view as unknown as Record<'rocks' | 'rocksFar' | 'iceBlocks' | 'iceBlocksFar', Inst>;
        const drawn = tris(v.rocks) + tris(v.rocksFar) + tris(v.iceBlocks) + tris(v.iceBlocksFar);
        expect(v.iceBlocks.count + v.iceBlocksFar.count).toBeGreaterThan(0);
        worst = Math.max(worst, drawn);
        iceWorst = Math.max(iceWorst, tris(v.iceBlocks) + tris(v.iceBlocksFar));
        // Every boulder pool together: well under a megabyte of instance data (matrix + colour).
        expect(4 * v.rocks.instanceMatrix.count * (16 + 3) * 4).toBeLessThan(1_000_000);
      }
    }
    setModelDetail(true);
    expect(shots).toBeGreaterThan(1);
    expect(iceWorst, 'ice triangles at the busiest point').toBeLessThan(QUEST.maxTriangles * 0.025);
    expect(worst, 'boulder + ice triangles at the busiest point').toBeLessThan(QUEST.maxTriangles * 0.05);
  }, 120000);

  it('Japanese tree powder is a bare white birch wood: solid trunks, every one drawn, lighter than a spruce on Quest', async () => {
    const at = new Float64Array(2);
    let kj = 0;
    for (let k = 6; k < 60 && !kj; k++) if (fp.freeZone(k, 0) === 'japan') kj = k;
    expect(kj).toBeGreaterThan(0);
    const wood = fp.trees(kj, 0), birches = wood.filter((t) => t.birch);
    expect(birches.length).toBeGreaterThan(wood.length * 0.7); // (a dark spruce here and there)
    expect(birches.length).toBeLessThan(wood.length);
    for (const t of birches.slice(0, 20)) {
      spline.toWorldXZ(t.s, t.l, at);
      expect(fp.obstacleAt(at[0]!, at[1]!, 0.3, terrain.heightLocal(t.s, t.l) + 1.5)).toBe('tree');
    }
    // Other worlds keep their spruces.
    for (let k = 6; k < 40; k++) if (fp.freeZone(k, 0) !== 'japan') for (const t of fp.trees(k, 0)) expect(t.birch).toBeFalsy();
    const ctx: unknown = new Proxy({}, { get: () => () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }), set: () => true });
    (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
    const { TerrainRenderer } = await import('../src/render/TerrainRenderer');
    const { birchGeometry, setModelDetail, spruceGeometry } = await import('../src/render/Models');
    const view = new TerrainRenderer(terrain, fp, { seed: 11, ahead: 6, behind: 1, visualWidth: 380, treesPerChunk: 130 });
    const riderS = kj * 260 + 100;
    for (let i = 0; i < 40; i++) view.update(riderS, 0);
    const v = view as unknown as Record<'birches' | 'birchesFar' | 'trees' | 'treesFar', { count: number }>;
    expect(v.birches.count + v.birchesFar.count).toBeGreaterThan(0);
    // On Quest a birch costs fewer triangles than the spruce it replaces, near and far.
    setModelDetail(false);
    const tri = (g: { getAttribute(n: string): { count: number }; index: { count: number } | null }) => (g.index?.count ?? g.getAttribute('position').count) / 3;
    expect(tri(birchGeometry())).toBeLessThan(tri(spruceGeometry()));
    expect(tri(birchGeometry(5, 'far'))).toBeLessThan(tri(spruceGeometry(7, 'far')));
    setModelDetail(true);
  }, 60000);

  it('the pillow world: old-growth timber down both edges, young firs out in the open, and every forest inside the Quest budget', async () => {
    let kp = 0;
    for (let k = 3; k < 60 && !kp; k++) if (fp.freeZone(k, 0) === 'pillows') kp = k;
    expect(kp).toBeGreaterThan(0);
    const wood = fp.trees(kp, 0), glades = fp.section(kp, 0).filter((f) => f.kind === 'glade' && !f.trail); // (a tree trail is the wild layer's)
    expect(glades.length).toBe(2);
    const inTimber = (t: { s: number; l: number }) => glades.some((g) => t.s > g.s && t.s < g.s + g.length && Math.abs(t.l - g.lateral) < g.width / 2);
    const timber = wood.filter(inTimber), open = wood.filter((t) => !inTimber(t));
    expect(timber.length).toBeGreaterThan(60);
    expect(timber.filter((t) => t.scale >= 0.55).every((t) => t.scale >= 1.1)).toBe(true); // (old growth stands tall over its saplings)
    expect(open.filter((t) => t.scale < 0.55).length).toBeGreaterThan(4); // saplings a metre or two out of the snow (fewer where a monster kicker's landing takes the open slope)
    // Quest: no world's forest draws more than a quarter of the triangle budget, wherever you ride.
    const ctx: unknown = new Proxy({}, { get: () => () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }), set: () => true });
    (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
    const { TerrainRenderer } = await import('../src/render/TerrainRenderer');
    const { QUEST } = await import('../src/vr/QualityProfile');
    const { setModelDetail } = await import('../src/render/Models');
    setModelDetail(false);
    type Inst = { count: number; geometry: { getAttribute(n: string): { count: number }; index: { count: number } | null } };
    const tris = (m: Inst) => m.count * ((m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3);
    for (const zone of ['pillows', 'glades', 'japan']) {
      let k = 3;
      while (fp.freeZone(k, 0) !== zone) k++;
      const view = new TerrainRenderer(terrain, fp, {
        seed: 11, ahead: QUEST.nearAhead, cell: QUEST.nearCell, visualWidth: QUEST.nearWidth, treesPerChunk: QUEST.nearTrees,
        tileSplit: QUEST.nearTileSplit, rowsPerTile: QUEST.nearRowsPerTile, groundShadows: false,
      });
      for (let s = k * 260; s < (k + 1) * 260; s += 20) for (const l of [-60, 0, 60]) {
        for (let i = 0; i < 6; i++) view.update(s, l);
        const v = view as unknown as Record<'trees' | 'treesFar' | 'birches' | 'birchesFar', Inst>;
        const drawn = tris(v.trees) + tris(v.treesFar) + tris(v.birches) + tris(v.birchesFar);
        expect(drawn, `${zone} s=${s} l=${l}`).toBeLessThan(QUEST.maxTriangles * 0.25);
      }
    }
    setModelDetail(true);
  }, 300000);

  it('the shredverse: booters, kickers, a hip, a pond skim and a wall-ride corridor of snow walls you really ride', () => {
    let ks = 0;
    for (let k = 6; k < 60 && !ks; k++) if (fp.freeZone(k, -1) === 'shredverse') ks = k;
    expect(ks).toBeGreaterThan(0);
    // (the world's own hits: backcountry kickers come on top, tests/kickers.test.ts)
    const fs = fp.section(ks, -1).filter((f) => f.runIn === undefined), count = (kind: string) => fs.filter((f) => f.kind === kind).length;
    expect(count('stepDown')).toBe(3); // booters
    expect(count('tabletop')).toBe(4); // kickers
    expect(count('hip')).toBe(1);
    expect(count('pond')).toBe(1); // the pond skim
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

  it('burn stumps between the course lines: ollie onto the snow cap and stall, scrape past the trunk slowly, crash into it fast, every one drawn', async () => {
    const { fp, spline, terrain } = world(1337); // (its own mountain: no caches or hints left by other tests)
    let kc = 0;
    for (let k = 3; k < 60 && !kc; k++) if (fp.freeZone(k, -1) === 'course') kc = k;
    expect(kc).toBeGreaterThan(0);
    const stumps = fp.section(kc, -1).filter((f) => f.stump);
    expect(stumps.length).toBeGreaterThanOrEqual(8);
    const bus = new EventBus();
    let locks = 0, crashes = 0, touches = 0;
    bus.on('railLock', () => locks++);
    bus.on('rockTouch', () => touches++);
    bus.on('bail', (e) => { if (e.reason === 'rock') touches++; });
    const physics = new SnowboardPhysics(terrain, undefined, bus, fp, fp);
    const w = new Float64Array(2);
    let stalled = 0, hit = 0, slowCrashes = 0;
    for (const f of stumps) {
      expect(f.kind).toBe('rail');
      expect(f.natural).toBe(true);
      // A stump stands in the open, never in a line's takeoff or landing.
      for (const o of fp.section(kc, -1)) {
        if (o === f || o.kind === 'glade' || o.stump) continue;
        const inside = f.s + f.length > o.s - 4 && f.s < o.s + o.length + 4 && Math.abs(f.lateral - o.lateral) < o.width / 2 + 3;
        expect(inside, `stump at ${f.s.toFixed(0)},${f.lateral.toFixed(0)} in a ${o.kind}`).toBe(false);
      }
      const r = fp.railFor(f)!;
      // Ollie onto the cap, travelling down the fall line.
      let before = locks;
      spline.toWorldXZ(f.s - 0.6, f.lateral, w);
      physics.reset(w[0]!, w[1]!, r.dir.x, r.dir.z, 5);
      physics.state.position.y = r.a.y + 0.25;
      physics.state.grounded = false;
      const input = createInput();
      for (let i = 0; i < 60 && !physics.state.crashed; i++) physics.step(input, 1 / 120);
      if (locks > before) stalled++;
      // Ride straight into the trunk on the snow: slowly the board scrapes round or over it, fast is a crash. (Its cap, above, is clear to fly over.)
      spline.toWorldXZ(f.s + 0.8, f.lateral, w);
      const ground = terrain.heightLocal(f.s + 0.8, f.lateral);
      expect(fp.obstacleAt(w[0]!, w[1]!, 0.3, ground + 0.5)).toBe('rock');
      expect(fp.obstacleAt(w[0]!, w[1]!, 0.3, ground + f.stump! + 0.6)).toBeNull();
      for (const v of [4, 16]) {
        const k0 = touches;
        spline.toWorldXZ(f.s - 1.5, f.lateral, w);
        physics.reset(w[0]!, w[1]!, r.dir.x, r.dir.z, v);
        for (let i = 0; i < 120 && !physics.state.crashed; i++) physics.step(input, 1 / 120);
        if (v === 4) { if (touches > k0) hit++; if (physics.state.crashed) slowCrashes++; }
        else if (physics.state.crashed) crashes++;
      }
    }
    expect(stalled).toBeGreaterThanOrEqual(stumps.length * 0.75);
    expect(hit).toBeGreaterThanOrEqual(stumps.length * 0.75); // (the rest slide past on the cross slope)
    expect(slowCrashes).toBe(0);
    expect(crashes).toBeGreaterThan(0);
    // Drawn: each stump's trunk is in the boulder list the renderer draws.
    for (const f of stumps) {
      const c = Math.floor(f.s / 32);
      expect(fp.rocks(c, -1).some((r) => r.stump && Math.abs(r.l - f.lateral) < 0.01)).toBe(true);
    }
  }, 60000);

  it('fallen trees ride like rails: the board locks onto the trunk and slides it', () => {
    let kj = 0;
    for (let k = 1; k < 60 && !kj; k++) if (fp.freeZone(k, -1) === 'japan') kj = k;
    const logs = fp.section(kj, -1).filter((f) => f.kind === 'rail');
    expect(logs.length).toBeGreaterThanOrEqual(6);
    const bus = new EventBus();
    let locks = 0;
    bus.on('railLock', () => locks++);
    const physics = new SnowboardPhysics(terrain, undefined, bus, fp, fp);
    const w = new Float64Array(2);
    let slid = 0;
    for (const f of logs) {
      const before = locks;
      const r = fp.railFor(f)!;
      expect(r).not.toBeNull();
      // Ollie onto the trunk just above its root end, riding along it (stop once off its tip).
      spline.toWorldXZ(f.s - 1, f.lateral, w);
      physics.reset(w[0]!, w[1]!, r.dir.x, r.dir.z, 7);
      physics.state.position.y = r.a.y + 0.3;
      physics.state.grounded = false;
      const input = createInput();
      for (let i = 0; i < 120 * 1.2 && !physics.state.crashed; i++) physics.step(input, 1 / 120);
      if (locks > before) slid++;
    }
    expect(slid).toBeGreaterThanOrEqual(logs.length / 2);
  }, 60000);

  it('snag kickers: a dead tree leans out beside a powder kicker in the tree powder; you hit its trunk, not the air over the kicker', () => {
    let k = 1;
    while (fp.freeZone(k, 0) !== 'japan') k++;
    const snags = fp.section(k, 0).filter((f) => f.snag);
    expect(snags.length).toBe(2);
    const w = new Float64Array(2);
    for (const f of snags) {
      const sn = fp.snagFor(f)!, foot = fp.snagFoot(f);
      // It stands out of the snow beside the kicker, clear of the line, leaning away from it.
      expect(Math.abs(foot.l - f.lateral)).toBeGreaterThan(f.width / 2 + 1);
      expect(sn.tip.y - sn.base.y).toBeGreaterThan(5);
      spline.toWorldXZ(foot.s, foot.l, w);
      expect(fp.obstacleAt(w[0]!, w[1]!, 0.3, terrain.heightLocal(foot.s, foot.l) + 0.5)).toBe('tree');
      // The kicker's own line is open.
      spline.toWorldXZ(foot.s, f.lateral, w);
      expect(fp.obstacleAt(w[0]!, w[1]!, 0.3, terrain.heightLocal(foot.s, f.lateral) + 0.5)).toBeNull();
    }
  });

  it('open water: a level pond in the glades, glacier and shredverse; skim it at speed, sink if too slow', () => {
    const ponds: { f: ReturnType<typeof fp.section>[number]; z: string; b: number }[] = [];
    let steep = 0;
    for (const z of ['glades', 'glacier', 'shredverse']) {
      let found: (typeof ponds)[number] | undefined;
      for (const b of [-1, 0, 1]) for (let kk = 6; kk < 120 && !found; kk++) {
        if (fp.freeZone(kk, b) !== z) continue;
        const p = fp.section(kk, b).find((g) => g.kind === 'pond')!;
        expect(p, z).toBeTruthy();
        // Water only where the ground can hold it: on a steep face the snow carries straight on.
        if (fp.pondFits(p, terrain)) found = { f: p, z, b };
        else { steep++; expect(fp.waterAt(p.s + p.inRun + p.deck / 2, p.lateral), `${z} on a steep face`).toBe(0); }
      }
      expect(found, z).toBeTruthy();
      ponds.push(found!);
    }
    expect(steep).toBeGreaterThan(0);
    // The game's ground: snow depth on top of the heightfield, and the surface at every point.
    const wet = new ChunkGenerator(spline, { seed: 1337, decorate: fp.decorate, surfaceAt: (s, l) => fp.surfaceAt(s, l), depthAt: (s, l) => fp.snowDepth(s, l) });
    const w = new Float64Array(2);
    for (const { f, z, b } of ponds) {
      const sc = f.s + f.inRun + f.deck / 2;
      // Flat as a mirror across the water, no snow on it, and it really is water.
      const h0 = wet.heightLocal(sc, f.lateral);
      for (const [du, dl] of [[-f.deck * 0.35, 0], [f.deck * 0.35, 0], [0, -f.width * 0.35], [0, f.width * 0.35]] as const) {
        expect(Math.abs(wet.heightLocal(sc + du, f.lateral + dl) - h0), `${z} level`).toBeLessThan(0.05);
      }
      expect(fp.surfaceAt(sc, f.lateral)).toBe('water');
      expect(fp.snowDepth(sc, f.lateral)).toBe(0);
      expect(fp.waterAt(f.s - 1, f.lateral)).toBe(0);
      expect(fp.trees(Math.floor(sc / 260), b).every((tr) => Math.hypot(tr.s - sc, tr.l - f.lateral) > Math.min(f.deck, f.width) / 2)).toBe(true);
      // Skim: run in from the bank at speed and plane right across.
      const go = (speed: number) => {
        const physics = new SnowboardPhysics(wet, undefined, new EventBus(), fp, fp);
        spline.toWorldXZ(f.s + f.inRun - 3, f.lateral, w);
        const h = spline.heading(f.s + f.inRun);
        physics.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), speed);
        const input = createInput();
        const loc = new Float64Array(2);
        let past = false;
        for (let i = 0; i < 120 * 4 && !physics.state.crashed && !past; i++) {
          physics.step(input, 1 / 120);
          spline.project(physics.state.position.x, physics.state.position.z, f.s, loc);
          past = loc[0]! > f.s + f.length + 10; // (across the water and down off its far bank)
        }
        return { past, reason: physics.state.crashReason };
      };
      expect(go(16), `${z} skim`).toEqual({ past: true, reason: null });
      expect(go(3).reason, `${z} stall`).toBe('sink');
    }
  }, 60000);

  it('kept-out ground (the pass roads) gets no features, trees or rocks', () => {
    // A wavy 20 m stripe across the face every kilometre, standing in for the roads' onRoad test.
    const road = (s: number, l: number, m: number) => {
      const u = s - (Math.round(s / 1000) * 1000 + 30 * Math.sin(l / 200));
      return Math.round(s / 1000) >= 1 && Math.abs(u) < 10 + m;
    };
    const w = world(1337);
    w.fp.setKeepOut(road);
    w.terrain.getChunk(0);
    let feats = 0, trees = 0, rocks = 0;
    for (let k = 3; k < 40; k++) for (let b = -2; b <= 2; b++) {
      for (const f of w.fp.section(k, b)) {
        if (f.kind === 'glade') continue;
        feats++;
        for (let u = 0; u <= f.length; u += 2) expect(road(f.s + u, f.lateral, 0), `${f.kind}@${f.s.toFixed(0)}`).toBe(false);
      }
      for (const t of w.fp.trees(k, b)) { trees++; expect(road(t.s, t.l, 0), `tree@${t.s.toFixed(0)}`).toBe(false); }
    }
    for (let c = 0; c < 10000 / w.terrain.chunkLength; c++) for (const r of w.fp.rocks(c, 0)) { rocks++; expect(road(r.s, r.l, 0)).toBe(false); }
    expect(feats).toBeGreaterThan(100); // (the rest of the face is as full as ever)
    expect(trees).toBeGreaterThan(1000);
    expect(rocks).toBeGreaterThan(20);
  }, 60000);

  it('powder everywhere: over 90 percent of the surface, knee-deep or more on average', () => {
    let pow = 0, n = 0, depth = 0;
    for (let s = 300; s < 9000; s += 53) for (let l = -700; l <= 700; l += 23) {
      n++; depth += fp.snowDepth(s, l);
      if (fp.surfaceAt(s, l) === 'powder') pow++;
    }
    expect(pow / n).toBeGreaterThan(0.9);
    expect(depth / n).toBeGreaterThan(0.55);
  }, 60000); // (lays out every section down to 9 km: monster kickers and tube lanes take their time)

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
      // (backcountry kickers are flown in tests/kickers.test.ts)
      if (!f.natural || f.runIn !== undefined || !(['cliff', 'tabletop', 'stepDown', 'hip', 'crevasse'] as string[]).includes(f.kind)) continue;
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
