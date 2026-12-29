import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvents } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { linkRails, makeRail, type Rail, StaticRails } from '../src/physics/Rails';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { GUARD_HEIGHT, GUARD_MIN, GuardRails } from '../src/progress/GuardRails';
import { makeRoads } from '../src/progress/RoadWorld';
import { GUARDS_IN_VIEW, GuardRailView } from '../src/render/GuardRailView';
import { RailRenderer } from '../src/render/RailRenderer';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SPAWN_S, type Feature, type LineLook } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { rideWorld } from './dream/lineRider';
import { InclinedPlane } from './helpers';
import { Vector3 } from 'three';
import * as THREE from 'three';

function world(seed: number) {
  const spline = new SlopeSpline({ seed });
  const fp = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate });
  terrain.getChunk(0);
  return { spline, fp, terrain };
}

/** Lines of `look` in the first section of `zone` on the faces either side of the start. */
function linesOf(fp: FeaturePlacer, zone: string, look: LineLook) {
  const out: { all: readonly Feature[]; lines: Feature[][] }[] = [];
  for (const b of [-1, 0, 1]) {
    for (let k = 1; k < 120; k++) {
      if (fp.freeZone(k, b) !== zone) continue;
      const all = fp.section(k, b);
      const ids = [...new Set(all.filter((f) => f.line && f.line < 2 ** 44 && f.look === look).map((f) => f.line!))]; // (rails below kickers have their own test)
      if (ids.length === 0) continue; // (a ridge on a headwall has no fence)
      out.push({ all, lines: ids.map((id) => all.filter((f) => f.line === id)) });
      break;
    }
  }
  return out;
}

/** Ride a line hands off from 6 m above its first piece (3 m for a fence row slanting across a sidehill, which pulls a hands-off board away): did it lock on its first piece and slide to the far end without a fall? */
function rideLine(fp: FeaturePlacer, terrain: ChunkGenerator, spline: SlopeSpline, ps: Feature[], speed = 9, ollie = false) {
  const rs = ps.map((p) => fp.railFor(p)!);
  const bus = new EventBus<GameEvents>();
  const physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, bus, fp, fp);
  const w = new Float64Array(2), r0 = rs[0]!;
  const back = ps[0]!.look === 'avyFence' || ps[0]!.look === 'pasture' ? 3 : 6, sk0 = ps[0]!.skew ?? 0;
  spline.toWorldXZ(ps[0]!.s - back, ps[0]!.lateral - sk0 / 2 - sk0 * back / ps[0]!.length, w);
  physics.reset(w[0]!, w[1]!, r0.dir.x, r0.dir.z, speed);
  if (ollie) {
    // (a first bay that starts up a rise is ollied onto: the board comes down on it from just above)
    physics.state.position.set(r0.a.x - r0.dir.x * 0.5, r0.a.y - r0.dir.y * 0.5 + 0.25, r0.a.z - r0.dir.z * 0.5);
    physics.state.velocity.copy(r0.dir).multiplyScalar(speed);
    physics.state.grounded = false;
  }
  const input = createInput();
  input.assist = 1;
  let first = -1, done = false, bails = 0, top = 0;
  bus.on('railLock', (e) => { if (first < 0) first = e.piece!; });
  bus.on('railExit', (e) => { if (e.piece === ps.length - 1 && e.end) done = true; });
  bus.on('bail', () => bails++);
  for (let i = 0; i < 120 * 30 && !physics.state.crashed && !done; i++) {
    physics.step(input, 1 / 120);
    if (physics.state.rail) top = Math.max(top, Math.abs(physics.state.rail.speed));
  }
  return { first, done, bails, top, rs };
}

const SEEDS = [1337, 7, 20261219];

describe('more rail lines: avalanche fences, pasture fence, ropeway cable', () => {
  for (const seed of SEEDS) {
    const { fp, terrain, spline } = world(seed);
    const cases: [string, LineLook, number, number, number, number][] = [
      // zone, look, lines a section, pieces min..max, span min..max (m, down the fall line)
      ['bowl', 'avyFence', 6, 3, 5, 24],
      ['bowl', 'cable', 1, 12, 12, 192],
      ['ridge', 'pasture', 1, 7, 12, 70],
      ['cliffs', 'pasture', 1, 4, 4, 38],
    ];
    for (const [zone, look, count, pmin, pmax, span] of cases) {
      it(`seed ${seed}, ${zone}: ${look} lines are there, clear of every hit, above the snow, and ride end to end`, () => {
        const found = linesOf(fp, zone, look);
        expect(found.length).toBeGreaterThan(0);
        const loc = new Float64Array(2);
        let lines = 0, whole = 0;
        for (const { all, lines: ls } of found) {
          expect(ls.length).toBe(count);
          for (const ps of ls) {
            lines++;
            expect(ps.length).toBeGreaterThanOrEqual(pmin);
            expect(ps.length).toBeLessThanOrEqual(pmax);
            const first = ps[0]!, last = ps[ps.length - 1]!;
            expect(last.s + last.length - first.s).toBeGreaterThanOrEqual(span);
            expect(Math.floor(first.s / 260)).toBe(Math.floor((last.s + last.length - 0.01) / 260));
            for (const p of ps) for (const o of all) {
              // (the pasture fence runs along the ridge's crest and down a cliff band's deck to its lip on purpose; lines never cross other lines or any hit)
              if (o.line === p.line || o.kind === 'glade' || (look === 'pasture' && (o.kind === 'spine' || o.kind === 'rockBand'))) continue;
              const inside = p.s + p.length > o.s - 4 && p.s < o.s + o.length + 4 && Math.abs(p.lateral - o.lateral) < (o.width + p.width) / 2 + 2;
              expect(inside, `${look} at ${p.s.toFixed(0)},${p.lateral.toFixed(0)} in a ${o.kind}${o.look ? ' ' + o.look : ''} at ${o.s.toFixed(0)},${o.lateral.toFixed(0)}`).toBe(false);
            }
            const rs = ps.map((p) => fp.railFor(p)!);
            rs.forEach((r, i) => {
              expect(r.line).toBe(first.line);
              expect(r.next).toBe(i + 1 < rs.length ? rs[i + 1] : null);
              expect(r.dir.y).toBeLessThan(0.25); // (a line keeps its speed: a short rise over a roll is ridden, as `whole` below shows)
              for (let j = 0; j <= 8; j++) {
                const u = j / 8, x = r.a.x + (r.b.x - r.a.x) * u, z = r.a.z + (r.b.z - r.a.z) * u;
                spline.project(x, z, ps[i]!.s, loc);
                expect(r.a.y + (r.b.y - r.a.y) * u - terrain.heightLocal(loc[0]!, loc[1]!)).toBeGreaterThan(0.05);
              }
            });
            if (look === 'cable') {
              // Hung high: pylons 6 m above the snow, its foot let down to 2.5 m.
              spline.project(rs[1]!.b.x, rs[1]!.b.z, ps[1]!.s, loc);
              expect(rs[1]!.b.y - terrain.heightLocal(loc[0]!, loc[1]!)).toBeGreaterThan(5.5);
            }
            // (a first bay that starts up a rise, or stands lifted clear of a bulge in the snow, is ollied onto)
            const rises = fp.railFor(ps[0]!)!.dir.y > -0.05 || (ps[0]!.lift ?? 0) > 0.3;
            const r = rideLine(fp, terrain, spline, ps, 9, rises);
            if (r.first === 0 && r.done && r.bails === 0) whole++;
            if (!rises) expect(r.first, `ridden straight on from the snow (k=${Math.floor(ps[0]!.s / 260)} l=${ps[0]!.lateral.toFixed(0)} dy=${fp.railFor(ps[0]!)!.dir.y.toFixed(2)} bails=${r.bails})`).toBe(0);
            expect(r.top).toBeLessThanOrEqual(Math.max(ARCADE_PHYSICS.railLineMax, 9) + 0.01);
          }
        }
        expect(whole).toBe(lines);
      }, 180000);
    }
  }

  it('nobody rides through an avalanche fence: whoever comes across it, from either side, is held on theirs', () => {
    const { features: fp, ground: terrain } = rideWorld();
    // (those of the open bowls turn a rider aside, the canyon's is hit)
    const bowls = linesOf(fp, 'bowl', 'avyFence').flatMap((o) => o.lines.map((ps) => ps[1] ?? ps[0]!)), canyon = fp.section(45, 399).filter((f) => f.look === 'avyFence' && fp.railFor(f)!.thick > 0);
    expect(bowls.map((f) => fp.railFor(f)!.bare)).not.toContain(true); expect(canyon.map((f) => fp.railFor(f)!.bare)).not.toContain(false);
    expect(bowls.length).toBeGreaterThan(0); expect(canyon.length).toBeGreaterThan(0);
    let tried = 0;
    for (const f of [...bowls, ...canyon]) {
      const r = fp.railFor(f)!, d = Math.hypot(r.dir.x, r.dir.z), ax = -r.dir.z / d, az = r.dir.x / d, mx = (r.a.x + r.b.x) / 2, mz = (r.a.z + r.b.z) / 2;
      // (a bay that is drifted in up to its top beam is ridden over)
      if ((r.a.y + r.b.y) / 2 - terrain.sample(mx, mz, { height: 0, normal: new Vector3(), surface: 'powder' }).height < 0.6) continue;
      tried++;
      for (const from of [-1, 1]) {
        const p = new SnowboardPhysics(terrain, ARCADE_PHYSICS, new EventBus<GameEvents>(), fp, fp), input = createInput();
        p.reset(mx + ax * from * 1.6, mz + az * from * 1.6, -ax * from, -az * from, 8);
        let through = 0;
        for (let i = 0; i < 60 && !p.state.crashed; i++) {
          p.step(input, 1 / 120);
          const x = p.state.position.x - r.a.x, z = p.state.position.z - r.a.z, along = (x * r.dir.x + z * r.dir.z) / d;
          if (along > 0 && along < r.length * d) through = Math.max(through, -(x * ax + z * az) * from);
        }
        expect(through, `fence at s ${f.s.toFixed(0)} l ${f.lateral.toFixed(0)}, from ${from}`).toBeLessThan(0.1);
      }
    }
    expect(tried).toBeGreaterThan(10);
  }, 60000);

  it('nobody rides through a wooden fence either, but where riders come down off a jump it lets them through', () => {
    const { features: fp, ground: terrain } = rideWorld(), solid: Feature[] = [];
    let open = 0;
    // (the sunset side's, the glacier's, the canyon's and the forest's)
    for (const b of [-1, 199, 399, 599]) for (let k = 3; k < 24; k++) for (const c of [b - 1, b, b + 1]) for (const f of fp.section(k, c)) {
      if (f.look !== 'pasture') continue;
      const r = fp.railFor(f)!;
      expect(r.fence).toBe(true);
      if (r.thick > 0) solid.push(f); else open++;
    }
    expect(open).toBeGreaterThan(0); expect(solid.length).toBeGreaterThan(open);
    expect(solid.some((f) => fp.railFor(f)!.bare)).toBe(true);
    let tried = 0, met = 0;
    for (const f of solid) {
      const r = fp.railFor(f)!, d = Math.hypot(r.dir.x, r.dir.z), ax = -r.dir.z / d, az = r.dir.x / d, mx = (r.a.x + r.b.x) / 2, mz = (r.a.z + r.b.z) / 2;
      // (a bay that is drifted in is ridden over)
      if ((r.a.y + r.b.y) / 2 - terrain.sample(mx, mz, { height: 0, normal: new Vector3(), surface: 'powder' }).height < 0.8) continue;
      tried++;
      for (const from of [-1, 1]) {
        const p = new SnowboardPhysics(terrain, ARCADE_PHYSICS, new EventBus<GameEvents>(), fp, fp), input = createInput();
        p.reset(mx + ax * from * 1.6, mz + az * from * 1.6, -ax * from, -az * from, 8);
        let through = 0, over = NaN;
        for (let i = 0; i < 60 && !p.state.crashed && !p.state.rail; i++) {
          p.step(input, 1 / 120);
          const x = p.state.position.x - r.a.x, z = p.state.position.z - r.a.z, along = (x * r.dir.x + z * r.dir.z) / d;
          if (along <= 0 || along >= r.length * d) continue;
          const past = -(x * ax + z * az) * from;
          through = Math.max(through, past);
          if (past > -0.05 && Number.isNaN(over)) over = r.a.y + (r.dir.y * along) / d - p.state.position.y - (p.state.grounded ? p.sinkDistance : 0);
        }
        // (where it hangs high over a dip riders pass under it, and off a steep side they fly over it)
        if (over < 0.36 || over > 1.9) continue;
        expect(through, `fence at s ${f.s.toFixed(0)} l ${f.lateral.toFixed(0)}, from ${from}`).toBeLessThan(0.1);
        met++;
      }
    }
    expect(tried).toBeGreaterThan(20); expect(met).toBeGreaterThan(tried);
  }, 60000);

  it('met at a slant a fence of the canyon is scraped along or slid on, never a fall', () => {
    const { features: fp, ground: terrain } = rideWorld();
    let scraped = 0;
    for (const f of fp.section(45, 399).filter((q) => q.look === 'avyFence' && fp.railFor(q)!.thick > 0)) for (const from of [-1, 1]) {
      const r = fp.railFor(f)!, d = Math.hypot(r.dir.x, r.dir.z), dx = r.dir.x / d, dz = r.dir.z / d, ax = -dz * from, az = dx * from;
      const p = new SnowboardPhysics(terrain, ARCADE_PHYSICS, new EventBus<GameEvents>(), fp, fp), input = createInput(), c = Math.cos(0.44), q = Math.sin(0.44);
      p.reset(r.a.x + dx + ax * 1.2, r.a.z + dz + az * 1.2, dx * c - ax * q, dz * c - az * q, 18);
      // (a bank beside it may turn that into a square hit)
      const v = p.state.velocity;
      if (Math.abs(v.x * ax + v.z * az) > 0.55 * Math.hypot(v.x, v.z)) continue;
      let through = 0, touched = false, rode = false;
      for (let i = 0; i < 36; i++) {
        p.step(input, 1 / 120);
        const x = p.state.position.x - r.a.x, z = p.state.position.z - r.a.z, along = x * dx + z * dz;
        rode ||= p.state.rail !== null;
        touched ||= p.stone.time > 0;
        if (!rode && along > 0 && along < r.length * d) through = Math.max(through, -(x * ax + z * az));
        expect(p.state.crashed, `fence at s ${f.s.toFixed(0)} l ${f.lateral.toFixed(0)}, from ${from}`).toBe(false);
      }
      if (touched && !rode) { scraped++; expect(through).toBeLessThan(0.1); expect(p.speed).toBeGreaterThan(9); }
    }
    expect(scraped).toBeGreaterThan(3);
  }, 60000);

  it('where riders come down off a jump a fence of the canyon lets them through, the rest of it is solid', () => {
    const { features: fp } = rideWorld();
    // (below the jump whose lip lies at s 8012, l 79971; the row beside it is in nobody's way)
    const rows = (l: number): number[] => fp.section(31, 400).filter((f) => f.look === 'avyFence' && f.s > 8080 && f.s < 8130 && Math.abs(f.lateral - l) < 8).map((f) => fp.railFor(f)!.thick);
    expect(rows(79973).length).toBe(5); expect(rows(79973).every((t) => t === 0)).toBe(true);
    expect(fp.section(45, 399).some((f) => f.look === 'avyFence' && fp.railFor(f)!.thick > 0)).toBe(true);
  }, 60000);

  it('drawn: fences, pasture fence and the cable are one mesh a line, the cable with its pylons', () => {
    const { fp } = world(1337);
    const view = new RailRenderer(fp, 10, false);
    const slots = (view as unknown as { slots: { id: number; group: { visible: boolean }; paint: { geometry: THREE.BufferGeometry } }[] }).slots;
    for (const [zone, look] of [['bowl', 'cable'], ['bowl', 'avyFence'], ['ridge', 'pasture']] as const) {
      const ps = linesOf(fp, zone, look)[0]!.lines[0]!;
      for (let i = 0; i < 40; i++) view.update(ps[0]!.s + 2, ps[0]!.lateral);
      const slot = slots.find((s) => s.group.visible && s.id === ps[0]!.id);
      expect(slot, look).toBeDefined();
      const g = slot!.paint.geometry;
      g.computeBoundingBox();
      if (look === 'cable') {
        // Pylon legs reach down to the snow, 6 m under the cable.
        const r = fp.railFor(ps[1]!)!;
        expect(g.boundingBox!.min.y).toBeLessThan(r.b.y - 6);
      }
      expect(g.getAttribute('position').count).toBeGreaterThan(ps.length * 30);
    }
  }, 60000);
});

describe('rail lines: speed cap', () => {
  it('a steep line carries the rider no faster than railLineMax; one got on faster keeps its speed', () => {
    const steep = (v: number) => {
      const pieces = [0, 1, 2, 3, 4, 5].map((i) => makeRail(500 + i, 'rail', new Vector3(0, 0.3 + 0.6 * (-2 - i * 20), -2 - i * 20), new Vector3(0, 0.3 + 0.6 * (-2 - (i + 1) * 20), -2 - (i + 1) * 20)));
      linkRails(5, pieces);
      const p = new SnowboardPhysics(new InclinedPlane(Math.atan(0.6) * 180 / Math.PI), ARCADE_PHYSICS, new EventBus<GameEvents>(), new StaticRails(pieces));
      p.reset(0, 0, 0, -1, v);
      const input = createInput();
      input.assist = 1;
      let top = 0;
      for (let i = 0; i < 120 * 8; i++) { p.step(input, 1 / 120); if (p.state.rail) top = Math.max(top, Math.abs(p.state.rail.speed)); }
      return top;
    };
    const slow = steep(8);
    expect(slow).toBeGreaterThan(ARCADE_PHYSICS.railLineMax - 0.5);
    expect(slow).toBeLessThanOrEqual(ARCADE_PHYSICS.railLineMax + 0.01);
  });
});

describe('guardrails along the pass roads', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}: stretches stand on the road's downhill edge, clear of pull-outs, ${GUARD_HEIGHT} m up, and ride end to end`, () => {
      const spline = new SlopeSpline({ seed });
      const fp = new FeaturePlacer(seed);
      const { roads } = makeRoads(seed, spline, fp, [], SPAWN_S);
      const terrain = new ChunkGenerator(spline, { seed, decorate: (c, g) => { fp.decorate(c, g); roads.decorate(c, g); } });
      const guard = new GuardRails(seed, roads, spline);
      fp.setExtraRails(guard);
      fp.attach(terrain);
      const n = roads.nearestRoad(SPAWN_S + 1000);
      let stretches = 0, ridden = 0;
      const loc = new Float64Array(2);
      for (let i = -3; i <= 3; i++) {
        const g = guard.stretch(n, i);
        if (!g) continue;
        stretches++;
        expect(g.l1 - g.l0).toBeGreaterThanOrEqual(GUARD_MIN - 1);
        for (let l = g.l0; l <= g.l1; l += 2) expect(roads.lotWidth(n, l)).toBe(0);
        for (const r of g.rails) {
          spline.project(r.a.x, r.a.z, roads.roadS(n, g.l0), loc);
          expect(Math.abs(r.a.y - GUARD_HEIGHT - terrain.heightLocal(loc[0]!, loc[1]!))).toBeLessThan(0.3);
          expect(r.line).toBe(g.rails[0]!.line);
          expect(r.id).toBeLessThan(-1);
        }
        g.rails.forEach((r, j) => expect(r.next).toBe(g.rails[j + 1] ?? null));
        // Found by the physics through the features' near().
        const r0 = g.rails[0]!, mid = g.rails[Math.floor(g.rails.length / 2)]!;
        expect(fp.near(mid.a.x, mid.a.z)).toContain(mid);
        // Ride: dropped onto its first piece from just above, hands off, along the road.
        const bus = new EventBus<GameEvents>();
        const physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, bus, fp, fp);
        physics.reset(r0.a.x - r0.dir.x * 0.5, r0.a.z - r0.dir.z * 0.5, r0.dir.x, r0.dir.z, 9);
        physics.state.position.set(r0.a.x - r0.dir.x * 0.5, r0.a.y - r0.dir.y * 0.5 + 0.25, r0.a.z - r0.dir.z * 0.5);
        physics.state.velocity.copy(r0.dir).multiplyScalar(9);
        physics.state.grounded = false;
        const input = createInput();
        input.assist = 1;
        let done = false, locked = false;
        bus.on('railLock', () => { locked = true; });
        bus.on('railExit', (e) => { if (e.end && e.piece === g.rails.length - 1) done = true; });
        for (let k = 0; k < 120 * 12 && !physics.state.crashed && !done; k++) physics.step(input, 1 / 120);
        if (locked && done) ridden++;
      }
      expect(stretches).toBeGreaterThan(2);
      expect(ridden).toBe(stretches);
      // Drawn: one mesh per stretch, at most two.
      const view = new GuardRailView(guard, false);
      const g0 = [-3, -2, -1, 0, 1, 2, 3].map((i) => guard.stretch(n, i)).find((x) => x)!;
      const at = (g0.l0 + g0.l1) / 2;
      for (let k = 0; k < 6; k++) view.update(roads.roadS(n, at) + k * 0.001, at + k * 5, new THREE.Vector3());
      const shown = view.group.children.filter((c) => c.visible);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.length).toBeLessThanOrEqual(GUARDS_IN_VIEW);
    }, 180000);
  }
});

describe('rails below kicker landings (the line map: kicker, landing, then a rail in the same line)', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}: many kickers feed a trunk or fence, clear of every hit, above the snow, ridden end to end`, () => {
      const { fp, terrain, spline } = world(seed);
      const loc = new Float64Array(2);
      let kickers = 0, lines = 0, whole = 0;
      for (const b of [-1, 0, 1]) for (let k = 1; k < 14; k++) {
        if (!fp.freeZone(k, b)) continue;
        const all = fp.section(k, b);
        kickers += all.filter((f) => f.runIn !== undefined && f.id >= 2 ** 43 && f.id < 2 ** 44).length;
        const ids = [...new Set(all.filter((f) => f.line && f.id >= 2 ** 44 && f.id < 2 ** 45).map((f) => f.line!))]; // (from 2 ** 45: the wild layer's lines)
        for (const id of ids) {
          const ps = all.filter((f) => f.line === id);
          lines++;
          const first = ps[0]!, last = ps[ps.length - 1]!;
          // Fed by a kicker: one ends just above it, in the same line.
          expect(all.some((g) => g.runIn !== undefined && Math.abs(g.s + g.length + 3 - first.s) < 0.01 && Math.abs(g.lateral - first.lateral) < 3)).toBe(true);
          expect(Math.floor(first.s / 260)).toBe(Math.floor((last.s + last.length) / 260));
          for (const p of ps) for (const o of all) {
            if (o.line === p.line || o.kind === 'glade' || o.runIn !== undefined && Math.abs(o.s + o.length + 3 - first.s) < 0.01) continue;
            const inside = p.s + p.length > o.s - 3 && p.s < o.s + o.length + 3 && Math.abs(p.lateral - o.lateral) < (o.width + p.width) / 2 + 1;
            expect(inside, `rail at ${p.s.toFixed(0)},${p.lateral.toFixed(0)} in a ${o.kind} at ${o.s.toFixed(0)},${o.lateral.toFixed(0)}`).toBe(false);
          }
          const rs = ps.map((p) => fp.railFor(p)!);
          rs.forEach((r, i) => {
            for (let j = 0; j <= 8; j++) {
              const u = j / 8, x = r.a.x + (r.b.x - r.a.x) * u, z = r.a.z + (r.b.z - r.a.z) * u;
              spline.project(x, z, ps[i]!.s, loc);
              expect(r.a.y + (r.b.y - r.a.y) * u - terrain.heightLocal(loc[0]!, loc[1]!)).toBeGreaterThan(0.05);
            }
          });
          const r = rideLine(fp, terrain, spline, ps, 9, rs[0]!.dir.y > -0.05);
          if (r.done && r.bails === 0) whole++;
        }
      }
      expect(lines, `${kickers} kickers, ${lines} rails below them`).toBeGreaterThanOrEqual(Math.floor(kickers * 0.2));
      expect(whole).toBeGreaterThanOrEqual(Math.ceil(lines * 0.8));
    }, 300000);
  }
});

describe('railyard: long combo lanes of crazy tube rails', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}: four lanes of shaped tube rails with gaps to transfer, above the snow, ridden end to end`, () => {
      const { fp, terrain, spline } = world(seed);
      const loc = new Float64Array(2);
      const found = [...linesOf(fp, 'railyard', 'tubeOrange'), ...linesOf(fp, 'railyard', 'tubePurple')];
      expect(found.length).toBeGreaterThan(0);
      let lanes = 0, whole = 0;
      for (const { lines } of found) for (const ps of lines) {
        lanes++;
        const first = ps[0]!, last = ps[ps.length - 1]!;
        expect(last.s + last.length - first.s, 'a long lane').toBeGreaterThan(120);
        expect(Math.floor(first.s / 260)).toBe(Math.floor((last.s + last.length - 0.01) / 260));
        const rs = ps.map((p) => fp.railFor(p)!);
        let gaps = 0, turn = 0, worst = '';
        rs.forEach((r, i) => {
          expect(r.dir.y, 'a rainbow climbs, never steeply').toBeLessThan(0.35);
          if (i > 0 && !r.prev) gaps++;
          if (r.prev) { const t = Math.acos(Math.min(1, r.dir.dot(r.prev.dir))); if (t > turn) { turn = t; worst = `piece ${i} of ${rs.length}, dy ${r.prev.dir.y.toFixed(2)} -> ${r.dir.y.toFixed(2)}`; } }
          for (let j = 0; j <= 8; j++) {
            const u = j / 8, x = r.a.x + (r.b.x - r.a.x) * u, z = r.a.z + (r.b.z - r.a.z) * u;
            spline.project(x, z, ps[i]!.s, loc);
            expect(r.a.y + (r.b.y - r.a.y) * u - terrain.heightLocal(loc[0]!, loc[1]!)).toBeGreaterThan(0.05);
          }
        });
        expect(gaps, 'transfers').toBeGreaterThanOrEqual(5);
        expect(turn, `no joint sharper than 25 degrees (${worst})`).toBeLessThan(0.44);
        const r = rideLine(fp, terrain, spline, ps, 10, rs[0]!.dir.y > -0.05);
        if (r.done && r.bails === 0) whole++;
      }
      expect(lanes).toBeGreaterThanOrEqual(4);
      expect(whole, `${whole} of ${lanes} lanes ridden whole, hands off`).toBeGreaterThanOrEqual(Math.ceil(lanes * 0.75));
    }, 300000);
  }
});

describe('tube lanes across the mountain: bowls, gullies, the shredverse', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}: lanes stand high enough in places to cruise under, turn smoothly and are ridden end to end`, () => {
      const { fp, terrain, spline } = world(seed);
      const loc = new Float64Array(2);
      let lanes = 0, whole = 0;
      for (const zone of ['bowl', 'gully', 'shredverse']) {
        const found = [...linesOf(fp, zone, 'tubeOrange'), ...linesOf(fp, zone, 'tubePurple')];
        expect(found.length, zone).toBeGreaterThan(0);
        for (const { lines } of found) for (const ps of lines) {
          lanes++;
          const rs = ps.map((p) => fp.railFor(p)!);
          let high = 0, turn = 0;
          rs.forEach((r, i) => {
            expect(r.dir.y).toBeLessThan(0.35);
            if (r.prev) turn = Math.max(turn, Math.acos(Math.min(1, r.dir.dot(r.prev.dir))));
            spline.project(r.b.x, r.b.z, ps[i]!.s, loc);
            const above = r.b.y - terrain.heightLocal(loc[0]!, loc[1]!);
            expect(above).toBeGreaterThan(0.05);
            high = Math.max(high, above);
          });
          expect(high, `${zone}: high enough to cruise under somewhere`).toBeGreaterThan(2.4);
          expect(turn, zone).toBeLessThan(0.44);
          const r = rideLine(fp, terrain, spline, ps, 10, rs[0]!.dir.y > -0.05);
          if (r.done && r.bails === 0) whole++;
        }
      }
      expect(whole, `${whole} of ${lanes} lanes ridden whole, hands off`).toBeGreaterThanOrEqual(Math.ceil(lanes * 0.75));
    }, 300000);
  }
});

describe('a tube is solid at body height', () => {
  it('a rider riding along under a tube at chest height is turned aside, never through it; under a high one they cruise straight on', () => {
    const { fp, terrain, spline } = world(1337);
    const loc = new Float64Array(2), w = new Float64Array(2);
    const found = [...linesOf(fp, 'bowl', 'tubeOrange'), ...linesOf(fp, 'bowl', 'tubePurple')];
    // (the lower of the piece's two ends above the snow)
    const above = (p: Feature): number => {
      const r = fp.railFor(p)!;
      spline.project(r.a.x, r.a.z, p.s, loc);
      const ha = r.a.y - terrain.heightLocal(loc[0]!, loc[1]!);
      spline.project(r.b.x, r.b.z, p.s, loc);
      return Math.min(ha, r.b.y - terrain.heightLocal(loc[0]!, loc[1]!));
    };
    const pieces = found.flatMap((f) => f.lines.flat());
    const ride = (p: Feature): { closest: number; drift: number } => {
      const r = fp.railFor(p)!;
      const physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, new EventBus<GameEvents>(), fp, fp);
      spline.toWorldXZ(p.s + 0.2, p.lateral - (p.skew ?? 0) / 2, w); // (already under it: from further back the lane's lower pieces would be ridden onto)
      physics.reset(w[0]!, w[1]!, r.dir.x, r.dir.z, 8);
      const input = createInput();
      const dh = Math.hypot(r.dir.x, r.dir.z), dx = r.dir.x / dh, dz = r.dir.z / dh;
      let closest = 9, drift = 0;
      for (let i = 0; i < 240 && !physics.state.crashed; i++) {
        physics.step(input, 1 / 120);
        const s = physics.state, px = s.position.x - r.a.x, pz = s.position.z - r.a.z;
        const along = px * dx + pz * dz, side = Math.abs(-px * dz + pz * dx);
        if (along > 0.3 && along < r.length * dh - 0.3) {
          const h = r.a.y + r.dir.y * (along / dh) - s.position.y;
          if (h > 0.6 && h < 1.8) closest = Math.min(closest, side);
          drift = Math.max(drift, side);
        }
      }
      return { closest, drift };
    };
    const mid = pieces.find((p) => { const a = above(p); return a > 0.9 && a < 1.4; })!;
    expect(mid, 'a piece at chest height').toBeDefined();
    const rm = ride(mid);
    expect(rm.closest).toBeGreaterThan(0.38);
    const high = pieces.find((p) => above(p) > 2.6);
    if (high) expect(ride(high).drift, 'cruised straight under').toBeLessThan(0.6);
  }, 120000);
});

describe('a fallen trunk is solid at body height', () => {
  const { fp, terrain, spline } = world(1337), loc = new Float64Array(2), w = new Float64Array(2);
  /** Trunks of the deadfall lines and lone ones, with the height of their middle over the snow. */
  const trunks: { p: Feature; r: Rail; up: number }[] = [];
  for (let k = 2; k < 11; k++) for (let b = -3; b <= 1; b++) for (const p of fp.section(k, b)) {
    if (p.kind !== 'rail' || p.stump || !(p.natural || p.line) || (p.look && p.look !== 'trunk')) continue;
    const r = fp.railFor(p)!, x = (r.a.x + r.b.x) / 2, z = (r.a.z + r.b.z) / 2;
    spline.project(x, z, p.s, loc);
    trunks.push({ p, r, up: (r.a.y + r.b.y) / 2 - terrain.heightLocal(loc[0]!, loc[1]!) });
  }
  /** Sends a rider at the middle of a trunk, `turn` off its line: do they get to the other side of it below its top, and do they get onto it? */
  const send = (r: Rail, turn: number, speed: number): { through: boolean; onto: boolean } => {
    const dh = Math.hypot(r.dir.x, r.dir.z), dx = r.dir.x / dh, dz = r.dir.z / dh, vx = dx * Math.cos(turn) - dz * Math.sin(turn), vz = dz * Math.cos(turn) + dx * Math.sin(turn);
    const physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, new EventBus<GameEvents>(), fp), s = physics.state, input = createInput();
    w[0] = (r.a.x + r.b.x) / 2 - vx * 5; w[1] = (r.a.z + r.b.z) / 2 - vz * 5;
    physics.reset(w[0]!, w[1]!, vx, vz, speed);
    let was = 0, through = false, onto = false;
    for (let i = 0; i < 120 && !s.crashed; i++) {
      physics.step(input, 1 / 120);
      if (s.rail) { onto = true; break; }
      const px = s.position.x - r.a.x, pz = s.position.z - r.a.z, along = px * dx + pz * dz, side = -px * dz + pz * dx;
      const h = r.a.y + r.dir.y * (along / dh) - s.position.y - (s.grounded ? physics.sinkDistance : 0);
      const beside = along > 0.3 && along < r.length * dh - 0.3 && h > 0.45 && h < 1.9;
      if (beside && was * side < 0) through = true;
      was = beside ? side : 0;
    }
    return { through, onto };
  };

  it('nobody rides through one from the side, slowly, fast or slanting', () => {
    const raised = trunks.filter((t) => t.up > 0.6 && t.up < 1.6), bad: string[] = [];
    expect(raised.length).toBeGreaterThan(20);
    for (const { p, r } of raised) for (const [turn, speed] of [[Math.PI / 2, 8], [-Math.PI / 2, 20], [0.8, 14]] as const) if (send(r, turn, speed).through) bad.push(`s=${p.s.toFixed(0)} l=${p.lateral.toFixed(0)} at ${turn.toFixed(1)}`);
    expect(bad).toEqual([]);
  }, 120000);
});
