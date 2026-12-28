import { Vector3 } from 'three';
import { campaignWorld } from '../../src/campaign/CampaignPlacer';
import { EventBus } from '../../src/core/EventBus';
import { AutoPop } from '../../src/input/AutoPop';
import { GamepadRider } from '../../src/input/GamepadInput';
import type { Trials } from '../../src/dream/Trials';
import { createInput } from '../../src/physics/Biomechanics';
import { DeckGround } from '../../src/living/LiftRails';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../../src/physics/SnowboardPhysics';
import { makeRoads } from '../../src/progress/RoadWorld';
import { ChunkGenerator, type TerrainChunk } from '../../src/terrain/ChunkGenerator';
import { BAND, SPAWN_S } from '../../src/terrain/FeaturePlacer';
import { iceWallPush } from '../../src/terrain/IceWallPush';
import { RockWalls } from '../../src/terrain/RockWalls';
import { tunnelWalls } from '../../src/terrain/TunnelWalls';

const DT = 1 / 120;

/** The free ride's world, as the game builds it: with the dream lines and the halls, or (`trials` empty) without. */
export function rideWorld(trials: Trials = { lines: true, halls: true }, seed = 1337) {
  const world = campaignWorld(seed, true, trials), { spline, features } = world;
  const { roads, pads } = makeRoads(seed, spline, features, features.peaks, SPAWN_S);
  const decorate = (c: TerrainChunk, g: ChunkGenerator): void => { features.decorate(c, g); pads.decorate(c, g); roads.decorate(c, g); world.finish(c, g); };
  const ground: ChunkGenerator = new ChunkGenerator(spline, {
    seed, seam: world.shape, decorate, surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l), lipAt: (s, l) => features.lipAt(s, l),
    floorUnder: (s, l, y, h) => features.tunnels.floorUnder(s, l, y, h, (a, b) => ground.heightLocal(a, b)), tubeSnow: (s, l) => features.tubeSnow(s, l),
  });
  features.attach(ground);
  return { world, spline, features, ground, roads, shape: world.shape! };
}
export type RideWorld = ReturnType<typeof rideWorld>;

/** Something a ride went over: a flight of half a second or more, or a rail. */
export interface Hit { kind: 'air' | 'rail'; s: number; end: number; t: number; long: number; v: number; into: number }
export interface LineRide {
  /** Seconds from the first metre to the last, NaN when it was not reached. */
  time: number; falls: { s: number; l: number; v: number; why: string }[]; hits: Hit[];
  /** Speed every 100 m. */
  pace: number[]; slowest: number;
  /** Furthest off the line while on the snow, m, and where. */
  wide: number; wideAt: number;
  /** When it passed each of `marks`, s. */
  passed: number[];
  /** Speed at the end, m/s, and seconds spent in tunnels. */
  out: number; under: number;
}

/** A pad rider who keeps to `line` (l at every s) from `from` to `to`, m, at whatever speed the snow gives. */
export function rideLine(w: RideWorld, line: (s: number) => number, from: number, to: number, o: { v?: number; pop?: boolean; keep?: number; marks?: readonly number[]; look?: number; hands?: boolean; each?: (s: number, l: number, t: number, st: SnowboardPhysics['state']) => void } = {}): LineRide {
  const { spline, features, ground } = w, floor = new DeckGround(ground), bus = new EventBus(), physics = new SnowboardPhysics(floor, ARCADE_PHYSICS, bus, features, features), st = physics.state, height = (s: number, at: number): number => ground.heightLocal(s, at);
  const rock = floor.rock = physics.ragdoll.rock = new RockWalls(features, spline, height);
  const auto = new AutoPop(); auto.enabled = o.pop ?? true;
  const axes = [0, 0, 0, 0], buttons = Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })), pad = new GamepadRider();
  pad.source = () => ({ axes, buttons, mapping: 'standard', connected: true });
  pad.ride = physics;
  const input = createInput(), loc = new Float64Array(2), v0 = new Vector3();
  const ride: LineRide = { time: NaN, falls: [], hits: [], pace: [], slowest: 99, wide: 0, wideAt: 0, passed: [], out: 0, under: 0 };
  let why = '', into = 0, hint = from, l = line(from), clock = 0;
  bus.on('bail', (e) => { why = e.reason; });
  bus.on('land', (e) => { into = e.impactSpeed; });
  const place = (s: number, at: number, v: number): void => { spline.toWorldXZ(s, at, loc); const h = spline.heading(s, at); physics.reset(loc[0]!, loc[1]!, Math.sin(h), -Math.cos(h), v); };
  place(from, l, o.v ?? 8);
  let atK = -1, atB = 0, off = -1, offS = 0, offV = 0, rail = -1, railS = 0, still = 0;
  for (; clock < 400; clock += DT) {
    spline.project(st.position.x, st.position.z, hint, loc);
    hint = Math.max(0, loc[0]!); l = loc[1]!;
    o.each?.(hint, l, clock, st);
    while (o.marks && ride.passed.length < o.marks.length && hint >= o.marks[ride.passed.length]!) ride.passed.push(clock);
    const v = physics.speed;
    if (hint >= to) { ride.time = clock; ride.out = v; break; }
    still = v < 2 ? still + DT : 0;
    if (st.crashed || still > 4) {
      ride.falls.push({ s: hint, l, v, why: st.crashed ? why : 'stood still' });
      if (ride.falls.length > 25) break;
      const at = st.time; place(hint + 8, line(hint + 8), 9); st.time = at; clock += 1.2; off = rail = -1; still = 0;
      continue;
    }
    const f = spline.heading(hint, l), ahead = (o.look ?? 0.55) * v + 5;
    if (o.hands ?? true) {
      const want = Math.atan2(line(hint + ahead) - l, ahead * Math.cos(spline.pitch(hint))), now = Math.atan2(st.velocity.x * Math.cos(f) + st.velocity.z * Math.sin(f), st.velocity.x * Math.sin(f) - st.velocity.z * Math.cos(f));
      axes[0] = st.grounded ? Math.max(-1, Math.min(1, (want - now) * 3.2)) : 0;
      axes[1] = o.keep && v > o.keep && st.grounded ? 0.8 : 0;
    }
    input.edge = input.foreAft = input.compression = input.pop = input.windup = input.grab = 0;
    pad.apply(DT, input); auto.apply(DT, st, ground, input);
    const was = st.grounded || !!st.rail, wasRail = !!st.rail;
    v0.copy(st.velocity); into = 0;
    physics.step(input, DT);
    if (tunnelWalls(features.tunnels, spline, height, physics.solid, hint)) ride.under += DT;
    else {
      // (walls stand once they are laid with their section, which laying its hits alone does not do: the game lays them ahead, here it happens on the way)
      const k = Math.floor(hint / features.sectionLength), b = Math.round(l / BAND);
      if (k !== atK || b !== atB) { atK = k; atB = b; for (let c = b - 1; c <= b + 1; c++) features.iceWalls(k, c); }
      iceWallPush(features, spline, height, physics.solid, hint);
      rock.hold(physics, hint);
    }
    const on = st.grounded || !!st.rail;
    if (was && !on) { off = clock; offS = hint; offV = v; }
    if (!was && on && off >= 0) { if (clock - off > 0.5) ride.hits.push({ kind: 'air', s: offS, end: hint, t: off, long: clock - off, v: offV, into }); off = -1; }
    if (!wasRail && st.rail) { rail = clock; railS = hint; }
    if (wasRail && !st.rail && rail >= 0) { if (clock - rail > 0.25) ride.hits.push({ kind: 'rail', s: railS, end: hint, t: rail, long: clock - rail, v, into: 0 }); rail = -1; }
    if (st.grounded && Math.abs(l - line(hint)) > ride.wide) { ride.wide = Math.abs(l - line(hint)); ride.wideAt = hint; }
    ride.slowest = clock > 3 ? Math.min(ride.slowest, v) : 99;
    if (ride.pace.length < (hint - from) / 100) ride.pace.push(Math.round(v));
  }
  return ride;
}
