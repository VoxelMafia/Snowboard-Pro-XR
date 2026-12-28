import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { DesktopController } from '../src/input/DesktopController';
import type { PadLike } from '../src/input/GamepadInput';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, OLD_TURNS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { BodyInput } from '../src/vr/BodyInput';
import { Comfort } from '../src/vr/Comfort';
import { wrapAngle, yawOf } from '../src/vr/Stance';
import { InclinedPlane } from './helpers';

// Darius 2026-12-27: "turning more direct, more responsive, more powerful, faster, stronger turns", and on 12-28 "turns are good now":
// they are the normal turns, and ?turns=0 brings the old ones back.
// The first version came round in 0.6 of the time at 3 g, and was "little bit too less fluent and too strong too nervous".
// So these hold it between the two: clearly quicker than the old turns, and not much more restless.
const DT = 1 / 120, DEG = Math.PI / 180;
type Hands = 'pad' | 'keys';
const SPEEDS = [8, 14, 20, 26];

function rig(strong: boolean, hands: Hands, speed: number, surface: 'powder' | 'groomer' = 'powder') {
  const axes = [0, 0, 0, 0], buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const pad: PadLike = { axes, buttons, mapping: 'standard', connected: true };
  const ctl = new DesktopController({ addEventListener: () => {}, removeEventListener: () => {} } as unknown as Window);
  ctl.pad.source = () => (hands === 'pad' ? pad : null);
  ctl.strongTurns = strong;
  const bus = new EventBus(), bails: string[] = [];
  bus.on('bail', (e) => bails.push(e.reason));
  const physics = new SnowboardPhysics(new InclinedPlane(25, surface), strong ? ARCADE_PHYSICS : OLD_TURNS, bus), input = createInput();
  ctl.pad.ride = physics;
  physics.reset(0, 0, 0, -1, speed);
  const steer = (x: number): void => {
    if (hands === 'pad') { axes[0] = x; return; }
    ctl.keys.up('KeyA'); ctl.keys.up('KeyD');
    if (x !== 0) ctl.keys.down(x > 0 ? 'KeyD' : 'KeyA');
  };
  let slip = 0;
  const step = (seconds: number, each?: () => boolean | void): void => {
    for (let i = 0; i < Math.round(seconds * 120); i++) { ctl.sample(DT, input); physics.step(input, DT); slip = Math.max(slip, physics.lastSlip); if (each?.()) return; }
  };
  /** Right of straight down the hill, rad. */
  const right = (): number => Math.atan2(physics.state.velocity.x, -physics.state.velocity.z);
  step(0.2);
  return { physics, steer, step, right, bails, slip: () => slip };
}

/** Seconds from the push until the ride has come round by `deg`, and the speed left then, as a share. */
function comeRound(strong: boolean, hands: Hands, speed: number, deg: number, surface: 'powder' | 'groomer' = 'powder') {
  const r = rig(strong, hands, speed, surface), v0 = r.physics.speed;
  let t = 0;
  r.steer(1);
  r.step(4, () => { t += DT; return r.right() > deg * DEG; });
  expect(r.bails).toEqual([]);
  return { t, kept: r.physics.speed / v0, slip: r.slip() / DEG };
}

/** The headset: the rider looks `look` rad to the right of the line (+), the room follows the ride as in the game. */
function vr(strong: boolean, look: (t: number, right: number) => number, seconds: number, speed = 16) {
  const physics = new SnowboardPhysics(new InclinedPlane(20, 'powder'), strong ? ARCADE_PHYSICS : OLD_TURNS), input = createInput(), toe = new Vector3();
  physics.reset(0, 0, 0, -1, speed);
  const body = new BodyInput(), comfort = new Comfort();
  body.strong = strong;
  body.tune.reset();
  body.stance = { ...body.stance, toeYaw: -Math.PI / 2 };
  comfort.reset(0);
  const s = physics.state, h = body.body.head;
  const log: number[] = [];
  const turn = (yaw: number): void => { h.fx = -Math.sin(yaw); h.fz = -Math.cos(yaw); h.x = 0.09 * (h.fx - 1); h.z = 0.09 * h.fz; };
  turn(-35 * DEG);
  body.calibrateSteering(0);
  for (let i = 0; i < seconds * 120 && !s.crashed; i++) {
    const travel = yawOf(s.velocity.x, s.velocity.z), fs = s.velocity.dot(s.forward) < 0 ? -1 : 1;
    comfort.update(DT, travel, physics.speed);
    const room = comfort.yaw - body.viewYaw;
    physics.toeDirection(toe);
    turn(-35 * DEG - look(i * DT, -comfort.yaw));
    if (i % 4 !== 3) body.onFrame(1 / 90, travel - room, fs, s.grounded ? physics.lastSlip : 0, s.velocity.dot(toe), yawOf(s.forward.x * fs, s.forward.z * fs) - room, physics.speed, room);
    body.sample(DT, input);
    physics.step(input, DT);
    log.push(-wrapAngle(yawOf(s.velocity.x, s.velocity.z)) / DEG);
  }
  return { log, crashed: s.crashReason };
}

describe('strong turns', () => {
  it('come round clearly sooner, on pad and keys, and keep their speed', () => {
    for (const hands of ['pad', 'keys'] as const) for (const v of SPEEDS) {
      const was = comeRound(false, hands, v, 45), now = comeRound(true, hands, v, 45);
      console.info(`${hands} ${(v * 3.6).toFixed(0)} km/h: 45 deg in ${was.t.toFixed(2)} -> ${now.t.toFixed(2)} s, speed kept ${was.kept.toFixed(2)} -> ${now.kept.toFixed(2)}`);
      expect(now.t / was.t).toBeLessThan(0.88);
      expect(now.t / was.t).toBeGreaterThan(0.65);
      // (Slow on a steep slope the board only gains speed, and a shorter turn has less time for it.)
      expect(now.kept).toBeGreaterThan(Math.min(1, was.kept) - 0.02);
      expect(now.slip).toBeLessThan(8);
    }
  });

  it('answer sooner: the line has bent 10 degrees before it does in an old turn', () => {
    for (const hands of ['pad', 'keys'] as const) for (const v of SPEEDS) expect(comeRound(true, hands, v, 10).t / comeRound(false, hands, v, 10).t).toBeLessThan(0.95);
  });

  it('hold more than two times the body weight at speed, and well under three', () => {
    for (const v of [14, 20, 26]) {
      const r = rig(true, 'pad', v);
      let last = r.right(), g = 0;
      r.steer(1);
      r.step(0.8, () => { const now = r.right(); g = Math.max(g, ((now - last) / DT) * r.physics.speed / 9.81); last = now; });
      expect(g).toBeGreaterThan(2);
      expect(g).toBeLessThan(2.8);
    }
  });

  it('are not nervous: linked turns swing the ride about hardly more roughly, and a tap on a key stays a small correction', () => {
    for (const hands of ['pad', 'keys'] as const) for (const v of [14, 20, 26]) {
      const rough = (strong: boolean): number => {
        const r = rig(strong, hands, v);
        let last = r.right(), rate = 0, sum = 0, n = 0;
        for (let k = 0; k < 9; k++) {
          r.steer(k % 2 ? -1 : 1);
          r.step(0.8, () => { const now = r.right(), w = (now - last) / DT; sum += ((w - rate) / DT) ** 2; n++; last = now; rate = w; });
        }
        return Math.sqrt(sum / n);
      };
      expect(rough(true) / rough(false)).toBeLessThan(1.7); // (the first version: over 2 on the keys)
    }
    const tap = (strong: boolean): number => { const r = rig(strong, 'keys', 20); r.steer(1); r.step(0.12); r.steer(0); r.step(1); return r.right() / DEG; };
    expect(tap(true)).toBeLessThan(4.5);
  });

  it('can be linked as fast as the thumb goes, on piste and in powder, without a fall or a skid', () => {
    for (const hands of ['pad', 'keys'] as const) for (const surface of ['powder', 'groomer'] as const) for (const beat of [0.3, 0.5, 0.8]) {
      const r = rig(true, hands, 16, surface);
      for (let k = 0; k < 14; k++) { r.steer(k % 2 ? -1 : 1); r.step(beat); }
      expect(r.bails).toEqual([]);
      expect(r.slip()).toBeLessThan(12 * DEG);
    }
  });

  it('let go they end: the ride runs on straight within a few degrees', () => {
    for (const hands of ['pad', 'keys'] as const) {
      const r = rig(true, hands, 20);
      r.steer(1); r.step(0.5); r.steer(0); r.step(0.4);
      const at = r.right();
      r.step(0.4);
      expect(Math.abs(r.right() - at)).toBeLessThan(5 * DEG);
    }
  });

  it('in the headset the ride comes round to the look sooner, and settles on it without weaving', () => {
    // The eyes stay on a point of the mountain 50 degrees to the right.
    const at = (strong: boolean) => vr(strong, (t, right) => (t < 0.5 ? 0 : Math.max(-80 * DEG, Math.min(80 * DEG, 50 * DEG - right))), 5);
    const was = at(false), now = at(true), reach = (l: number[]): number => l.findIndex((a) => a > 35) * DT - 0.5;
    console.info(`headset: 35 of 50 deg in ${reach(was.log).toFixed(2)} -> ${reach(now.log).toFixed(2)} s, furthest ${Math.max(...was.log).toFixed(0)} -> ${Math.max(...now.log).toFixed(0)}`);
    expect(now.crashed).toBeNull();
    expect(reach(now.log)).toBeLessThan(reach(was.log) * 0.9);
    expect(Math.max(...now.log)).toBeLessThan(56);
    const end = now.log.slice(-120);
    expect(Math.max(...end) - Math.min(...end)).toBeLessThan(3);
  });

  it('in the headset looks from side to side are ridden without a fall', () => {
    for (const beat of [0.6, 1, 1.6]) expect(vr(true, (t) => Math.sign(Math.sin((t * Math.PI) / beat)) * 45 * DEG, 12).crashed).toBeNull();
  });
});
