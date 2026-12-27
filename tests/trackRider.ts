import { Vector3 } from 'three';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import type { Track } from '../src/campaign/TrackBuilder';
import { EventBus } from '../src/core/EventBus';
import { PipeAir } from '../src/campaign/PipeAir';
import { AutoPop } from '../src/input/AutoPop';
import { Autopilot } from '../src/input/Autopilot';
import { GamepadRider } from '../src/input/GamepadInput';
import { SetupCarve } from '../src/input/SetupCarve';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { TrickTracker } from '../src/training/TrickTracker';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import type { SlopeSpline } from '../src/terrain/SlopeSpline';
import { tunnelWalls } from '../src/terrain/TunnelWalls';

const DT = 1 / 120;

export interface TrackRide {
  /** Seconds to the finish line, NaN when it was not reached. */
  time: number;
  falls: { s: number; dl: number; why: string; v: number }[];
  /** Every flight over half a second: where it left the snow, how fast, how long, how far, and how hard it came down (m/s into the snow). */
  airs: { s: number; v: number; air: number; far: number; hit: number; dl: number; land: number }[];
  mean: number; max: number;
  /** Speed at each quarter, m/s, and the furthest off the middle line, m. */
  pace: number[]; wide: number;
  /** Seconds on rails. */
  rail: number;
  /** Trick points, highlight bonus aside. */
  score: number;
}

/** A moment of a ride, after each step (`inside`: in a tunnel). */
export interface RideNow { state: SnowboardPhysics['state']; s: number; l: number; inside: boolean; spline: SlopeSpline; features: ReturnType<typeof campaignWorld>['features']; terrain: ChunkGenerator }

/** A pad rider holding a line down a track: `lane` metres off the middle, tucked (`tuck`) or checking to `keep` m/s. */
export function rideTrack(t: Track, o: { mountain?: boolean; seed?: number; lane?: number; keep?: number; weave?: number; pop?: boolean; style?: boolean; trace?: string[]; /** Thrown tricks: the stick as it is wound up in the crouch here (metres from the start), or null. */ wind?: (s: number) => readonly [number, number] | null; /** Thrown tricks, the thumbs as they are, on the snow and in the air (metres from the start): stick, and jump held; null = just riding. */ hands?: (s: number) => readonly [number, number, boolean] | null; each?: (now: RideNow) => void } = {}): TrackRide {
  const seed = o.seed ?? 1337, world = campaignWorld(seed, o.mountain ?? true), { spline, features } = world, face = spline.heading(t.start, t.centre);
  const terrain = new ChunkGenerator(spline, { seed, seam: world.shape, decorate: (c, g) => { features.decorate(c, g); world.finish(c, g); }, surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l), lipAt: (s, l) => features.lipAt(s, l), floorUnder: (s, l, y, h) => features.tunnels.floorUnder(s, l, y, h, height), tubeSnow: (s, l) => features.tubeSnow(s, l) }), height = (s: number, l: number): number => terrain.heightLocal(s, l);
  features.attach(terrain);
  const bus = new EventBus(), physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, bus, features, features), st = physics.state;
  const help = new PipeAir(spline, terrain), auto = new AutoPop(); auto.enabled = o.pop ?? true;
  const axes = [0, 0, 0, 0], buttons = Array.from({ length: 12 }, () => ({ pressed: false, value: 0 }));
  const pad = new GamepadRider();
  pad.source = () => ({ axes, buttons, mapping: 'standard', connected: true });
  pad.ride = physics;
  pad.throws = !!(o.wind || o.hands);
  const carve = new SetupCarve();
  const input = createInput(), loc = new Float64Array(2), at = new Vector3();
  const mid = (s: number): number => t.centre + t.mid[Math.max(0, Math.min(t.count - 1, Math.round(s - t.from)))]! + (o.lane ?? 0);
  const ride: TrackRide = { time: NaN, falls: [], airs: [], mean: 0, max: 0, pace: [], wide: 0, rail: 0, score: 0 };
  // (`style`: the game's own test rider, who spins and grabs whatever is big enough: what a good run is worth)
  const tricks = new TrickTracker(bus, spline, features), pilot = new Autopilot(physics, spline, features);
  pilot.stylish = true; pilot.line = (s) => mid(s);
  let why = '';
  bus.on('bail', (e) => { why = e.reason; });
  let impact = 0;
  bus.on('land', (e) => { impact = e.impactSpeed; });
  const place = (s: number, v: number): void => {
    spline.toWorldXZ(s, mid(s), loc);
    physics.reset(loc[0]!, loc[1]!, Math.sin(face), -Math.cos(face), v);
  };
  place(t.start, 1);
  let hint = t.start, clock = 0, off = -1, offS = 0, offV = 0, l = mid(t.start), offL = 0;
  for (; clock < 200; clock += DT) {
    spline.project(st.position.x, st.position.z, hint, loc);
    hint = Math.max(0, loc[0]!); l = loc[1]!;
    if (hint >= t.finish) { ride.time = clock; break; }
    if (st.crashed) {
      ride.falls.push({ s: hint - t.start, dl: l - mid(hint), why, v: physics.speed });
      const time = st.time;
      place(hint + 6, 9);
      st.time = time; off = -1;
      if (ride.falls.length > 12) break;
      continue;
    }
    const v = physics.speed, ahead = 0.55 * v + 5;
    // Toward the line ahead: how far the way must bend, as stick.
    const want = Math.atan2(mid(hint + ahead) - l, ahead * Math.cos(spline.pitch(hint))), now = Math.atan2(st.velocity.x * Math.cos(face) + st.velocity.z * Math.sin(face), st.velocity.x * Math.sin(face) - st.velocity.z * Math.cos(face));
    let stick = Math.max(-1, Math.min(1, (want - now) * 3.2));
    if (o.weave) stick = Math.max(-1, Math.min(1, stick + o.weave * Math.sin(clock * 2.1)));
    axes[0] = st.grounded ? stick : 0;
    axes[1] = o.keep && v > o.keep && st.grounded ? 0.8 : 0;
    if (o.keep && v > o.keep && st.grounded && !st.rail) axes[0] = Math.max(-1, Math.min(1, axes[0]! + 0.7 * Math.sin(clock * 3)));
    input.edge = input.foreAft = input.compression = input.pop = input.windup = input.grab = 0;
    const wound = st.grounded || st.rail ? o.wind?.(hint - t.start) : null;
    if (wound) { axes[0] = wound[0]; axes[1] = wound[1]; }
    if (o.wind) { buttons[0]!.pressed = !!wound; buttons[0]!.value = wound ? 1 : 0; }
    const own = o.hands?.(hint - t.start);
    if (own) { axes[0] = own[0]; axes[1] = own[1]; buttons[0]!.pressed = own[2]; buttons[0]!.value = own[2] ? 1 : 0; } else if (o.hands) buttons[0]!.pressed = !!(buttons[0]!.value = 0);
    if (o.style) pilot.sample(DT, input); else pad.apply(DT, input);
    carve.apply(DT, st, input);
    auto.apply(DT, st, terrain, input);
    const was = st.grounded || !!st.rail;
    if (st.grounded) at.copy(st.velocity);
    impact = 0;
    physics.step(input, DT);
    const inside = t.tunnels.length > 0 && tunnelWalls(features.tunnels, spline, height, physics.solid, hint);
    o.each?.({ state: st, s: hint, l, inside, spline, features, terrain });
    if (!st.grounded && !st.crashed) help.step(DT, t, hint, loc[1]!, st.position.y, st.velocity);
    if (!st.crashed) tricks.update(DT, physics.lastCarving, physics.butter);
    if (st.rail) ride.rail += DT;
    const on = st.grounded || !!st.rail;
    if (was && !on) { off = clock; offS = hint; offV = v; offL = l; }
    if (!was && on && off >= 0) {
      if (clock - off > 0.5) ride.airs.push({ s: offS - t.start, v: offV, air: clock - off, far: hint - offS, hit: impact, dl: offL - mid(offS), land: l - mid(hint) });
      off = -1;
    }
    ride.max = Math.max(ride.max, v);
    ride.wide = Math.max(ride.wide, Math.abs(l - mid(hint)));
    const q = Math.floor(((hint - t.start) / (t.finish - t.start)) * 8);
    if (ride.pace.length < q) ride.pace.push(Math.round(v * 10) / 10);
    o.trace?.push(`${clock.toFixed(2)} s=${(hint - t.start).toFixed(0)} dl=${(l - mid(hint)).toFixed(1)} v=${v.toFixed(1)} ${st.rail ? 'rail' : st.grounded ? 'snow' : 'air'} edge=${st.edgeAngle.toFixed(2)}`);
  }
  if (ride.time === ride.time && !st.crashed) tricks.bank(); // (as the game does at the line)
  ride.score = tricks.score;
  ride.mean = (t.finish - t.start) / ride.time;
  return ride;
}
