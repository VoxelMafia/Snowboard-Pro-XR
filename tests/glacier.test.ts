import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { TRACKS, trackNo, trackOn } from '../src/campaign/Tracks';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { makeRoads } from '../src/progress/RoadWorld';
import { ChunkGenerator, type TerrainChunk } from '../src/terrain/ChunkGenerator';
import { BAND, type Feature, type FeaturePlacer, SPAWN_S } from '../src/terrain/FeaturePlacer';
import { iceWallPush } from '../src/terrain/IceWallPush';
import { type IceBlock, inBlocks, pushFromIce } from '../src/terrain/IceWalls';

/** The game's world with the mountain on, attached as MountainWorker.start does it, its ground read as in main.ts. `ice` false: its glacier as plain a slope as it was. */
function build(seed: number, ice = true) {
  const world = campaignWorld(seed, true), { spline, features } = world, shape = world.shape!;
  if (!ice) (features as unknown as { glacier: null }).glacier = null;
  const { roads, pads } = makeRoads(seed, spline, features, features.peaks, SPAWN_S);
  const decorate = (c: TerrainChunk, g: ChunkGenerator): void => { features.decorate(c, g); pads.decorate(c, g); roads.decorate(c, g); world.finish(c, g); };
  const ground = new ChunkGenerator(spline, { seed, decorate, depthAt: (s, l) => features.snowDepth(s, l), surfaceAt: (s, l) => features.surfaceAt(s, l), lipAt: (s, l) => features.lipAt(s, l), seam: shape });
  features.attach(ground);
  return { spline, features, shape, ground };
}
const MID = 199; // the middle band of face 1
const open = (w: ReturnType<typeof build>, k: number, b: number): boolean => !trackOn((k + 0.5) * 260, b * BAND) && !w.shape.onRidge((k + 0.5) * 260, b * BAND);
const blocksOf = (fp: FeaturePlacer, k: number, b: number): IceBlock[] => fp.iceWalls(k, b).flatMap((x) => x.blocks);
/** Sections across the glacier, from its top to 10 km down. */
const SPOTS: [number, number][] = [[1, -1], [4, 0], [6, 0], [6, -6], [8, -7], [10, -4], [16, 4], [19, 0], [29, 5]];
/** Of these, some that get another tunnel and some with a crevasse. */
const MORE: [number, number][] = [[4, 0], [6, -6], [10, -4], [19, 0]], CRACKED: [number, number][] = [[4, 0], [11, -7], [16, 4], [29, 5], [31, 4], [39, -2]];
/** How near a block's outline comes to lateral l, m (negative: over it). */
const near = (x: IceBlock, l: number): number => {
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < x.plan.length; i += 2) { lo = Math.min(lo, x.l + x.plan[i]!); hi = Math.max(hi, x.l + x.plan[i]!); }
  return Math.max(lo - l, l - hi);
};

describe('the glacier', () => {
  const w = build(1337), was = build(1337, false), fp = w.features;

  it('takes no hit and no tunnel away, and leaves the other faces and the campaign\'s tracks as they were', () => {
    let hits = 0, tunnels = 0, more = 0;
    const same = (a: typeof w, b: typeof w, k: number, c: number, ice: boolean): void => {
      const now = a.features.section(k, c), old = b.features.section(k, c), T = a.features.tunnels.tunnels(k, c), O = b.features.tunnels.tunnels(k, c), at = `section ${k}, band ${c}`;
      expect(now.slice(0, old.length), at).toEqual(old);
      expect(T.slice(0, O.length), at).toEqual(O);
      for (const f of now.slice(old.length)) expect(ice && f.glacier === true && f.kind === 'crevasse', at).toBe(true);
      for (const t of T.slice(O.length)) expect(ice && t.more === true, at).toBe(true);
      if (!ice) expect(a.features.iceWalls(k, c).length, at).toBe(0);
      hits += old.length; tunnels += O.length; more += T.length - O.length;
    };
    for (const [k, q] of MORE) same(w, was, k, MID + q, true);
    for (const f of [0, 3]) for (const [k, q] of [[4, 0]] as const) same(w, was, k, fp.bandOf(-200 + f * 40000) + q, false);
    let tracks = 0;
    TRACKS.forEach((d, n) => {
      if (d.face !== 1) return;
      const t = trackNo(n)!, k = Math.floor((t.start + 300) / 260), c = fp.bandOf(t.centre);
      same(w, was, k, c, false);
      for (let i = 0; i < 12; i++) {
        const s = t.start + 300 + i * 3, l = t.centre + ((i * 7) % 12) * 4 - 22;
        // (its snow as laid out, on every track; the ground made of it only on one: that is slow)
        for (const read of ['groundOffset', 'iceAt', 'rockFaceAt', 'snowDepth', ...(tracks === 0 ? ['surfaceHeight' as const] : [])] as const) expect(w.features[read](s, l), `${read} on track ${n}`).toBe(was.features[read](s, l));
      }
      expect(w.features.trees(k, c)).toEqual(was.features.trees(k, c));
      tracks++;
    });
    expect(tracks).toBe(7);
    const x = build(7), y = build(7, false);
    for (const [k, q] of [[8, 0]] as const) same(x, y, k, MID + q, true);
    console.log('kept', hits, 'hits and', tunnels, 'tunnels; tunnels added', more);
    expect(more).toBeGreaterThan(3);
  });

  it('keeps its walls off hits, tunnels, tracks and ridges, and leaves the lane open', () => {
    let n = 0;
    for (const [k, q] of SPOTS) {
      const b = MID + q, hits = [...fp.section(k - 1, b), ...fp.section(k, b), ...fp.section(k + 1, b), ...fp.section(k, b - 1), ...fp.section(k, b + 1)], T = fp.tunnels.tunnels(k, b);
      if (!open(w, k, b)) continue;
      for (const x of blocksOf(fp, k, b)) {
        const at = `block at ${x.s | 0}, ${x.l | 0}`;
        n++;
        // (glades are the ground trees stood on: nothing to ride onto; their trails are lines)
        for (const f of hits) if (f.kind !== 'glade' && x.s > f.s - 8 && x.s < f.s + f.length + 8) expect(near(x, f.lateral) - f.width / 2, `${at} by a ${f.kind}`).toBeGreaterThan(2);
        for (const t of T) if (x.s > t.sa - 40 && x.s < t.sb + 50) expect(near(x, t.l), `${at} by a tunnel`).toBeGreaterThan(5);
        expect(near(x, fp.corridorCenter(x.s, b)), `${at} in the lane`).toBeGreaterThanOrEqual(12.5);
        expect(w.shape.onRidge(x.s, x.l), at).toBe(false);
        for (const [ds, dl] of [[-60, 0], [60, 0], [0, -60], [0, 60]] as const) expect(trackOn(x.s + ds, x.l + dl), at).toBe(null);
        expect(x.s - x.r > k * 260 && x.s + x.r < (k + 1) * 260, at).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(400);
  });

  it('is the same whichever section is asked for first, and as sent over by the mountain thread', () => {
    const other = build(1337).features, some = SPOTS.slice(3, 7);
    for (const [k, q] of [...some].reverse()) { other.iceWalls(k, MID + q); }
    for (const [k, q] of some) {
      const b = MID + q;
      expect(other.section(k, b)).toEqual(fp.section(k, b));
      expect(other.iceWalls(k, b)).toEqual(fp.iceWalls(k, b));
    }
    // A riding thread that lays nothing out: ready once section, tunnels and walls are there.
    const riding = build(1337).features, [k, q] = some[2]!, b = MID + q;
    expect(riding.sectionReady(k, b)).toBe(false);
    riding.adoptSection(k, b, structuredClone(fp.section(k, b)) as Feature[], structuredClone(fp.tunnels.tunnels(k, b)) as never, structuredClone(fp.iceWalls(k, b)) as never);
    expect(riding.sectionReady(k, b)).toBe(true);
    expect(riding.section(k, b)).toEqual(fp.section(k, b));
    expect(riding.iceWalls(k, b)).toEqual(fp.iceWalls(k, b));
  }, 60000);

  it('lets riders at 12, 20 and 28 m/s over its crevasses and lands them softly', () => {
    const found: Feature[] = [];
    for (const [k, q] of CRACKED) for (const f of fp.section(k, MID + q)) if (f.glacier && !found.includes(f)) found.push(f);
    expect(found.length).toBeGreaterThan(3);
    const bus = new EventBus(), physics = new SnowboardPhysics(w.ground, ARCADE_PHYSICS, bus, fp, fp), a = new Float64Array(2), at = new Float64Array(2), input = createInput(), rows: string[] = [];
    let hard = 0, past = false;
    bus.on('land', (e) => { if (past) hard = Math.max(hard, e.impactSpeed); });
    for (const f of found) for (const v of [12, 20, 28]) {
      const lip = f.s + f.inRun, h = w.spline.heading(f.s, f.lateral);
      w.spline.toWorldXZ(f.s - 4, f.lateral, a);
      physics.reset(a[0]!, a[1]!, Math.sin(h), -Math.cos(h), v);
      hard = 0; past = false;
      let deep = -9;
      for (let i = 0; i < 120 * 5 && !physics.state.crashed; i++) {
        physics.step(input, 1 / 120);
        const p = physics.state.position;
        w.spline.project(p.x, p.z, f.s, at);
        past = at[0]! > lip + f.slot!;
        if (at[0]! > lip && !past) deep = Math.max(deep, fp.surfaceHeight(lip + f.slot! + 0.06, at[1]!) - p.y);
        if (at[0]! > f.s + f.length + 5) break;
      }
      const name = `${f.height.toFixed(1)} m at ${f.s | 0}, ${f.lateral | 0}, ${v} m/s`;
      rows.push(`${name}: ${hard.toFixed(1)}`);
      expect(physics.state.crashed, `${name}: ${physics.state.crashReason}`).toBe(false);
      // (over the open slot nobody is lower than its far edge; its ends, where the snow bridges it, are ridden)
      if (Math.abs(at[1]! - f.lateral) < f.width / 2 - 4) expect(deep, name).toBeLessThan(0);
      // (into the slope: 5.4 m/s is a drop of 1.5 m onto a flat)
      expect(hard, name).toBeLessThan(v > 20 ? 7.4 : 5.45);
    }
    console.log('landings, m/s into the snow:', rows.join('; '));
  });

  it('keeps the rider out of an ice wall and lets them slide on along it', () => {
    const [k, q] = [8, -7], b = MID + q, p = new Float64Array(2);
    const height = (s: number, l: number): number => fp.surfaceHeight(s, l);
    // Along its longest wall, 20 m/s down it and 3 m/s into it, from just inside its flank.
    const wall = [...fp.iceWalls(k, b)].sort((m, n) => n.s1 - n.s0 - (m.s1 - m.s0))[0]!, x = wall.blocks[wall.blocks.length >> 1]!;
    const near3 = [...wall.blocks].sort((m, n) => Math.abs(m.s - x.s) - Math.abs(n.s - x.s)).filter((m) => m.h > 0.5 * x.h), up = near3.reduce((m, n) => (n.s < m.s && n.s > x.s - 15 ? n : m)), down = near3.reduce((m, n) => (n.s > m.s && n.s < x.s + 15 ? n : m));
    const ts = down.s - up.s, tl = down.l - up.l, len = Math.hypot(ts, tl), hd = w.spline.heading(x.s, x.l), along = new Vector3(Math.sin(hd), 0, -Math.cos(hd)), aside = new Vector3(Math.cos(hd), 0, Math.sin(hd));
    let l = x.l;
    const inIce = (r: number): boolean => { w.spline.toWorldXZ(x.s, l, p); return fp.solidAt(p[0]!, p[1]!, r, height(x.s, l)) !== null; };
    expect(inIce(0.4)).toBe(true);
    while (inIce(0.05)) l += 0.05; // (its flank)
    const dir = (s: number, side: number): Vector3 => along.clone().multiplyScalar(s).addScaledVector(aside, side);
    const st = { position: new Vector3(p[0]!, height(x.s, l), p[1]!), velocity: dir(ts / len, tl / len).multiplyScalar(20).add(dir(tl / len, -ts / len).multiplyScalar(3)) };
    expect(iceWallPush(fp, w.spline, height, st, x.s)).toBe(true);
    for (let i = 0; i < 4; i++) iceWallPush(fp, w.spline, height, st, x.s);
    expect(iceWallPush(fp, w.spline, height, st, x.s)).toBe(false);
    expect(fp.solidAt(st.position.x, st.position.z, 0.4, st.position.y)).toBe(null);
    expect(st.velocity.length()).toBeGreaterThan(18); // (a graze costs only the speed into the ice)
    // On the plain faces, and high over the wall, there is nothing.
    st.position.y += 80; st.position.x = p[0]!; st.position.z = p[1]!;
    expect(iceWallPush(fp, w.spline, height, st, x.s)).toBe(false);
  }, 30000);

  it('nobody stands with their head in a block that leans out over them', () => {
    const height = (s: number, l: number): number => fp.surfaceHeight(s, l), p = new Float64Array(2), way = new Float64Array(2), at = new Float64Array(2), EYES = 1.55;
    let under = 0;
    for (const [k, q] of SPOTS) for (const walls of [fp.iceWalls(k, MID + q)]) for (const x of walls.flatMap((m) => m.blocks)) for (let a = 0; a < 12; a++) {
      // Just clear of the foot of the wall, the eyes in the ice.
      const s = x.s + (x.r + 0.6) * Math.cos(a * 0.5236), l = x.l + (x.r + 0.6) * Math.sin(a * 0.5236), y = height(s, l);
      if (Math.floor(s / 260) !== k || !inBlocks(walls, s, l, y + EYES, 0, height) || pushFromIce(walls, s, l, y, 0.45, height, way) > 0) continue;
      under++;
      w.spline.toWorldXZ(s, l, p);
      const st = { position: new Vector3(p[0]!, y, p[1]!), velocity: new Vector3() }, was = new Vector3();
      for (let i = 0; i < 90; i++) {
        was.copy(st.position);
        iceWallPush(fp, w.spline, height, st, s);
        expect(st.position.distanceTo(was)).toBeLessThan(0.11); // (aside, never from one place to another)
        w.spline.project(st.position.x, st.position.z, s, at);
        st.position.y = height(at[0]!, at[1]!);
      }
      expect(inBlocks(walls, at[0]!, at[1]!, st.position.y + EYES, 0, height), `at ${s.toFixed(1)}, ${l.toFixed(1)}`).toBe(false);
    }
    expect(under).toBeGreaterThan(3);
  }, 30000);
});
