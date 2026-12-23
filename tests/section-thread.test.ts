import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { heliPeaks } from '../src/progress/Progress';
import { makeRoads } from '../src/progress/RoadWorld';
import { CarSave } from '../src/progress/CarSave';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { KickerRenderer } from '../src/render/KickerRenderer';
import { makeWorld } from '../src/terrain/MountainWorld';
import { MountainClient, type MountainMessage, type SectionMessage } from '../src/terrain/MountainClient';

/** The riding thread's placer, set up as main.ts sets it up. */
function riding(seed: number): FeaturePlacer {
  const spline = new SlopeSpline({ seed });
  const features = new FeaturePlacer(seed);
  const flags = new Map<string, string>();
  const car = new CarSave(seed, spline, features, { get: (k) => flags.get(k) ?? null, set: (k, v) => void flags.set(k, v) }, SPAWN_S);
  const terrain = new ChunkGenerator(spline, {
    seed, decorate: (c, g) => { features.decorate(c, g); car.decorate(c, g); },
    surfaceAt: (s, l) => features.surfaceAt(s, l), lipAt: (s, l) => features.lipAt(s, l), depthAt: (s, l) => features.snowDepth(s, l),
  });
  features.attach(terrain);
  return features;
}

/** The mountain thread's placer, set up as MountainWorker.ts sets it up. */
function mountain(seed: number): FeaturePlacer {
  const spline = new SlopeSpline({ seed });
  const features = new FeaturePlacer(seed);
  const { roads, pads } = makeRoads(seed, spline, features, heliPeaks(SPAWN_S, SPAWN_L), SPAWN_S);
  const ground = new ChunkGenerator(spline, { seed, decorate: (c, g) => { features.decorate(c, g); pads.decorate(c, g); roads.decorate(c, g); }, depthAt: (s, l) => features.snowDepth(s, l) });
  features.attach(ground);
  return features;
}

describe('sections laid out on the mountain thread', () => {
  it('stay with the rider while three faces are wanted at once', () => {
    const features = riding(1), under = [9, 0] as const;
    features.adoptSection(...under, [], []);
    for (let face = 0; face < 3; face++) for (let k = 1; k <= 16; k++) for (let b = -5; b <= 5; b++) features.adoptSection(k, b + face * 200 + 20, [], []);
    expect(features.sectionReady(...under) && features.tunnels.ready(...under)).toBe(true);
  });

  it('are the very sections the riding thread would lay out itself, kickers and all, once sent across', () => {
    for (const seed of [1, 7, 42]) {
      const here = riding(seed), there = mountain(seed), adopted = riding(seed);
      for (const k of [2, 5, 9]) for (const b of [-2, 0, 1, 3]) {
        // (sent across the way postMessage sends it)
        const sent = structuredClone({ list: there.section(k, b), tunnels: there.tunnels.tunnels(k, b) });
        adopted.adoptSection(k, b, sent.list as never, sent.tunnels as never);
        expect(adopted.tunnels.tunnels(k, b)).toEqual(here.tunnels.tunnels(k, b));
        expect(adopted.section(k, b)).toEqual(here.section(k, b));
        expect(adopted.kickers(k, b)).toEqual(here.kickers(k, b));
      }
    }
  }, 120_000);
});

describe('props on the faces', () => {
  it('no snow-capped stumps and no loose granite: only glacier ice lies about as a boulder', () => {
    for (const seed of [1, 7, 42]) {
      const fp = riding(seed);
      for (let k = 2; k < 12; k++) for (let b = -3; b <= 3; b++) expect(fp.section(k, b).filter((f) => f.stump)).toEqual([]);
      for (let c = 2; c < 30; c++) for (let b = -2; b <= 2; b++) for (const r of fp.rocks(c, b)) expect(r.ice === true && !r.stump).toBe(true);
    }
  }, 120_000);
});

describe('the kicker view beside a mountain thread', () => {
  it('waits for far sections instead of laying them out in the middle of a frame, and takes them as they come', () => {
    const here = riding(1337), there = mountain(1337), kickers = here.kickers.bind(here), asked: string[] = [];
    const terrain = (here as unknown as { terrain: ChunkGenerator }).terrain;
    const view = new KickerRenderer(here, terrain, 1, new THREE.Vector4(0, -1, 0, 0), 700, 400, 12);
    here.kickers = (k: number, b: number) => { asked.push(`${k}/${b}`); return kickers(k, b); };
    let alive = true;
    view.waits = () => alive;
    // Standing on a face's edge at the summit, then a step to either side of it.
    for (const l of [SPAWN_L, SPAWN_L - 0.01, SPAWN_L + 5]) view.update(SPAWN_S, l);
    expect(asked).toEqual([]);
    here.adoptSection(2, -1, there.section(2, -1) as never, there.tunnels.tunnels(2, -1) as never);
    view.update(SPAWN_S, SPAWN_L);
    expect(asked[0]).toBe('2/-1');
    expect(here.sectionReady(2, 1)).toBe(false);
    alive = false; // the thread stopped: they are laid out here again
    for (let i = 0; i < 12; i++) view.update(SPAWN_S, SPAWN_L);
    expect(here.sectionReady(2, 1)).toBe(true);
  }, 60_000);
});

describe('ground read far ahead of the rider', () => {
  it('is only ready once its section is laid out too: reading it (a lift, the poles, the car) never lays one out', () => {
    // A stand-in for the mountain thread: it answers when told to.
    const there = mountain(1337), ground = (there as unknown as { terrain: ChunkGenerator }).terrain, jobs: (MountainMessage | SectionMessage)[] = [];
    let answer: (m: unknown) => void = () => undefined;
    const real = globalThis.Worker;
    (globalThis as { Worker: unknown }).Worker = class {
      set onmessage(f: (e: { data: unknown }) => void) { answer = (data) => f({ data }); }
      postMessage(m: MountainMessage | SectionMessage): void { if ('section' in m || 'tile' in m) jobs.push({ ...m }); }
      terminate(): void { /* */ }
    };
    try {
      const here = riding(1337), terrain = (here as unknown as { terrain: ChunkGenerator }).terrain, spline = terrain.spline;
      const client = new MountainClient({ seed: 1337, cell: 1, width: 200, loose: true, grid: { rows: 1, cols: 1, cell: 1, width: 1 } } as never);
      client.serve(terrain);
      client.design(here, spline, 0, 0);
      const s = 2500, l = 60, made: string[] = [], own = here.section.bind(here);
      here.section = (k: number, b: number) => { if (k >= 1 && !here.sectionReady(k, b)) made.push(`${k}/${b}`); return own(k, b); };
      expect(terrain.ask(s, l)).toBe(false);
      // Its snow comes first: still not ready.
      for (const m of jobs.splice(0).filter((j) => 'tile' in j || (jobs.push(j), false)) as MountainMessage[]) answer({ ...m, buffer: ground.getChunk(m.index, m.li).heights.slice().buffer });
      expect(terrain.ask(s, l)).toBe(false);
      for (let round = 0; round < 3; round++) for (const m of jobs.splice(0) as SectionMessage[]) answer({ section: true, k: m.k, b: m.b, list: there.section(m.k, m.b), tunnels: there.tunnels.tunnels(m.k, m.b) });
      expect(terrain.ask(s, l)).toBe(true);
      const built = terrain.syncBuilt;
      expect(terrain.heightLocal(s, l)).toBeCloseTo(ground.heightLocal(s, l), 3);
      expect(made).toEqual([]);
      expect(terrain.syncBuilt).toBe(built);
    } finally { (globalThis as { Worker: unknown }).Worker = real; }
  }, 120_000);
});

describe('crossing a ridge onto a face never ridden', () => {
  it('what its ground reads comes before the far sections of the rider\'s own face, the section above the rider too', () => {
    const w = makeWorld(1337, true), jobs: SectionMessage[] = [], real = globalThis.Worker;
    let answer: (m: unknown) => void = () => undefined;
    (globalThis as { Worker: unknown }).Worker = class {
      set onmessage(f: (e: { data: unknown }) => void) { answer = (data) => f({ data }); }
      postMessage(m: SectionMessage): void { if ('section' in m) jobs.push({ ...m }); }
      terminate(): void { /* */ }
    };
    try {
      const client = new MountainClient({ seed: 1337, cell: 1, width: 200, loose: true, grid: { rows: 1, cols: 1, cell: 1, width: 1 } } as never), fp = w.features;
      client.design(fp, w.spline, 1500, 400);
      // Twenty metres before the ridge, well into a section.
      const s = 1950, l = w.shape!.hold(s, w.shape!.faces[0]!.centre + 19000) - 20, at = new Float64Array(8);
      expect(w.spline.near(s, l, 400, at)).toBe(2);
      const k = Math.floor(at[2]! / fp.sectionLength), b = fp.bandOf(at[3]!), there = (): boolean => [k - 1, k].every((q) => [b - 1, b, b + 1].every((c) => fp.sectionReady(q, c)));
      // (sections without hits: only the order they are asked for in matters here)
      let came = 0;
      while (!there() && came < 200) { client.follow(s, l); for (const m of jobs.splice(0)) { answer({ section: true, k: m.k, b: m.b, list: [], tunnels: [] }); came++; } }
      expect(came).toBeLessThan(60); // (45; 124 while the section above was left to the trees' turn)
    } finally { (globalThis as { Worker: unknown }).Worker = real; }
  }, 60_000);
});
