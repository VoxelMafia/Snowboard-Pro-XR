import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { EventBus } from '../src/core/EventBus';
import type { Trials } from '../src/dream/Trials';
import { AutoPop } from '../src/input/AutoPop';
import { GamepadRider } from '../src/input/GamepadInput';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { type Cave, wayAt } from '../src/terrain/halls/Cave';
import { tunnelWalls } from '../src/terrain/TunnelWalls';

const DT = 1 / 120;

export interface HallRide {
  /** The way ridden out, or '' where the rider never came out by one. */
  way: string;
  /** Did they ride in at all, or past the way in over the snow? */
  went: boolean;
  /** Seconds and speed at the end of the cave, NaN if it was not reached. */
  time: number; out: number;
  slowest: number; falls: string[]; airs: string[]; trace: string[];
}

/** The mountain with its halls, laid once: riders share it. */
export function hallWorld(trials: Trials = { halls: true }) {
  const seed = 1337, world = campaignWorld(seed, true, trials), { spline, features } = world;
  const height = (s: number, l: number): number => terrain.heightLocal(s, l);
  const terrain = new ChunkGenerator(spline, { seed, seam: world.shape, decorate: (c, g) => { features.decorate(c, g); world.finish(c, g); }, surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l), lipAt: (s, l) => features.lipAt(s, l), floorUnder: (s, l, y, h) => features.tunnels.floorUnder(s, l, y, h, height), tubeSnow: (s, l) => features.tubeSnow(s, l) });
  features.attach(terrain);
  return { spline, features, terrain, height };
}

/**
 * Drops a pad rider `above` metres over a hall's way in, `side` metres off its middle and turned `turn` rad to
 * the right, at `v` m/s. `line`: where to steer, m right of the hall's own line at u metres in (null: hands off, all the way).
 * `beyond`: ride on this many metres past the end. `each` is called after every step.
 */
export function rideHall(w: ReturnType<typeof hallWorld>, c: Cave, o: { v: number; side?: number; turn?: number; above?: number; line?: ((u: number) => number) | null; pop?: boolean; trace?: boolean; beyond?: number; each?: (r: { state: typeof SnowboardPhysics.prototype.state; s: number; l: number; inside: boolean }) => void }): HallRide {
  const { spline, features, terrain, height } = w, bus = new EventBus();
  const physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, bus, features, features), st = physics.state;
  const auto = new AutoPop(); auto.enabled = o.pop ?? true;
  const axes = [0, 0, 0, 0], buttons = Array.from({ length: 12 }, () => ({ pressed: false, value: 0 }));
  const pad = new GamepadRider();
  pad.source = () => ({ axes, buttons, mapping: 'standard', connected: true });
  pad.ride = physics;
  const input = createInput(), loc = new Float64Array(2), l0 = c.l + c.ways[0]!.lane.c[0]!;
  let s = c.sa - (o.above ?? 25), l = l0 + (o.side ?? 0);
  const face = spline.heading(s, l);
  spline.toWorldXZ(s, l, loc);
  const dir = face + (o.turn ?? 0);
  physics.reset(loc[0]!, loc[1]!, Math.sin(dir), -Math.cos(dir), o.v);
  const ride: HallRide = { way: '', went: false, time: NaN, out: NaN, slowest: Infinity, falls: [], airs: [], trace: [] };
  let why = '', off = -1, offU = 0, impact = 0, marked = -99;
  bus.on('bail', (e) => { why = e.reason; });
  bus.on('land', (e) => { impact = e.impactSpeed; });
  for (let t = 0; t < 60; t += DT) {
    spline.project(st.position.x, st.position.z, s, loc);
    s = loc[0]!; l = loc[1]!;
    const u = s - c.sa, x = l - c.l, v = physics.speed, under = height(s, l) - st.position.y;
    if (u > 70 && u < 90 && under > 5) ride.went = true;
    if (!ride.went && u > 90) break;
    if (u >= c.len + 4 && !ride.way) { ride.time = t; ride.out = v; ride.way = under < 3 ? c.ways[wayAt(c, c.sa + c.len, l)]!.name : 'under the snow'; }
    if (u >= c.len + 4 + (o.beyond ?? 0)) break;
    if (st.crashed) { ride.falls.push(`${why} u${u.toFixed(0)} x${x.toFixed(1)} v${v.toFixed(1)}`); break; }
    if (u > 5 && v < ride.slowest) ride.slowest = v;
    input.edge = input.foreAft = input.compression = input.pop = input.windup = input.grab = 0;
    if (o.line) {
      const ahead = 0.55 * v + 5, want = Math.atan2(o.line(u + ahead) - x, ahead * Math.cos(spline.pitch(s)));
      const now = Math.atan2(st.velocity.x * Math.cos(face) + st.velocity.z * Math.sin(face), st.velocity.x * Math.sin(face) - st.velocity.z * Math.cos(face));
      axes[0] = st.grounded ? Math.max(-1, Math.min(1, (want - now) * 3.2)) : 0;
    }
    pad.apply(DT, input);
    auto.apply(DT, st, terrain, input);
    const was = st.grounded;
    physics.step(input, DT);
    const inside = tunnelWalls(features.tunnels, spline, height, physics.solid, s);
    o.each?.({ state: st, s, l, inside });
    if (was && !st.grounded) { off = t; offU = u; }
    if (!was && st.grounded && off >= 0) { if (t - off > 0.4) ride.airs.push(`u${offU.toFixed(0)}-${u.toFixed(0)} ${(t - off).toFixed(1)}s hit ${impact.toFixed(1)}`); off = -1; }
    if (o.trace && u - marked >= 10) { marked = u; ride.trace.push(`${t.toFixed(1)}s u${u.toFixed(0)} x${x.toFixed(1)} v${v.toFixed(1)} under ${under.toFixed(1)} ${st.grounded ? 'snow' : 'air'}`); }
  }
  return ride;
}
