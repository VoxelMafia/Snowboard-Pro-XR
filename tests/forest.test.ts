import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { TRACKS, trackNo, trackOn } from '../src/campaign/Tracks';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { makeRoads } from '../src/progress/RoadWorld';
import { ChunkGenerator, type TerrainChunk } from '../src/terrain/ChunkGenerator';
import { type Feature, SPAWN_S } from '../src/terrain/FeaturePlacer';

/** The game's world as tests/glacier.test.ts builds it; `wood` false: its forest side as plain a slope as it was. */
function build(seed: number, wood = true) {
  const world = campaignWorld(seed, true), { spline, features } = world, shape = world.shape!;
  if (!wood) (features as unknown as { woods: null }).woods = null;
  const { roads, pads } = makeRoads(seed, spline, features, features.peaks, SPAWN_S);
  const decorate = (c: TerrainChunk, g: ChunkGenerator): void => { features.decorate(c, g); pads.decorate(c, g); roads.decorate(c, g); world.finish(c, g); };
  const ground = new ChunkGenerator(spline, { seed, decorate, depthAt: (s, l) => features.snowDepth(s, l), surfaceAt: (s, l) => features.surfaceAt(s, l), lipAt: (s, l) => features.lipAt(s, l), seam: shape });
  features.attach(ground);
  return { spline, features, shape, ground };
}
const MID = 599; // the middle band of face 3
/** Sections across the forest side from its top to 10 km down; the first six have a pillow line. */
const SPOTS: [number, number][] = [[2, 0], [8, -4], [12, -4], [11, 4], [12, 0], [4, 4], [3, 0], [9, 5], [20, -5], [30, 6]];

describe('the sunny forest side', () => {
  const w = build(1337), was = build(1337, false), fp = w.features;
  const timber = (k: number, b: number): [number, number, number][] => fp.section(k, b).flatMap((f) => (f.timber ? Array.from({ length: f.timber.length / 3 }, (_, i): [number, number, number] => [f.timber![i * 3]!, f.timber![i * 3 + 1]!, f.timber![i * 3 + 2]!]) : []));
  const lines = SPOTS.flatMap(([k, q]) => fp.section(k, MID + q).filter((f) => f.tiers));

  it('takes no hit and no tunnel away, and leaves the other faces and the campaign\'s tracks as they were', () => {
    const same = (k: number, c: number, wood: boolean): void => {
      const now = fp.section(k, c), old = was.features.section(k, c), at = `section ${k}, band ${c}`;
      expect(now.slice(0, old.length), at).toEqual(old);
      expect(fp.tunnels.tunnels(k, c), at).toEqual(was.features.tunnels.tunnels(k, c));
      for (const f of now.slice(old.length)) expect(wood && f.forest === true && (f.tiers !== undefined || f.timber !== undefined), at).toBe(true);
      if (!wood) expect(fp.trees(k, c), at).toEqual(was.features.trees(k, c));
    };
    for (const [k, q] of SPOTS) same(k, MID + q, true);
    for (const f of [0, 1, 2]) same(6, fp.bandOf(-200 + f * 40000), false);
    TRACKS.forEach((d, n) => {
      if (d.face !== 3) return;
      const t = trackNo(n)!;
      same(Math.floor((t.start + 300) / 260), fp.bandOf(t.centre), false);
      for (let i = 0; i < 12; i++) {
        const s = t.start + 300 + i * 3, l = t.centre + ((i * 7) % 12) * 4 - 22;
        for (const read of ['groundOffset', 'iceAt', 'rockFaceAt', 'snowDepth'] as const) expect(fp[read](s, l), `${read} on track ${n}`).toBe(was.features[read](s, l));
      }
    });
  });

  it('plants its timber off hits, tunnels, tracks and ways out, and leaves the lane open', () => {
    let n = 0, old = 0;
    for (const [k, q] of SPOTS) {
      const b = MID + q, hits = [...fp.section(k - 1, b), ...fp.section(k, b), ...fp.section(k + 1, b)], own = timber(k, b), trees = fp.trees(k, b);
      n += trees.length; old += was.features.trees(k, b).length;
      own.forEach(([s, l, scale], i) => {
        const at = `tree at ${s | 0}, ${l | 0}`;
        for (const f of hits) if (f.kind !== 'glade' && s > f.s - 8 && s < f.s + f.length + 8) expect(Math.abs(l - f.lateral) - f.width / 2, `${at} by a ${f.kind}`).toBeGreaterThan(1.9);
        for (const t of fp.tunnels.tunnels(k, b)) if (s > t.sa - 40 && s < t.sb + 50) expect(Math.abs(l - t.l), `${at} by a tunnel`).toBeGreaterThan(5);
        expect(Math.abs(l - fp.corridorCenter(s, b)), `${at} in the lane`).toBeGreaterThan(8);
        expect(w.shape.wayOff(s, l), at).toBeGreaterThan(8);
        expect(trackOn(s, l), at).toBe(null);
        expect(fp.bandOf(l), at).toBe(b);
        expect(scale, at).toBeGreaterThan(0.8); // (no mushrooms)
        for (let j = 0; j < i; j++) expect(Math.hypot(own[j]![0] - s, own[j]![1] - l), at).toBeGreaterThan(3);
      });
    }
    console.log('trees', n, 'where there were', old, '; pillow lines', lines.length);
    expect(n).toBeGreaterThan(2 * old);
  });

  it('is the same whichever section is asked for first, and as sent over by the mountain thread', () => {
    const other = build(1337).features, some = SPOTS.slice(0, 4);
    for (const [k, q] of [...some].reverse()) other.section(k, MID + q);
    for (const [k, q] of some) { expect(other.section(k, MID + q)).toEqual(fp.section(k, MID + q)); expect(other.trees(k, MID + q)).toEqual(fp.trees(k, MID + q)); }
    const riding = build(1337).features, [k, q] = some[0]!, b = MID + q;
    expect(riding.sectionReady(k, b)).toBe(false);
    riding.adoptSection(k, b, structuredClone(fp.section(k, b)) as Feature[], structuredClone(fp.tunnels.tunnels(k, b)) as never, []);
    expect(riding.sectionReady(k, b)).toBe(true);
    expect(riding.section(k, b)).toEqual(fp.section(k, b));
  }, 60000);

  it('has pillow lines that carry a rider from the first pillow to the open snow below', () => {
    expect(lines.length).toBeGreaterThan(5);
    const bus = new EventBus(), physics = new SnowboardPhysics(w.ground, ARCADE_PHYSICS, bus, fp, fp), a = new Float64Array(2), input = createInput(), rows: string[] = [];
    let falls = 0, rides = 0, through = 0;
    for (const f of lines) for (const side of [-0.25, 0, 0.25]) for (const speed of [6, 10]) {
      const l = f.lateral + side * f.width, h = w.spline.heading(f.s, l);
      w.spline.toWorldXZ(f.s - 5, l, a);
      physics.reset(a[0]!, a[1]!, Math.sin(h), -Math.cos(h), speed);
      let air = 0, t = 0;
      const loc = new Float64Array(2);
      for (; t < 120 * 14 && !physics.state.crashed; t++) {
        physics.step(input, 1 / 120);
        if (!physics.state.grounded) air++;
        w.spline.project(physics.state.position.x, physics.state.position.z, f.s, loc);
        if (loc[0]! > f.s + f.length + 8) { through++; break; }
      }
      rides++;
      if (physics.state.crashed) falls++;
      rows.push(`${f.tiers} tiers ${f.height.toFixed(1)} m at ${f.s | 0}: ${(t / 120).toFixed(1)} s, ${(air / 120).toFixed(1)} s of it in the air${physics.state.crashed ? ` (${physics.state.crashReason})` : ''}`);
    }
    console.log(rows.join('\n'));
    expect(falls).toBeLessThanOrEqual(rides * 0.05);
    expect(through).toBeGreaterThanOrEqual(rides * 0.9);
  }, 60000);

  it('a jump is in the open: no trunk straight above its run-in or straight below its landing', () => {
    const bad: string[] = [];
    let jumps = 0;
    // (section 3 has the jump nobody landed, 44 the one nobody reached)
    for (const [k, b] of [[3, fp.bandOf(119653)], [44, fp.bandOf(121152)], [8, MID - 4], [12, MID - 4], [12, MID], [20, MID - 5], [30, MID + 6]] as const) for (const f of fp.section(k, b)) {
      if (f.runIn === undefined) continue;
      jumps++;
      for (const q of [k - 1, k, k + 1]) for (const t of fp.trees(q, b)) {
        const up = f.s - t.s, down = t.s - f.s - f.length;
        if (Math.abs(t.l - f.lateral) < t.r + 2.5 && up < 40 && down < 48) bad.push(`jump at ${f.s | 0}: trunk ${up > 0 ? `${up | 0} m above` : `${down | 0} m below`}`);
      }
    }
    expect(jumps).toBeGreaterThan(5);
    expect(bad).toEqual([]);
  }, 60000);
});
