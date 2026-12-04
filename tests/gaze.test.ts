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

/** Ride straight down a plane, then look `stepDeg` to one side and hold the gaze there. */
function gazeStep(surface: SurfaceType, speed: number, stepDeg: number, headset = false) {
  const physics = new SnowboardPhysics(new InclinedPlane(18, surface));
  physics.reset(0, 0, 0, -1, speed);
  const target = { addEventListener() {}, removeEventListener() {} } as unknown as Window;
  const pad = new DesktopController(target);
  const body = new BodyInput(); // seated in the headset: the head direction steers, nothing else moves
  body.seated = true;
  const input = createInput();
  const dt = 1 / 120;
  const gaze = stepDeg * DEG;
  let peak = 0, settled = Infinity, flips = 0, lastSign = 0, maxSlip = 0;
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
      // The headset delivers a pose at 90 Hz; the physics runs at 120 Hz in between.
      if (i % 4 !== 3) body.onFrame(1 / 90, frame.travelYaw, fs, frame.slip, frame.lateralSpeed, frame.boardYaw, frame.speed);
      body.sample(dt, input);
    } else {
      pad.setGaze(frame);
      pad.sample(dt, input);
    }
    physics.step(input, dt);
    const err = wrapAngle(gaze - yawOf(s.velocity.x, s.velocity.z)) / DEG;
    // Overshoot: how far the line of travel swings past where the rider is looking.
    peak = Math.max(peak, -err * Math.sign(stepDeg));
    if (Math.abs(err) > 3) settled = Infinity; else if (settled === Infinity) settled = i * dt;
    const sign = Math.abs(input.edge) > 0.08 ? Math.sign(input.edge) : 0;
    if (sign !== 0 && sign !== lastSign) { if (lastSign !== 0) flips++; lastSign = sign; }
    maxSlip = Math.max(maxSlip, physics.lastSlip / DEG); fin = err;
  }
  return { v: physics.speed, fin, peak, settled, flips, maxSlip, crashed: physics.state.crashReason };
}

describe('gaze steering', () => {
  for (const speed of [8, 14, 20]) {
    for (const step of [15, 40, -40]) {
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
      for (const step of [15, 40, -40, 90]) {
        it(`${surface} ${speed} m/s: a ${step} deg look turns onto the line and holds it`, () => {
          const r = gazeStep(surface, speed, step);
          console.info(`gaze ${surface} v=${speed} step=${step}: overshoot=${r.peak.toFixed(1)} settled=${r.settled.toFixed(2)}s flips=${r.flips} fin=${r.fin.toFixed(1)} maxSlip=${r.maxSlip.toFixed(0)} v=${r.v.toFixed(0)} ${r.crashed ?? ''}`);
          expect(r.crashed).toBeNull();
          expect(r.peak).toBeLessThan(4.5); // never swings visibly past the gaze
          // Looking straight across the slope in deep snow is a traverse to a stop, which is fine too.
          if (r.v > 3) expect(r.settled).toBeLessThan(Math.abs(step) > 45 ? 4.5 : 3);
          expect(r.flips).toBeLessThanOrEqual(1); // one turn, at most one small correction: no weaving
        });
      }
    }
  }
});
