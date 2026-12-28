import { Vector3 } from 'three';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { pipeLip } from '../src/campaign/Pipe';
import { PipeAir } from '../src/campaign/PipeAir';
import type { Track } from '../src/campaign/TrackBuilder';
import { TrackRun, medalFor } from '../src/campaign/TrackRun';
import { EventBus } from '../src/core/EventBus';
import { AutoPop } from '../src/input/AutoPop';
import { GamepadRider } from '../src/input/GamepadInput';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { BestRun, type RunLine } from '../src/progress/BestRun';
import { GRAB_KINDS } from '../src/render/CrewModel';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { TrickTracker } from '../src/training/TrickTracker';

const DT = 1 / 120;

/** How a rider rides a track: everything a person decides, nothing a machine would. */
export interface Manner {
  /** Which of the many ways to ride like this (wander, carves, tricks). */
  seed: number;
  /** How far ahead the line is seen and rounded off, metres: short = late into every turn, long = the racing line. */
  look: number;
  /** Carves on the open snow: metres to either side, and how long one pair is. */
  carve: number;
  wave: number;
  /** Speed: 0..1 weight on the nose (charging); below 0 the speed kept to by turning across, m/s as -v. */
  pace: number;
  /** Half turns spun at most, how often a jump gets one, how often a grab, 0..1. */
  spin: number;
  spins: number;
  grabs: number;
  /** Up the walls of a pipe at this angle, degrees. */
  wall: number;
  /** The bold way, where a track has two: from and to, metres down the track, and where it runs, metres off the column's middle. */
  bold?: { from: number; to: number; l: number };
  /** What practice has taught: how far to shift the line, metres to the right, at every BEND metres from the start on (rounded between them). */
  bends?: readonly number[];
}
export const BEND = 50;
export interface MedalRide { time: number; points: number; medal: number; falls: number; landed: boolean; run: RunLine | null; tricks: string[]; trace: number[][] }

/** The grabs as the right stick asks for them: [edge, foreAft]. */
const GRABS = [[0, 0], [-1, 0], [0.6, 0], [0, -0.8], [-0.55, 0], [0, 0.8], [-0.6, -0.8]] as const;

/** Numbers that come out the same every time (mulberry32). */
export function dice(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** 1 for every metre from t.from on where a rider may brake: not on the way into a jump or a rail, nor in one. */
function calm(t: Track): Uint8Array {
  const c = new Uint8Array(t.count).fill(1);
  const not = (s0: number, s1: number): void => { for (let i = Math.max(0, Math.floor(s0 - t.from)); i < Math.min(t.count, s1 - t.from); i++) c[i] = 0; };
  for (const h of t.hits) not(h.s - 32, h.s + h.far + 6);
  for (const f of t.features) not(f.s - 32, f.s + f.length + 6);
  for (const l of t.lips) not(l.s - 22, l.s + 16);
  not(t.from, t.start + 25);
  return c;
}

/** The line this rider sees down the track, metres off the column's middle for every metre from t.from on. */
export function lineOf(t: Track, m: Manner): Float32Array {
  const n = t.count, roll = dice(m.seed), line = new Float32Array(n), free = new Float32Array(n).fill(1);
  // Where the line is given: jumps from their run-in to the landing, rails, tunnels, pipes, whatever stands on the floor.
  const taken = (s0: number, s1: number): void => { for (let i = Math.max(0, Math.floor(s0 - t.from)); i < Math.min(n, s1 - t.from); i++) free[i] = 0; };
  for (const h of t.hits) taken(h.s - 45, h.s + h.far + 12);
  for (const z of t.zones) taken(z.s0 - 25, z.s1 + 5);
  for (const f of t.features) taken(f.s - 30, f.s + f.length + 5);
  for (const u of t.tunnels) taken(u.sa - 25, u.sb + 5);
  for (const l of t.lips) taken(l.s - 22, l.s + 16);
  taken(t.from, t.start + 30);
  // Rounded off: each point the mean of what lies `look` metres before and behind it (twice over: no corners left).
  const a = Float32Array.from(t.mid), b = new Float32Array(n), half = Math.max(1, Math.round(m.look));
  for (let pass = 0; pass < 2; pass++) {
    let sum = 0, c = 0;
    for (let i = -half; i < n; i++) {
      if (i + half < n) { sum += a[i + half]!; c++; }
      if (i - half - 1 >= 0) { sum -= a[i - half - 1]!; c--; }
      if (i >= 0) b[i] = sum / c;
    }
    a.set(b);
  }
  // Carves on the free snow, none like the one before; and never quite where one meant to be.
  const ease = new Float32Array(n);
  for (let i = 1; i < n; i++) ease[i] = free[i] ? Math.min(1, ease[i - 1]! + 1 / 30) : 0;
  for (let i = n - 2; i >= 0; i--) ease[i] = Math.min(ease[i]!, ease[i + 1]! + 1 / 30);
  let phase = roll() < 0.5 ? 0 : Math.PI, wide = m.carve * (0.7 + 0.6 * roll()), wave = m.wave * (0.8 + 0.4 * roll()), sway = 0, to = 0;
  for (let i = 0; i < n; i++) {
    if (free[i]) { const was = Math.floor(phase / Math.PI); phase += (2 * Math.PI) / wave; if (Math.floor(phase / Math.PI) !== was) { wide = m.carve * (0.6 + 0.8 * roll()); wave = m.wave * (0.8 + 0.45 * roll()); } }
    if (i % 60 === 0) to = (roll() - 0.5) * 1.8;
    sway += (to - sway) / 40;
    const off = Math.sin(phase) * wide * smooth(ease[i]!) + sway * (0.35 + 0.65 * ease[i]!);
    const room = Math.max(1, t.half[i]! - 3.5), mid = t.mid[i]!, x = Math.max(0, i + t.from - t.start) / BEND, k = Math.floor(x), bend = m.bends?.[k] ?? 0;
    const learnt = bend + ((m.bends?.[k + 1] ?? 0) - bend) * smooth(x - k);
    line[i] = mid + Math.max(-room, Math.min(room, (a[i]! - mid) * (free[i] ? 1 : 0.8) + off + learnt));
  }
  if (m.bold) for (let i = 0; i < n; i++) {
    const s = i + t.from - t.start, k = smooth((s - m.bold.from) / 25) * smooth((m.bold.to - s) / 25);
    line[i]! += (m.bold.l - line[i]!) * k;
  }
  // The joints between the two kinds of stretch, rounded off as well.
  for (let pass = 0; pass < 3; pass++) for (let i = 4, w = 0; i < n - 4; i++) { w = 0; for (let k = -4; k <= 4; k++) w += line[i + k]!; b[i] = w / 9; if (i === n - 5) for (let j = 4; j < n - 4; j++) line[j] = b[j]!; }
  return line;
}

/** A track with its snow laid out once, to be ridden again and again. */
export class MedalHill {
  private readonly world = campaignWorld(1337, true);
  private readonly terrain: ChunkGenerator;

  constructor(readonly t: Track) {
    const { spline, features } = this.world, height = (s: number, l: number): number => this.terrain.heightLocal(s, l);
    this.terrain = new ChunkGenerator(spline, { seed: 1337, seam: this.world.shape, decorate: (c, g) => { features.decorate(c, g); this.world.finish(c, g); }, surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l), lipAt: (s, l) => features.lipAt(s, l), floorUnder: (s, l, y, h) => features.tunnels.floorUnder(s, l, y, h, height), tubeSnow: (s, l) => features.tubeSnow(s, l) });
    features.attach(this.terrain);
  }

  /** What trackPrint asks of the world. */
  get ground(): { y: (s: number) => number; over: (t: Track, s: number, l: number) => number } {
    const { spline, features } = this.world;
    return { y: (s) => spline.y(s), over: (t, s, l) => features.over(t, s, l) };
  }

  ride(m: Manner): MedalRide {
    const { t, terrain, world: { spline, features } } = this, face = spline.heading(t.start, t.centre);
    const bus = new EventBus(), physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, bus, features, features), st = physics.state;
    const help = new PipeAir(spline, terrain), auto = new AutoPop(), pad = new GamepadRider(), run = new TrackRun(t), roll = dice(m.seed + 77);
    const axes = [0, 0, 0, 0], buttons = Array.from({ length: 12 }, () => ({ pressed: false, value: 0 }));
    pad.source = () => ({ axes, buttons, mapping: 'standard', connected: true });
    pad.ride = physics;
    const tricks = new TrickTracker(bus, spline, features), input = createInput(), loc = new Float64Array(2), names: string[] = [];
    const right = new Vector3(Math.cos(face), 0, Math.sin(face)), down = new Vector3(Math.sin(face), 0, -Math.cos(face));
    const line = lineOf(t, m), quiet = calm(t), ix = (s: number): number => Math.max(0, Math.min(t.count - 1, Math.round(s - t.from)));
    const lineAt = (s: number): number => { const x = Math.max(0, Math.min(t.count - 1.001, s - t.from)), i = Math.floor(x); return t.centre + line[i]! + (line[i + 1]! - line[i]!) * (x - i); };
    const store = new Map<string, string>(), kept = new BestRun({ get: (k) => store.get(k) ?? null, set: (k, v) => void store.set(k, v) });
    kept.begin('medal', null, 0);
    run.begin();
    spline.toWorldXZ(t.start, lineAt(t.start), loc);
    physics.reset(loc[0]!, loc[1]!, down.x, down.z, 1);
    let hint = t.start, stick = 0, wasUp = false, side = roll() < 0.5 ? 1 : -1, wall = m.wall, air = false, plan = { spin: 0, dir: 1, grab: -1, from: 0 }, dir = roll() < 0.5 ? 1 : -1, said = '', dab = 0, rest = 0, firm = 0, settled = 1, late = roll();
    const trace: number[][] = [];
    for (let k = 0; k < 120 / DT; k++) {
      spline.project(st.position.x, st.position.z, hint, loc);
      hint = Math.max(0, loc[0]!);
      const l = loc[1]!, v = physics.speed, i = ix(hint);
      run.step(DT, { s: hint, l, holding: false, grounded: st.grounded, onRail: !!st.rail, crashed: st.crashed, score: tricks.score });
      if (k % 2 === 0) kept.record({ s: hint, l, down: st.grounded && !st.rail && !st.crashed, crashed: st.crashed, time: st.time, y: st.position.y - spline.y(hint), yaw: Math.atan2(st.forward.x, -st.forward.z), flip: st.flipAngle, edge: st.edgeAngle, grab: st.grabKind ? GRAB_KINDS.indexOf(st.grabKind) + 1 : 0, rail: st.rail ? (st.rail.style === 'boardslide' ? 2 : 1) : 0 });
      if (k % 6 === 0) trace.push([hint - t.start, l - t.centre, t.mid[i]!, st.edgeAngle, st.grounded ? 1 : st.rail ? 2 : 0, v, st.position.y - spline.y(hint) - t.off[i]!, line[i]!]);
      if (tricks.last && tricks.last.trick !== said) names.push(said = tricks.last.trick);
      if (run.phase === 'void' || st.crashed) break;
      if (run.phase === 'done' && hint > t.finish + 60) break;
      input.edge = input.foreAft = input.compression = input.pop = input.windup = input.grab = 0;
      const vd = st.velocity.dot(down), vl = st.velocity.dot(right);
      // The hand: it moves the stick smoothly, a little late, and never in jumps.
      let want: number;
      const piped = t.pipe[i]! > 0.5;
      if (piped) {
        const lip = t.half[i]! + pipeLip(side > 0 ? t.right[i]! : t.left[i]!), dl = l - t.centre - t.mid[i]!;
        const grade = Math.tan(spline.pitch(hint)) - (t.off[Math.min(t.count - 1, i + 1)]! - t.off[i]!) / Math.cos(spline.pitch(hint)), vUp = st.velocity.y + vd * grade;
        const rise = side * (terrain.heightLocal(hint, l + 1) - terrain.heightLocal(hint, l - 1)) / 2;
        if (st.grounded) {
          if (vUp > 1.5 && rise > 0.3) wasUp = true; else if (rise < 0) wasUp = false;
          if (dl * side > lip + 1 || (wasUp && rise > 0.15 && vUp < 0.5)) { side = -side; wasUp = false; wall = m.wall + (roll() - 0.5) * 8; }
        }
        want = 3.2 * (side * ((-dl * side > lip ? Math.min(wall, 25) : wall) * Math.PI) / 180 - Math.atan2(Math.sign(vl) * Math.hypot(vl, vUp), Math.hypot(vd, vd * grade) * Math.sign(vd || 1)));
      } else {
        const ahead = 0.55 * v + 5;
        want = 3 * settled * (Math.atan2(lineAt(hint + ahead) - l, ahead * Math.cos(spline.pitch(hint))) - Math.atan2(vl, vd));
      }
      if (!piped) { want *= Math.min(1, (v / 13) ** 1.5); if (Math.abs(want) < (Math.abs(stick) > 0.05 ? 0.04 : 0.14)) want = 0; } // (nobody corrects what they don't notice)
      stick += (Math.max(-1, Math.min(1, want)) - stick) * Math.min(1, DT / (piped ? 0.02 : 0.09));
      axes[0] = st.grounded ? (piped ? stick : Math.sign(stick) * (Math.abs(stick) < 0.02 ? 0 : 0.16 + 0.8 * Math.abs(stick))) : 0;
      // Too fast: a short check with the board, then back on the line before the next one. In a hurry: the weight on the nose.
      rest = Math.max(0, rest - DT);
      settled = Math.min(1, settled + DT / 0.9); // (back to the line in an easy arc, not at once)
      const fast = m.pace < 0 ? v + m.pace : 0;
      if (dab > 0) { dab -= DT; settled = 0.45; if (dab <= 0) rest = 0.9 + 1.5 * roll(); }
      else if (fast > 0.8 && rest === 0 && Math.abs(l - lineAt(hint)) < 3) { dab = 0.3 + 0.3 * roll() + Math.min(0.9, 0.08 * fast); firm = Math.min(0.62, 0.2 + 0.05 * fast + 0.1 * roll()); }
      // (after a jump or a rail each one finds their feet in their own time: no two brake at the same metre)
      if (!st.grounded || st.rail || piped || quiet[i] === 0) { dab = 0; rest = Math.max(rest, late); } else if (rest === 0) late = 1.6 * roll();
      axes[1] = m.pace > 0 && v > 8 - 6 * m.pace && st.grounded && !piped && Math.abs(stick) < 0.4 + 0.45 * m.pace ? -m.pace : 0;
      buttons[6]!.value = dab > 0 ? firm : 0; buttons[6]!.pressed = dab > 0;
      pad.apply(DT, input);
      if (st.rail) { input.edge = Math.max(-1, Math.min(1, st.rail.lean * 1.6 + st.rail.leanRate * 0.5)); input.compression = 0.4; }
      else if (!st.grounded) {
        const ttl = physics.timeToLand;
        if (!air && st.airTime > 0.12) {
          air = true;
          // The jump as it turned out decides what fits: a turn of the shoulders takes its time, and the landing must be seen.
          const fits = Math.max(0, Math.floor(((ttl - 0.42) * 6.6) / Math.PI)), some = roll() < m.spins ? Math.min(m.spin, fits) : 0;
          const n = some > 1 && some % 2 && roll() < 0.75 ? some - 1 : some;
          if (roll() < 0.6) dir = -dir;
          plan = { spin: n * Math.PI, dir, grab: ttl > 0.5 && roll() < m.grabs ? Math.floor(roll() * GRABS.length) : -1, from: 0.12 + 0.2 * roll() };
        }
        // The board square to the way it flies, whichever end leads, as long as nothing is spun.
        const f = st.forward, vh = Math.hypot(st.velocity.x, st.velocity.z) || 1, dot = f.x * st.velocity.x + f.z * st.velocity.z;
        input.edge = 0; input.compression = 0.45; input.assist = 1; input.flip = 0; input.spin = 0; input.spot = 0;
        input.windup = Math.max(-1, Math.min(1, ((dot >= 0 ? 1 : -1) * (f.z * st.velocity.x - f.x * st.velocity.z) / vh) * 4));
        if (air && plan.spin > 0) {
          if (ttl > 0.35 && Math.abs(st.spinAngle) < plan.spin - 1.4) { input.spin = plan.dir; input.windup = 0; } else input.spot = 1;
        }
        if (air && plan.grab >= 0 && st.airTime > plan.from && ttl > 0.28) { const g = GRABS[plan.grab]!; input.grab = 1; input.edge = g[0]; input.foreAft = g[1]; }
      }
      if (st.grounded || st.rail) air = false;
      auto.apply(DT, st, terrain, input);
      physics.step(input, DT);
      if (!st.grounded && !st.crashed) help.step(DT, t, hint, loc[1]!, st.position.y, st.velocity);
      if (!st.crashed) tricks.update(DT, physics.lastCarving, physics.butter);
      if (run.phase === 'done' && names[names.length - 1] !== 'BANKED') { tricks.bank(); names.push('BANKED'); run.points = tricks.score + (run.landed ? Math.round(((t.def.points?.[2] ?? 10000) * 0.1) / 100) * 100 : 0); }
    }
    const done = run.phase === 'done';
    let line2: RunLine | null = null;
    if (done) { kept.keep(1); line2 = kept.begin('medal', null, 0)[0] ?? null; }
    return { time: done ? run.time : NaN, points: run.points, medal: done ? medalFor(t.def, run.time, run.points) : 0, falls: st.crashed ? 1 : 0, landed: run.landed, run: line2, tricks: names, trace };
  }
}
