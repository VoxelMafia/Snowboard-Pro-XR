import { describe, expect, it } from 'vitest';
import { CRUISE, Flight, FlightModel, JUMP_MOST, LEAST, LetGo, TAKE_OFF, TREETOPS, TWICE, downhill, hands, pilotTo, topSpeed, type FlightWorld } from '../src/heli/Flight';
import { FlightInput } from '../src/heli/FlightInput';
import { coarsen } from '../src/heli/HighView';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { wrapAngle } from '../src/vr/Stance';
import { Vector3 } from 'three';
import { InclinedPlane } from './helpers';

/** A round mountain: 30 degrees down on every side of its top at the origin. */
const cone: FlightWorld = { height: (x, z) => 3000 - 0.58 * Math.hypot(x, z), ready: () => true, open: () => true };
const DT = 1 / 120;
const fly = (f: Flight, seconds: number, st = hands(), jump = false): void => { for (let t = 0; t < seconds && f.active; t += DT) f.step(DT, st, jump); };
const boarded = (x: number, z: number, w = cone): Flight => { const f = new Flight(w); f.board(x, w.height(x, z), z, 0); return f; };

describe('flying the helicopter', () => {
  it('takes off by itself and then hangs still, holding its height', () => {
    const f = boarded(0, 400);
    fly(f, 12);
    expect(f.phase).toBe('fly');
    const { x, y, z } = f.model;
    fly(f, 10);
    expect(Math.hypot(f.model.x - x, f.model.z - z)).toBeLessThan(0.5);
    expect(Math.abs(f.model.y - y)).toBeLessThan(1);
    expect(f.model.clear).toBeGreaterThan(TAKE_OFF - 2);
  });

  for (const gentle of [false, true]) it(`flies down, across and up the hill, never into the snow${gentle ? ', in the headset too' : ''}`, () => {
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.7]) {
      const f = boarded(0, 900);
      fly(f, 10);
      f.model.yaw = yaw; f.model.gentle = gentle;
      let low = Infinity, fast = 0;
      for (let t = 0; t < 20; t += DT) { f.step(DT, { move: 1, slide: 0, turn: 0, lift: 0.3 }, false); low = Math.min(low, f.model.y - cone.height(f.model.x, f.model.z)); fast = Math.max(fast, f.model.speed); }
      expect(low).toBeGreaterThan(6);
      expect(fast).toBeGreaterThan(18);
      expect(fast).toBeLessThan(CRUISE + 1);
    }
  });

  it('follows a face that falls away steeply, and is no lower where the valley begins', () => {
    for (const gentle of [false, true]) for (const hold of [26, 60, 170]) for (const deg of [30, 45, 55]) {
      const drop = Math.tan((deg * Math.PI) / 180);
      const w: FlightWorld = { ...cone, height: (_x, z) => 3000 - Math.min(1200, Math.max(0, -z)) * drop };
      const m = new FlightModel();
      m.place(0, 3000, 300, 0); m.gentle = gentle; m.hold = hold; m.y = 3000 + hold;
      let high = 0, low = Infinity, hard = 0;
      for (let t = 0; t < 70; t += DT) {
        const vy = m.vy;
        m.step(DT, { ...hands(), move: 1 }, w);
        const over = m.y - w.height(m.x, m.z);
        high = Math.max(high, over); low = Math.min(low, over); hard = Math.max(hard, Math.abs(m.vy - vy) / DT);
      }
      expect(high).toBeLessThan(hold + 45);
      expect(low).toBeGreaterThan(hold - 5);
      expect(hard).toBeLessThan(gentle ? 5.1 : 9.1);
      expect(m.z).toBeLessThan(-850); // (down the face, not stopped before it)
    }
  });

  it('stick right turns right, stick up climbs, and low down it is slow', () => {
    const f = boarded(0, 900);
    fly(f, 12);
    const yaw = f.model.yaw, high = f.model.y;
    fly(f, 1, { move: 0, slide: 0, turn: 1, lift: 1 });
    expect(wrapAngle(f.model.yaw - yaw)).toBeLessThan(-0.5);
    expect(f.model.y).toBeGreaterThan(high + 3);
    expect(topSpeed(4)).toBeLessThan(10);
  });

  it('in the headset, turns the view slowly and lifts it softly', () => {
    const f = boarded(0, 900);
    f.model.gentle = true;
    fly(f, 12);
    let vy = f.model.vy;
    for (let t = 0; t < 6; t += DT) {
      f.step(DT, { move: 1, slide: 1, turn: 1, lift: 1 }, false);
      expect(Math.abs(f.model.yawRate)).toBeLessThan(0.46);
      expect(Math.abs(f.model.vy - vy) / DT).toBeLessThan(5.1);
      vy = f.model.vy;
    }
  });

  it('keeps over the treetops', () => {
    const forest: FlightWorld = { ...cone, open: (x) => Math.abs(x) > 20 };
    const f = boarded(0, 900, forest);
    fly(f, 10);
    fly(f, 8, { move: 0, slide: 0, turn: 0, lift: -1 });
    expect(f.model.clear).toBeGreaterThan(TREETOPS - 1.5);
    const g = boarded(300, 900, forest);
    fly(g, 10);
    fly(g, 12, { move: 0, slide: 0, turn: 0, lift: -1 });
    expect(g.model.clear).toBeLessThan(LEAST + 1);
  });

  it('asked to jump from high up, comes down nose first down the hill and lets the rider go low and slow', () => {
    for (const gentle of [false, true]) for (const [x, z] of [[0, 900], [900, 0], [-600, -600]] as const) {
      const f = boarded(x, z);
      f.model.gentle = gentle;
      fly(f, 10);
      fly(f, 4, { move: 1, slide: 0, turn: 0, lift: 0 });
      f.step(DT, hands(), true);
      expect(f.phase).toBe('drop');
      let t = 0;
      while (f.active && t < 20) { f.step(DT, hands(), false); t += DT; }
      expect(f.jumped).toBe(true);
      expect(t).toBeLessThan(14);
      expect(f.model.clear).toBeLessThan(JUMP_MOST);
      expect(Math.abs(wrapAngle(f.model.yaw - downhill(cone, f.model.x, f.model.z)))).toBeLessThan(0.5);
    }
  });

  it('left alone with somewhere to go, the pilot flies there, even round the mountain', () => {
    const f = new Flight(cone);
    f.board(0, cone.height(0, 500), 500, 0, 1, { x: 300, z: -900, name: 'North face' });
    fly(f, 90);
    expect(f.toGo).toBeLessThan(8);
    expect(f.model.speed).toBeLessThan(1);
  });

  it('skips to the start, waiting for its snow', () => {
    let made = false;
    const f = new Flight({ ...cone, ready: () => made, height: (x, z) => (made || z > 0 ? cone.height(x, z) : NaN) });
    f.board(0, cone.height(0, 500), 500, 0, 1, { x: 0, z: -2000, name: 'Track' });
    f.skip();
    fly(f, 3);
    expect(f.waiting).toBe(true);
    made = true;
    fly(f, 4);
    expect(f.jumped).toBe(true);
    expect(f.model.y - cone.height(f.model.x, f.model.z)).toBeLessThan(JUMP_MOST);
    expect(Math.hypot(f.model.x, f.model.z + 2000)).toBeLessThan(12);
  });

  it('the pilot stops without swinging back and forth', () => {
    const m = new FlightModel(), st = hands();
    m.place(0, cone.height(0, 800), 800, 0); m.hold = 30;
    let last = Infinity, back = 0;
    for (let t = 0; t < 60; t += DT) { const d = pilotTo(m, 0, 1500, 14, st); m.step(DT, st, cone); if (d > last + 0.01) back++; last = d; }
    expect(last).toBeLessThan(3);
    expect(back * DT).toBeLessThan(4);
  });
});

describe('jumping from any height', () => {
  /** Presses at these times, s; when the rider let go, or NaN within 4 s. */
  const letGo = (presses: number[], w: FlightWorld = cone, y = 170, vx = 0): number => {
    const l = new LetGo(), left = [...presses], up = w.height(900, 0) + y;
    for (let t = 0; t < 4; t += DT) { const jump = left.length > 0 && t >= left[0]!; if (jump) left.shift(); if (l.step(DT, jump, TWICE, w, 900, up, 0, vx, 0, 0)) return t; }
    return NaN;
  };

  it('two quick presses let go at once, one or two slow ones never', () => {
    expect(letGo([1, 1.25])).toBeCloseTo(1.25, 1);
    expect(letGo([1])).toBeNaN();
    expect(letGo([1, 1.8])).toBeNaN();
  });

  it('waits for the snow it will land on, but not for ever', () => {
    let asked = 0;
    const far: FlightWorld = { ...cone, ready: (x) => x < 1000 || ++asked > 60 };
    expect(letGo([1, 1.2], far, 170, 40)).toBeGreaterThan(1.21);
    expect(letGo([1, 1.2], { ...cone, ready: (x) => x < 1000 }, 170, 40)).toBeCloseTo(2.4, 1);
    expect(letGo([1, 1.2], { ...cone, ready: () => false })).toBeNaN();
  });

  it('a double press leaps from the top, a single one still comes down first', () => {
    for (const twice of [true, false]) {
      const f = boarded(0, 900);
      fly(f, 10);
      fly(f, 14, { ...hands(), lift: 1 });
      const high = f.model.clear;
      expect(high).toBeGreaterThan(120);
      f.step(DT, hands(), true);
      expect(f.phase).toBe('drop');
      fly(f, 0.2);
      f.step(DT, hands(), true, twice);
      expect(f.jumped).toBe(twice);
      if (twice) expect(f.model.clear).toBeGreaterThan(high - 5);
    }
  });

  for (const surface of ['powder', 'groomer', 'ice'] as const) it(`no fall knocks the rider out: ${surface}`, () => {
    for (const pitch of [0, 20, 35, 50]) for (const high of [4, 30, 80, 170, 400]) for (const v of [0, 14, 42]) {
      const ground = new InclinedPlane(pitch, surface), p = new SnowboardPhysics(ground, ARCADE_PHYSICS);
      p.dropFrom(new Vector3(0, high, 0), new Vector3(0, 0, -1), new Vector3(2.4, 0.6, -v));
      const still = { edge: 0, foreAft: 0, compression: 0, pop: 0, windup: 0, grab: 0, assist: 1 };
      let t = 0;
      while (!p.state.grounded && t < 40) { p.step(still, DT); t += DT; }
      for (let k = 0; k < 240; k++) p.step(still, DT);
      expect([pitch, high, v, p.state.crashed, p.state.crashReason]).toEqual([pitch, high, v, false, null]);
      expect(Number.isFinite(p.state.position.y)).toBe(true);
      expect(p.state.grounded || p.state.airTime < 1).toBe(true);
    }
  });

  it('a stick still held from flying asks for nothing, until it is let go', () => {
    const held = new Set(['KeyW']), hand = new FlightInput(), down = (c: string): boolean => held.has(c);
    expect(hand.stillFlying(down)).toBe(true);
    held.clear();
    expect(hand.stillFlying(down)).toBe(false);
  });

  it('a hard slam that is no helicopter jump is still a crash, also right after one', () => {
    const p = new SnowboardPhysics(new InclinedPlane(0, 'groomer'), ARCADE_PHYSICS), still = { edge: 0, foreAft: 0, compression: 0, pop: 0, windup: 0, grab: 0 };
    p.dropFrom(new Vector3(0, 60, 0), new Vector3(0, 0, -1), new Vector3(0, 0, -8));
    for (let k = 0; k < 1200 && !p.state.grounded; k++) p.step(still, DT);
    expect(p.state.crashed).toBe(false);
    p.state.position.y += 60;
    for (let k = 0; k < 1200 && !p.state.crashed; k++) p.step(still, DT);
    expect(p.state.crashReason).toBe('impact');
  });
});

describe('the snow seen from the air (HighView)', () => {
  /** A tile as TerrainRenderer indexes it, without the quads `gone`, and three points of rock at the end. */
  const tile = (ns: number, nl: number, gone: (i: number, j: number) => boolean): number[] => {
    const out: number[] = [];
    for (let i = 0; i < ns - 1; i++) for (let j = 0; j < nl - 1; j++) if (!gone(i, j)) { const a = i * nl + j; out.push(a, a + 1, a + nl, a + 1, a + nl + 1, a + nl); }
    return [...out, ns * nl, ns * nl + 1, ns * nl + 2];
  };
  const hole = (i: number, j: number): boolean => (i >= 21 && i <= 34 && j >= 8 && j <= 13) || (i === 50 && j === 40);
  for (const step of [2, 4]) for (const [ns, nl, gone] of [[65, 56, null], [33, 111, null], [9, 8, null], [6, 7, null], [5, 5, null], [65, 56, hole]] as const) it(`every ${step} points: covers a ${ns} x ${nl} tile${gone ? ' with a tunnel in it' : ''} once, its edges point for point, with far fewer triangles`, () => {
    const src = tile(ns, nl, gone ?? (() => false)), buf = new Uint32Array(src.length), n = coarsen(src, src.length, ns, nl, buf, step), idx = [...buf.slice(0, n - 3)];
    expect([...buf.slice(n - 3, n)]).toEqual(src.slice(-3));
    const edgesOf = (t: number[]): Set<string> => { const e = new Set<string>(); for (let k = 0; k < t.length; k++) e.add(`${t[k]}>${t[k % 3 === 2 ? k - 2 : k + 1]}`); return e; };
    const open = (e: Set<string>): string[] => [...e].filter((x) => { const [a, b] = x.split('>'); return !e.has(`${b}>${a}`); }).sort();
    let area = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const p = [0, 1, 2].map((k) => [Math.floor(idx[t + k]! / nl), idx[t + k]! % nl] as const);
      // Same way round as the fine grid's (row, column), (row, column + 1), (row + 1, column).
      const a = ((p[1]![1] - p[0]![1]) * (p[2]![0] - p[0]![0]) - (p[1]![0] - p[0]![0]) * (p[2]![1] - p[0]![1])) / 2;
      expect(a).toBeGreaterThan(0);
      area += a;
    }
    expect(area).toBe((src.length - 3) / 6);
    // (the tunnel's patch lays all but its mouth again behind the rock: that is thinned too, round the mouth)
    if (gone === hole) {
      const mouth = (i: number, j: number): boolean => i >= 26 && i <= 29 && j >= 10 && j <= 11, patch = tile(ns, nl, (i, j) => !gone(i, j) || mouth(i, j)).slice(0, -3);
      const all = [...src, ...patch], b2 = new Uint32Array(all.length), n2 = coarsen(all, all.length, ns, nl, b2, step), thin = [...b2.slice(0, n2 - 3)];
      expect(open(edgesOf(thin))).toEqual(open(edgesOf([...src.slice(0, -3), ...patch])));
      expect(n2).toBeLessThan(n);
    }
    // Every edge has its partner the other way, except along the outline and the hole, where they are the fine grid's own.
    expect(open(edgesOf(idx))).toEqual(open(edgesOf(src.slice(0, -3))));
    if (ns > 20) expect(idx.length).toBeLessThan((src.length - 3) * (step === 2 ? 0.34 : 0.2));
  });

  it('leaves the cells asked for as they are, and closes round them', () => {
    const src = tile(33, 33, () => false).slice(0, -3), out = new Uint32Array(src.length), idx = [...out.subarray(0, coarsen(src, src.length, 33, 33, out, 2, (i, j) => Math.hypot(i - 16, j - 16) < 8))];
    const tris = (t: number[]): Set<string> => new Set(Array.from({ length: t.length / 3 }, (_, k) => t.slice(k * 3, k * 3 + 3).join()));
    const now = tris(idx);
    for (const t of tris(src)) if (t.split(',').every((v) => Math.hypot(Math.floor(+v / 33) - 16, (+v % 33) - 16) < 7)) expect(now.has(t)).toBe(true);
    const edges = new Set(idx.map((v, k) => `${v}>${idx[k % 3 === 2 ? k - 2 : k + 1]}`)), rim = (v: number): boolean => v < 33 || v >= 32 * 33 || v % 33 === 0 || v % 33 === 32;
    for (const e of edges) { const [a, b] = e.split('>').map(Number) as [number, number]; if (!edges.has(`${b}>${a}`)) expect(rim(a) && rim(b)).toBe(true); }
    expect(idx.length).toBeLessThan(src.length * 0.6);
  });
});
