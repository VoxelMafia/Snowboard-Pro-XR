import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { DesktopController } from '../src/input/DesktopController';
import { GamepadPlay, PAD, type PadLike } from '../src/input/GamepadInput';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { InclinedPlane } from './helpers';

const DT = 1 / 120;
const DEG = Math.PI / 180;

/** A pad the test holds: sticks and buttons are plain numbers. */
function rig(pitch = 14, surface: 'groomer' | 'powder' = 'groomer') {
  const axes = [0, 0, 0, 0];
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const fx: { weak: number; strong: number }[] = [];
  const pad: PadLike = {
    axes, buttons, mapping: 'standard', connected: true,
    vibrationActuator: { playEffect: (_t, p) => { fx.push({ weak: p.weakMagnitude, strong: p.strongMagnitude }); } },
  };
  const target = { addEventListener: () => {}, removeEventListener: () => {} } as unknown as Window;
  const ctl = new DesktopController(target);
  ctl.pad.source = () => pad;
  const bus = new EventBus();
  const lands: LandingEvent[] = [];
  const bails: string[] = [];
  bus.on('land', (e) => lands.push({ ...e }));
  bus.on('bail', (e) => bails.push(e.reason));
  const physics = new SnowboardPhysics(new InclinedPlane(pitch, surface), ARCADE_PHYSICS, bus);
  ctl.pad.ride = physics;
  const input = createInput();
  const press = (i: number, v = 1) => { buttons[i]!.pressed = v > 0.5; buttons[i]!.value = v; };
  const step = (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds * 120; i++) {
      if (!physics.state.crashed) ctl.sample(DT, input);
      physics.step(input, DT);
      each?.();
    }
  };
  return { axes, press, step, physics, input, lands, bails, ctl, bus, fx, pad };
}
/** Heading of travel about +Y, + = left of straight down the hill (-Z). */
const travelLeft = (p: SnowboardPhysics) => Math.atan2(-p.state.velocity.x, -p.state.velocity.z);

describe('xbox pad', () => {
  it('left stick forward leans onto the leading end and rides faster, regular and switch, on piste and in powder', () => {
    for (const surface of ['groomer', 'powder'] as const) for (const sw of [false, true]) {
      const run = (y: number) => {
        const r = rig(14, surface);
        r.physics.reset(0, 0, 0, sw ? 1 : -1, sw ? -10 : 10);
        r.axes[1] = y;
        r.step(12);
        expect(r.bails).toEqual([]);
        return r.physics.speed;
      };
      const calm = run(0), charge = run(-1);
      console.info(`pad charge ${surface}${sw ? ' switch' : ''}: ${(calm * 3.6).toFixed(0)} km/h upright, ${(charge * 3.6).toFixed(0)} km/h leaning forward`);
      expect(charge).toBeGreaterThan(calm * 1.08);
    }
  });

  it('ignores a pad nobody touches and stick drift inside the dead zone', () => {
    const r = rig();
    r.axes[0] = 0.1; r.axes[1] = -0.08;
    r.physics.reset(0, 0, 0, -1, 8);
    r.step(1);
    expect(r.ctl.pad.engaged).toBe(false);
    expect(r.input.edge).toBe(0);
  });

  it('stick forward at the start swings the nose downhill and rides off, like turning into stance', () => {
    const r = rig();
    r.physics.resetEdgeHold(0, 0, 0, -1);
    r.step(0.5);
    expect(r.physics.state.holding).toBe(true);
    r.axes[1] = -1;
    r.step(2);
    r.axes[1] = 0;
    expect(r.physics.state.holding).toBe(false);
    expect(r.physics.state.switchStance).toBe(false);
    r.step(3);
    expect(r.physics.speed).toBeGreaterThan(4);
    expect(r.bails).toEqual([]);
  });

  it('a tap of RT drops in from the hold too', () => {
    const r = rig();
    r.physics.resetEdgeHold(0, 0, 0, -1);
    r.press(PAD.RT, 1); r.step(0.1); r.press(PAD.RT, 0); r.step(0.5);
    expect(r.physics.state.holding).toBe(false);
  });

  it('carves analog: stick right turns right, half stick turns less, and it mirrors riding switch', () => {
    const turn = (x: number, switchRide = false) => {
      const r = rig();
      r.physics.reset(0, 0, 0, switchRide ? 1 : -1, switchRide ? -10 : 10);
      r.step(0.3);
      r.axes[0] = x;
      r.step(1.2);
      expect(r.bails).toEqual([]);
      return travelLeft(r.physics);
    };
    const full = turn(1), half = turn(0.55), left = turn(-1), sw = turn(1, true);
    console.info(`pad carve: full right ${(full / DEG).toFixed(0)} half ${(half / DEG).toFixed(0)} left ${(left / DEG).toFixed(0)} switch right ${(sw / DEG).toFixed(0)} deg`);
    expect(full).toBeLessThan(-15 * DEG);
    expect(left).toBeGreaterThan(15 * DEG);
    expect(half).toBeLessThan(-3 * DEG);
    expect(half).toBeGreaterThan(full * 0.8);
    expect(sw).toBeLessThan(-10 * DEG);
  });

  it('answers at once: a quarter second after the stick moves the line has already bent', () => {
    const r = rig();
    r.physics.reset(0, 0, 0, -1, 12);
    r.step(0.3);
    r.axes[0] = 1;
    r.step(0.25);
    const early = travelLeft(r.physics);
    r.step(0.25);
    console.info(`pad response: ${(early / DEG).toFixed(1)} deg after 0.25 s, ${(travelLeft(r.physics) / DEG).toFixed(1)} after 0.5 s`);
    expect(early).toBeLessThan(-2.5 * DEG);
    expect(r.bails).toEqual([]);
  });

  it('keeps steering over bumps: short hops between turns do not cut the edge or straighten the board', () => {
    const r = rig();
    r.physics.reset(0, 0, 0, -1, 12);
    r.axes[0] = 0.8;
    r.step(0.6);
    const before = r.input.edge;
    r.physics.state.grounded = false; r.physics.state.airTime = 0.05;
    r.ctl.sample(DT, r.input);
    expect(r.input.edge).toBeCloseTo(before, 2);
    expect(r.input.spot ?? 0).toBe(0);
  });

  it('links full-stick turns down the hill without wobbling into a fall', () => {
    const r = rig(16);
    r.physics.reset(0, 0, 0, -1, 8);
    let t = 0, wob = 0;
    r.step(24, () => { t += DT; r.axes[0] = Math.sin(t * 2 * Math.PI / 2.6); wob = Math.max(wob, r.physics.wobble); });
    console.info(`pad linked turns: speed ${r.physics.speed.toFixed(1)} maxWobble ${wob.toFixed(2)} bails [${r.bails}]`);
    expect(r.bails).toEqual([]);
    expect(r.physics.speed).toBeGreaterThan(6);
  });

  it('a longer crouch pops higher', () => {
    const hop = (hold: number) => {
      const r = rig(8);
      r.physics.reset(0, 0, 0, -1, 9);
      r.step(0.3);
      r.press(PAD.RT, 1); r.step(hold); r.press(PAD.RT, 0);
      r.step(2);
      expect(r.bails).toEqual([]);
      return r.lands[0]?.airTime ?? 0;
    };
    const tap = hop(0.06), full = hop(0.6);
    console.info(`pad pop: tap ${tap.toFixed(2)} s, charged ${full.toFixed(2)} s in the air`);
    expect(tap).toBeGreaterThan(0.2);
    expect(full).toBeGreaterThan(tap * 1.25);
  });

  it('crouch + left stick winds a spin the way the stick points; holding it turns a clean 360, letting go lands a 180', () => {
    const spin = (dir: number, holdAir: number) => {
      const r = rig(10);
      r.physics.reset(0, 0, 0, -1, 10);
      r.step(0.3);
      r.press(PAD.RT, 1); r.axes[0] = dir; r.step(0.6);
      r.press(PAD.RT, 0);
      r.step(holdAir);
      r.axes[0] = 0;
      r.step(2.5);
      return { rot: r.lands[0]?.rotation ?? 0, grade: r.lands[0]?.grade, bails: r.bails, sw: r.lands[0]?.switchLanding };
    };
    const right = spin(1, 0.12), left = spin(-1, 0.12), held = spin(1, 0.75);
    console.info(`pad spin: flick right ${(right.rot / DEG).toFixed(0)} (${right.grade}), flick left ${(left.rot / DEG).toFixed(0)} (${left.grade}), held right ${(held.rot / DEG).toFixed(0)} (${held.grade})`);
    expect(right.rot).toBeLessThan(-150 * DEG);
    expect(left.rot).toBeGreaterThan(150 * DEG);
    expect(right.bails).toEqual([]);
    expect(left.bails).toEqual([]);
    expect(Math.abs(held.rot)).toBeGreaterThan(Math.abs(right.rot) + 120 * DEG);
    expect(held.bails).toEqual([]);
  });

  it('a small push is a small turn, twice the push about twice the turn, and the board is on its edge in a third of a second', () => {
    const turn = (x: number) => {
      const r = rig(14);
      r.physics.reset(0, 0, 0, -1, 16);
      r.step(1);
      const yaw = () => Math.atan2(-r.physics.state.velocity.x, -r.physics.state.velocity.z);
      let t90 = NaN, t = 0;
      r.axes[0] = x;
      r.step(1, () => { t += DT; if (Number.isNaN(t90) && Math.abs(r.physics.state.edgeAngle) > 0.9 * Math.abs(final(x))) t90 = t; });
      const a = yaw();
      r.step(0.5);
      return { rate: Math.abs(yaw() - a) / 0.5, t90 };
    };
    const final = (x: number): number => { const r = rig(14); r.physics.reset(0, 0, 0, -1, 16); r.step(1); r.axes[0] = x; r.step(1.5); return r.physics.state.edgeAngle; };
    const third = turn(0.3), mid = turn(0.6), full = turn(1);
    console.info(`pad carve: stick 0.3 ${(third.rate / DEG).toFixed(0)} deg/s, 0.6 ${(mid.rate / DEG).toFixed(0)}, 1.0 ${(full.rate / DEG).toFixed(0)}; on the edge in ${full.t90.toFixed(2)} s`);
    // The first third of the stick used to give a sixth of what the middle gives: nothing to correct a line with.
    expect(third.rate / mid.rate).toBeGreaterThan(0.33);
    expect(third.rate / mid.rate).toBeLessThan(0.6);
    expect(mid.rate / full.rate).toBeGreaterThan(0.4);
    expect(full.t90).toBeLessThan(0.36);
    // The rim is a strong turn (75 deg/s since 2026-12-28, 55 before), not a spin on the spot.
    expect(full.rate).toBeLessThan(85 * DEG);
  });

  it('a straight air stays straight: steering through the take-off does not twist or flip the board', () => {
    const r = rig(10);
    r.physics.reset(0, 0, 0, -1, 10);
    r.axes[0] = 0.9; r.axes[1] = -0.2;
    r.step(0.3);
    // Thrown up by a bump, no crouch: about 0.4 s in the air with the stick still held over.
    r.physics.state.grounded = false;
    r.physics.state.position.y += 0.05;
    r.physics.state.velocity.y += 1.8;
    let air = 0;
    r.step(0.4, () => { if (!r.physics.state.grounded) { air += DT; expect(r.physics.spinRate).toBe(0); expect(r.physics.state.flipAngle).toBe(0); } });
    expect(air).toBeGreaterThan(0.15);
    r.step(1);
    expect(r.bails).toEqual([]);
    expect(r.physics.state.grounded).toBe(true);
  });

  it('left stick down in the air throws a backflip, faster in a tuck', () => {
    const r = rig(18);
    r.physics.reset(0, 0, 0, -1, 14);
    r.step(0.2);
    r.press(PAD.RT, 1); r.step(0.5); r.press(PAD.RT, 0);
    r.step(0.05);
    r.axes[1] = 1; r.press(PAD.A);
    let done = false;
    r.step(3, () => { if (!done && r.physics.state.flipAngle > 300 * DEG) { done = true; r.axes[1] = 0; r.press(PAD.A, 0); } if (r.lands.length) r.axes[1] = 0; });
    console.info(`pad backflip: flip ${((r.lands[0]?.flip ?? 0) / DEG).toFixed(0)} deg, air ${(r.lands[0]?.airTime ?? 0).toFixed(2)} s, ${r.lands[0]?.grade}, bails [${r.bails}]`);
    expect(r.lands[0]!.flip).toBeGreaterThan(220 * DEG);
  });

  it('habits do no harm: left stick pushed forward over a jump does not flip, even tucked', () => {
    const r = rig(10);
    r.physics.reset(0, 0, 0, -1, 10);
    r.axes[1] = -1;
    r.step(1);
    expect(Math.abs(travelLeft(r.physics))).toBeLessThan(3 * DEG);
    r.press(PAD.RT, 1); r.step(0.5); r.press(PAD.RT, 0);
    r.step(0.05); r.press(PAD.A);
    r.step(2, () => { if (r.lands.length) r.press(PAD.A, 0); });
    expect(r.bails).toEqual([]);
    expect(Math.abs(r.lands[0]!.flip)).toBeLessThan(5 * DEG);
    expect(Math.abs(r.lands[0]!.rotation)).toBeLessThan(10 * DEG);
  });

  it('riding straight is silent and a twitching thumb does not shake the edge', () => {
    const r = rig();
    const play = new GamepadPlay(r.ctl.pad, r.bus, r.physics);
    const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [r.pad] }, configurable: true });
    try {
      r.physics.reset(0, 0, 0, -1, 12);
      let i = 0, lo = 9, hi = -9, loud = 0;
      r.axes[0] = 0.5; r.step(0.5);
      r.step(1.5, () => { r.axes[0] = 0.5 + (i++ % 6 < 3 ? 0.12 : -0.12); lo = Math.min(lo, r.input.edge); hi = Math.max(hi, r.input.edge); });
      expect(hi - lo).toBeLessThan(0.16);
      r.axes[0] = 0.3;
      r.step(1.5, () => { play.frame(DT); loud = Math.max(loud, play.weak, play.strong); });
      expect(loud).toBe(0);
    } finally {
      if (had) Object.defineProperty(globalThis, 'navigator', had); else delete (globalThis as unknown as { navigator?: unknown }).navigator;
    }
  });

  it('with the pad in the hands only the stick steers on snow: no mouse look, also crouched', () => {
    const r = rig();
    r.physics.reset(0, 0, 0, -1, 12);
    r.axes[0] = 0.5; r.step(0.1); r.axes[0] = 0; r.step(0.6);
    r.ctl.setGaze({ gazeYaw: -50 * DEG, travelYaw: 0, boardYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 12 });
    r.press(PAD.RT, 1);
    const before = travelLeft(r.physics);
    r.step(0.3, () => { expect(r.input.edge).toBeCloseTo(0, 2); expect(r.input.pivot).toBe(0); });
    expect(Math.abs(travelLeft(r.physics) - before)).toBeLessThan(1 * DEG);
  });

  it('no button changes what the sticks do: bumpers held on the snow leave the left stick steering', () => {
    const r = rig();
    r.physics.reset(0, 0, 0, -1, 12);
    r.step(0.3);
    r.press(PAD.LB); r.press(PAD.RB);
    r.step(0.5, () => { expect(r.input.pivot).toBe(0); expect(r.input.windup ?? 0).toBe(0); });
    expect(Math.abs(travelLeft(r.physics))).toBeLessThan(3 * DEG);
    r.axes[0] = 1;
    r.step(1);
    expect(travelLeft(r.physics)).toBeLessThan(-10 * DEG);
    expect(r.bails).toEqual([]);
  });

  it('right stick on the snow butters: down and to the side presses the tail and spins the board, then rides on', () => {
    const r = rig();
    r.physics.reset(0, 0, 0, -1, 12);
    r.step(0.3);
    r.axes[3] = 0.8; r.axes[2] = -0.5;
    let butter = 0;
    r.step(0.6, () => { butter = Math.max(butter, r.physics.butter); expect(r.input.grab).toBe(0); });
    expect(r.input.foreAft).toBeLessThan(-0.8);
    expect(butter).toBeGreaterThan(0.3);
    r.axes[3] = 0; r.axes[2] = 0;
    r.step(1.5);
    console.info(`pad butter: ${butter.toFixed(2)}, speed ${r.physics.speed.toFixed(1)}, bails [${r.bails}]`);
    expect(r.bails).toEqual([]);
    expect(r.physics.speed).toBeGreaterThan(6);
  });

  it('right stick up presses the leading end, down the trailing one, regular and switch; the left stick leaned hard presses nothing', () => {
    for (const sw of [1, -1]) for (const y of [-1, 1]) {
      const r = rig();
      r.physics.reset(0, 0, 0, -sw, 12 * sw);
      r.step(0.3);
      r.axes[3] = y; r.step(0.5);
      expect(Math.sign(r.input.foreAft)).toBe(-y * sw);
      expect(Math.abs(r.input.foreAft)).toBeGreaterThan(0.8);
      r.axes[3] = 0; r.axes[1] = y; r.step(0.6);
      expect(Math.abs(r.input.foreAft)).toBeLessThan(0.5);
      r.axes[1] = 0; r.step(1);
      expect(r.bails).toEqual([]);
    }
  });

  it('a butter held over the lip is no grab on a hop, and a grab held to the snow lets go in time and is no butter', () => {
    const r = rig(10);
    r.physics.reset(0, 0, 0, -1, 10);
    r.axes[3] = 1;
    r.step(0.3);
    r.press(PAD.RT, 1); r.step(0.4); r.press(PAD.RT, 0);
    r.step(0.35, () => { if (r.physics.state.airTime < 0.4) expect(r.input.grab).toBe(0); });
    r.axes[3] = 0; r.step(0.03); r.axes[3] = 1;
    let grabbed = false, after = 0;
    r.step(2, () => { if (r.input.grab) grabbed = true; if (r.lands.length) after = Math.max(after, Math.abs(r.input.foreAft)); });
    expect(grabbed).toBe(true);
    expect(r.bails).toEqual([]);
    expect(after).toBeLessThan(1);
    expect(Math.abs(r.input.foreAft)).toBeLessThan(0.1);
  });

  it('the right stick alone grabs, and X alone is an Indy', () => {
    const grab = (set: (r: ReturnType<typeof rig>) => void) => {
      const r = rig(10);
      r.physics.reset(0, 0, 0, -1, 10);
      r.step(0.2);
      r.press(PAD.RT, 1); r.step(0.5); r.press(PAD.RT, 0);
      r.step(0.1);
      set(r);
      r.step(0.3);
      const kind = r.physics.state.grabKind;
      r.press(PAD.X, 0); r.press(PAD.RB, 0); r.axes[2] = r.axes[3] = 0;
      r.step(2);
      expect(r.bails).toEqual([]);
      expect(r.lands[0]!.grabKind).toBe(kind);
      return kind;
    };
    expect(grab((r) => r.press(PAD.X))).toBe('Indy');
    expect(grab((r) => r.press(PAD.RB))).toBe(''); // (RB is the trailing foot now: super moves, tests/supermoves.test.ts)
    expect(grab((r) => { r.axes[2] = -1; })).toBe('Method');
    expect(grab((r) => { r.axes[3] = 1; })).toBe('Tail grab');
    expect(grab((r) => { r.axes[3] = -1; })).toBe('Nose grab');
    expect(grab((r) => { r.press(PAD.X); r.axes[2] = 1; })).toBe('Mute');
  });

  it('LT scrubs speed on the heel edge and rides on when released', () => {
    for (const sw of [false, true]) {
      const free = rig(14), r = rig(14);
      for (const k of [free, r]) { k.physics.reset(0, 0, 0, sw ? 1 : -1, sw ? -14 : 14); k.step(0.3); }
      r.press(PAD.LT, 0.4);
      // A light squeeze is a speed check; pulled through, LT is the stop (next tests).
      free.step(1.3); r.step(1.3);
      const braked = r.physics.speed;
      r.press(PAD.LT, 0);
      r.step(3);
      console.info(`pad brake${sw ? ' (switch)' : ''}: ${braked.toFixed(1)} m/s against ${free.physics.speed.toFixed(1)} free, then ${r.physics.speed.toFixed(1)}; bails [${r.bails}]`);
      expect(r.bails).toEqual([]);
      expect(braked).toBeLessThan(free.physics.speed * 0.6);
      expect(r.physics.speed).toBeGreaterThan(2);
    }
  });

  it('LT held is the full brake: the board stops on its edge, stays put, and stick forward drops in again', () => {
    const r = rig(14);
    r.physics.reset(0, 0, 0, -1, 14);
    r.step(0.3);
    r.press(PAD.LT, 1);
    r.step(3);
    expect(r.bails).toEqual([]);
    expect(r.physics.state.holding).toBe(true);
    expect(r.physics.speed).toBe(0);
    r.press(PAD.LT, 0);
    r.step(1);
    expect(r.physics.state.holding).toBe(true);
    r.axes[1] = -1;
    r.step(1.5);
    expect(r.physics.state.holding).toBe(false);
    expect(r.physics.speed).toBeGreaterThan(2);
  });

  it('LT pulled through throws the board across the line in under half a second and stops short, regular and switch', () => {
    for (const surface of ['groomer', 'powder'] as const) for (const sw of [false, true]) {
      const r = rig(25, surface);
      r.physics.reset(0, 0, 0, sw ? 1 : -1, sw ? -18 : 18);
      r.step(0.3);
      const from = r.physics.state.position.clone();
      r.press(PAD.LT, 1);
      let t = 0, across = -1;
      while (t < 6 && !r.physics.state.holding) {
        r.step(DT); t += DT;
        const v = r.physics.state.velocity, sp = v.length();
        if (across < 0 && sp > 1 && Math.abs(v.dot(r.physics.state.forward)) / sp < Math.cos(70 * DEG)) across = t;
      }
      const dist = r.physics.state.position.distanceTo(from);
      console.info(`pad stop ${surface}${sw ? ' switch' : ''}: across after ${across.toFixed(2)} s, stopped in ${t.toFixed(2)} s over ${dist.toFixed(0)} m`);
      expect(r.bails).toEqual([]);
      expect(across).toBeGreaterThan(0);
      expect(across).toBeLessThan(0.5);
      expect(r.physics.state.holding).toBe(true);
      expect(dist).toBeLessThan(30);
    }
  });

  it('rumbles with the carve, never on a landing, hits on a fall, and stays silent when turned off', () => {
    const r = rig();
    const play = new GamepadPlay(r.ctl.pad, r.bus, r.physics);
    const g = globalThis as unknown as { navigator?: unknown };
    const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [r.pad] }, configurable: true });
    try {
      r.physics.reset(0, 0, 0, -1, 12);
      r.axes[0] = 1;
      r.step(1, () => play.frame(DT));
      expect(play.weak).toBeGreaterThan(0.02);
      expect(play.weak).toBeLessThan(0.17);
      expect(play.strong).toBe(0);
      expect(r.fx.length).toBeGreaterThan(3);
      r.axes[0] = 0;
      r.press(PAD.RT, 1); r.step(0.5, () => play.frame(DT)); r.press(PAD.RT, 0);
      let peak = 0;
      r.step(2, () => { play.frame(DT); peak = Math.max(peak, play.strong); });
      expect(r.physics.state.crashed).toBe(false);
      expect(peak).toBe(0); // a clean landing is not felt
      // A warning is deep and soft, a fall is the one hard hit.
      play.warn(1, 0.1); play.frame(DT);
      expect(play.strong).toBeGreaterThan(0.2);
      expect(play.strong).toBeLessThan(0.45);
      expect(play.weak).toBeLessThan(0.17);
      r.step(0.3, () => play.frame(DT));
      r.bus.emit('bail', { reason: 'crash', time: 0 } as never);
      play.frame(DT);
      expect(play.strong).toBeGreaterThan(0.8);
      r.step(0.4, () => play.frame(DT));
      expect(play.strong).toBe(0);
      // Any button counts once per press, Menu never.
      for (const b of [PAD.X, PAD.B, PAD.LB, PAD.RT]) {
        r.press(b, 1); play.frame(DT);
        expect(play.pressed).toBe(true);
        play.frame(DT);
        expect(play.pressed).toBe(false);
        r.press(b, 0); play.frame(DT);
      }
      r.press(PAD.MENU, 1); play.frame(DT);
      expect(play.pressed).toBe(false);
      r.press(PAD.MENU, 0); play.frame(DT);
      r.press(PAD.Y); play.frame(DT);
      expect(play.takeView()).toBe(true);
      expect(play.takeView()).toBe(false);
      // Select is the jump to a friend, once per press; only Start restarts.
      r.press(PAD.VIEW); play.frame(DT); play.frame(DT);
      expect(play.restart).toBe(false);
      expect(play.takeFriend()).toBe(true);
      play.frame(DT);
      expect(play.takeFriend()).toBe(false);
      r.press(PAD.VIEW, 0); r.press(PAD.MENU); play.frame(DT);
      expect(play.restart).toBe(true);
      r.press(PAD.MENU, 0);
      // A tiny tick on the light motor as each half turn of a spin completes.
      const st = r.physics.state, before = r.fx.length;
      st.grounded = false; st.spinAngle = 1; play.frame(DT);
      expect(play.ticks).toBe(0);
      st.spinAngle = 3.2; play.frame(DT);
      expect(play.ticks).toBe(1);
      expect(r.fx.length).toBe(before + 1);
      expect(r.fx[before]!.weak).toBeCloseTo(0.3, 2);
      expect(r.fx[before]!.strong).toBe(0);
      st.spinAngle = 5; play.frame(DT); st.spinAngle = 6.3; play.frame(DT);
      expect(play.ticks).toBe(2);
      st.grounded = true; st.spinAngle = 0;
      play.gain = 0; r.fx.length = 0; r.axes[0] = 1;
      r.step(1, () => play.frame(DT));
      expect(r.fx.length).toBe(0);
    } finally {
      if (had) Object.defineProperty(globalThis, 'navigator', had); else delete g.navigator;
    }
  });
});
