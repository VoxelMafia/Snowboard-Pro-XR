import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer } from '../src/terrain/FeaturePlacer';
import type { Ground, GroundSample } from '../src/terrain/Ground';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { BodyInput } from '../src/vr/BodyInput';
import { CALM_START } from '../src/vr/CalmStart';
import { ChoiceCard } from '../src/vr/ChoiceCard';
import { Comfort, DEFAULT_COMFORT } from '../src/vr/Comfort';
import { GlideCamera, glideYaw } from '../src/vr/GlideCamera';
import { emptyBody, type TrackedBody } from '../src/vr/PoseMapper';
import { QUEST } from '../src/vr/QualityProfile';
import { defaultStance, wrapAngle, yawOf } from '../src/vr/Stance';
import { CALM_SPEED, FIRST_SPEED, VrRidePolicy, easySpeed } from '../src/vr/VrRide';
import { FLY_BUTTON, XRMode, type StopChoice } from '../src/vr/XRMode';
import { InclinedPlane } from './helpers';

const DEG = Math.PI / 180;

beforeAll(() => {
  const ctx = new Proxy({ canvas: { width: 1024, height: 384 }, measureText: () => ({ width: 800 }) }, { get: (t, k) => (k in t ? (t as never)[k] : () => undefined), set: () => true });
  (globalThis as unknown as { document: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
});

const memory = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } }; };

/** What the player's eyes go through: speed changes, turning and bobbing of the view, per displayed frame. */
class Motion {
  accel: number[] = []; bob: number[] = []; yaw: number[] = [];
  private p: number[] | null = null; private v: number[] | null = null; private y = NaN;
  add(x: number, y: number, z: number, yaw: number, dt = 1 / 120): void {
    if (this.p) {
      const v = [(x - this.p[0]!) / dt, (y - this.p[1]!) / dt, (z - this.p[2]!) / dt];
      if (this.v) { this.accel.push(Math.hypot(v[0]! - this.v[0]!, v[1]! - this.v[1]!, v[2]! - this.v[2]!) / dt); this.bob.push(Math.abs(v[1]! - this.v[1]!) / dt); }
      this.v = v;
      this.yaw.push(Math.abs(wrapAngle(yaw - this.y)) / dt / DEG);
    }
    this.p = [x, y, z]; this.y = yaw;
  }
  static rms(a: number[]): number { return Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length); }
  static p99(a: number[]): number { return [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.99)]!; }
}

/** The calm ride end to end but for the headset: head -> BodyInput -> physics -> calm view, and the full view beside it. */
function ride(ground: Ground, at: { x: number; z: number; yaw: number; v: number }, seconds: number, look: (t: number) => number, lean: (t: number) => number,
  o: { side?: 'regular' | 'goofy'; top?: number; obstacles?: FeaturePlacer; fall?: () => number; each?: (p: SnowboardPhysics, t: number) => void } = {}) {
  const p = new SnowboardPhysics(ground, { ...ARCADE_PHYSICS }, undefined, o.obstacles, o.obstacles);
  p.reset(at.x, at.z, -Math.sin(at.yaw), -Math.cos(at.yaw), at.v);
  const body = new BodyInput(), side = o.side ?? 'regular', sg = side === 'regular' ? 1 : -1, input = createInput(), toe = new THREE.Vector3();
  body.calm = true; body.seated = true;
  // Sat facing room -Z: the nose is where they look, the toes a quarter turn off.
  body.stance = { ...defaultStance(), side, headHeight: 1.2, toeYaw: -sg * Math.PI / 2 };
  body.tune.reset();
  body.body.head.y = 1.2;
  const comfort = new Comfort({ ...DEFAULT_COMFORT, yawSmoothing: 1.6, maxYawRate: 0.3 }), glide = new GlideCamera(), full = new Comfort();
  comfort.reset(at.yaw); full.reset(at.yaw);
  const g: GroundSample = { height: 0, normal: new THREE.Vector3(), surface: 'powder' }, height = (x: number, z: number) => ground.sample(x, z, g).height;
  const calm = new Motion(), eyes = new Motion();
  let least = Infinity, dark = -Infinity, air = 0, lastX = 0, lastZ = 0;
  body.calibrateSteering();
  for (let i = 0; i < seconds * 120 && !p.state.crashed; i++) {
    const t = i / 120, s = p.state;
    { // what the headset shows
      const fs = s.velocity.dot(s.forward) < 0 ? -1 : 1, travel = yawOf(s.velocity.x, s.velocity.z);
      comfort.update(1 / 120, glideYaw(o.fall?.() ?? at.yaw, travel), p.speed);
      full.update(1 / 120, travel, p.speed);
      const frame = comfort.yaw - body.viewYaw, h = body.body.head; // room -> world
      const yaw = look(t) * DEG; // + = left, from straight ahead in the room
      h.fx = -Math.sin(yaw); h.fz = -Math.cos(yaw);
      h.x = lean(t) + 0.09 * h.fx; h.z = 0.09 * (h.fz + 1);
      p.toeDirection(toe);
      body.onFrame(1 / 120, travel - frame, fs, s.grounded ? p.lastSlip : 0, s.velocity.dot(toe), yawOf(s.forward.x * fs, s.forward.z * fs) - frame, p.speed, frame, s.grounded);
      glide.update(1 / 120, s.position.x, s.position.z, s.velocity.x, s.velocity.z, comfort.yaw, 1.2, height);
      if (t > 2) { calm.add(glide.x, glide.y, glide.z, comfort.yaw); eyes.add(s.position.x, s.position.y + 1.6, s.position.z, full.yaw); }
      least = Math.min(least, (s.position.x - glide.x) * -Math.sin(comfort.yaw) + (s.position.z - glide.z) * -Math.cos(comfort.yaw));
      dark = Math.max(dark, height(glide.x, glide.z) - glide.y);
    }
    {
      body.sample(1 / 120, input);
      p.step(input, 1 / 120);
      if (o.top) easySpeed(s.velocity, o.top, 1 / 120);
      if (!s.grounded) air += 1 / 120;
      o.each?.(p, t);
    }
    lastX = s.position.x; lastZ = s.position.z;
  }
  return { p, calm, eyes, least, dark, air, x: lastX, z: lastZ, input };
}

describe('the calm ride: what it is', () => {
  it('is what a first visit gets, ends its first minute once, and full is one choice away', () => {
    const store = memory(), p = new VrRidePolicy(store);
    expect(p.ride).toBe('calm');
    expect(p.firstMinute).toBe(true);
    expect(p.topSpeed).toBe(FIRST_SPEED);
    p.minuteDone();
    expect(p.firstMinute).toBe(false);
    expect(p.topSpeed).toBe(CALM_SPEED);
    p.ride = 'full';
    expect(new VrRidePolicy(store).ride).toBe('full');
    expect(new VrRidePolicy(store, 'calm').ride).toBe('calm');
  });

  it('leaves the full ride as Darius asked for it: no vignette', () => { expect(DEFAULT_COMFORT.vignette).toBe(false); });

  it('holds about the easy speed on an ordinary slope, with no jolt', () => {
    let peak = 0;
    const r = ride(new InclinedPlane(24, 'powder'), { x: 0, z: 0, yaw: 0, v: 3 }, 30, () => 0, () => 0, { top: FIRST_SPEED, each: (p) => { peak = Math.max(peak, p.speed); } });
    expect(r.p.speed).toBeGreaterThan(5);
    expect(peak).toBeLessThan(FIRST_SPEED + 1);
  });
});

describe('the calm ride: steering', () => {
  for (const side of ['regular', 'goofy'] as const) {
    for (const dir of [1, -1]) {
      it(`${side}: looking ${dir > 0 ? 'left' : 'right'} turns that way and settles there`, () => {
        const r = ride(new InclinedPlane(24, 'powder'), { x: 0, z: 0, yaw: 0, v: 6 }, 8, (t) => (t < 1 ? 0 : dir * 40), () => 0, { side, top: CALM_SPEED });
        expect(r.p.state.crashReason).toBeNull();
        expect(Math.sign(r.x)).toBe(-dir); // left of -Z is -X
        expect(Math.abs(r.x)).toBeGreaterThan(5);
        expect(Motion.p99(r.calm.yaw)).toBeLessThan(18);
      });
      it(`${side}: leaning ${dir > 0 ? 'right' : 'left'} turns that way`, () => {
        const r = ride(new InclinedPlane(24, 'powder'), { x: 0, z: 0, yaw: 0, v: 6 }, 4, () => 0, (t) => (t < 1 ? 0 : dir * 0.15), { side, top: CALM_SPEED });
        expect(r.p.state.crashReason).toBeNull();
        expect(Math.sign(r.x)).toBe(dir);
        expect(Math.abs(r.x)).toBeGreaterThan(2);
      });
    }
  }

  it('looking about in a 10 degree cone does nothing', () => {
    const r = ride(new InclinedPlane(24, 'powder'), { x: 0, z: 0, yaw: 0, v: 6 }, 6, (t) => 8 * Math.sin(t * 2), () => 0, { top: CALM_SPEED });
    expect(Math.abs(r.x)).toBeLessThan(3);
  });
});

describe('the calm view', () => {
  it('never runs into or past a rider who stops dead, and eases to a stop itself', () => {
    const cam = new GlideCamera(), flat = () => 0, m = new Motion();
    let z = 0, least = Infinity;
    for (let i = 0; i < 90 * 10; i++) {
      const v = i < 270 ? 10 : 0;
      z -= v / 90;
      cam.update(1 / 90, 0, z, 0, -v, 0, 1.2, flat);
      if (i > 5) m.add(cam.x, cam.y, cam.z, 0, 1 / 90);
      least = Math.min(least, cam.z - z);
    }
    expect(least).toBeGreaterThan(1.5);
    expect(cam.z - z).toBeCloseTo(cam.back, 1);
    console.info(`dead stop from 10 m/s: nearest ${least.toFixed(2)} m, peak ${Math.max(...m.accel).toFixed(1)} m/s²`);
    expect(Math.max(...m.accel)).toBeLessThan(35);
  });

  it('does not feel a bump the rider goes over', () => {
    const cam = new GlideCamera(), m = new Motion();
    const bump = (_x: number, z: number) => 0.6 * Math.exp(-(((z + 40) / 1.5) ** 2));
    for (let i = 0; i < 90 * 8; i++) { const z = -10 * i / 90; cam.update(1 / 90, 0, z, 0, -10, 0, 1.2, bump); if (i > 5) m.add(cam.x, cam.y, cam.z, 0, 1 / 90); }
    expect(Math.max(...m.bob)).toBeLessThan(1);
  });
});

describe('the first minute on the mountain', () => {
  const seed = 1337, sp = new SlopeSpline({ seed }), f = new FeaturePlacer(seed);
  const t = new ChunkGenerator(sp, { seed, decorate: f.decorate, surfaceAt: (s, l) => f.surfaceAt(s, l), lipAt: (s, l) => f.lipAt(s, l), depthAt: (s, l) => f.snowDepth(s, l) });
  f.attach(t);
  const w = new Float64Array(2), q = new Float64Array(2);
  const go = (look: (t: number) => number, top: number, seconds: number) => {
    sp.toWorldXZ(CALM_START.s, CALM_START.l, w);
    const h = sp.heading(CALM_START.s);
    let s = CALM_START.s, slow = Infinity, fast = 0;
    const r = ride(t, { x: w[0]!, z: w[1]!, yaw: yawOf(Math.sin(h), -Math.cos(h)), v: 3 }, seconds, look, () => 0, {
      top, obstacles: f, fall: () => { const a = sp.heading(s); return yawOf(Math.sin(a), -Math.cos(a)); },
      each: (p, at) => { sp.project(p.state.position.x, p.state.position.z, s, q); s = q[0]!; if (at > 5) { slow = Math.min(slow, p.speed); fast = Math.max(fast, p.speed); } },
    });
    return { ...r, slow, fast };
  };
  for (const [name, look] of [['straight', () => 0], ['turning', (at: number) => 32 * Math.sin(at * 0.7)]] as const) {
    it(`${name}: a whole minute without a fall, a stop or a real jump, in a view far calmer than the rider's own`, () => {
      const r = go(look, FIRST_SPEED, 62), n = (a: number[]) => `rms ${Motion.rms(a).toFixed(2)} p99 ${Motion.p99(a).toFixed(2)}`;
      console.info(`${name}: speed ${r.slow.toFixed(1)}-${r.fast.toFixed(1)}, air ${r.air.toFixed(2)} s, rider at least ${r.least.toFixed(1)} m ahead\n  calm view: accel ${n(r.calm.accel)} | up-down ${n(r.calm.bob)} | turning ${n(r.calm.yaw)} deg/s\n  own eyes:  accel ${n(r.eyes.accel)} | up-down ${n(r.eyes.bob)} | turning ${n(r.eyes.yaw)} deg/s`);
      expect(r.p.state.crashReason).toBeNull();
      expect(r.slow).toBeGreaterThan(2.5);
      expect(r.fast).toBeLessThan(10);
      expect(r.air).toBeLessThan(2);
      expect(r.least).toBeGreaterThan(2.5);
      expect(r.dark).toBeLessThan(-0.41);
      expect(Motion.p99(r.calm.accel)).toBeLessThan(4.5); // (the sideways part is the rider's own weaving, which the view has to follow)
      expect(Motion.p99(r.calm.bob)).toBeLessThan(3);
      expect(Motion.rms(r.calm.accel)).toBeLessThan(Motion.rms(r.eyes.accel) / 3);
      expect(Motion.p99(r.calm.yaw)).toBeLessThan(8);
    }, 120000);
  }
});

/** A headset session without a headset. */
function session(calm = true) {
  const said: StopChoice[] = [];
  const xr = new XRMode({} as THREE.WebGLRenderer, new THREE.PerspectiveCamera(), { mesh: new THREE.Object3D() } as never, QUEST, () => {}, () => {});
  const body: TrackedBody = emptyBody();
  body.head.y = 1.2;
  (xr.manager as unknown as { readBody: (f: unknown, s: unknown, out: TrackedBody) => boolean }).readBody = (_f, _s, out) => { Object.assign(out.head, body.head); out.left = body.left; out.right = body.right; return true; };
  xr.input.tune.reset();
  xr.onBegin = () => { xr.calm = calm; };
  xr.onChoice = (c) => { said.push(c); if (c === 'on') xr.resume(); };
  (xr as unknown as { begin(): void }).begin();
  const run = (seconds: number) => { for (let i = 0; i < seconds * 90; i++) xr.frame({} as XRFrame, 1 / 90); };
  /** Look at answer i of the card. */
  const lookAt = (i: number) => {
    const m = xr.card.panel.mesh.position, h = body.head as TrackedBody['head'] & { fy?: number };
    const y = m.y + (0.5 - (0.46 + 0.17 * (i + 0.5))) * 0.95, d = Math.hypot(m.x - h.x, m.z - h.z);
    h.fy = (y - h.y) / Math.hypot(d, y - h.y);
  };
  return { xr, body, run, said, lookAt, press: () => (xr.manager as unknown as { onSelect: () => void }).onSelect() };
}
const at = (x: number, y: number, z: number) => ({ x, y, z });

describe('the start panel', { timeout: 60_000 }, () => {
  const text = (s: ReturnType<typeof session>) => (s.xr as unknown as { panel: { last: string } }).panel.last;
  it('always says how to stop, and offers the helicopter only where it can be taken', () => {
    for (const calm of [true, false]) for (const kind of ['controllers', 'hands'] as const) {
      const s = session(calm);
      s.xr.manager.status.inputKind = kind;
      s.run(8); s.xr.holding = true; s.run(0.1);
      expect(text(s)).toMatch(/To stop at any moment/);
      expect(/left stick/.test(text(s))).toBe(!calm && kind === 'controllers');
    }
  });
});

describe('the helicopter, asked for during the countdown', { timeout: 60_000 }, () => {
  const click = (s: ReturnType<typeof session>) => { s.xr.manager.status.buttons = FLY_BUTTON; s.run(0.1); s.xr.manager.status.buttons = 0; s.run(0.1); };
  /** Into the countdown, not through it. */
  const counting = (calm: boolean) => { const s = session(calm); for (let i = 0; i < 80 && (s.xr as unknown as { phase: string }).phase !== 'countdown'; i++) s.run(0.1); s.run(0.3); expect(s.xr.riding).toBe(false); return s; };
  it('is kept until the countdown is over', () => {
    const s = counting(false);
    click(s);
    s.run(8);
    expect(s.xr.riding).toBe(true);
    expect(s.xr.flySoon).toBe(true);
  });
  it('is taken back by a second click, and by a stop', () => {
    const s = counting(false);
    click(s); click(s);
    expect(s.xr.flySoon).toBe(false);
    click(s); s.xr.stop('asked');
    expect(s.xr.flySoon).toBe(false);
  });
  it('is not there in the calm ride', () => {
    const s = counting(true);
    click(s);
    expect(s.xr.flySoon).toBe(false);
  });
});

describe('stopping', { timeout: 60_000 }, () => {
  it('a hand on the headset stops the ride and darkens the world within a quarter of a second', () => {
    for (const calm of [true, false]) {
      const s = session(calm);
      s.run(8);
      expect(s.xr.riding).toBe(true);
      s.body.right = at(0.1, 1.2, -0.1);
      s.run(0.25);
      expect(s.xr.stopped).toBe(true);
      expect(s.xr.veil).toBeGreaterThan(0.8);
      s.body.right = null;
      s.run(20); // it stays so for as long as they like
      expect(s.xr.stopped).toBe(true);
      expect(s.said).toEqual([]);
    }
  });

  it('hands in the lap, or held up to wave, do not', () => {
    const s = session();
    s.body.left = at(-0.2, 0.7, -0.3); s.body.right = at(0.35, 1.3, -0.35);
    s.run(12);
    expect(s.xr.stopped).toBe(false);
  });

  it('A or X stops, and then answers', () => {
    const s = session();
    s.run(8);
    s.xr.manager.status.buttons = 1 << 12; s.run(0.05);
    expect(s.xr.stopped).toBe(true);
    s.xr.manager.status.buttons = 0; s.run(0.6);
    s.lookAt(0); s.run(0.1);
    s.xr.manager.status.buttons = 1 << 4; s.run(0.05);
    expect(s.said).toEqual(['on']);
    expect(s.xr.stopped).toBe(false);
  });

  it('the system menu or taking the headset off stops it too', () => {
    const s = session();
    s.run(8);
    s.xr.manager.onAway?.(); s.run(0.05);
    expect(s.xr.stopped).toBe(true);
  });

  it('works during the countdown already', () => {
    const s = session();
    s.run(3);
    expect(s.xr.riding).toBe(false);
    s.body.left = at(0, 1.25, -0.12); s.run(0.2);
    expect(s.xr.stopped).toBe(true);
  });

  it('every answer can be given by pinching at it or by just looking at it', () => {
    (['on', 'full', 'leave'] as const).forEach((want, i) => {
      for (const pinch of [true, false]) {
        const s = session();
        s.run(8); s.xr.stop('minute'); s.run(0.6);
        s.lookAt(i);
        if (pinch) { s.run(0.1); s.press(); s.run(0.05); } else s.run(3.8);
        expect(s.said).toEqual([want]);
      }
    });
  });

  it('looking straight on answers nothing', () => {
    const c = new ChoiceCard<'a'>();
    c.show('t', 'b', [{ key: 'a', text: 'a' }]);
    const h = { x: 0, y: 1.2, z: 0, fx: 0, fz: -1, fy: 0 };
    for (let i = 0; i < 900; i++) { if (i === 400) c.press(); expect(c.update(1 / 90, h)).toBeNull(); }
  });
});
