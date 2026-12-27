import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { EventBus, type GameEvents } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { makeRail, StaticRails } from '../src/physics/Rails';
import { FALLEN, RIDER, Solids } from '../src/physics/Solids';
import { Walker, type WalkWorld } from '../src/foot/Walker';
import { RailMasts } from '../src/terrain/RailMasts';
import { ChairLift } from '../src/living/ChairLift';
import { Gondola } from '../src/living/Gondola';
import { type Deck, DeckGround } from '../src/living/LiftRails';
import type { Ropeway } from '../src/living/Ropeway';
import { pushOut } from '../src/living/Vehicles';
import type { Ground, GroundSample } from '../src/terrain/Ground';
import { InclinedPlane } from './helpers';

/** A canvas nobody looks at (the signs' picture). */
vi.stubGlobal('document', { body: { appendChild: () => undefined }, createElement: () => {
  const g: unknown = new Proxy({}, { get: (_t, k) => k === 'measureText' ? () => ({ width: 10 }) : String(k).startsWith('create') ? () => ({ addColorStop: () => undefined }) : () => undefined, set: () => true });
  return { width: 0, height: 0, style: {}, getContext: () => g };
} });

/** A mountainside of 15 degrees falling toward -z: s runs down it, l across. */
const FALL = Math.tan((15 * Math.PI) / 180), N = new THREE.Vector3(0, 1, -FALL).normalize();
const height = (_x: number, z: number): number => z * FALL;
const hill: Ground = { sample: (x: number, z: number, out: GroundSample) => { out.height = height(x, z); if (!out.heightOnly) { out.normal.copy(N); out.surface = 'powder'; } return out; } };
const slope = { toWorldXZ: (s: number, l: number, out: Float64Array) => { out[0] = l; out[1] = -s; return out; } };
const DT = 1 / 120;

/** Is (x, z) on that deck, or within `more` of it? */
const within = (d: Deck, x: number, z: number, more: number): boolean => { const c = Math.cos(d.yaw), s = Math.sin(d.yaw), dx = x - d.x, dz = z - d.z; return Math.abs(dx * c - dz * s) < d.hw + more && Math.abs(dx * s + dz * c) < d.hd + more; };

const lifts = new Map<string, Ropeway>();
function liftOf(kind: 'gondola' | 'chair'): Ropeway {
  if (!lifts.has(kind)) {
    const lift = kind === 'gondola' ? new Gondola(hill, slope, () => 0, true) : new ChairLift(hill, slope, () => 0, true);
    lift.frame(1 / 30, 0, 0, new THREE.Vector3());
    lifts.set(kind, lift.way as Ropeway);
  }
  return lifts.get(kind)!;
}

/** A rider at a station: `at` gives the world point of a place in its own frame (x across, z out along the line, y over the floor). */
class Scene {
  readonly way: Ropeway;
  readonly solids = new Solids();
  readonly ground = new DeckGround(hill);
  readonly physics: SnowboardPhysics;
  readonly input = createInput();
  hardest = 0;
  falls = 0;
  private readonly st: { x: number; y: number; z: number; yaw: number };
  readonly m: number;
  constructor(kind: 'gondola' | 'chair', top: boolean) {
    this.way = liftOf(kind);
    this.solids.sources = [this.way];
    this.ground.sources = [this.way];
    this.ground.solids = this.solids;
    const w = this.way as unknown as { st: Scene['st'][]; riderSide: number[] };
    this.st = w.st[top ? 0 : 1]!;
    this.m = -w.riderSide[top ? 0 : 1]!;
    const bus = new EventBus<GameEvents>();
    bus.on('bail', () => { this.falls++; });
    this.physics = new SnowboardPhysics(this.ground, ARCADE_PHYSICS, bus);
  }
  at(x: number, y: number, z: number): THREE.Vector3 {
    const f = this.st, c = Math.cos(f.yaw), s = Math.sin(f.yaw), u = this.m * x;
    return new THREE.Vector3(f.x + u * c + z * s, f.y + y, f.z - u * s + z * c);
  }
  /** Where the rider is, in the station's frame. */
  get here(): THREE.Vector3 {
    const f = this.st, p = this.physics.solid.position, c = Math.cos(f.yaw), s = Math.sin(f.yaw), dx = p.x - f.x, dz = p.z - f.z;
    return new THREE.Vector3(this.m * (dx * c - dz * s), p.y - f.y, dx * s + dz * c);
  }
  /** Sent from one place toward another at `speed`, in the air (`up` m/s) or on the snow. */
  send(from: [number, number, number], to: [number, number, number], speed: number, up: number | null = null): void {
    const a = this.at(...from), b = this.at(...to), d = b.clone().sub(a).setY(0).normalize();
    if (up === null) this.physics.reset(a.x, a.z, d.x, d.z, speed, false, a.y + 0.05);
    else this.physics.dropFrom(a, d, d.clone().multiplyScalar(speed).setY(up));
  }
  step(): void {
    this.physics.step(this.input, DT);
    if (!this.physics.state.rail) this.hardest = Math.max(this.hardest, this.solids.push(this.physics.solid, this.physics.state.crashed ? FALLEN : RIDER));
  }
  run(seconds: number, each: (p: THREE.Vector3, t: number) => void = () => undefined): void {
    for (let t = 0; t < seconds; t += DT) { this.step(); each(this.here, t); }
  }
}

describe('lift stations are solid', () => {
  for (const top of [true, false]) {
    it(`a rider lands on the gondola's ${top ? 'summit' : 'valley'} roof and rides off its edge`, () => {
      const g = new Scene('gondola', top);
      // From uphill, over the hall, down onto the ridge.
      g.send([0.5, 9, top ? -9 : 3], [0.5, 9, top ? 3 : -9], 9, 0);
      let stood = 0, low = 1e9;
      g.run(6, (p) => {
        if (Math.abs(p.x) < 6.5 && p.z > -10.5 && p.z < 4.5 && p.y > 0) { low = Math.min(low, p.y); if (g.physics.state.grounded) stood += DT; }
      });
      expect(stood).toBeGreaterThan(0.3);
      expect(low).toBeGreaterThan(5.4); // never through it
      expect(g.falls).toBe(0);
      const p = g.here;
      expect(Math.abs(p.x) > 6.7 || p.z < -10.7 || p.z > 4.7).toBe(true); // and off it again
    });
  }

  it('nobody stays on a roof: put down anywhere on one, a rider who steers gets off', () => {
    for (const [kind, spots] of [['gondola', [[0, 8.2, -3], [0, 8.2, 3], [3, 8.2, -8], [-5, 8.2, 0]]], ['chair', [[0, 7, -2], [0, 7, 5], [1.5, 7, -6], [5.5, 3.2, 1.5], [0, 3.2, -9.75]]]] as const) {
      for (const [x, y, z] of spots) {
        const g = new Scene(kind, true);
        g.send([x, y, z], [x - 1, y, z - 1], 0, 0);
        g.input.foreAft = 0.6;
        let t0 = -1;
        g.run(20, (p, t) => {
          if (t0 < 0 && p.y < 1.6) t0 = t;
          g.input.edge = t % 6 < 2 ? 0 : t % 6 < 4 ? 0.4 : -0.4;
          // (down on the roof they get up on the roof, as in the game)
          if (g.physics.crash.settled && g.physics.state.crashed) { const s = g.physics.state; g.physics.getUp(s.position.x, s.position.z, 0, -1, 3, 1, s.position.y); }
        });
        expect(t0, `${kind} ${x} ${z}`).toBeGreaterThan(0);
      }
    }
  });

  const WALLS: readonly (readonly [string, 'gondola' | 'chair', [number, number, number], [number, number, number], (p: THREE.Vector3) => boolean])[] = [
    ['the glass on the outer side', 'gondola', [14, 0, -4], [0, 0, -4], (p) => p.x < 6 && p.z > -10.4 && p.z < 4],
    ['the back wall', 'gondola', [2, 0, -20], [2, 0, 0], (p) => p.z > -10.4 && Math.abs(p.x) < 6],
    ['the wall by the door', 'gondola', [-14, 0, -7], [0, 0, -7], (p) => p.x > -6 && p.z > -10.4 && p.z < -3.2],
    ['the drive house', 'chair', [-8, 0, -9.75], [0, 0, -9.75], (p) => Math.abs(p.x) < 1.6 && Math.abs(p.z + 9.75) < 1],
    ['the hut', 'chair', [5.5, 0, 8], [5.5, 0, 0], (p) => Math.abs(p.x - 5.5) < 1.3 && Math.abs(p.z - 1.5) < 1.2],
    ['the housing over the wheel', 'chair', [9, 4, 0], [0, 4, 0], (p) => Math.abs(p.x) < 3.4 && p.y > 3.7 && p.y < 5.3 && Math.abs(p.z + 1.5) < 6],
  ];
  for (const [name, kind, from, to, inside] of WALLS) it(`${name} stops a rider at any height and speed, and never ends the run`, () => {
    for (const up of [0.3, 1.5, 3]) for (const speed of [4, 12, 22, 32]) {
      if (name === 'the hut' && up > 1.5 || name === 'the drive house' && up > 1.5) continue;
      const g = new Scene(kind, true);
      if (name === 'the housing over the wheel') g.send([from[0], from[1] + up * 0.3, from[2]], to, speed, 0.5); else g.send([from[0], up, from[2]], to, speed, 1.2);
      let in_ = 0, hitAt = -1;
      g.run(1.6, (p, t) => { if (inside(p)) in_++; if (hitAt < 0 && g.hardest > 1) hitAt = t; });
      expect(in_, `${up} m up at ${speed} m/s`).toBe(0);
      if (speed > 4 && name !== 'the housing over the wheel') expect(hitAt).toBeGreaterThan(0);
      expect(g.falls).toBe(0);
    }
  });

  it('a tumbling rider does not go through a wall either', () => {
    for (const speed of [6, 14, 26]) {
      const g = new Scene('gondola', true);
      g.send([13, 1.5, -4], [0, 0, -4], speed, 1);
      g.physics.knockDown("impact");
      g.run(3, (p) => { expect(p.x > 5.9 || p.z < -10.3 || p.z > 3.9, `${speed}: ${p.x.toFixed(2)} ${p.z.toFixed(2)}`).toBe(true); });
    }
  });

  it('the doorway and the open end are open, and the hall can be left again', () => {
    const g = new Scene('gondola', false);
    g.send([-12, 0, -1.5], [0, 0, -1.5], 6);
    let most = -1e9;
    g.run(1.5, (p) => { most = Math.max(most, p.x); });
    expect(most).toBeGreaterThan(-3);
    const out = new Scene('gondola', false);
    out.send([-3, 0, -1], [-3, 0, 9], 6);
    let far = -1e9;
    out.run(1.5, (p) => { far = Math.max(far, p.z); });
    expect(far).toBeGreaterThan(5);
  });

  it('a glancing touch keeps most of the speed', () => {
    const g = new Scene('gondola', true), dir = 0.25;
    g.send([8, 1.2, -9], [8 - dir * 10, 1.2, 1], 14, 1);
    let least = 1e9;
    g.run(0.6, () => { least = Math.min(least, Math.hypot(g.physics.state.velocity.x, g.physics.state.velocity.z)); });
    expect(g.hardest).toBeGreaterThan(1);
    expect(least).toBeGreaterThan(9);
  });

  it('from the slope below, the foundation is met, not ridden up', () => {
    for (const kind of ['gondola', 'chair'] as const) for (const x of [-3, 0, 3]) {
      const g = new Scene(kind, true);
      // (the top station's valley side stands high over the snow)
      const a = g.at(x, 0, 16);
      a.y = height(a.x, a.z) + 0.05;
      const b = g.at(x, 0, 0), d = b.clone().sub(a).setY(0).normalize();
      g.physics.reset(a.x, a.z, d.x, d.z, 16, false, a.y);
      let in_ = 0;
      g.run(2, (p) => { if (p.y < -0.6 && p.z < (kind === 'gondola' ? 4.6 : 5.9) && p.z > -9 && Math.abs(p.x) < 6) in_++; });
      expect(in_, `${kind} ${x}`).toBe(0);
    }
  });

  it('a ramp is ridden exactly where it is drawn, down to the snow all round it, also across a steep slope', () => {
    for (const lean of [0, 0.45, -0.45]) {
      const high = (x: number, z: number): number => z * FALL + x * lean;
      const steep: Ground = { sample: (x, z, out) => { out.height = high(x, z); if (!out.heightOnly) out.normal.set(-lean, 1, -FALL).normalize(); return out; } };
      for (const Lift of [Gondola, ChairLift]) {
        const lift = new Lift(steep, slope, () => 0, true);
        lift.frame(1 / 30, 0, 0, new THREE.Vector3());
        const way = lift.way as unknown as { decks: Deck[]; ramps: { pos: Float64Array; mesh: THREE.Mesh } }, pos = way.ramps.pos, index = way.ramps.mesh.geometry.index!.array, ground = new DeckGround(steep);
        ground.sources = [way];
        const gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'groomer', heightOnly: true }, at = (x: number, z: number): number => ground.sample(x, z, gs).height;
        // In the middle of every triangle that lies over the snow and beside the deck.
        let seen = 0;
        for (let i = 0; i < index.length; i += 3) {
          const m = [0, 1, 2].map((k) => (pos[index[i]! * 3 + k]! + pos[index[i + 1]! * 3 + k]! + pos[index[i + 2]! * 3 + k]!) / 3);
          if (m[1]! < high(m[0]!, m[2]!) + 0.1 || way.decks.slice(0, 2).some((d) => Math.abs(m[1]! - d.y) < 30 && Math.hypot(m[0]! - d.x, m[2]! - d.z) < Math.hypot(d.hw, d.hd) && within(d, m[0]!, m[2]!, 1))) continue;
          seen++;
          expect(Math.abs(at(m[0]!, m[2]!) - m[1]!), `${lift.constructor.name} leaning ${lean}`).toBeLessThan(0.5);
        }
        expect(seen).toBeGreaterThan(40);
        // And no step in it anywhere: whoever rides up onto it or off it is never lifted at one stroke.
        for (const d of way.decks.slice(2)) for (let a = 0; a < 360; a += 5) {
          const c = Math.cos((a * Math.PI) / 180), sn = Math.sin((a * Math.PI) / 180);
          let was = NaN;
          for (let r = 0; r < 30; r += 0.1) {
            const x = d.x + r * c, z = d.z + r * sn;
            if (way.decks.slice(0, 2).some((o) => within(o, x, z, 0.8))) { was = NaN; continue; }
            const y = at(x, z);
            if (!Number.isNaN(was)) expect(Math.abs(y - was), `${lift.constructor.name} leaning ${lean}, ${a} degrees, ${r.toFixed(1)} m out`).toBeLessThan(0.1 * (d.bank! + 1));
            was = y;
          }
        }
      }
    }
  });

  it('a station is solid as wide as its deck is drawn', () => {
    for (const kind of ['gondola', 'chair'] as const) for (const top of [true, false]) {
      const g = new Scene(kind, top), foot = (g.way as unknown as { foot(i: number): number[] }).foot(top ? 0 : 1);
      const shape = (g.way as unknown as { terminals: { solid: { mesh: THREE.Mesh } }[] }).terminals[top ? 0 : 1]!.solid.mesh.geometry.getAttribute('position');
      for (let i = 0; i < shape.count; i++) {
        if (shape.getY(i) > 0.1) continue;
        // (built mirrored, if it stands mirrored)
        const x = g.m * shape.getX(i), z = shape.getZ(i);
        expect(x > foot[0]! - 0.05 && x < foot[1]! + 0.05 && z > foot[2]! - 0.05 && z < foot[3]! + 0.05, `${kind} ${top}: ${x.toFixed(2)}, ${z.toFixed(2)}`).toBe(true);
      }
    }
  });

  it('the snow banked up to a ramp is ground: landed on, and ridden up onto from the side', () => {
    for (const kind of ['gondola', 'chair'] as const) for (const top of [true, false]) {
      const d = new Scene(kind, top).way.decks[top ? 2 : 3]!, c = Math.cos(d.yaw), sn = Math.sin(d.yaw);
      const place = (u: number, v: number): THREE.Vector3 => new THREE.Vector3(d.x + u * c + v * sn, 0, d.z - u * sn + v * c);
      const meshes = (new Scene(kind, top).way as unknown as { ramps: { pos: Float64Array } }).ramps.pos;
      let tried = 0;
      for (const side of [-1, 1]) for (const u of [-0.7, -0.3, 0.1]) {
        const g = new Scene(kind, top), s = g.physics.state, gs: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'groomer' };
        const bed = d.y + u * d.hw * d.tilt!, on = place(u * d.hw, side * (d.hd + 1)), out = place(u * d.hw, side * (d.hd + 6)), up = place(0, side).sub(place(0, 0));
        if (bed - height(on.x, on.z) < 1.5) continue; // (the bank is low here)
        tried++;
        const bank = g.ground.sample(on.x, on.z, gs).height;
        expect(bed - bank).toBeCloseTo(d.bank!, 5);
        expect(gs.normal.dot(up)).toBeGreaterThan(0.5); // it leans outward
        // It is where it is drawn: some corner of the bank's foot is under the snow, none of it hangs in the air.
        for (let i = 0; i < meshes.length; i += 3) {
          const x = meshes[i]! - d.x, z = meshes[i + 2]! - d.z, along = x * c - z * sn, across = x * sn + z * c;
          if (Math.abs(along) > d.hw || Math.abs(across) < d.hd + 0.3 || Math.abs(across) > d.hd + 12 || Math.abs(meshes[i + 1]! - d.y) > 12) continue;
          expect(meshes[i + 1]!).toBeLessThan(height(meshes[i]!, meshes[i + 2]!) + 0.05);
        }
        // Dropped onto it.
        g.physics.dropFrom(on.clone().setY(bank + 2), up.clone().negate(), new THREE.Vector3(0, -5, 0));
        let deep = 0;
        const watch = (): void => { deep = Math.max(deep, g.ground.sample(s.position.x, s.position.z, gs).height - s.position.y); };
        g.run(1, watch);
        expect(deep, `${kind} ${side} ${u}`).toBeLessThan(0.45);
        // Ridden at from the side.
        for (const speed of [5, 11, 18]) {
          g.physics.reset(out.x, out.z, -up.x, -up.z, speed, false, height(out.x, out.z));
          deep = 0;
          g.run(1.2, watch);
          expect(deep, `${kind} ${side} ${u} at ${speed} m/s`).toBeLessThan(0.45);
        }
        expect(g.falls, `${kind} ${side} ${u}`).toBe(0);
      }
      if (top) expect(tried, kind).toBeGreaterThan(0);
    }
  });

  it('towers are solid all the way up', () => {
    const g = new Scene('gondola', true), w = g.way as unknown as { towerX: Float64Array; towerY: Float64Array; towerZ: Float64Array };
    for (const up of [0.2, 3, 8]) {
      const x = w.towerX[1]!, z = w.towerZ[1]!, p = new THREE.Vector3(x + 7, height(x + 7, z) + up, z);
      g.physics.dropFrom(p, new THREE.Vector3(-1, 0, 0), new THREE.Vector3(-14, 2, 0));
      let least = 1e9;
      g.run(1, () => { const q = g.physics.solid.position; least = Math.min(least, Math.max(Math.abs(q.x - x), Math.abs(q.z - z))); });
      expect(least, `${up} m up`).toBeGreaterThan(0.39);
    }
  });

  it('on foot: a wall stops the walker, off the deck they drop to the snow', () => {
    const g = new Scene('gondola', true), w = new Walker(), world: WalkWorld = { ground: g.ground, obstacleAt: (x, z, r, at) => g.solids.hits(x, z, r, at) }, dt = 1 / 60;
    const go = (from: [number, number, number], to: [number, number, number], seconds: number): THREE.Vector3 => {
      const a = g.at(...from), b = g.at(...to);
      w.begin(a.x, a.z, Math.atan2(-(b.x - a.x), -(b.z - a.z)), world, a.y);
      for (let t = 0; t < seconds; t += dt) w.step(dt, 1, 0, w.yaw, world);
      g.physics.state.position.set(w.x, w.y, w.z);
      return g.here;
    };
    const wall = go([-10, 0, -7], [0, 0, -7], 4);
    expect(wall.x).toBeLessThan(-6.4); expect(wall.y).toBeCloseTo(0, 1);
    const door = go([-10, 0, -1.5], [0, 0, -1.5], 3);
    expect(door.x).toBeGreaterThan(-3);
    const down = go([-3, 0, 2], [-3, 0, 12], 5), p = g.at(down.x, 0, down.z);
    expect(down.z).toBeGreaterThan(5); expect(w.y).toBeCloseTo(height(p.x, p.z), 1);
  });

  it('the old ropeway: its pylons and the ruin at its top are solid, and the cable runs free over them', () => {
    const y = (z: number): number => height(0, z), rail = makeRail(1, 'rail', new THREE.Vector3(0, y(0) + 2.5, 0), new THREE.Vector3(0, y(-16) + 6, -16));
    rail.mast = { end: 6, crib: 2.5, foot: 0 };
    const masts = new RailMasts(new StaticRails([rail])), solids = new Solids(), at = (x: number, up: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y(z) + up, z);
    solids.sources = [masts];
    masts.look(0, -8);
    for (const up of [0, 2, 4]) expect(solids.push({ position: at(0.3, up, -16), velocity: new THREE.Vector3(-5, 0, 0) }, RIDER)).toBeGreaterThan(4);
    expect(solids.push({ position: at(0, 6, -16), velocity: new THREE.Vector3(0, 0, -5) }, RIDER)).toBe(0);
    expect(solids.hits(2.4, 0, 0, y(0) + 0.8)).toBe(true); // (beside the anchor)
    expect(solids.hits(0, 0, 0.3, y(0) + 0.8)).toBe(false);
  });

  it('costs next to nothing', () => {
    const g = new Scene('gondola', true), p = { position: g.at(5.5, 2, -4), velocity: new THREE.Vector3(1, 0, 0) }, s: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'groomer', probeY: 0 };
    // (the quickest of ten rounds: a busy computer only ever adds)
    let best = Infinity;
    for (let round = 0; round < 10; round++) {
      const t0 = performance.now();
      for (let i = 0; i < 10_000; i++) { g.solids.push(p, RIDER); s.probeY = p.position.y + 1; g.ground.sample(p.position.x, p.position.z, s); }
      best = Math.min(best, (performance.now() - t0) / 10_000);
    }
    expect(best).toBeLessThan(0.02); // ms for one step
  });
});

describe('vehicles are solid', () => {
  it('a snowcat driving across the rider pushes them aside instead of through them', () => {
    const physics = new SnowboardPhysics(new InclinedPlane(15), ARCADE_PHYSICS, new EventBus<GameEvents>());
    physics.reset(0, 0, 0, -1, 0.5);
    const input = createInput();
    let worst = 0;
    for (let i = 0; i < 480; i++) {
      const t = i / 120, cx = -12 + t * 6, p = physics.state.position;
      physics.step(input, 1 / 120);
      pushOut(p, physics.state.velocity, cx, -1, Math.PI / 2, 2.2, 3.4, 6, 0);
      const d = 3.4 + 0.35 - Math.abs(p.x - cx), across = 2.2 + 0.35 - Math.abs(p.z + 1);
      if (d > 0 && across > 0) worst = Math.max(worst, Math.min(d, across));
    }
    expect(worst).toBeLessThan(0.05); // never left inside the cat
    expect(physics.state.crashed).toBe(false);
  });
});
