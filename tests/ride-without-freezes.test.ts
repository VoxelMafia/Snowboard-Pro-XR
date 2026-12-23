import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { Gondola } from '../src/living/Gondola';
import { ChairLift } from '../src/living/ChairLift';
import { Sluff } from '../src/living/Sluff';
import { CarSave } from '../src/progress/CarSave';
import { makeRoads } from '../src/progress/RoadWorld';
import { KickerRenderer } from '../src/render/KickerRenderer';
import { RailRenderer } from '../src/render/RailRenderer';
import { ResortProps } from '../src/render/ResortProps';
import { TunnelProps } from '../src/render/TunnelProps';
import { ChunkGenerator, type TerrainChunk } from '../src/terrain/ChunkGenerator';
import { type Feature, SPAWN_L, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { MountainClient, type MountainMessage, type SectionMessage } from '../src/terrain/MountainClient';
import { TreeCrowns } from '../src/terrain/TreeCrowns';
import { TunnelRails } from '../src/terrain/TunnelRails';
import type { Tunnel } from '../src/terrain/Tunnels';

/** A canvas nobody looks at (the car's and the signs' textures). */
const canvas = (): unknown => {
  const g: unknown = new Proxy({}, {
    get: (_t, k) => k === 'createImageData' || k === 'getImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(4 * w * h) })
      : k === 'measureText' ? () => ({ width: 10 }) : String(k).startsWith('create') ? () => ({ addColorStop: () => undefined }) : () => undefined,
    set: () => true,
  });
  return { width: 0, height: 0, style: {}, getContext: () => g };
};

/**
 * Rides from `from` to `to` at `speed` with a stand-in for the mountain thread that takes `chunkMs` for a chunk and
 * `sectionMs` for a section (ride time, not the test machine's), after `loading` seconds of start picture, and draws every frame what the Quest draws.
 * `pick`: then put down there, as by picking a track in the menu, and ridden from there for two seconds.
 * Returns whatever ground was made in the middle of a frame, by which view and where.
 */
function ride(seed: number, lateral: number | ((s: number) => number), from: number, to: number, speed: number, chunkMs: number, sectionMs: number, loading = 20, mountain = false, pick: { s: number; l: number } | null = null): string[] {
  let clock = 0, busy = 0, answer: (m: unknown) => void = () => undefined;
  const jobs: { m: MountainMessage | SectionMessage; ready: number }[] = [];
  vi.stubGlobal('Worker', class {
    set onmessage(f: (e: { data: unknown }) => void) { answer = (data) => f({ data }); }
    postMessage(m: MountainMessage | SectionMessage): void {
      if (!('section' in m) && !('tile' in m)) return;
      busy = Math.max(busy, clock) + ('section' in m ? sectionMs : chunkMs);
      jobs.push({ m: { ...m }, ready: busy });
    }
    terminate(): void { /* */ }
  });
  try {
    // The mountain thread's mountain, set up as MountainWorker.ts sets it up.
    const there = campaignWorld(seed, mountain), roads = makeRoads(seed, there.spline, there.features, there.features.peaks, SPAWN_S);
    const ground = new ChunkGenerator(there.spline, {
      seed, seam: there.shape, depthAt: (s, l) => there.features.snowDepth(s, l),
      decorate: (c, g) => { there.features.decorate(c, g); roads.pads.decorate(c, g); roads.roads.decorate(c, g); there.finish(c, g); },
    });
    there.features.attach(ground);
    // The riding thread's, as main.ts does.
    const { spline, features, shape, finish } = campaignWorld(seed, mountain), flags = new Map<string, string>();
    const car = new CarSave(seed, spline, features, { get: (k) => flags.get(k) ?? null, set: (k, v) => void flags.set(k, v) }, SPAWN_S);
    const terrain = new ChunkGenerator(spline, {
      seed, seam: shape, decorate: (c: TerrainChunk, g: ChunkGenerator) => { features.decorate(c, g); car.decorate(c, g); finish(c, g); },
      surfaceAt: (s, l) => features.surfaceAt(s, l), lipAt: (s, l) => features.lipAt(s, l), depthAt: (s, l) => features.snowDepth(s, l),
    });
    features.attach(terrain);
    const client = new MountainClient({ seed, cell: 1, width: 200, loose: true, grid: { rows: 1, cols: 1, cell: 1, width: 1 }, mountain } as never);
    client.serve(terrain);
    client.design(features, spline, 26 * 32 + 300, 400);

    vi.stubGlobal('document', { createElement: canvas });
    const lane = typeof lateral === 'number' ? (at: number) => lateral + 25 * Math.sin(at / 60) : lateral;
    let s = from, l = typeof lateral === 'number' ? lateral : lateral(from);
    const origin = new THREE.Vector3(), corridor = (a: number): number => features.corridorCenter(a);
    const rails = new RailRenderer(features, 12, false), kickers = new KickerRenderer(features, terrain, 2, new THREE.Vector4(0, -1, 0, 0), 26 * 32, 400, 12);
    kickers.waits = () => !client.failed;
    const tubes = new TunnelProps(features.tunnels, new TunnelRails(features.extraRailProvider, features.tunnels, spline, (a, b) => terrain.ask(a, b)), terrain, spline, false);
    tubes.laidOut = (s0, s1, l0, l1) => client.laidOut(s0, s1, l0, l1);
    if (mountain) rails.laidOut = tubes.laidOut; // (as MountainViews: on the plain slope asking for that many sections only holds the snow up)
    // (snow set running to either side, faster than the rider: it gets where no snow is made yet)
    const sluff = new Sluff(terrain, 32, 0.3), at = new Float64Array(2);
    car.attach(new THREE.Scene(), terrain, false);
    const resort = new ResortProps({}, false), lift = new ChairLift(terrain, spline, corridor, true), gondola = new Gondola(terrain, spline, corridor, true);
    const views: [string, () => void][] = [
      ['rails', () => rails.update(s, l)], ['kickers', () => kickers.update(s, l)], ['roads and car', () => car.frame(1 / 30, s, l, origin, false)],
      ['tunnels', () => tubes.update(s, l)],
      ['sluff', () => {
        spline.toWorldXZ(s, l, at);
        const h = spline.heading(s);
        for (const side of [-1, 1]) sluff.feed(1 / 30, at[0]!, at[1]!, 60 * Math.sin(h) + side * 90 * Math.cos(h), -60 * Math.cos(h) + side * 90 * Math.sin(h), 1, Math.sin(h) * 0.5, 0.8, -Math.cos(h) * 0.5);
        sluff.update(1 / 30, null, at[0]!, at[1]!, 0, -speed, true);
      }],
      ['resort', () => resort.stream(features, spline, terrain, s, l, origin)], ['lift', () => lift.frame(1 / 30, s, l, origin)], ['gondola', () => gondola.frame(1 / 30, s, l, origin)],
    ];

    const crowns = new TreeCrowns({ project: (x, z, h, out) => spline.project(x, z, h, out), heightAt: (a, b) => terrain.heightLocal(a, b), features });
    if (pick) views.push(['crowns', () => { spline.toWorldXZ(s, l, at); crowns.inside(at[0]!, 1e4, at[1]!); }], ['board', () => { spline.toWorldXZ(s, l, at); features.obstacleAt(at[0]!, at[1]!, 0.4); }]);

    let view = '', riding = false;
    const made: string[] = [], section = features.section.bind(features), tunnels = features.tunnels.tunnels.bind(features.tunnels);
    const note = (what: string): void => { if (riding) made.push(`${view}: ${what} at ${s.toFixed(0)} m`); };
    features.section = (k: number, b: number) => { if (k >= 1 && !features.sectionReady(k, b)) note(`section ${k}/${b}`); return section(k, b); };
    features.tunnels.tunnels = (k: number, b: number) => { if (k >= 1 && !features.tunnels.ready(k, b)) note(`tunnels ${k}/${b}`); return tunnels(k, b); };
    const plant = features.trees.bind(features);
    features.trees = (k: number, b = 0) => { if (k >= 1 && !features.sectionPlanted(k, b)) note(`trees ${k}/${b}`); return plant(k, b); };
    const frame = (): void => {
      clock += 1000 / 30;
      while (jobs.length > 0 && jobs[0]!.ready <= clock) {
        const { m } = jobs.shift()!;
        if ('section' in m) answer(structuredClone({ section: true, k: m.k, b: m.b, list: there.features.section(m.k, m.b) as Feature[], tunnels: there.features.tunnels.tunnels(m.k, m.b) as Tunnel[] }));
        else { new Float32Array(m.buffer).set(ground.getChunk(m.index, m.li).heights); answer(m); }
      }
      ground.evictBefore(s - 640, l, 2400);
      terrain.evictBefore(s - 640, l, 2400);
      view = 'trees';
      client.follow(s, l);
      terrain.prefetch(s, l);
      for (const [name, draw] of views) {
        view = name;
        const built = terrain.syncBuilt;
        draw();
        if (terrain.syncBuilt > built && !pick) note(`${terrain.syncBuilt - built} snow tiles`);
      }
    };
    for (let i = 0; i < loading * 30; i++) frame();
    if (pick) {
      let waited = 0;
      while (!client.there(pick.s, pick.l) && waited++ < 150) frame(); // (5 s: Arrival's patience)
      s = from = pick.s; l = pick.l; to = s + 2 * speed;
      spline.project(...(spline.toWorldXZ(s, l, at), [at[0]!, at[1]!] as const), s, at);
    }
    riding = true;
    for (; s < to; s += speed / 30) { l = lane(s); frame(); }
    return made;
  } finally { vi.unstubAllGlobals(); }
}

describe('drawing the first five kilometres never makes ground', () => {
  it('on the mountain everybody rides', () => {
    expect(ride(1337, SPAWN_L, SPAWN_S, 5000, 33, 25, 110)).toEqual([]);
  }, 240_000);

  it('where guardrails stand far along a road, in sections nobody has asked for', () => {
    expect(ride(42, 0, 3700, 5000, 33, 25, 110)).toEqual([]);
  }, 120_000);

  it('beside a mountain thread three times slower: rails wait for their snow', () => {
    expect(ride(1337, SPAWN_L, SPAWN_S, 900, 33, 75, 330, 10)).toEqual([]);
  }, 120_000);

  it('round the giant mountain, beside a slow mountain thread: trees wait for every tunnel they look at', () => {
    expect(ride(1337, -460, SPAWN_S, 900, 33, 75, 330, 10, true).filter((m) => m.startsWith('trees'))).toEqual([]);
  }, 120_000);

  // Three of the campaign's tracks, one of each kind of ground; all 21 with ALL_TRACKS=1 (a quarter of an hour).
  const all = !!(globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env.ALL_TRACKS;
  it.each(TRACKS.flatMap((d, n) => (all || ['sunset-triple', 'skylight', 'canyon-race'].includes(d.id) ? [[d.id, n] as const] : [])))('down the track %s', (_, n) => {
    const t = trackNo(n)!;
    for (const mountain of [false, true]) expect(ride(1337, (s) => t.centre + t.mid[Math.min(t.count - 1, Math.max(0, Math.round(s - t.from)))]!, t.start, t.finish, 33, 25, 110, 20, mountain), mountain ? 'on the giant mountain' : 'on the plain slope').toEqual([]);
  }, 240_000);

  it.each(TRACKS.map((d, n) => [d.id, n] as const))('picking %s: its start is laid out and planted before the rider is there', (_, n) => {
    const t = trackNo(n)!;
    expect(ride(1337, () => t.centre, SPAWN_S, SPAWN_S, 15, 25, 60, 3, false, { s: t.start, l: t.centre })).toEqual([]);
  }, 120_000);
});
