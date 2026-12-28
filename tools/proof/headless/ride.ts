/**
 * The game's own physics on the game's own mountain without a browser, as main.ts steps them, with riders of six kinds.
 * One ride gives back what went wrong on it and what it was worth. (rides.mjs picks the places, holds the limits and judges.)
 */
import { Vector3 } from 'three';
import { campaignWorld } from '../../../src/campaign/CampaignPlacer';
import { GapWatch, behindGap } from '../../../src/campaign/DeepGaps';
import { PipeAir } from '../../../src/campaign/PipeAir';
import { faceLine, faceOf } from '../../../src/campaign/Region';
import type { Track } from '../../../src/campaign/TrackBuilder';
import { trackNo, trackOn, TRACKS } from '../../../src/campaign/Tracks';
import { EventBus, type BailReason } from '../../../src/core/EventBus';
import { hash2, Rng } from '../../../src/core/Rng';
import { getUpSpot, type GetUpWorld } from '../../../src/flow/GetUp';
import * as help from '../../../src/flow/Wedged';
import { AutoPop } from '../../../src/input/AutoPop';
import { GamepadRider, PAD } from '../../../src/input/GamepadInput';
import { DeckGround } from '../../../src/living/LiftRails';
import { createInput } from '../../../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../../../src/physics/SnowboardPhysics';
import { GuardRails } from '../../../src/progress/GuardRails';
import { makeRoads } from '../../../src/progress/RoadWorld';
import { ChunkGenerator, type TerrainChunk } from '../../../src/terrain/ChunkGenerator';
import { type Feature, SPAWN_S } from '../../../src/terrain/FeaturePlacer';
import type { GroundSample } from '../../../src/terrain/Ground';
import { iceWallPush } from '../../../src/terrain/IceWallPush';
import { RockWalls } from '../../../src/terrain/RockWalls';
import { START_SEED } from '../../../src/terrain/StartSections';
import type { Tunnel } from '../../../src/terrain/Tunnels';
import { tunnelWalls } from '../../../src/terrain/TunnelWalls';

export { faceLine, faceOf, hash2, Rng, TRACKS };
export const track = (n: number): Track => trackNo(n)!;

export const RIDERS = ['careful', 'fast', 'clumsy', 'trick', 'straight', 'keys'] as const;
export type Who = (typeof RIDERS)[number];

/** Faults put in on purpose (the watcher's plants). */
export interface Tamper {
  /** Metres of snow more at (s, l). */
  raise?(s: number, l: number): number;
  /** Something solid nobody sees. */
  solid?(s: number, l: number): boolean;
  /** After each step. */
  after?(st: SnowboardPhysics['state'], s: number, l: number): void;
}
export interface Limits { stopFrom: number; stopShare: number; stopTime: number; jump: number; under: number; stuckRound: number; stuckFor: number; againRound: number; againFalls: number; railStill: number; relock: number; fling: number; heldFor: number; lift: number }

export type Kind = 'nan' | 'stop' | 'stop-lift' | 'jump' | 'fling' | 'under' | 'stuck' | 'lifted-out' | 'again' | 'unseen-solid' | 'no-reason' | 'rail-stuck' | 'rail-flicker' | 'trick-stuck';
export interface Fault { kind: Kind; s: number; l: number; t: number; who: Who; what: string; path: string[]; from: From | null; /** Seconds it held the rider (stuck). */ held?: number }
export interface From { s: number; l: number; v: number; yaw: number; y?: number }
export interface Fall { s: number; l: number; why: BailReason; v: number; t: number; who: Who; from: From | null }
/** A stretch with nothing on it: seconds, and from where to where. */
export interface Dull { sec: number; s0: number; s1: number; l: number }
export interface Ride { faults: Fault[]; falls: Fall[]; dull: Dull; km: number; sec: number; steps: number; marks: string[]; end: { s: number; l: number }; airs: { s: number; l: number; t: number; sec: number }[] }

const DT = 1 / 120, DEG = 180 / Math.PI;
const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const clamp = (x: number, m = 1): number => Math.max(-m, Math.min(m, x));
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
export { smooth };

/** The mountain as main.ts lays it: faces, tracks, tunnels, pass roads with their guard rails. */
export function makeGround(tamper: Tamper = {}) {
  const world = campaignWorld(START_SEED, true), { spline, features } = world;
  const { roads, pads } = makeRoads(START_SEED, spline, features, features.peaks, SPAWN_S);
  features.setExtraRails(new GuardRails(START_SEED, roads, spline));
  const terrain: ChunkGenerator = new ChunkGenerator(spline, {
    seed: START_SEED, seam: world.shape,
    decorate: (c, g) => { features.decorate(c, g); pads.decorate(c, g); roads.decorate(c, g); world.finish(c, g); if (tamper.raise) heap(c, g, tamper.raise); },
    surfaceAt: (s, l) => features.surfaceAt(s, l), depthAt: (s, l) => features.snowDepth(s, l),
    lipAt: (s, l) => features.lipAt(s, l), softLipAt: (s, l) => features.softLipAt(s, l),
    floorUnder: (s, l, y, h) => features.tunnels.floorUnder(s, l, y, h, height), tubeSnow: (s, l) => features.tubeSnow(s, l),
  });
  const height = (s: number, l: number): number => terrain.heightLocal(s, l);
  features.attach(terrain);
  return { spline, features, terrain, height, shape: world.shape!, tamper };
}
export type Ground = ReturnType<typeof makeGround>;

function heap(c: TerrainChunk, g: ChunkGenerator, raise: (s: number, l: number) => number): void {
  for (let i = 0; i < c.ns; i++) for (let j = 0; j < c.nl; j++) c.heights[i * c.nl + j]! += raise(c.s0 + i * g.cell, c.l0 + j * g.cell);
}

/** Tunnels whose way in lies in s0..s1 within `reach` of the face's middle. */
export function tunnelsIn(g: Ground, face: number, s0: number, s1: number, reach: number): Tunnel[] {
  const c = faceLine(face, 0), out: Tunnel[] = [];
  for (const t of g.features.tunnels.within(s0, s1, c - reach, c + reach, [])) if (t.sa >= s0 && t.sa < s1 && !out.includes(t)) out.push(t);
  return out;
}
/** Just inside a tunnel's mouth, on its floor. */
export function mouth(g: Ground, t: Tunnel, v: number): From {
  const T = g.features.tunnels, r = t.routes[0]!, s = t.sa + 5, l = T.at(t, r, s).c;
  return { s, l, v, yaw: 0, y: T.floorAt(t, s, g.height, l, r) };
}

/** Hits built to be flown whose lip lies in s0..s1 and within `reach` of l. */
export function hitsIn(g: Ground, s0: number, s1: number, l: number, reach: number): Feature[] {
  const KINDS = ['tabletop', 'stepDown', 'stepUp', 'hip'], b0 = g.features.bandOf(l - reach), b1 = g.features.bandOf(l + reach), out: Feature[] = [];
  for (let k = Math.max(1, Math.floor(s0 / 260)); k <= Math.floor(s1 / 260); k++) for (let b = b0; b <= b1; b++) for (const f of g.features.section(k, b)) if (KINDS.includes(f.kind) && f.s + f.inRun >= s0 && f.s + f.inRun < s1 && Math.abs(f.lateral - l) <= reach) out.push(f);
  return out;
}

/** What a player could see standing within `r` metres of (s, l), read from the lists the pictures are made of. */
function seenAt(g: Ground, s: number, l: number, r: number): boolean {
  const f = g.features, k = Math.floor(s / 260), c = Math.floor(s / 32), near = (a: number, b: number, q: number): boolean => Math.hypot(a - s, b - l) < q + r;
  for (let b = f.bandOf(l - 8); b <= f.bandOf(l + 8); b++) {
    for (let q = k - 1; q <= k + 1; q++) {
      if (f.trees(q, b).some((t) => near(t.s, t.l, t.r)) || f.resort(q, b).some((p) => near(p.s, p.l, p.r))) return true;
      if (f.iceWalls(q, b).some((w) => w.blocks.some((i) => near(i.s, i.l, i.r)))) return true;
      // (the canyon's trunks and tubes are hit like its rock)
      for (const x of f.section(q, b)) if ((x.snag || x.prop || x.stump || x.kind === 'rail') && s > x.s - 4 - r && s < x.s + x.length + r && Math.abs(l - x.lateral) < x.width / 2 + 4 + r) return true;
    }
    for (let q = c - 1; q <= c + 1; q++) if (f.rocks(q, b).some((t) => near(t.s, t.l, t.r))) return true;
  }
  return false;
}

/** Every LOOK steps a sample is kept, the last KEPT of them. */
const LOOK = 6, KEPT = 60, W = 7;

export interface Plan {
  who: Who; seed: number; from: From; limits: Limits;
  /** Ends here down the mountain, or after so many seconds. */
  to?: number; seconds?: number;
  /** Rides this track, as the campaign does. */
  track?: Track; lane?: number;
  /** Holds this line instead of picking its own. */
  line?: number;
  /** Ends at the first fall. */
  once?: boolean;
  /** Writes a mark of where it is into `marks` every so many steps. */
  mark?: number;
  /** Sees every step (to look into a finding by hand). */
  each?(p: SnowboardPhysics, s: number, l: number, clock: number): void;
}

export function ride(g: Ground, o: Plan): Ride {
  const { spline, features, terrain, height, tamper } = g, { who, limits: L } = o, rng = new Rng(o.seed), t = o.track;
  const bus = new EventBus();
  const solids = !tamper.solid ? features : {
    get touchedRock() { return features.touchedRock; }, hitObstacle: (x: number, z: number, r: number) => features.hitObstacle(x, z, r),
    obstacleAt: (x: number, z: number, r: number, at?: number) => (tamper.solid!(s, l) ? 'obstacle' as const : features.obstacleAt(x, z, r, at)),
  };
  const floor = new DeckGround(terrain), physics = new SnowboardPhysics(floor, ARCADE_PHYSICS, bus, features, solids), st = physics.state;
  const rock = floor.rock = physics.ragdoll.rock = new RockWalls(features, spline, height);
  physics.bindings.moment.random = () => rng.next();
  // (speed.mjs also rides the version before with this file: that one may not have it yet)
  const pinned = 'Pinned' in help ? new help.Pinned() : null, crack = 'Sunk' in help ? new help.Sunk() : null;
  const auto = new AutoPop(), pipe = new PipeAir(spline, terrain), wedged = new help.Wedged(), gaps = new GapWatch(), input = createInput(), pad = new GamepadRider();
  const axes = [0, 0, 0, 0], buttons = Array.from({ length: 12 }, () => ({ pressed: false, value: 0 })), held = { axes, buttons, mapping: 'standard', connected: true };
  pad.source = () => held; pad.ride = physics;
  const up: GetUpWorld = { toWorldXZ: (a, b, out) => spline.toWorldXZ(a, b, out), obstacleAt: (x, z, r, at) => features.solidAt(x, z, r, at), ground: terrain };
  const loc = new Float64Array(2), xz = new Float64Array(2), spot = new Float64Array(3), was = new Vector3(), wasV = new Vector3(), gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };
  const log: Ride = { faults: [], falls: [], dull: { sec: 0, s0: 0, s1: 0, l: 0 }, km: 0, sec: 0, steps: 0, marks: [], end: { s: 0, l: 0 }, airs: [] };
  const ring = new Float64Array(KEPT * W);
  let { s, l } = o.from, clock = 0, n = 0, rings = 0;

  // --- What went wrong ---------------------------------------------------------------------------
  const at = (i: number): number => ((i % KEPT) + KEPT) % KEPT * W;
  /** Where the ride was about `sec` seconds ago, on the snow, to start others from. */
  const before = (sec: number): From | null => {
    for (let i = Math.round(sec / (LOOK * DT)); i < Math.min(KEPT, rings); i++) { const q = at(rings - 1 - i); if (ring[q + 6]! === 1) return { s: ring[q + 1]!, l: ring[q + 2]!, y: ring[q + 3]!, v: ring[q + 4]!, yaw: ring[q + 5]! }; }
    return null;
  };
  const say = (kind: Kind, what: string): void => {
    if (log.faults.some((f) => f.kind === kind && Math.hypot(f.s - s, f.l - l) < 30)) return;
    const path: string[] = [];
    for (let i = Math.min(20, rings) - 1; i >= 0; i--) { const q = at(rings - 1 - i), a = ring[q + 1]!, b = ring[q + 2]!; path.push(`${ring[q]!.toFixed(2)}s s${a.toFixed(1)} l${b.toFixed(1)} over snow ${(ring[q + 3]! - height(a, b)).toFixed(2)} v${ring[q + 4]!.toFixed(1)} ${['air', 'snow', 'rail', 'fallen'][ring[q + 6]!]}`); }
    log.faults.push({ kind, s, l, t: clock, who, what, path, from: before(1.5) });
  };
  let heldAt = -9, landed = -9, touched = -9, railed = -9, pushed = -9, hopped = 0, turned = -9, locks = 0, lockLine = 0, lockAt = -9;
  bus.on('land', (e) => { landed = clock; if (e.airTime >= 0.6) log.airs.push({ s, l, t: clock, sec: e.airTime }); });
  bus.on('stumble', () => { touched = clock; });
  bus.on('rockTouch', () => { touched = clock; });
  bus.on('railExit', () => { railed = clock; });
  bus.on('railLock', (e) => {
    railed = clock;
    const id = e.line || -1;
    if (clock - lockAt > 0.6 || id !== lockLine) locks = 0;
    if (++locks === L.relock) say('rail-flicker', `on and off the same rail ${locks} times, never more than 0.6 s apart`);
    lockLine = id; lockAt = clock;
  });
  bus.on('bail', (e) => {
    const from = before(2.5);
    log.falls.push({ s, l, why: e.reason, v: wasV.length(), t: clock, who, from });
    // (three metres: the body is thrown a little before the step is over, and boulders are drawn wider than they are)
    if ((e.reason === 'tree' || e.reason === 'rock' || e.reason === 'obstacle') && !seenAt(g, s, l, 3)) say('unseen-solid', `fell over a ${e.reason} that is not there`);
    const calm = clock - turned > 1.5 && clock - landed > 1.5 && clock - touched > 1.5 && clock - railed > 1.5 && clock - pushed > 1.5;
    const own = e.reason === 'underRotated' || e.reason === 'overFlipped' || e.reason === 'grabbing' || e.reason === 'boardOff';
    if (own && clock - turned > 1.5) say('no-reason', `fell for "${e.reason}" without a turn, a flip or a grab asked for`);
    if ((e.reason === 'balance' || e.reason === 'edgeCatch') && calm && who !== 'keys' && who !== 'clumsy') say('no-reason', `fell for "${e.reason}" riding plainly at ${wasV.length().toFixed(0)} m/s`);
  });

  // --- The run, as main.ts keeps it --------------------------------------------------------------
  const mid = (a: number): number => t!.centre + t!.mid[Math.max(0, Math.min(t!.count - 1, Math.round(a - t!.from)))]! + (o.lane ?? 0);
  const stand = (a: number, b: number, turn: number, v: number, y: number, first = false): void => {
    spline.toWorldXZ(a, b, xz);
    const h = spline.heading(a, b) + turn, time = st.time;
    if (first) { physics.reset(xz[0]!, xz[1]!, Math.sin(h), -Math.cos(h), v, true, y); st.time = 10; } else { physics.getUp(xz[0]!, xz[1]!, Math.sin(h), -Math.cos(h), v, 1, y); st.time = time; }
    s = a; l = b;
    anchor();
  };
  const backUp = (turn: number, v: number, there = false): void => {
    let y = there ? Infinity : st.position.y;
    if (!there) getUpSpot(up, s, l, turn, gs, spot, y);
    if (t) rescue(t, spot, mid);
    else { const on = behindGap(spot[0]!, spot[1]!, height); if (on > spot[0]!) { spot[0] = on; y = Infinity; } }
    stand(spot[0]!, spot[1]!, spot[2]!, v, y);
  };
  let fallYaw = 0, rising = 0, wait = 0.9;
  let still = 0, stillS = s, stillL = l, stillAt = 0;
  /** Nobody is stuck, nothing jumped: they were just put there. */
  function anchor(): void { stillS = s; stillL = l; stillAt = clock; still = 0; was.copy(st.position); wasV.copy(st.velocity); slow.fill(0); }

  /** (in deep snow the board lies under its surface, and leaves it from the top of it) */
  const sunk = (): number => (st.grounded && !st.rail ? physics.sinkDistance : 0);
  let laidK = NaN, laidB = NaN;
  /** The sections around the rider with their walls, as the game's mountain thread hands them over: a wall that is not laid out is not there for the rider. */
  const lay = (): void => {
    const k = Math.floor(s / features.sectionLength), b = features.bandOf(l);
    if (k === laidK && b === laidB) return;
    laidK = k; laidB = b;
    for (let q = Math.max(0, k - 1); q <= k + 2; q++) for (let c = b - 1; c <= b + 1; c++) { features.section(q, c); features.iceWalls(q, c); }
  };
  lay();

  // --- The rider ---------------------------------------------------------------------------------
  const slow = new Float64Array(Math.round(L.stopTime / DT));
  const press = (i: number, v = 1): void => { buttons[i]!.pressed = v > 0; buttons[i]!.value = v; };
  let lane = o.line ?? l, seen = -1, phase = rng.next() * 6, period = 3 + rng.next() * 2, next = 0, key = 0, spin = 0, flip = 0, grabX = 0, grabY = 0, crouch = 0;
  /** The clearest of nine lines ahead: no tree, rock or wall in it, and for the careful no cliff. */
  const look = (): void => {
    let best = l, cost = Infinity;
    for (let i = -4; i <= 4; i++) {
      const to = l + i * 6;
      let c = Math.abs(i) * 0.3 - (Math.abs(to - lane) < 4 ? 0.5 : 0);
      for (let d = 8; d < 55; d += d < 20 ? 5 : 9) {
        const a = s + d, b = l + (to - l) * Math.min(1, d / 28);
        spline.toWorldXZ(a, b, xz);
        if (features.solidAt(xz[0]!, xz[1]!, 1.2)) c += 4 * (1.2 - d / 60);
        if (who === 'careful' && height(a, b) - height(a + 4, b) > 7) c += 3 * (1.2 - d / 60);
      }
      if (c < cost) { cost = c; best = to; }
    }
    lane = best;
  };
  const steerTo = (to: number, ahead: number, gain: number): number => {
    const h = spline.heading(s, l), v = st.velocity;
    return clamp((Math.atan2(to - l, ahead) - Math.atan2(v.x * Math.cos(h) + v.z * Math.sin(h), v.x * Math.sin(h) - v.z * Math.cos(h))) * gain);
  };
  const drive = (): void => {
    axes.fill(0); for (let i = 0; i < 12; i++) press(i, 0);
    const v = physics.speed;
    if (t) lane = mid(s + 5 + 0.55 * v);
    else if (o.line === undefined && who !== 'straight' && who !== 'keys' && clock > seen) { seen = clock + (who === 'clumsy' ? 0.8 : 0.25); look(); }
    // Standing: everybody wants to go on, and tries it to both sides when it does not work.
    if ((who !== 'keys' || still > 3) && (st.holding || (v < 2 && st.grounded))) { axes[1] = -1; if (still > 2) axes[0] = Math.floor(still / 2) % 2 ? 0.8 : -0.8; return; }
    const swing = Math.sin(clock * 2 * Math.PI / period + phase), hold = steerTo(lane, 0.55 * v + 6, t ? 3 : 1.6), snow = st.grounded || !!st.rail;
    if (who === 'careful') axes[0] = snow ? clamp(hold + (v > 13 ? 0.9 : 0.45) * swing) : 0; // (slows down by turning, as people do)
    else if (who === 'fast') { axes[0] = snow ? clamp(hold + 0.2 * swing) : 0; axes[1] = st.grounded ? -0.9 : 0; }
    else if (who === 'straight') { axes[1] = -0.8; if (t || o.line !== undefined) axes[0] = snow ? hold : 0; }
    else if (who === 'clumsy') {
      if (clock > next) { next = clock + 0.4 + rng.next() * 1.4; spin = rng.next() * 2 - 1; key = rng.next(); }
      axes[0] = clamp(hold * 0.7 + spin * 0.8); axes[1] = key > 0.7 ? -0.7 : key < 0.12 ? 0.8 : 0;
      if (key > 0.35 && key < 0.5) press(PAD.A); else if (key > 0.5 && key < 0.56) press(PAD.LT);
    } else if (who === 'trick') {
      if (snow && !st.rail) {
        axes[0] = hold;
        if (clock > next && v > 7) { next = clock + 2.5 + rng.next() * 2; crouch = clock + 0.45; spin = rng.next() < 0.75 ? (rng.next() < 0.5 ? -1 : 1) : 0; flip = rng.next() < 0.3 ? (rng.next() < 0.5 ? -1 : 1) : 0; const a = rng.next() * 6.28; grabX = Math.cos(a); grabY = Math.sin(a); }
        if (clock < crouch) { press(PAD.A); axes[0] = spin; axes[1] = flip; }
      } else if (st.rail) { axes[0] = 0; axes[2] = clock % 2 < 1 ? 0.7 : 0; }
      else if (st.airTime > 0.15 && physics.timeToLand > 0.45) { axes[0] = spin; axes[1] = flip; axes[2] = grabX; axes[3] = grabY; if (key > 0.8) press(PAD.LB); }
      if (snow) key = rng.next();
    } else {
      if (clock > next) { next = clock + 0.4 + rng.next() * 2.6; key = Math.floor(rng.next() * 13); }
      if (key < 2) axes[0] = key ? 1 : -1; else if (key < 4) axes[1] = key === 2 ? 1 : -1; else if (key < 6) axes[2] = key === 4 ? 1 : -1; else if (key < 8) axes[3] = key === 6 ? 1 : -1;
      else if (key < 12) press([PAD.A, PAD.X, PAD.LT, PAD.RB][key - 8]!);
    }
  };

  // --- What it was worth -------------------------------------------------------------------------
  let idle = 0, idleS = s, idleL = l, bend = 0, lastYaw = NaN;
  const worth = (): void => { if (clock - idle > log.dull.sec) log.dull = { sec: clock - idle, s0: idleS, s1: s, l: (idleL + l) / 2 }; idle = clock; idleS = s; idleL = l; };

  // (never put into a tree or a wall to begin with)
  if (o.from.y === undefined && !t) { getUpSpot(up, s, l, o.from.yaw, gs, spot); s = spot[0]!; l = spot[1]!; }
  stand(s, l, o.from.yaw, o.from.v, o.from.y ?? Infinity, true);
  const seconds = o.seconds ?? 90, end = t ? t.finish : o.to ?? Infinity;
  let stuck: Fault | null = null;
  let deep = 0, railStill = 0, off = 0, bad = 0;
  for (; clock < seconds && s < end; clock += DT, n++) {
    if (!t && !st.crashed && n % LOOK === 0) features.tunnels.warmAhead(s, l);
    const fallen = st.crashed, onSnow = st.grounded && !st.rail, onRail = st.rail;
    was.copy(st.position); wasV.copy(st.velocity); const deck = sunk();
    if (!fallen) {
      input.edge = input.foreAft = input.compression = input.pop = input.windup = input.grab = 0;
      drive();
      pad.apply(DT, input);
      auto.apply(DT, st, terrain, input);
      if (Math.abs(input.windup) > 0.1 || Math.abs(input.flip ?? 0) > 0.1 || (!st.grounded && Math.abs(input.spin ?? 0) > 0.1) || input.grab > 0 || input.feet || Math.abs(input.pivot ?? 0) > 0.3) turned = clock;
    }
    physics.step(input, DT);
    tamper.after?.(st, s, l);
    if (!Number.isFinite(st.position.x + st.position.y + st.position.z + st.velocity.length() + st.edgeAngle)) { say('nan', 'the rider is nowhere (NaN)'); break; }
    const px = st.position.x, pz = st.position.z, vx = st.velocity.x, vz = st.velocity.z;
    const inside = tunnelWalls(features.tunnels, spline, height, physics.solid, s);
    let held = false;
    if (!inside) { const ice = iceWallPush(features, spline, height, physics.solid, s); held = pinned?.step(DT, ice, physics.speed, physics.state) ?? false; rock.hold(physics, s); held ||= rock.held; }
    if (px !== st.position.x || pz !== st.position.z || vx !== st.velocity.x || vz !== st.velocity.z) pushed = clock;
    spline.project(st.position.x, st.position.z, s, loc); s = Math.max(0, loc[0]!); l = loc[1]!;
    lay();
    if (t && !st.grounded && !st.crashed) pipe.step(DT, t, s, l, st.position.y, st.velocity);

    const v = st.velocity.length(), way = Math.hypot(st.position.x - was.x, st.position.z - was.z), dy = st.position.y + sunk() - was.y - deck;
    log.km += way / 1000;
    // Jumps: further than the speed carries, or lifted. (On and off a rail the board is set onto its line.)
    const room = Math.max(v, wasV.length()) * DT * 1.4;
    if (!fallen && !st.crashed && clock > 0.2) {
      if (st.holding) heldAt = clock;
      if (clock - heldAt < 0.1) { if (dy > L.lift) say('stop-lift', `stopping in deep snow lifts the rider ${dy.toFixed(2)} m in one step`); }
      else if (way > room + L.jump || Math.abs(dy) > room + (onRail || st.rail ? 1.2 : L.jump) + (onSnow !== st.grounded ? 1 : 0)) say('jump', `moved ${way.toFixed(2)} m along and ${dy.toFixed(2)} m up in one step at ${v.toFixed(0)} m/s`);
      // Dead stops: half the speed gone within a tenth of a second and nothing happened that would take it.
      const old = slow[n % slow.length]!;
      if (old > L.stopFrom && v < old * L.stopShare && clock - landed > 0.2 && clock - touched > 0.2 && clock - railed > 0.2 && clock - pushed > 0.2 && !st.holding) say('stop', `${old.toFixed(0)} to ${v.toFixed(0)} m/s in ${L.stopTime} s`);
    } else if (v > wasV.length() + L.fling) say('fling', `thrown from ${wasV.length().toFixed(0)} to ${v.toFixed(0)} m/s`);
    slow[n % slow.length] = st.crashed || (old0(landed, clock)) ? 0 : v;

    if (n % LOOK === 0) {
      const q = at(rings++), h = spline.heading(s, l), top = height(s, l);
      ring[q] = clock; ring[q + 1] = s; ring[q + 2] = l; ring[q + 3] = st.position.y; ring[q + 4] = v;
      ring[q + 5] = v > 1 ? wrap(Math.atan2(vx, -vz) - h) : 0; ring[q + 6] = st.crashed ? 3 : st.rail ? 2 : st.grounded ? 1 : 0;
      // Under the snow where there is no tunnel. (A fallen body lies in it a little.)
      deep = st.position.y + sunk() < top - L.under - (st.crashed ? 1 : 0) && features.tunnels.around(s, l, [], 3).length === 0 ? deep + LOOK * DT : 0;
      if (deep > 0.25) { say('under', `${(top - st.position.y).toFixed(1)} m under the snow, no tunnel there`); break; }
      if (!st.crashed && st.grounded && !st.rail && (st.grabKind !== '' || Math.abs(st.flipAngle) > 0.1)) { if ((bad += LOOK * DT) > 0.5) say('trick-stuck', `still ${st.grabKind || 'in a flip'} on the snow`); } else bad = 0;
      railStill = st.rail && Math.abs(v) < 0.8 ? railStill + LOOK * DT : 0;
      if (railStill > L.railStill) { say('rail-stuck', `stands on a rail for ${L.railStill} s`); break; }
      // Something worth it: an air, a rail, a tunnel, a hit ridden, a turn of 70 degrees.
      off = st.grounded || st.rail || st.crashed ? 0 : off + LOOK * DT;
      if (lastYaw === lastYaw && st.grounded && v > 6) { const d = wrap(ring[q + 5]! - lastYaw); bend = bend * d < 0 ? d : bend + d; }
      lastYaw = ring[q + 5]!;
      if (off > 0.5 || st.rail || inside || st.crashed || Math.abs(bend) > 70 / DEG || features.nearFeature(s, l, 0)) { worth(); if (Math.abs(bend) > 70 / DEG) bend = 0; }
    }
    o.each?.(physics, s, l, clock);
    if (o.mark && n % o.mark === 0) log.marks.push(`${st.position.x},${st.position.y},${st.position.z}`);

    const caught = !t && !inside && (crack?.step(DT, s, l, st, height) ?? false);
    if (st.crashed) {
      if (!fallen) { fallYaw = Math.hypot(wasV.x, wasV.z) > 1 ? Math.atan2(-wasV.x, -wasV.z) : -spline.heading(s, l); rising = 0; wait = rng.next() < 0.5 ? 0.9 : 0.3; if (o.once) break; }
      const k = physics.crash;
      if (rising > 0 || (st.grounded && k.slideSpeed < 1) || k.settled) rising += DT;
      if (rising >= wait || (wait < 0.5 && k.time > 1)) {
        backUp(wrap(spline.heading(s, l) + fallYaw) * -0.55, Math.max(8, Math.min(15, k.speed * 0.7)));
        const near = log.falls.filter((f) => Math.hypot(f.s - s, f.l - l) < L.againRound && clock - f.t < 60);
        if (near.length >= L.againFalls) { say('again', `gets up and falls again, ${near.length} times within ${L.againRound} m (${[...new Set(near.map((f) => f.why))].join(', ')})`); break; }
      } else if (k.time > 12) { say('stuck', 'never comes to rest after a fall'); break; }
      stillAt = clock;
      continue;
    }
    // Getting nowhere.
    still = v < 1.5 ? still + DT : 0;
    if (Math.hypot(s - stillS, l - stillL) > L.stuckRound) { stillS = s; stillL = l; stillAt = clock; stuck = null; }
    else if (clock - stillAt > L.stuckFor) {
      if (!stuck) { say('stuck', ''); stuck = log.faults[log.faults.length - 1] ?? null; }
      if (stuck) { stuck.held = clock - stillAt; stuck.what = `${stuck.held.toFixed(0)} s without getting ${L.stuckRound} m further`; }
      if (clock - stillAt > L.heldFor) break;
    }
    if (t) { if (inGap(t, s) && st.grounded && v < 3 && still > 2) backUp(0, 8); continue; }
    if (gaps.step(DT, s, l, st.grounded && !st.rail, height)) backUp(0, 8);
    else if (caught && help.wayOut(up, s, l, gs, spot)) backUp(spot[2]!, 8, true);
    else if (wedged.step(DT, s, l, (physics.shoving || physics.atRock || held) && !inside, physics.atRock || held) && help.wayOut(up, s, l, gs, spot)) { say('lifted-out', 'cannot get going for 4 s and is put down elsewhere by the game'); backUp(spot[2]!, 8, true); }
  }
  worth();
  log.sec = clock; log.steps = n; log.end = { s, l };
  if (o.mark) log.marks.push(`${st.position.x},${st.position.y},${st.position.z}`);
  return log;
}
/** Just landed: the speed before it is no measure for the speed after. */
const old0 = (landed: number, clock: number): boolean => clock - landed < DT * 1.5;
const inGap = (t: Track, s: number): boolean => t.zones.some((z) => z.kind === 'gap' && s >= z.s0 - 2 && s <= z.s1);
/** Campaign.rescue: back beyond the gap, and from far beside the track on its middle. */
function rescue(t: Track, out: Float64Array, mid: (s: number) => number): void {
  if (out[0]! > t.finish) return;
  const gap = t.zones.find((z) => z.kind === 'gap' && out[0]! >= z.s0 - 2 && out[0]! <= z.s1);
  if (gap) out[0] = gap.s1 + 2;
  const i = Math.max(0, Math.min(t.count - 1, Math.round(out[0]! - t.from)));
  if (gap || Math.abs(out[1]! - mid(out[0]!)) > t.half[i]! + 12) { out[1] = mid(out[0]!); return; }
  for (const b of t.tunnels) { const u = Math.round(out[0]! - b.sa), path = b.routes[0]!.path; if (path && u >= 0 && u < path.length && Math.abs(out[1]! - b.l - path[u]!) < b.bore!.w) { out[1] = b.l + path[u]!; return; } }
}
export const onATrack = (s: number, l: number): boolean => trackOn(s, l) !== null;
