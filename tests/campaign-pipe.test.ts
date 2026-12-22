import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { pipeLip } from '../src/campaign/Pipe';
import { PipeAir } from '../src/campaign/PipeAir';
import { trackNo, TRACKS } from '../src/campaign/Tracks';
import { TrackRun } from '../src/campaign/TrackRun';
import type { Track } from '../src/campaign/TrackBuilder';
import { EventBus } from '../src/core/EventBus';
import { AutoPop } from '../src/input/AutoPop';
import { Autopilot } from '../src/input/Autopilot';
import { GamepadRider } from '../src/input/GamepadInput';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { TrickTracker } from '../src/training/TrickTracker';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';

const DT = 1 / 120;
interface PipeRide {
  time: number; mean: number; slow: number; score: number; landed: boolean; phase: string;
  falls: { s: number; dl: number; why: string; v: number }[];
  /** Every air off a wall: `over` the lip, m; where it left and landed, m off the middle (lip = where the lip is). */
  walls: { s: number; side: number; v: number; air: number; over: number; lip: number; from: number; to: number; hit: number }[];
}

/** Rides the pipes of a track from wall to wall: up at `deg` to the line of the pipe, over the lip, back down and across. Elsewhere it keeps to the middle, or `lane` metres off it. */
function ridePipe(t: Track, o: { deg: number; style?: boolean; inPipe?: (s: number) => boolean; lane?: (run: number) => number; keep?: (run: number) => number; alone?: boolean }): PipeRide {
  const world = campaignWorld(1337, true), { spline, features } = world, face = spline.heading(t.start, t.centre);
  const terrain = new ChunkGenerator(spline, { seed: 1337, seam: world.shape, decorate: (c, g) => { features.decorate(c, g); world.finish(c, g); }, surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l), lipAt: (s, l) => features.lipAt(s, l) });
  features.attach(terrain);
  const bus = new EventBus(), physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, bus, features, features), st = physics.state;
  const auto = new AutoPop(), axes = [0, 0, 0, 0], buttons = Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })), pad = new GamepadRider();
  pad.source = () => ({ axes, buttons, mapping: 'standard', connected: true });
  pad.ride = physics;
  const input = createInput(), spare = createInput(), loc = new Float64Array(2), right = new Vector3(Math.cos(face), 0, Math.sin(face)), down = new Vector3(Math.sin(face), 0, -Math.cos(face));
  const ix = (s: number): number => Math.max(0, Math.min(t.count - 1, Math.round(s - t.from)));
  const mid = (s: number): number => t.centre + t.mid[ix(s)]!;
  const piped = o.inPipe ?? ((s: number): boolean => t.pipe[ix(s)]! > 0.5);
  const help = new PipeAir(spline, terrain), tricks = new TrickTracker(bus, spline, features), pilot = new Autopilot(physics, spline, features);
  pilot.stylish = true; pilot.line = mid;
  const ride: PipeRide = { time: NaN, mean: 0, slow: 99, score: 0, landed: false, phase: '', falls: [], walls: [] };
  let why = '', impact = 0;
  bus.on('bail', (e) => { why = e.reason; });
  bus.on('land', (e) => { impact = e.impactSpeed; });
  const place = (s: number, v: number): void => { spline.toWorldXZ(s, mid(s), loc); physics.reset(loc[0]!, loc[1]!, down.x, down.z, v); };
  place(t.start, 1);
  const run = new TrackRun(t); run.begin();
  let hint = t.start, clock = 0, side = 1, off = -1, offS = 0, offV = 0, offL = 0, top = 0, wasUp = false, offY = 0, offSide = 0;
  for (; clock < 200; clock += DT) {
    spline.project(st.position.x, st.position.z, hint, loc);
    hint = Math.max(0, loc[0]!);
    run.step(DT, { s: hint, l: loc[1]!, holding: false, grounded: st.grounded, onRail: !!st.rail, crashed: st.crashed, score: tricks.score });
    const dl = loc[1]! - mid(hint), i = ix(hint), v = physics.speed;
    if (hint >= t.finish) { ride.time = clock; break; }
    if (st.crashed) {
      ride.falls.push({ s: hint - t.start, dl, why, v });
      const time = st.time; place(hint + 6, 9); st.time = time; off = -1;
      if (ride.falls.length > 12) break;
      continue;
    }
    const wall = side > 0 ? t.right[i]! : t.left[i]!, lip = t.half[i]! + pipeLip(wall), inPipe = piped(hint);
    const vd = st.velocity.dot(down), vl = st.velocity.dot(right), grade = Math.tan(spline.pitch(hint)) - (t.off[Math.min(t.count - 1, i + 1)]! - t.off[i]!) / Math.cos(spline.pitch(hint));
    const vUp = st.velocity.y + vd * grade, now = Math.atan2(Math.sign(vl) * Math.hypot(vl, vUp), Math.hypot(vd, vd * grade) * Math.sign(vd || 1));
    let stick: number;
    if (inPipe) {
      // (how the snow rises across the pipe, the way the rider is heading)
      const rise = side * (terrain.heightLocal(hint, loc[1]! + 1) - terrain.heightLocal(hint, loc[1]! - 1)) / 2;
      if (st.grounded) {
        if (vUp > 1.5 && rise > 0.3) wasUp = true;
        else if (rise < 0) wasUp = false;
        if (dl * side > lip + 1 || (wasUp && rise > 0.15 && vUp < 0.5)) { side = -side; wasUp = false; }
      }
      stick = side * ((-dl * side > lip ? Math.min(o.deg, 25) : o.deg) * Math.PI) / 180 - now; // (back in off the deck nobody rides straight at the drop)
    } else {
      const ahead = 0.55 * v + 5;
      stick = Math.atan2(mid(hint + ahead) + (o.lane?.(hint + ahead - t.start) ?? 0) - loc[1]!, ahead * Math.cos(spline.pitch(hint))) - Math.atan2(vl, vd);
    }
    axes[0] = st.grounded ? Math.max(-1, Math.min(1, stick * 3.2)) : 0;
    input.edge = input.foreAft = input.compression = input.pop = input.windup = input.grab = 0;
    const k = o.keep?.(hint - t.start) ?? 99, brake = st.grounded && v > k; // (LT)
    buttons[6]!.value = brake ? 0.7 : 0; buttons[6]!.pressed = brake;
    pad.apply(DT, input);
    if (o.style) { if (st.grounded) pilot.sample(DT, spare); else pilot.sample(DT, input); }
    auto.apply(DT, st, terrain, input);
    const was = st.grounded;
    impact = 0;
    const base = (): number => spline.y(hint) + t.off[i]!;
    physics.step(input, DT);
    if (!o.alone && !st.grounded && !st.crashed) help.step(DT, t, hint, loc[1]!, st.position.y, st.velocity);
    if (!st.crashed) tricks.update(DT, physics.lastCarving, physics.butter);
    if (was && !st.grounded) { off = clock; offS = hint; offV = v; offL = dl; top = 0; offY = st.position.y - base(); offSide = Math.sign(vl); }
    if (!st.grounded) top = Math.max(top, st.position.y - base() - offY);
    if (!was && st.grounded && off >= 0) {
      if (clock - off > 0.3 && inPipe) {
        ride.walls.push({ s: offS - t.start, side: offSide, v: offV, air: clock - off, over: top, lip, from: offL, to: dl, hit: impact });
        wasUp = false;
      } else if (clock - off > 0.4) ride.walls.push({ s: offS - t.start, side: 0, v: offV, air: clock - off, over: top, lip: 0, from: offL, to: dl, hit: impact });
      off = -1;
    }
    if (inPipe) ride.slow = Math.min(ride.slow, v);
  }
  ride.score = run.points;
  ride.landed = run.landed; ride.phase = run.phase;
  ride.mean = (t.finish - t.start) / ride.time;
  return ride;
}

const track = (id: string): Track => trackNo(TRACKS.findIndex((d) => d.id === id))!;

/** The rides in trackRider keep to the middle; a pipe is ridden on its walls. */
describe('from wall to wall', () => {
  it.each(['glow-pipe', 'double-barrel'])('%s: over the lips and back in, all the way down', (id) => {
    for (const deg of [36, 45, 54]) {
      const r = ridePipe(track(id), { deg }), airs = r.walls.filter((a) => a.over > 0.3);
      expect(r.falls, `${deg} deg`).toEqual([]);
      expect(airs.length, `${deg} deg`).toBeGreaterThanOrEqual(6);
      expect(r.slow, `${deg} deg`).toBeGreaterThan(8);
      expect(r.landed, `${deg} deg`).toBe(true);
      expect(r.time, `${deg} deg`).toBeLessThan(85);
    }
  }, 120000);

  it.each(['glow-pipe', 'double-barrel'])('%s: who does tricks over the lip comes back to the wall they left', (id) => {
    const out = (alone: boolean): number => {
      const far = ridePipe(track(id), { deg: 45, style: true, alone }).walls.filter((a) => a.over > 3 && Math.abs(a.from) > a.lip - 3).map((a) => (a.from * a.to > 0 ? Math.abs(a.to) - a.lip : 99)).sort((a, b) => a - b);
      return far[far.length >> 1]!;
    };
    expect(out(false)).toBeLessThan(1);
    expect(out(true)).toBeGreaterThan(8); // (without the help: on the deck)
  }, 60000);

  it('double-barrel: the spine is flown over from one pipe into the other', () => {
    expect(ridePipe(track('double-barrel'), { deg: 45 }).walls.filter((a) => Math.abs(a.from) < 5 && a.from * a.to < 0).length).toBeGreaterThanOrEqual(3);
  }, 60000);

  it('the-wall: throws whoever rides at it, and lets go of whoever is too slow', () => {
    const t = track('the-wall'), z = t.zones.find((q) => q.kind === 'highlight')!.s0 - t.start;
    for (const at of [-20, -14, 14, 20]) for (const slow of [false, true]) {
      const r = ridePipe(t, { deg: 0, inPipe: () => false, lane: (s) => (s > z - 60 && s < z + 60 ? at : 0), keep: (s) => (slow && s > z - 120 && s < z + 15 ? 11 : 99) });
      expect(r.falls, `${at} m`).toEqual([]);
      expect(r.time, `${at} m`).toBeLessThan(90);
      if (!slow) expect(r.landed, `${at} m`).toBe(true);
    }
  }, 120000);
});
