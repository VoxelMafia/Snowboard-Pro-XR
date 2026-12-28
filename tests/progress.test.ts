import { describe, expect, it } from 'vitest';
import { CarRun, STOP_TIME, WANDER } from '../src/progress/CarRun';
import { makeRoads } from '../src/progress/RoadWorld';
import { heliPeaks, MARKS_KM, Progress } from '../src/progress/Progress';
import { LOT_DEPTH, ROAD_HALF } from '../src/progress/Roads';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

function world(seed = 1337, chunkLength?: number) {
  const spline = new SlopeSpline({ seed });
  const features = new FeaturePlacer(seed);
  const peaks = heliPeaks(SPAWN_S, SPAWN_L);
  const { roads, pads } = makeRoads(seed, spline, features, peaks, SPAWN_S);
  const terrain = new ChunkGenerator(spline, {
    seed, ...(chunkLength ? { chunkLength } : {}),
    decorate: (c, g) => { features.decorate(c, g); roads.decorate(c, g); pads.decorate(c, g); },
    surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l),
  });
  return { spline, features, roads, terrain, peaks };
}

/** Milliseconds the processor has worked for this process. */
function worked(): number {
  const { user, system } = (globalThis as unknown as { process: { cpuUsage(): { user: number; system: number } } }).process.cpuUsage();
  return (user + system) / 1000;
}

function memStore() {
  const m = new Map<string, string>();
  return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), m };
}

describe('pass roads', () => {
  const { roads, terrain } = world();

  it('a road crosses the face about every kilometre, as a flat shelf tilted a little outward', () => {
    for (const n of [1, 2, 4, 8]) {
      for (const at of [-420, -260, -200, -90, 30, 175, 640]) {
        // (below a kicker or a natural drop the slope runs on through the road, tests/road-gaps.test.ts: the road is looked at beside it)
        let l = at;
        while (roads.gap!(n, l) > 0) l += 5;
        expect(l - at, `road ${n} at ${at}`).toBeLessThan(80);
        const rs = roads.roadS(n, l);
        expect(Math.abs(rs - (SPAWN_S + n * 1000))).toBeLessThan(70);
        const up = terrain.heightLocal(rs - ROAD_HALF + 0.5, l), down = terrain.heightLocal(rs + ROAD_HALF - 0.5, l);
        // Across the shelf (8 m) it drops less than a metre: a road, not the 33 degree face (5+ m).
        expect(up - down, `road ${n} at ${l}`).toBeGreaterThan(0);
        expect(up - down, `road ${n} at ${l}`).toBeLessThan(1.0);
      }
    }
  });

  it('a pull-out widens the shelf downhill, flat enough to stop on', () => {
    for (const n of [2, 4]) {
      const lot = roads.lotNear(n, SPAWN_L);
      const a = terrain.heightLocal(lot.roadS - ROAD_HALF + 0.5, lot.l);
      const b = terrain.heightLocal(lot.roadS + ROAD_HALF + LOT_DEPTH - 1, lot.l);
      expect(a - b).toBeGreaterThan(0);
      expect((a - b) / (2 * ROAD_HALF + LOT_DEPTH - 1.5)).toBeLessThan(0.09);
      expect(Math.abs(lot.carS - lot.roadS)).toBeLessThan(ROAD_HALF + LOT_DEPTH);
    }
  });

  it('gap kickers rise to a lip above the road\'s uphill edge', () => {
    let checked = 0;
    for (let i = -8; i < 8; i++) {
      const kl = roads.rampL(2, i);
      if (kl === null) continue;
      const rs = roads.roadS(2, kl);
      // (1 m snow cells: the lip's last metre is the wall down to the road.)
      const lip = terrain.heightLocal(rs - ROAD_HALF - 1.2, kl);
      const road = terrain.heightLocal(rs, kl);
      const above = terrain.heightLocal(rs - ROAD_HALF - 3.6, kl);
      expect(lip - road, `kicker ${kl}`).toBeGreaterThan(1.2); // a wall to clear
      expect(lip - above, `kicker ${kl}`).toBeGreaterThan(0.1); // the lip kicks up
      checked++;
    }
    expect(checked).toBeGreaterThan(8);
  });

  it('is a pure function of (s, l): chunk seams and chunk sizes give the same snow', () => {
    const other = world(1337, 50).terrain;
    for (const [s, l] of [[2212, -200], [2207.5, -333], [4190, 12], [3200.3, -199.6], [8215, 400]] as const) {
      expect(other.heightLocal(s, l)).toBeCloseTo(terrain.heightLocal(s, l), 4);
    }
  });

  it('keeps chunk generation cheap', () => {
    const fresh = world(99).terrain;
    // The work done, not the time gone by: beside the whole suite or a running game this process waits for its turn,
    // and that is no slowdown (three times as long by the clock, 2 % more work). All its threads count, so the same
    // room to spare as 4 s by the clock is 6.5 s here.
    const before = worked();
    for (let i = 0; i < 40; i++) fresh.getChunk(Math.floor((SPAWN_S + 2000) / 32) - 20 + i, -1);
    expect(worked() - before).toBeLessThan(6500);
  });
});

describe('the car', () => {
  const { roads } = world();

  it('waits near every mark of the ladder, on a road at or past it', () => {
    const run = new CarRun(roads);
    run.begin(SPAWN_S, SPAWN_L, 1);
    expect(run.stops.map((s) => s.markKm)).toEqual(MARKS_KM);
    run.stops.forEach((st) => {
      const at = roads.roadS(st.road, SPAWN_L) - SPAWN_S;
      expect(at).toBeGreaterThan(st.markKm * 1000 - 100);
      expect(at).toBeLessThan(st.markKm * 1000 + 1100);
    });
    // The first stop is picked at once (within sight of the summit), off to one side of the line.
    const lot = run.stops[0]!.lot!;
    expect(Math.abs(lot.l - SPAWN_L)).toBeLessThan(WANDER + 200);
  });

  it('parks somewhere else every run', () => {
    const lots = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const run = new CarRun(roads);
      run.begin(SPAWN_S, SPAWN_L, seed * 7919);
      lots.add(`${run.stops[0]!.lot!.index}`);
    }
    expect(lots.size).toBeGreaterThan(2);
  });

  it('stopping in the pull-out saves the run; riding across it carries on to the next mark', () => {
    const run = new CarRun(roads);
    run.begin(SPAWN_S, SPAWN_L, 3);
    const lot = run.stops[0]!.lot!;
    // Cruise through the lot at speed: no save, and past the road the car moves on to the 4 km mark.
    for (let s = lot.roadS - 30; s < lot.roadS + 80; s += 0.5) expect(run.update(1 / 60, { s, l: lot.l, speed: 14, grounded: true, crashed: false })).toBeNull();
    expect(run.next).toBe(1);
    // Next run: stop in the lot.
    run.begin(SPAWN_S, SPAWN_L, 3);
    const l2 = run.stops[0]!.lot!;
    let saved = null;
    for (let t = 0; t < STOP_TIME + 0.2 && !saved; t += 1 / 60) saved = run.update(1 / 60, { s: l2.carS - 3, l: l2.l + 2, speed: 0.6, grounded: true, crashed: false });
    expect(saved?.markKm).toBe(2);
    // A crashed rider never saves.
    run.begin(SPAWN_S, SPAWN_L, 3);
    for (let t = 0; t < 2; t += 1 / 60) expect(run.update(1 / 60, { s: l2.carS, l: l2.l, speed: 0, grounded: true, crashed: true })).toBeNull();
  });
});

describe('stoked levels and heli peaks', () => {
  it('climbs the ladder one level per new mark, remembers it, and opens a peak per level', () => {
    const store = memStore();
    const peaks = heliPeaks(SPAWN_S, SPAWN_L);
    const p = new Progress(store, peaks);
    expect(p.level).toBe(0);
    expect(p.heliOpen).toBe(false);
    const r1 = p.save(0, 2050);
    expect(r1).toMatchObject({ levelUp: true, level: 1, heliUnlocked: true });
    expect(r1.unlocked.map((q) => q.id)).toEqual(['tooth']);
    // Saving at a mark already reached banks the run but is no level up.
    expect(p.save(0, 2100)).toMatchObject({ levelUp: false, level: 1, heliUnlocked: false, unlocked: [] });
    // Skipping ahead to 8 km opens everything up to level 3.
    expect(p.save(2, 8200).unlocked.map((q) => q.id)).toEqual(['spines', 'pillows']);
    p.pickPeak('pillows');
    p.pickPeak('alaska'); // locked: ignored
    const again = new Progress(store, peaks);
    expect(again.level).toBe(3);
    expect(again.data.saves).toBe(3);
    expect(again.peak.id).toBe('pillows');
  });

  it('survives a broken save on the device', () => {
    const store = memStore();
    store.set('sbx.progress.v1', '{"level": 99, "peak": 5, "saves": "x"');
    expect(new Progress(store, heliPeaks(SPAWN_S, SPAWN_L)).level).toBe(0);
    store.set('sbx.progress.v1', '{"level": 99, "peak": "alaska"}');
    const p = new Progress(store, heliPeaks(SPAWN_S, SPAWN_L));
    expect(p.level).toBe(MARKS_KM.length);
    expect(p.peak.id).toBe('alaska');
  });

  it('every heli drop stands on a peak: the snow falls away ahead, behind and to both sides', () => {
    const { terrain, peaks } = world();
    for (const p of peaks.filter((q) => q.level > 0)) {
      const h = terrain.heightLocal(p.s, p.l);
      const ahead = terrain.heightLocal(p.s + 12, p.l);
      expect(h - ahead, p.id).toBeGreaterThan(2); // a real drop-in
      expect(h - ahead, p.id).toBeLessThan(14); // ...not a cliff (under ~50 degrees)
      const crest = Math.max(...[-30, -20, -10, 0].map((d) => terrain.heightLocal(p.s + d, p.l)));
      expect(crest - terrain.heightLocal(p.s - 80, p.l), `${p.id} behind`).toBeGreaterThan(0);
      expect(h - terrain.heightLocal(p.s, p.l - 90), `${p.id} left`).toBeGreaterThan(0);
      expect(h - terrain.heightLocal(p.s, p.l + 90), `${p.id} right`).toBeGreaterThan(0);
    }
  });

  it('drops sit between roads, so the car marks still fall on roads', () => {
    const { roads, peaks } = world();
    for (const p of peaks) {
      const n = roads.nearestRoad(p.s);
      const gap = Math.abs(roads.roadS(n, p.l) - p.s);
      if (p.level > 0) expect(gap, p.id).toBeGreaterThan(300);
      const run = new CarRun(roads);
      run.begin(p.s, p.l, 1);
      expect(roads.roadS(run.stops[0]!.road, p.l) - p.s, p.id).toBeGreaterThan(1900);
    }
  });
});
