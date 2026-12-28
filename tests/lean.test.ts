import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import type { SurfaceType } from '../src/physics/SurfaceModel';
import { BodyInput } from '../src/vr/BodyInput';
import { Comfort } from '../src/vr/Comfort';
import { EdgeHaptics } from '../src/vr/Haptics';
import { LeanSteer } from '../src/vr/LeanSteer';
import { defaultStance, wrapAngle, yawOf } from '../src/vr/Stance';
import { Tuning } from '../src/vr/Tuning';
import { InclinedPlane } from './helpers';

const DEG = Math.PI / 180;
const toe = new Vector3();

/**
 * A seated rider in the headset on a real slope model. The room follows the line of travel the way
 * the game does it (comfort-smoothed), the head sits `lean(t)` metres to the right of centre
 * (looking straight ahead in the room unless `look(t)` turns it), sampled at 90 Hz against the
 * 120 Hz physics.
 */
function ride(o: { surface?: SurfaceType; speed: number; seconds: number; lean: (t: number) => number; look?: (t: number) => number; hands?: (t: number) => number; duck?: (t: number) => number; switch?: boolean; pitch?: number; goofy?: boolean; aim?: (t: number) => number; tune?: Partial<Record<string, number>> }) {
  const physics = new SnowboardPhysics(new InclinedPlane(o.pitch ?? 16, o.surface ?? 'groomer'));
  physics.reset(0, 0, 0, o.switch ? 1 : -1, 0);
  physics.state.velocity.set(0, 0, -o.speed);
  const body = new BodyInput();
  body.tune.reset();
  Object.assign(body.tune.v, o.tune ?? {});
  // Calibrated looking down -Z: nose -Z, toes +X (regular), sitting with the eyes at 1.2 m.
  // (Goofy: the mirror image, toes -X, looking down the line over the right shoulder.)
  const g = o.goofy ? -1 : 1;
  body.stance = { ...defaultStance(), side: o.goofy ? 'goofy' : 'regular', toeYaw: -g * Math.PI / 2, headHeight: 1.2, hipHeight: 1.2 * 0.53 };
  body.seated = true;
  body.body.head.y = 1.2;
  const comfort = new Comfort();
  comfort.reset(0);
  // Looking down the line over the lead shoulder as the countdown ends: that is straight ahead.
  body.body.head.fx = -Math.sin(-35 * DEG * g);
  body.body.head.fz = -Math.cos(-35 * DEG * g);
  body.calibrateSteering(0);
  const input = createInput();
  const dt = 1 / 120;
  const log: { t: number; yaw: number; edge: number; rate: number; air: boolean }[] = [];
  let prevYaw = 0, maxSlip = 0, pops = 0, airTime = 0;
  for (let i = 0; i < o.seconds * 120 && !physics.state.crashed; i++) {
    const t = i * dt;
    const s = physics.state;
    const fs = s.velocity.dot(s.forward) < 0 ? -1 : 1;
    const dir = physics.speed > 0.5 ? s.velocity : s.forward;
    const travel = yawOf(dir.x, dir.z);
    comfort.update(dt, travel, physics.speed);
    const room = comfort.yaw - body.viewYaw; // the line of travel is drawn where the rider looks when riding straight
    physics.toeDirection(toe);
    if (i % 4 !== 3) {
      // Room right is +X: the toe side for this regular rider.
      // Sitting sideways: chest to +X (toes), head turned 55 deg toward the nose (-Z) = straight.
      // `aim`: the rider keeps the eyes on a point in the world (its yaw), as far as a neck turns.
      const look = o.aim ? Math.max(-80 * DEG, Math.min(80 * DEG, wrapAngle(o.aim(t) - comfort.yaw))) * g : o.look?.(t) ?? 0;
      const yaw = g * (-90 * DEG + 55 * DEG + look);
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      body.body.head.fx = fx;
      body.body.head.fz = fz;
      // The headset swings round the neck as the head turns.
      body.body.head.x = g * o.lean(t) + 0.09 * (fx - g);
      body.body.head.z = 0.09 * fz;
      body.body.head.y = 1.2 - (o.duck?.(t) ?? 0);
      const hands = o.hands?.(t);
      if (hands === undefined) body.body.left = body.body.right = null;
      else {
        // Shoulder line: rear (right) hand to lead (left) hand, `hands` rad away from the nose (-Z).
        const dx = -Math.sin(hands) * 0.3, dz = -Math.cos(hands) * 0.3;
        body.body.left = { x: dx, y: 0.9, z: dz };
        body.body.right = { x: -dx, y: 0.9, z: -dz };
      }
      body.onFrame(1 / 90, travel - room, fs, s.grounded ? physics.lastSlip : 0, s.velocity.dot(toe), yawOf(s.forward.x * fs, s.forward.z * fs) - room, physics.speed, room);
    }
    body.sample(dt, input);
    if (input.pop > 0) pops++;
    physics.step(input, dt);
    if (!physics.state.grounded) airTime += dt;
    const yaw = yawOf(physics.state.velocity.x, physics.state.velocity.z);
    log.push({ t, yaw, edge: input.edge, rate: wrapAngle(yaw - prevYaw) / dt, air: !physics.state.grounded });
    prevYaw = yaw;
    maxSlip = Math.max(maxSlip, physics.lastSlip / DEG);
  }
  const at = (t: number) => log[Math.min(log.length - 1, Math.round(t * 120))]!;
  /** Mean turn rate over a window, deg/s: + = turning left, - = turning right. */
  const turn = (t0: number, t1: number) => (wrapAngle(at(t1).yaw - at(t0).yaw) / (t1 - t0)) / DEG;
  return { physics, body, log, at, turn, maxSlip, pops, airTime, crashed: physics.state.crashReason };
}

describe('lean steering maths', () => {
  it('sitting centred, or nearly, holds a straight line; the response grows with the lean', () => {
    const tune = new Tuning('');
    const steady = (x: number) => { const l = new LeanSteer(); let v = 0; for (let i = 0; i < 90; i++) v = l.update(1 / 90, x, 0, tune, true); return v; };
    expect(steady(0)).toBe(0);
    expect(Math.abs(steady(0.005))).toBeLessThan(0.01); // half a centimetre off centre: nothing
    const quarter = steady(0.04), half = steady(0.08), full = steady(0.16);
    expect(quarter).toBeGreaterThan(0);
    expect(quarter).toBeLessThan(0.05); // a slouch is not a turn
    expect(half).toBeGreaterThan(0.15); // fine control in the middle
    expect(half).toBeLessThan(0.45);
    expect(full).toBeGreaterThan(0.95);
    expect(steady(-0.16)).toBeLessThan(-0.95);
  });

  it('measures the reach to each side, so a small rider and a big rider get the same control', () => {
    const tune = new Tuning('');
    const rider = (reach: number) => {
      const l = new LeanSteer();
      l.beginRange();
      for (let i = 0; i <= 60; i++) l.observe(Math.sin((i / 60) * 2 * Math.PI) * reach);
      expect(l.endRange()).toBe(true);
      let v = 0;
      for (let i = 0; i < 90; i++) v = l.update(1 / 90, reach * 0.5, 0, tune, true);
      return { v, l };
    };
    const small = rider(0.1), big = rider(0.3);
    expect(small.v).toBeCloseTo(big.v, 2);
    expect(big.l.rangeToe).toBeCloseTo(0.3 * 0.85, 3);
    // Nobody leaned: the defaults stay.
    const l = new LeanSteer();
    l.beginRange();
    for (let i = 0; i < 60; i++) l.observe(0.01);
    expect(l.endRange()).toBe(false);
  });

  it('a quick lean bites early (anticipation), and a shifted seat re-centres by itself', () => {
    const tune = new Tuning('');
    const l = new LeanSteer();
    for (let i = 0; i < 30; i++) l.update(1 / 90, 0, 0, tune, true);
    // Head moves 12 cm in 0.15 s.
    let v = 0;
    for (let i = 1; i <= 7; i++) v = l.update(1 / 90, (0.12 * i) / 13.5, 0, tune, true);
    expect(v).toBeGreaterThan(0.25); // halfway through the movement the edge is already clearly set
    const m = new LeanSteer();
    for (let i = 0; i < 90 * 40; i++) m.update(1 / 90, 0.025, 0, tune, true);
    expect(m.neutral).toBeGreaterThan(0.02);
    expect(Math.abs(m.value)).toBeLessThan(0.01);
  });

  it('tuning: URL overrides, clamping, stick nudges and a shareable query', () => {
    const t = new Tuning('?t_dead=0.12&t_gaze=5');
    expect(t.v.dead).toBe(0.12);
    expect(t.v.gaze).toBe(1.5); // clamped
    t.selected = 0;
    t.nudge(0, 2);
    expect(t.v.sens).toBeCloseTo(1.1, 6);
    t.nudge(-1, 0);
    expect(t.line()).toMatch(/rumble/);
    expect(t.query()).toMatch(/t_sens=1\.1/);
  });
});

describe('lean steering on snow', () => {
  for (const surface of ['groomer', 'powder'] as const) {
    for (const speed of [5, 10, 16, 22]) {
      it(`${surface} ${speed} m/s: lean right turns right, lean left turns left, centred runs straight`, () => {
        const straight = ride({ surface, speed, seconds: 3, lean: () => 0.004 });
        expect(straight.crashed).toBeNull();
        expect(Math.abs(wrapAngle(straight.at(3).yaw)) / DEG).toBeLessThan(2);
        const right = ride({ surface, speed, seconds: 2, lean: (t) => (t > 0.3 ? 0.09 : 0) });
        const left = ride({ surface, speed, seconds: 2, lean: (t) => (t > 0.3 ? -0.09 : 0) });
        console.info(`lean ${surface} v=${speed}: right ${right.turn(0.5, 1.8).toFixed(0)} deg/s  left ${left.turn(0.5, 1.8).toFixed(0)} deg/s ${right.crashed ?? ''} ${left.crashed ?? ''}`);
        expect(right.crashed).toBeNull();
        expect(left.crashed).toBeNull();
        expect(right.turn(0.5, 1.8)).toBeLessThan(-4);
        expect(left.turn(0.5, 1.8)).toBeGreaterThan(4);
      });

      it(`${surface} ${speed} m/s: quick edge changes follow the body without a crash`, () => {
        // Edge to edge every 0.8 s, each change made in 0.2 s.
        const period = 1.6;
        const lean = (t: number) => {
          const ph = ((t + period / 4) % period) / period; // starts centred, going right
          const tri = ph < 0.5 ? ph * 4 - 1 : 3 - ph * 4; // -1..1 triangle
          return 0.12 * Math.max(-1, Math.min(1, tri * 4));
        };
        const r = ride({ surface, speed, seconds: 6.4, lean });
        const rates = [1, 2, 3, 4, 5, 6].map((k) => r.turn(k * 0.8 + 0.05, k * 0.8 + 0.75));
        console.info(`quick ${surface} v=${speed}: ${rates.map((x) => x.toFixed(0)).join(' ')} maxSlip=${r.maxSlip.toFixed(0)} ${r.crashed ?? ''}`);
        expect(r.crashed).toBeNull();
        // Each half-period turns the way the body leans (left, right, left ...).
        rates.forEach((x, k) => expect(x * (k % 2 === 0 ? 1 : -1)).toBeGreaterThan(3));
      });
    }
  }

  it('goofy: leaning toward the toes turns toward the toes, the mirror image of regular', () => {
    const regular = ride({ speed: 12, seconds: 3, lean: (t) => (t > 0.5 ? 0.12 : 0) });
    const goofy = ride({ speed: 12, seconds: 3, lean: (t) => (t > 0.5 ? 0.12 : 0), goofy: true });
    expect(regular.crashed).toBeNull();
    expect(goofy.crashed).toBeNull();
    expect(regular.turn(1, 2.5)).toBeLessThan(-8); // toes on the right: turns right
    expect(goofy.turn(1, 2.5)).toBeGreaterThan(8); // toes on the left: turns left
    expect(goofy.turn(1, 2.5)).toBeCloseTo(-regular.turn(1, 2.5), 0);
    // And centred it runs as straight as the regular rider.
    const straight = ride({ speed: 12, seconds: 4, lean: () => 0, goofy: true });
    expect(Math.abs(straight.turn(0.5, 4))).toBeLessThan(1);
  });

  it('the edge answers a lean within a tenth of a second', () => {
    const r = ride({ speed: 14, seconds: 1.2, lean: (t) => (t < 0.5 ? 0 : Math.min(0.12, (t - 0.5) * 0.8)) });
    // 0.1 s into the lean the head has moved 8 cm of 16: the command is well on its way (the lean
    // has a 0.6 share of the steering, the look has the rest).
    expect(r.at(0.6).edge).toBeGreaterThan(0.18);
    expect(r.at(0.5).edge).toBeCloseTo(0, 6);
  });

  for (const speed of [8, 14, 20]) {
    it(`${speed} m/s: a long carve holds its edge and keeps turning, head still`, () => {
      const r = ride({ speed, seconds: 4, lean: (t) => (t > 0.3 ? -0.065 : 0) });
      console.info(`carve v=${speed}: ${r.turn(0.6, 2).toFixed(0)} then ${r.turn(2, 3.8).toFixed(0)} deg/s, edge ${r.at(1).edge.toFixed(2)} -> ${r.at(3.5).edge.toFixed(2)} ${r.crashed ?? ''}`);
      expect(r.crashed).toBeNull();
      expect(r.turn(0.6, 2)).toBeGreaterThan(5);
      // The room lags the board through the turn; that lag must never steer back against the lean.
      expect(r.at(3.5).edge).toBeLessThan(-0.15);
      // Tension: the edge is held, not hunted for.
      expect(Math.abs(r.at(3.5).edge - r.at(1.5).edge)).toBeLessThan(0.03);
    });

    it(`${speed} m/s: a slash (full lean thrown in at once) turns hard and can be ridden out`, () => {
      const r = ride({ surface: 'powder', speed, seconds: 3, lean: (t) => (t > 0.3 && t < 1.1 ? 0.2 : 0) });
      console.info(`slash v=${speed}: ${r.turn(0.4, 1.1).toFixed(0)} deg/s maxSlip=${r.maxSlip.toFixed(0)} ${r.crashed ?? ''}`);
      expect(r.crashed).toBeNull();
      expect(r.turn(0.4, 1.1)).toBeLessThan(-12);
    });

    it(`${speed} m/s switch: leaning right still turns right`, () => {
      const r = ride({ speed, seconds: 2.5, switch: true, lean: (t) => (t > 0.6 ? 0.09 : 0) });
      const l = ride({ speed, seconds: 2.5, switch: true, lean: (t) => (t > 0.6 ? -0.09 : 0) });
      console.info(`switch v=${speed}: right ${r.turn(0.9, 2.3).toFixed(0)} left ${l.turn(0.9, 2.3).toFixed(0)} ${r.crashed ?? ''} ${l.crashed ?? ''}`);
      expect(r.crashed).toBeNull();
      expect(l.crashed).toBeNull();
      expect(r.body.rideSign).toBe(-1);
      expect(r.turn(0.9, 2.3)).toBeLessThan(-4);
      expect(l.turn(0.9, 2.3)).toBeGreaterThan(4);
    });
  }

  it('looking into the turn helps it along; looking the other way wins: the board goes where the eyes go', () => {
    const lean = (t: number) => (t > 0.3 ? 0.1 : 0);
    const plain = ride({ speed: 14, seconds: 2.5, lean });
    const into = ride({ speed: 14, seconds: 2.5, lean, look: (t) => (t > 0.3 ? -50 * DEG : 0) });
    const away = ride({ speed: 14, seconds: 2.5, lean, look: (t) => (t > 0.3 ? 50 * DEG : 0) });
    console.info(`look: plain ${plain.turn(0.5, 2.3).toFixed(0)} into ${into.turn(0.5, 2.3).toFixed(0)} away ${away.turn(0.5, 2.3).toFixed(0)}`);
    expect(plain.turn(0.5, 2.3)).toBeLessThan(-15); // the lean alone is a right turn
    expect(into.turn(0.5, 2.3)).toBeLessThan(plain.turn(0.5, 2.3) * 1.5);
    expect(away.turn(0.5, 2.3)).toBeGreaterThan(15); // eyes left: it goes left, lean or not
    for (const r of [plain, into, away]) expect(r.crashed).toBeNull();
  });

  for (const speed of [8, 14, 20]) {
    it(`${speed} m/s: look at a point and the board swings onto it, fast, and stays there`, () => {
      // Eyes go to something 40 deg to the left and stay on it while the view comes round.
      const r = ride({ speed, seconds: 6, lean: () => 0, aim: (t) => (t > 1 ? 40 * DEG : 0) });
      const yaw = (t: number) => wrapAngle(r.at(t).yaw) / DEG;
      let half = NaN, peak = 0, changes = 0, last = 0;
      for (let t = 1; t < 6; t += 1 / 120) {
        if (Number.isNaN(half) && yaw(t) > 20) half = t - 1;
        peak = Math.max(peak, yaw(t));
        const e = r.at(t).edge;
        if (Math.abs(e) > 0.05 && Math.sign(e) !== last) { changes++; last = Math.sign(e); }
      }
      console.info(`aim v=${speed}: half way after ${half.toFixed(2)} s, furthest ${peak.toFixed(1)}, ends on ${yaw(5.9).toFixed(1)} of 40 deg, ${changes} edge sets, slip ${r.maxSlip.toFixed(0)} ${r.crashed ?? ''}`);
      expect(r.crashed).toBeNull();
      expect(half).toBeLessThan(0.75); // direct
      expect(Math.abs(yaw(5.9) - 40)).toBeLessThan(6); // precise (at a slow 8 m/s the last degrees ask for too little edge to turn on)
      expect(peak).toBeLessThan(46); // no swinging past
      expect(changes).toBeLessThanOrEqual(2); // one turn, at most one small correction: no weaving
    });
  }

  it('glancing about does not throw the board around: it follows smoothly', () => {
    const r = ride({ speed: 14, seconds: 3, lean: () => 0, look: (t) => Math.sin(t * 3) * 10 * DEG });
    expect(Math.max(...r.log.map((f) => Math.abs(f.edge)))).toBeLessThan(0.6);
    expect(Math.abs(wrapAngle(r.at(3).yaw)) / DEG).toBeLessThan(15);
    expect(r.crashed).toBeNull();
  });

  it('sitting sideways: turning the head over the shoulder does not read as a lean', () => {
    const r = ride({ speed: 12, seconds: 2, lean: () => 0 });
    expect(Math.abs(r.at(1.5).edge)).toBeLessThan(0.01);
    expect(Math.abs(r.body.latest.foreAft)).toBeLessThan(0.05);
  });

  for (const speed of [8, 14, 20]) {
    it(`${speed} m/s: lead shoulder down the line is the fast stance; opened shoulders turn and cost speed`, () => {
      const closed = ride({ speed, seconds: 3, lean: () => 0, hands: () => 0 });
      const left = ride({ speed, seconds: 3, lean: () => 0, hands: (t) => (t > 0.3 ? 75 * DEG : 0) });
      const right = ride({ speed, seconds: 3, lean: () => 0, hands: (t) => (t > 0.3 ? -75 * DEG : 0) });
      console.info(`shoulder v=${speed}: closed ${closed.physics.speed.toFixed(1)} m/s yaw ${(closed.at(3).yaw / DEG).toFixed(0)}; open left ${left.physics.speed.toFixed(1)} m/s ${left.turn(0.5, 2.5).toFixed(0)} deg/s; right ${right.physics.speed.toFixed(1)} m/s ${right.turn(0.5, 2.5).toFixed(0)} deg/s ${left.crashed ?? ''} ${right.crashed ?? ''}`);
      for (const r of [closed, left, right]) expect(r.crashed).toBeNull();
      expect(Math.abs(closed.at(3).yaw) / DEG).toBeLessThan(2);
      expect(left.turn(0.5, 2.5)).toBeGreaterThan(4);
      expect(right.turn(0.5, 2.5)).toBeLessThan(-4);
      expect(left.physics.speed).toBeLessThan(closed.physics.speed - 0.5);
      expect(right.physics.speed).toBeLessThan(closed.physics.speed - 0.5);
    });
  }

  it('straight-lining: slouched in the seat, hands relaxed and head not quite on the line, the board still runs flat and gains speed', () => {
    const clean = ride({ speed: 6, seconds: 8, lean: () => 0, hands: () => 0 });
    // 3 cm back in the chair, hands 20 deg off the board line, head 8 deg off straight.
    const sloppy = ride({ speed: 6, seconds: 8, lean: () => -0.03, hands: () => 20 * DEG, look: () => -8 * DEG });
    console.info(`schuss: clean ${clean.physics.speed.toFixed(1)} m/s, sloppy ${sloppy.physics.speed.toFixed(1)} m/s, yaw ${(sloppy.at(8).yaw / DEG).toFixed(0)} deg, edge ${sloppy.at(7).edge.toFixed(2)}`);
    expect(sloppy.crashed).toBeNull();
    expect(sloppy.physics.speed).toBeGreaterThan(clean.physics.speed * 0.93);
    expect(Math.abs(sloppy.at(8).yaw) / DEG).toBeLessThan(12);
  });

  for (const speed of [8, 14, 20]) {
    it(`${speed} m/s snake: quick shoulder twists make short linked turns, slow ones do nothing`, () => {
      // Shoulders swung 25 deg each way, 1.25 times a second, sitting centred.
      const r = ride({ speed, seconds: 6, lean: () => 0, hands: (t) => (t < 1 ? 0 : 25 * DEG * Math.sin(2 * Math.PI * 1.25 * (t - 1))) });
      let flips = 0, last = 0, peak = 0;
      for (const f of r.log) {
        peak = Math.max(peak, Math.abs(f.edge));
        const s = Math.abs(f.edge) > 0.15 ? Math.sign(f.edge) : 0;
        if (s !== 0 && s !== last) { if (last !== 0) flips++; last = s; }
      }
      const swing = Math.max(...r.log.map((f) => f.yaw)) - Math.min(...r.log.map((f) => f.yaw));
      console.info(`snake v=${speed}: ${flips} edge changes in 6 s, peak edge ${peak.toFixed(2)}, line swings ${(swing / DEG).toFixed(0)} deg, ends ${(r.at(6).yaw / DEG).toFixed(0)} deg off, ${r.physics.speed.toFixed(1)} m/s ${r.crashed ?? ''}`);
      expect(r.crashed).toBeNull();
      expect(flips).toBeGreaterThanOrEqual(10); // an edge change with every twist
      expect(peak).toBeGreaterThan(0.28); // the calmer look steering (2026-12-06) takes a little off the top
      expect(swing / DEG).toBeGreaterThan(4);
      expect(Math.abs(r.at(6).yaw) / DEG).toBeLessThan(35); // snakes down the fall line
      const slow = ride({ speed, seconds: 6, lean: () => 0, hands: (t) => 25 * DEG * Math.sin(2 * Math.PI * 0.08 * t) });
      expect(Math.max(...slow.log.map((f) => Math.abs(f.edge)))).toBeLessThan(0.12);
    });
  }

  it('seated ollie: duck the head, come up fast, and the board leaves the snow once', () => {
    // Duck 10 cm, hold, come up in 0.15 s.
    const duck = (t: number) => (t < 1 ? 0 : t < 1.3 ? ((t - 1) / 0.3) * 0.1 : t < 1.8 ? 0.1 : Math.max(0, 0.1 - ((t - 1.8) / 0.15) * 0.1));
    const r = ride({ speed: 12, seconds: 3.5, lean: () => 0, duck });
    console.info(`seated ollie: pops=${r.pops} air=${r.airTime.toFixed(2)}s`);
    expect(r.crashed).toBeNull();
    expect(r.pops).toBe(1);
    expect(r.airTime).toBeGreaterThan(0.15);
    // Looking down at the board (a slow nod) is not an ollie.
    const nod = ride({ speed: 12, seconds: 3, lean: () => 0, duck: (t) => 0.03 * (1 - Math.cos(t * 2)) });
    expect(nod.pops).toBe(0);
  });
});

describe('edge haptics', () => {
  const session = () => {
    const pulses: number[] = [];
    const s = { inputSources: [{ gamepad: { hapticActuators: [{ pulse: (v: number) => { pulses.push(v); return Promise.resolve(true); } }] } }] } as unknown as XRSession;
    return { s, pulses };
  };
  const run = (edge: number, speed: number, slip: number, grounded = true, gain = 1) => {
    const { s, pulses } = session();
    const h = new EdgeHaptics();
    for (let i = 0; i < 90; i++) h.update(1 / 90, s, edge, speed, slip, grounded, gain);
    return { h, pulses };
  };

  it('rumbles harder as the edge digs in, not at all riding flat, in the air or switched off', () => {
    const light = run(0.3, 14, 0), hard = run(1, 14, 0);
    expect(light.pulses.length).toBeGreaterThan(20);
    expect(hard.h.strength).toBeGreaterThan(light.h.strength * 2);
    expect(run(0.05, 14, 0).pulses.length).toBe(0);
    expect(run(1, 14, 0, false).pulses.length).toBe(0);
    expect(run(1, 14, 0, true, 0).pulses.length).toBe(0);
    expect(run(1, 0.5, 0).pulses.length).toBe(0); // standing
  });

  it('stays subtle, and the grain goes away as the board slips', () => {
    expect(Math.max(...run(1, 30, 0).pulses)).toBeLessThanOrEqual(0.3);
    expect(run(0.8, 12, 20 * DEG).h.strength).toBeLessThan(run(0.8, 12, 6 * DEG).h.strength * 0.6);
    expect(run(0.8, 12, 30 * DEG).pulses.length).toBe(0);
  });

  it('ticks once for each half turn of a spin, and hits once for a fall', () => {
    const { s, pulses } = session();
    const h = new EdgeHaptics();
    h.air(s, false, 0);
    for (let a = 0; a <= 3 * Math.PI + 0.1; a += 0.05) h.air(s, true, -a); // a 540 the other way round
    expect(h.ticks).toBe(3);
    expect(pulses.length).toBe(3);
    expect(Math.max(...pulses)).toBeLessThan(0.35);
    h.air(s, false, 0);
    h.air(s, true, 2); // short of a half turn
    expect(h.ticks).toBe(3);
    h.warn(s, 1, 0.2);
    expect(pulses[3]!).toBeLessThan(0.45);
    h.hit(s);
    expect(pulses[4]!).toBeGreaterThan(0.8);
    h.update(1 / 90, s, 0, 10, 0, true, 0); // switched off
    h.hit(s); h.warn(s, 1, 0.2); h.air(s, false, 0); h.air(s, true, 4);
    expect(pulses.length).toBe(5);
  });
});
