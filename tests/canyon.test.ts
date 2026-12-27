import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { TRACKS, trackNo, trackOn } from '../src/campaign/Tracks';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { makeRoads } from '../src/progress/RoadWorld';
import { FAR, IceBuffers, IceMesher, NEAR, NEAR_LITE, ROOM } from '../src/render/IceWallView';
import { SANDY } from '../src/render/StoneMaterial';
import { ChunkGenerator, type TerrainChunk } from '../src/terrain/ChunkGenerator';
import { BAND, type Feature, SPAWN_S } from '../src/terrain/FeaturePlacer';
import type { IceBlock } from '../src/terrain/IceWalls';

/** The game's world as tests/glacier.test.ts builds it; `rock` false: its canyon side as plain a slope as it was. */
function build(seed: number, rock = true) {
  const world = campaignWorld(seed, true), { spline, features } = world, shape = world.shape!;
  if (!rock) (features as unknown as { canyon: null }).canyon = null;
  const { roads, pads } = makeRoads(seed, spline, features, features.peaks, SPAWN_S);
  const decorate = (c: TerrainChunk, g: ChunkGenerator): void => { features.decorate(c, g); pads.decorate(c, g); roads.decorate(c, g); world.finish(c, g); };
  const ground = new ChunkGenerator(spline, { seed, decorate, depthAt: (s, l) => features.snowDepth(s, l), surfaceAt: (s, l) => features.surfaceAt(s, l), lipAt: (s, l) => features.lipAt(s, l), seam: shape });
  features.attach(ground);
  return { spline, features, shape, ground };
}
const MID = 399; // the middle band of face 2
/** Sections across the canyon side from its top to 10 km down; the first six have a gorge. */
const SPOTS: [number, number][] = [[8, 0], [12, -1], [12, 1], [9, -7], [11, 6], [15, -7], [3, 1], [4, 0], [9, 0], [30, 5]];
/** How near a block's outline comes to lateral l, m (negative: over it). */
const near = (x: IceBlock, l: number): number => {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < x.plan.length; i += 2) { lo = Math.min(lo, x.l + x.plan[i]!); hi = Math.max(hi, x.l + x.plan[i]!); }
  return Math.max(lo - l, l - hi);
};

describe('the canyon side', () => {
  const w = build(1337), was = build(1337, false), fp = w.features;

  it('takes no hit and no tunnel away, and leaves the other faces and the campaign\'s tracks as they were', () => {
    let hits = 0, rails = 0;
    const same = (k: number, c: number, rock: boolean): void => {
      const now = fp.section(k, c), old = was.features.section(k, c), at = `section ${k}, band ${c}`;
      expect(now.slice(0, old.length), at).toEqual(old);
      expect(fp.tunnels.tunnels(k, c), at).toEqual(was.features.tunnels.tunnels(k, c));
      for (const f of now.slice(old.length)) { expect(rock && f.canyon === true && f.kind === 'rail', at).toBe(true); rails++; }
      if (!rock) expect(fp.iceWalls(k, c), at).toEqual(was.features.iceWalls(k, c));
      hits += old.length;
    };
    for (const [k, q] of SPOTS) same(k, MID + q, true);
    for (const f of [0, 1, 3]) same(6, fp.bandOf(-200 + f * 40000), false);
    TRACKS.forEach((d, n) => {
      if (d.face !== 2) return;
      const t = trackNo(n)!, k = Math.floor((t.start + 300) / 260), c = fp.bandOf(t.centre);
      same(k, c, false);
      for (let i = 0; i < 12; i++) {
        const s = t.start + 300 + i * 3, l = t.centre + ((i * 7) % 12) * 4 - 22;
        for (const read of ['groundOffset', 'iceAt', 'rockFaceAt', 'snowDepth'] as const) expect(fp[read](s, l), `${read} on track ${n}`).toBe(was.features[read](s, l));
      }
      expect(fp.trees(k, c)).toEqual(was.features.trees(k, c));
    });
    console.log('kept', hits, 'hits; pieces of rail added', rails);
    expect(rails).toBeGreaterThan(30);
  });

  it('keeps its walls off hits, rails, tunnels, tracks, trees and ridges, and leaves the lane open', () => {
    let n = 0;
    for (const [k, q] of SPOTS) {
      const b = MID + q, hits = [...fp.section(k - 1, b), ...fp.section(k, b), ...fp.section(k + 1, b), ...fp.section(k, b - 1), ...fp.section(k, b + 1)], T = fp.tunnels.tunnels(k, b), trees = fp.trees(k, b);
      for (const x of fp.iceWalls(k, b).flatMap((o) => o.blocks)) {
        const at = `block at ${x.s | 0}, ${x.l | 0}`;
        n++;
        for (const f of hits) if (f.kind !== 'glade' && x.s > f.s - 8 && x.s < f.s + f.length + 8) expect(near(x, f.lateral) - f.width / 2, `${at} by a ${f.kind}`).toBeGreaterThan(1.5);
        for (const t of T) if (x.s > t.sa - 40 && x.s < t.sb + 50) expect(near(x, t.l), `${at} by a tunnel`).toBeGreaterThan(5);
        for (const t of trees) expect(Math.hypot(t.s - x.s, t.l - x.l), `${at} by a tree`).toBeGreaterThan(Math.min(2, x.r));
        expect(near(x, fp.corridorCenter(x.s, b)), `${at} in the lane`).toBeGreaterThanOrEqual(12);
        expect(w.shape.onRidge(x.s, x.l), at).toBe(false);
        expect(trackOn(x.s, x.l), at).toBe(null);
        expect(x.s - x.r > k * 260 && x.s + x.r < (k + 1) * 260, at).toBe(true);
        // (solid through and through, whichever drawn piece it was gathered into)
        const p = new Float64Array(2);
        w.spline.toWorldXZ(x.s, x.l, p);
        expect(fp.solidAt(p[0]!, p[1]!, 0.4), at).not.toBe(null);
      }
    }
    expect(n).toBeGreaterThan(80);
  });

  it('is the same whichever section is asked for first, and as sent over by the mountain thread', () => {
    const other = build(1337).features, some = SPOTS.slice(0, 4);
    for (const [k, q] of [...some].reverse()) other.iceWalls(k, MID + q);
    for (const [k, q] of some) {
      expect(other.section(k, MID + q)).toEqual(fp.section(k, MID + q));
      expect(other.iceWalls(k, MID + q)).toEqual(fp.iceWalls(k, MID + q));
    }
    const riding = build(1337).features, [k, q] = some[0]!, b = MID + q;
    expect(riding.sectionReady(k, b)).toBe(false);
    riding.adoptSection(k, b, structuredClone(fp.section(k, b)) as Feature[], structuredClone(fp.tunnels.tunnels(k, b)) as never, structuredClone(fp.iceWalls(k, b)) as never);
    expect(riding.sectionReady(k, b)).toBe(true);
    expect(riding.section(k, b)).toEqual(fp.section(k, b));
    expect(riding.iceWalls(k, b)).toEqual(fp.iceWalls(k, b));
  }, 60000);

  it('has rails that can be ridden onto from the snow', () => {
    const bus = new EventBus(), physics = new SnowboardPhysics(w.ground, ARCADE_PHYSICS, bus, fp, fp), a = new Float64Array(2), input = createInput(), rows: string[] = [];
    let lines = 0, ridden = 0, falls = 0;
    for (const [k, q] of SPOTS) for (const f of fp.section(k, MID + q)) if (f.canyon && f.piece === 0) {
      lines++;
      const l = f.lateral - (f.skew ?? 0) / 2, h = w.spline.heading(f.s, l);
      w.spline.toWorldXZ(f.s - 5, l, a);
      physics.reset(a[0]!, a[1]!, Math.sin(h), -Math.cos(h), 12);
      let on = 0;
      for (let i = 0; i < 120 * 6 && !physics.state.crashed; i++) { physics.step(input, 1 / 120); if (physics.state.rail) on++; }
      if (on > 60) ridden++;
      // (nobody holds the balance here: half of the slope's own tubes throw such a rider too)
      if (physics.state.crashed && physics.state.crashReason !== 'railBalance') falls++;
      rows.push(`${f.pieces} pieces at ${f.s | 0}, ${l | 0}: ${(on / 120).toFixed(1)} s${physics.state.crashed ? ` (${physics.state.crashReason})` : ''}`);
    }
    console.log(rows.join('; '));
    expect(ridden).toBeGreaterThan(0.8 * lines);
    expect(falls).toBe(0);
  }, 60000);

  it('is drawn whole within the room there is for a piece', () => {
    const m = new IceMesher(w.ground, w.spline), most = [0, 0, 0];
    for (const [k, q] of SPOTS.slice(0, 5)) for (const x of fp.iceWalls(k, MID + q)) for (const d of [FAR, NEAR_LITE, NEAR] as const) {
      const buf = new IceBuffers(ROOM[d]);
      m.begin(x, buf, d);
      while (!m.step());
      expect(m.dropped, `${x.blocks.length} blocks, detail ${d}`).toBe(0);
      most[d] = Math.max(most[d]!, buf.n / 3);
      for (let i = 0; i < buf.n * 3; i++) if (!Number.isFinite(buf.pos[i]!)) expect.fail('a corner that is no number');
    }
    console.log('most triangles of a piece: afar, headset, desktop:', most.join(', '));
  }, 60000);

  it('is where the snow shader looks for black rock', () => {
    const c = w.shape.faces[2]!.centre;
    expect(SANDY).toEqual([c - 20000, c + 20000]);
    expect(fp.sandy(c)).toBe(true);
    expect(fp.sandy(c + BAND * 150)).toBe(false);
  });
});
