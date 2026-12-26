import * as THREE from 'three';
import { TrickWords, type WordFrame, type WordWorld } from '../src/score/TrickWords';
import type { GroundSample } from '../src/terrain/Ground';
import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { Competition } from '../src/score/Competition';
import { digitsOf } from '../src/score/RollingPoints';
import { poster } from '../src/score/WordLayout';
import { BESIDE, NEAR, Placer, gate, type Hit, type PlaceAsk, type PlaceWorld } from '../src/score/WordPlace';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TrickTracker } from '../src/training/TrickTracker';

const em = (t: string): number => t.length * 0.5;
const texts = (name: string, gold = ''): string[] => poster(name, gold, em).lines.map((l) => l.text);

describe('a trick name set as a poster', () => {
  it('breaks a long name into short lines and keeps a short one whole', () => {
    expect(texts('FS 360')).toEqual(['FS 360']);
    expect(texts('FS Double Cork 1080 Mute', '+4,080')).toEqual(['FS DOUBLE', 'CORK 1080', 'MUTE', '+4,080']);
    expect(texts('Cab 540 (switch)').join(' ')).toBe('CAB 540 TO SWITCH');
    expect(texts('FS 720 (switch)')).toEqual(['FS 720', 'TO SWITCH']);
  });
  it('never gets wider or longer than can be read at speed', () => {
    const p = poster('50-50 to Lipslide to Nose press to Boardslide rail full line transfer BS 270 out', '+12,480 x7', em);
    expect(p.lines.length).toBeLessThanOrEqual(5);
    expect(p.width).toBeLessThan(9);
    for (const l of p.lines) expect(l.width * l.size).toBeLessThanOrEqual(p.width + 1e-9);
  });
});

/** An even slope down -Z: s = -z, l = x. */
const slope = (over: Partial<PlaceWorld> = {}, hits: Hit[] = []): PlaceWorld => ({
  ground: (_x, z) => z * 0.5, crown: () => false, solid: () => false,
  slope: (x, z, out) => { out[0] = -z; out[1] = x; },
  hits: (_a, _b, _c, _d, out) => { hits.forEach((h, i) => Object.assign(out[i]!, h)); return hits.length; },
  ...over,
});
const ask = (over: Partial<PlaceAsk> = {}): PlaceAsk => ({ x: 0, y: 0, z: 0, dx: 0, dz: -1, speed: 18, lead: 2, width: 8, height: 5, view: 1, notSide: 0, ...over });
const find = (w: PlaceWorld, a: PlaceAsk): Placer['best'] => {
  const p = new Placer(w);
  p.begin(a);
  let frames = 1;
  while (!p.look(a, 6)) frames++;
  expect(frames).toBeLessThanOrEqual(6);
  return p.best;
};

describe('where a word stands', () => {
  it('beside the line, two seconds down it, its face to the rider', () => {
    const p = find(slope(), ask());
    expect(-p.z).toBeCloseTo(36, 0);
    expect(Math.abs(p.side)).toBe(1);
    expect(Math.abs(p.x) - 4).toBeGreaterThan(BESIDE - 0.6); // its nearest letter
    expect(p.y).toBeGreaterThan(p.z * 0.5);
    expect(Math.sin(p.yaw) * p.x).toBeLessThan(0); // (turned in, toward the line)
    expect(Math.cos(p.yaw)).toBeGreaterThan(0.7);
  });
  it('takes the other side next time', () => {
    const first = find(slope(), ask()).side;
    expect(find(slope(), ask({ notSide: first })).side).toBe(-first);
  });
  it('never on a kicker, a landing or a rail, nor before one', () => {
    for (const side of [-1, 1]) {
      const hit: Hit = { s0: 45, s1: 90, l0: side * 9 - 4, l1: side * 9 + 4 };
      const p = find(slope({}, [hit]), ask());
      expect(p.side).toBe(-side);
    }
  });
  it('not behind trees; with trees on both sides it hangs over the line, clear of rider and camera', () => {
    const right = find(slope({ crown: (x) => x > 3 }), ask());
    expect(right.side).toBe(-1);
    const wood = slope({ crown: (x) => Math.abs(x) > 3 }), a = ask(), p = find(wood, a);
    expect(p.side).toBe(0);
    gate(wood, a, p);
    expect(p.x).toBeCloseTo(0);
    expect(p.y - wood.ground(p.x, p.z)).toBeGreaterThan(5);
  });
  it('not where a crest hides it, and never nearer than can be read', () => {
    const crest = slope({ ground: (x, z) => z * 0.5 + (x > 3 && z < -10 && z > -20 ? 14 : 0) });
    expect(find(crest, ask()).side).toBe(-1);
    expect(find(slope(), ask({ speed: 5 })).ahead).toBeGreaterThanOrEqual(NEAR);
  });
});

describe('what the words say', () => {
  const store = { get: () => null, set: () => undefined };
  const land = (over: Partial<LandingEvent>): LandingEvent => ({
    grade: 'stomp', impactSpeed: 2, misalignment: 0, rotation: 0, airTime: 0.8, grabTime: 0,
    switchLanding: false, switchTakeoff: false, flip: 0, grabKind: '', grabTweak: 0, x: 0, z: -50, time: 1, ...over,
  });
  it('a trick with its multiplier, a fall, a call, and what a combo banked', () => {
    const bus = new EventBus(), t = new TrickTracker(bus, new SlopeSpline({ seed: 1 }), null), c = new Competition(t, store);
    bus.emit('land', land({ rotation: 2 * Math.PI }));
    expect([c.trickKind, c.trickChain]).toEqual(['trick', '']);
    bus.emit('land', land({ flip: 2 * Math.PI, time: 2 }));
    expect([c.trickKind, c.trickChain]).toEqual(['trick', 'x2']);
    expect(c.chainLeft).toBe(1);
    const value = t.chain.value;
    for (let i = 0; i < 40; i++) t.update(0.1, false);
    expect(c.bankSeq).toBe(1);
    expect([c.bankName, c.bankText]).toEqual(['Combo x2', `+${c.pointsText}`]);
    expect(c.score).toBe(value);
    expect(c.chainLeft).toBe(0);
    c.call('3');
    expect([c.trickKind, c.trickText]).toEqual(['call', '3']);
    bus.emit('bail', { reason: 'edgeCatch', time: 9 });
    expect([c.trickKind, c.trickText]).toEqual(['fall', 'Caught an edge']);
  });
  it('words come back after a menu, and stand for tricks landed since', () => {
    const bus = new EventBus(), spline = new SlopeSpline({ seed: 1 }), t = new TrickTracker(bus, spline, null), c = new Competition(t, store);
    const flat = { heightLocal: () => 0, sample: (_x: number, _z: number, out: GroundSample) => { out.height = 0; return out; } };
    const features = { tunnels: { around: () => [], nearest: () => null }, solidAt: () => null, featuresIn: () => [] };
    const words = new TrickWords(c, { spline, terrain: flat, features, crowns: { inside: () => false } } as unknown as WordWorld, false);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9), at = new THREE.Vector3(0, 0, -50);
    const physics = { speed: 20, state: { position: at, velocity: new THREE.Vector3(0, 0, -20), crashed: false } };
    const f = { on: true, physics, s: 50, l: 0, tunnel: false, origin: new THREE.Vector3(), camera, view: 1, night: 0 } as unknown as WordFrame;
    const ride = (n: number): void => { for (let i = 0; i < n; i++) { at.z -= 1 / 3; camera.position.set(0, 3, at.z + 6); words.update(1 / 60, f); } };
    const standing = (): number => words.group.children.filter((m) => m.visible).length;
    for (let round = 1; round <= 5; round++) {
      f.on = true; ride(20);
      bus.emit('land', land({ rotation: 2 * Math.PI, time: round * 20 })); ride(20);
      expect([round, words.group.visible, standing()]).toEqual([round, true, 1]);
      f.on = false; ride(5);
      expect([words.group.visible, standing()]).toEqual([false, 0]);
    }
  });
  it('points roll as digits, a clock does not', () => {
    const out = new Uint8Array(9);
    expect(digitsOf('12,345', out)).toBe(5);
    expect([...out.slice(0, 5)]).toEqual([5, 4, 3, 2, 1]);
    expect(digitsOf('0', out)).toBe(1);
    expect(digitsOf('0:58.4', out)).toBe(0);
  });
});
