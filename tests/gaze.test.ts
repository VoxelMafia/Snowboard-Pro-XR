import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DesktopController } from '../src/input/DesktopController';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import type { SurfaceType } from '../src/physics/SurfaceModel';
import { BodyInput } from '../src/vr/BodyInput';
import { wrapAngle, yawOf } from '../src/vr/Stance';
import { InclinedPlane } from './helpers';

const DEG = Math.PI / 180;
const toe = new Vector3();
const FREE = 20; // free-look cone, deg

/** Ride straight down a plane, then look `stepDeg` to one side and hold the gaze there. */
function gazeStep(surface: SurfaceType, speed: number, stepDeg: number, headset = false) {
  const physics = new SnowboardPhysics(new InclinedPlane(18, surface));
  physics.reset(0, 0, 0, -1, speed);
  const target = { addEventListener() {}, removeEventListener() {} } as unknown as Window;
  const pad = new DesktopController(target);
  const body = new BodyInput(); // seated in the headset: the head direction steers, nothing else moves
  body.seated = true;
  // Chest to +X, nose down the hill (-Z); here the head square to the nose counts as straight ahead.
  body.stance = { ...body.stance, toeYaw: -Math.PI / 2 };
  body.tune.reset();
  body.tune.v.look = 90; body.tune.v.over = 1; body.tune.v.lookAdapt = 0; body.tune.v.free = 20;
  const input = createInput();
  const dt = 1 / 120;
  const gaze = stepDeg * DEG;
  let maxEdge = 0, peak = 0, settled = Infinity, flips = 0, lastSign = 0, maxSlip = 0;
  const T = 6; let fin = 0;
  for (let i = 0; i < T * 120 && !physics.state.crashed; i++) {
    const s = physics.state;
    const fs = s.velocity.dot(s.forward) < 0 ? -1 : 1;
    physics.toeDirection(toe);
    const frame = { gazeYaw: gaze, travelYaw: yawOf(s.velocity.x, s.velocity.z), boardYaw: yawOf(s.forward.x * fs, s.forward.z * fs), forwardSign: fs,
      slip: s.grounded ? physics.lastSlip : 0, lateralSpeed: s.velocity.dot(toe), speed: physics.speed };
    if (headset) {
      body.body.head.fx = -Math.sin(gaze);
      body.body.head.fz = -Math.cos(gaze);
      // The headset swings round the neck as the head turns from the chest (+X) to the line.
      body.body.head.x = 0.09 * (body.body.head.fx - 1);
      body.body.head.z = 0.09 * body.body.head.fz;
      // The headset delivers a pose at 90 Hz; the physics runs at 120 Hz in between.
      if (i % 4 !== 3) body.onFrame(1 / 90, frame.travelYaw, fs, frame.slip, frame.lateralSpeed, frame.boardYaw, frame.speed);
      body.sample(dt, input);
    } else {
      pad.setGaze(frame);
      pad.sample(dt, input);
    }
    maxEdge = Math.max(maxEdge, Math.abs(input.edge));
    physics.step(input, dt);
    // What is left to turn: the gaze angle beyond the free-look cone (inside it nothing steers).
    const off = wrapAngle(gaze - yawOf(s.velocity.x, s.velocity.z)) / DEG;
    const err = Math.sign(off) * Math.max(0, Math.abs(off) - FREE);
    // Overshoot: how far the line of travel swings past where the rider is looking (it should stop inside the cone, short of the gaze).
    peak = Math.max(peak, -off * Math.sign(stepDeg));
    // In the headset the pull eases in softly past the cone, so the line stops a degree or so further out.
    if (Math.abs(err) > (headset ? 4.5 : 3)) settled = Infinity; else if (settled === Infinity) settled = i * dt;
    const sign = Math.abs(input.edge) > 0.08 ? Math.sign(input.edge) : 0;
    if (sign !== 0 && sign !== lastSign) { if (lastSign !== 0) flips++; lastSign = sign; }
    maxSlip = Math.max(maxSlip, physics.lastSlip / DEG); fin = err;
  }
  return { maxEdge, v: physics.speed, fin, peak, settled, flips, maxSlip, crashed: physics.state.crashReason };
}

describe('gaze steering', () => {
  it('looking around inside the free-look cone does not steer at all', () => {
    for (const step of [10, -18]) {
      const r = gazeStep('groomer', 14, step);
      expect(r.crashed).toBeNull();
      expect(r.maxEdge).toBe(0);
    }
  });

  for (const speed of [8, 14, 20]) {
    for (const step of [35, 60, -60]) {
      it(`headset, groomer ${speed} m/s: a ${step} deg head turn ends on the line`, () => {
        const r = gazeStep('groomer', speed, step, true);
        console.info(`head ${speed} step=${step}: overshoot=${r.peak.toFixed(1)} settled=${r.settled.toFixed(2)}s flips=${r.flips} fin=${r.fin.toFixed(1)} maxSlip=${r.maxSlip.toFixed(0)} ${r.crashed ?? ''}`);
        expect(r.crashed).toBeNull();
        expect(r.peak).toBeLessThan(4.5);
        expect(r.settled).toBeLessThan(3);
        expect(r.flips).toBeLessThanOrEqual(1);
      });
    }
  }

  for (const surface of ['groomer', 'powder'] as const) {
    for (const speed of [8, 14, 20]) {
      for (const step of [35, 60, -60, 110]) {
        it(`${surface} ${speed} m/s: a ${step} deg look turns onto the line and holds it`, () => {
          const r = gazeStep(surface, speed, step);
          console.info(`gaze ${surface} v=${speed} step=${step}: overshoot=${r.peak.toFixed(1)} settled=${r.settled.toFixed(2)}s flips=${r.flips} fin=${r.fin.toFixed(1)} maxSlip=${r.maxSlip.toFixed(0)} v=${r.v.toFixed(0)} ${r.crashed ?? ''}`);
          expect(r.crashed).toBeNull();
          expect(r.peak).toBeLessThan(4.5); // never swings visibly past the gaze
          // Looking straight across the slope in deep snow is a traverse to a stop, which is fine too.
          if (r.v > 3) expect(r.settled).toBeLessThan(Math.abs(step) > 65 ? 4.5 : 3);
          expect(r.flips).toBeLessThanOrEqual(1); // one turn, at most one small correction: no weaving
        });
      }
    }
  }
});
