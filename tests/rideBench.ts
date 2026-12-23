import { Vector3 } from 'three';
import { EventBus } from '../src/core/EventBus';
import { AutoPop } from '../src/input/AutoPop';
import { GamepadRider } from '../src/input/GamepadInput';
import { GazeSteer, type GazeFrame } from '../src/input/GazeSteer';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics, type PhysicsConfig } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';

const DT = 1 / 120, DEG = 180 / Math.PI;

export interface RideOptions {
  s: number;
  l: number;
  seconds?: number;
  seed?: number;
  cfg?: PhysicsConfig;
  /** 'pad': an Xbox stick swung left and right. 'gaze': a head in a headset looking down an S-line. */
  steer?: 'pad' | 'gaze';
  /** Stick travel 0..1 (pad) or how far off the fall line the rider looks, rad (gaze). */
  amp?: number;
  period?: number;
  autoPop?: boolean;
  pop?: Partial<AutoPop>;
  trace?: string[];
  /** One line per air: where, the builds there, and how the snow falls away below the line of the take-off. */
  airLog?: string[];
}

export interface RideReport {
  time: number;
  /** Share of the ride off the snow, number of airs, and how many of those were the automatic jump. */
  air: number; airs: number; pops: number;
  /** Airs under half a second: hops nobody asked for. */
  hops: number;
  longest: number;
  mean: number; max: number; min: number;
  /** Share of the time on the snow with the board more than 8 degrees off its line. */
  skid: number;
  /** How fast the slope under the board tilts as ridden (RMS, deg/s): the shaking of the board. */
  tilt: number;
  /** Change of the board's turn rate (RMS, rad/s^2): the twitching of the steering. */
  yawJerk: number;
  bail: string;
}

const mountains = new Map<number, ReturnType<typeof build>>();
function build(seed: number) {
  const spline = new SlopeSpline({ seed }), features = new FeaturePlacer(seed);
  const terrain = new ChunkGenerator(spline, { seed, decorate: features.decorate, surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l), lipAt: (s, l) => features.lipAt(s, l) });
  return { spline, features, terrain };
}
/** One mountain for all rides on a seed: laying it again for every ride was most of their time. */
function mountain(seed: number): ReturnType<typeof build> {
  let m = mountains.get(seed);
  if (!m) mountains.set(seed, m = build(seed));
  return m;
}

/** Ride the real mountain the way the game does (terrain, depth, arcade physics, automatic jumps), minus trees and rocks. */
export function rideBench(o: RideOptions): RideReport {
  const seed = o.seed ?? 1337, seconds = o.seconds ?? 60;
  const { spline, features, terrain } = mountain(seed);
  const bus = new EventBus();
  const physics = new SnowboardPhysics(terrain, o.cfg ?? ARCADE_PHYSICS, bus);
  const st = physics.state;
  const pop = new AutoPop();
  Object.assign(pop, o.pop);
  pop.enabled = o.autoPop ?? true;
  let bail = '';
  bus.on('bail', (e) => { bail = e.reason; });

  const axes = [0, 0, 0, 0];
  const buttons = Array.from({ length: 12 }, () => ({ pressed: false, value: 0 }));
  const pad = new GamepadRider();
  pad.source = () => ({ axes, buttons, mapping: 'standard', connected: true });
  pad.ride = physics;
  const gaze = new GazeSteer();
  const frame: GazeFrame = { gazeYaw: 0, travelYaw: 0, boardYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 0 };
  const input = createInput();
  const loc = new Float64Array(2), toe = new Vector3(), n0 = new Vector3(0, 1, 0);
  spline.toWorldXZ(o.s, o.l, loc);
  const h = spline.heading(o.s);
  physics.reset(loc[0]!, loc[1]!, Math.sin(h), -Math.cos(h), 8);
  const ridden = (physics as unknown as { gs: { normal: Vector3 } }).gs;
  n0.copy(ridden.normal);
  let hint = o.s, t = 0, air = 0, ep = 0, airs = 0, hops = 0, longest = 0, dist = 0, max = 0, min = Infinity, skid = 0, tilt = 0, yj = 0, yaw0 = 0, onSnow = 0, steps = 0;
  const amp = o.amp ?? 0.5, period = o.period ?? 3.5, yawOf = (x: number, z: number): number => Math.atan2(-x, -z);
  for (; t < seconds && !st.crashed; t += DT) {
    input.edge = input.foreAft = input.compression = input.pop = input.windup = input.grab = 0;
    const swing = amp * Math.sin((t * 2 * Math.PI) / period);
    if (o.steer === 'gaze') {
      input.pivot = 0; input.assist = 0.3;
      spline.project(st.position.x, st.position.z, hint, loc); hint = Math.max(0, loc[0]!);
      const hd = spline.heading(hint), fs = st.velocity.dot(st.forward) < 0 ? -1 : 1;
      physics.toeDirection(toe);
      frame.gazeYaw = yawOf(Math.sin(hd), -Math.cos(hd)) + swing;
      frame.travelYaw = yawOf(st.velocity.x, st.velocity.z);
      frame.boardYaw = yawOf(st.forward.x * fs, st.forward.z * fs);
      frame.forwardSign = fs; frame.slip = st.grounded ? physics.lastSlip : 0;
      frame.lateralSpeed = st.velocity.dot(toe); frame.speed = physics.speed;
      input.edge = st.grounded ? gaze.update(DT, frame) : gaze.release(DT);
    } else {
      axes[0] = swing;
      pad.apply(DT, input);
    }
    pop.apply(DT, st, terrain, input);
    const was = st.grounded;
    physics.step(input, DT);
    steps++;
    if (!st.grounded) {
      if (was) {
        airs++;
        if (o.airLog) {
          const v = st.velocity, vh = Math.hypot(v.x, v.z), dx = v.x / vh, dz = v.z / vh, y = terrain.sample(st.position.x, st.position.z, { height: 0, normal: new Vector3(), surface: 'groomer' }).height;
          const at = (d: number): number => terrain.sample(st.position.x + dx * d, st.position.z + dz * d, { height: 0, normal: new Vector3(), surface: 'groomer' }).height - y;
          spline.project(st.position.x, st.position.z, hint, loc);
          const kinds = features.featuresIn(loc[0]! - 6, loc[0]! + 12, [], loc[1]!, loc[1]!).filter((f) => Math.abs(f.lateral - loc[1]!) < f.width / 2 + 3).map((f) => f.kind).join(',');
          o.airLog.push(`s=${loc[0]!.toFixed(0)} l=${loc[1]!.toFixed(0)} v=${(vh * 3.6).toFixed(0)} pop=${input.pop.toFixed(2)} [${kinds}] h: ` + [-10, -5, -2.5, 0, 2.5, 5, 10, 20, 40].map((d) => `${d}:${at(d).toFixed(1)}`).join(' '));
        }
      }
      air += DT; ep += DT; longest = Math.max(longest, ep);
    } else {
      if (ep > 0) { if (ep < 0.5) hops++; o.airLog?.push(`   ${ep.toFixed(1)}s`); ep = 0; } else {
        tilt += (Math.acos(Math.min(1, n0.dot(ridden.normal))) / DT) ** 2;
        yj += ((physics.lastYawRate - yaw0) / DT) ** 2;
        onSnow++;
      }
      if (physics.lastSlip * DEG > 8) skid++;
    }
    n0.copy(ridden.normal); yaw0 = physics.lastYawRate;
    dist += physics.pace * DT; max = Math.max(max, physics.pace); if (t > 4) min = Math.min(min, physics.pace);
    if (o.trace && steps % 12 === 0) { hint = Math.max(0, spline.project(st.position.x, st.position.z, hint, loc)[0]!); o.trace.push(`${t.toFixed(1)} s=${hint.toFixed(0)} l=${loc[1]!.toFixed(1)} v=${(physics.speed * 3.6).toFixed(0)} gr=${st.grounded ? 1 : 0} edge=${(st.edgeAngle * DEG).toFixed(0)} slip=${(physics.lastSlip * DEG).toFixed(1)} yaw=${physics.lastYawRate.toFixed(2)} pitch=${(Math.acos(ridden.normal.y) * DEG).toFixed(0)} sink=${physics.sink.toFixed(2)}`); }
  }
  return { time: t, air: air / t, airs, pops: pop.count, hops, longest, mean: (dist / t) * 3.6, max: max * 3.6, min: min * 3.6,
    skid: (skid * DT) / Math.max(DT, t - air), tilt: Math.sqrt(tilt / Math.max(1, onSnow)) * DEG, yawJerk: Math.sqrt(yj / Math.max(1, onSnow)), bail };
}

export function line(r: RideReport): string {
  return `air ${(r.air * 100).toFixed(0).padStart(2)}% airs ${String(r.airs).padStart(2)} (auto ${r.pops}, hops ${r.hops}, longest ${r.longest.toFixed(1)}s) v ${r.mean.toFixed(0)}/${r.max.toFixed(0)}/min ${r.min.toFixed(0)} skid ${(r.skid * 100).toFixed(0)}% tilt ${r.tilt.toFixed(0)}deg/s yawJerk ${r.yawJerk.toFixed(1)} ${r.time.toFixed(0)}s ${r.bail}`;
}

/** The lines a player rides: the summit drop, three places further down, and a fast open face. */
export const LINES: readonly { s: number; l: number }[] = [{ s: 212, l: -200 }, { s: 212, l: -120 }, { s: 600, l: 0 }, { s: 1500, l: -100 }, { s: 3000, l: 60 }];
