import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { BodyInput } from '../src/vr/BodyInput';
import { Comfort } from '../src/vr/Comfort';
import { PoseMapper, emptyBody, type TrackedBody } from '../src/vr/PoseMapper';
import { QUEST } from '../src/vr/QualityProfile';
import { defaultStance, stanceAxes } from '../src/vr/Stance';
import { XRMode, oneHandUp } from '../src/vr/XRMode';
import { InclinedPlane } from './helpers';

/** Just enough of a page for the canvas-drawn panels (nothing is rendered in these tests). */
beforeAll(() => {
  const ctx = new Proxy({ canvas: { width: 1024, height: 384 }, measureText: () => ({ width: 800 }) }, { get: (t, k) => (k in t ? (t as never)[k] : () => undefined), set: () => true });
  (globalThis as unknown as { document: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
});

/** A headset session without a headset: the test plays the tracked body, frame by frame. */
function session(side: 'regular' | 'goofy' = 'regular') {
  let ready = 0;
  const xr = new XRMode({} as THREE.WebGLRenderer, new THREE.PerspectiveCamera(), { mesh: new THREE.Object3D() } as never, QUEST, () => { ready++; }, () => {});
  const body: TrackedBody = emptyBody();
  body.head.y = 1.7;
  (xr.manager as unknown as { readBody: (f: unknown, s: unknown, out: TrackedBody) => boolean }).readBody = (_f, _s, out) => {
    Object.assign(out.head, body.head);
    out.hips = body.hips; out.chest = body.chest; out.left = body.left; out.right = body.right;
    return true;
  };
  xr.manager.side = side;
  // In these flow checks the head square to the chest counts as looking down the line.
  xr.input.tune.reset();
  xr.input.tune.v.look = 0; xr.input.tune.v.lookAdapt = 0;
  (xr as unknown as { begin(): void }).begin();
  const run = (seconds: number) => { for (let i = 0; i < seconds * 90; i++) xr.frame({} as XRFrame, 1 / 90); };
  const text = () => (xr as unknown as { panel: { last: string; mesh: THREE.Mesh } }).panel;
  return { xr, body, run, text, ready: () => ready };
}
const hand = (y: number) => ({ x: 0.2, y, z: -0.3 });

describe('VR session flow (no headset, no keyboard)', () => {
  it('a hand at eye level counts as raised only while the other is clearly lower', () => {
    expect(oneHandUp(1.7, hand(1.7), hand(0.9))).toBe('left');
    expect(oneHandUp(1.7, hand(0.9), hand(1.75))).toBe('right');
    expect(oneHandUp(1.7, hand(1.7), null)).toBe('left');
    expect(oneHandUp(1.7, hand(1.7), hand(1.7))).toBeNull(); // both up is the drone-view gesture
    expect(oneHandUp(1.7, hand(1.2), hand(0.9))).toBeNull();
  });

  it('calibrates automatically while standing still, counts down, then rides', () => {
    const s = session();
    s.body.left = hand(0.9); s.body.right = hand(0.9);
    s.run(1);
    expect(s.text().last).toMatch(/Stance: Regular/);
    s.run(1.1);
    expect(s.text().last).toMatch(/Starting in 5/);
    s.run(5.2);
    expect(s.xr.riding).toBe(true);
    expect(s.ready()).toBe(1);
    expect(s.xr.input.stance.side).toBe('regular');
    expect(s.xr.input.stance.headHeight).toBeCloseTo(1.7, 6);
  });

  it('with no hands tracked, or no answer, it carries on as Regular instead of waiting forever', () => {
    const none = session();
    none.run(5.2 + 2.2);
    expect(none.xr.riding).toBe(true);
    expect(none.xr.input.stance.side).toBe('regular');
    const idle = session();
    idle.body.left = hand(0.9); idle.body.right = hand(0.9);
    idle.run(14);
    expect(idle.xr.riding).toBe(true);
  });

  it('steers from tracked hips only if the headset delivered them during calibration', () => {
    const withHips = session();
    withHips.body.hips = { x: 0, y: 0.95, z: 0, roll: 0, fx: 0, fz: -1 };
    withHips.run(9);
    expect(withHips.xr.input.useHips).toBe(true);
    expect(withHips.xr.input.stance.hipHeight).toBeCloseTo(0.95, 6);
    expect(withHips.xr.diagLines().join('\n')).toMatch(/steer: BODY hips/);

    const without = session();
    without.run(9);
    expect(without.xr.input.useHips).toBe(false);
    // Hips turning up later (a flaky experimental API) must not flip the steering source mid-run.
    without.body.hips = { x: 0.3, y: 0.6, z: 0.3, roll: 0.4, fx: 0, fz: -1 };
    without.run(0.5);
    expect(without.xr.input.mapper.status.source).toBe('head');
    expect(without.xr.input.latest.edge).toBeCloseTo(0, 6);
    expect(without.xr.diagLines().join('\n')).toMatch(/steer: HEAD\+hands/);
  });

  it('shows how to drop in while standing in the start hold', () => {
    const s = session();
    s.run(9);
    s.xr.holding = true;
    s.run(0.1);
    expect(s.text().last).toMatch(/Ready to drop in\|Face down the hill. Step your LEFT foot forward/);
    // Standing there, shuffling a few centimetres and looking about is not a start.
    s.run(3);
    s.body.head.x += 0.04; s.body.head.fx = 0.5; s.body.head.fz = -0.87;
    s.run(1);
    expect(s.xr.takeDrop()).toBe(false);
    // The lead foot goes forward down the line and the head comes with it: that is the drop.
    const line = s.xr.input.viewYaw;
    s.body.head.x += -Math.sin(line) * 0.2; s.body.head.z += -Math.cos(line) * 0.2;
    s.run(0.4);
    expect(s.xr.takeDrop()).toBe(true);
    expect(s.xr.takeDrop()).toBe(false);
    s.xr.holding = false;
    s.run(0.1);
    expect(s.text().mesh.visible).toBe(false);
  });

  it('standing in the hold and facing down the hill never swings the tail downhill: the step drops in regular', () => {
    const s = session();
    s.xr.input.tune.reset(); // the real look angle: the line is 55 degrees off the calibrated chest
    s.run(9);
    s.xr.holding = true;
    const physics = new SnowboardPhysics(new InclinedPlane(20, 'powder'), ARCADE_PHYSICS);
    physics.resetEdgeHold(0, 0, 0, -1);
    const input = createInput();
    // They turn to face down the line and wait there, weight a little toward the back foot.
    const line = s.xr.input.viewYaw, nose = s.xr.input.noseYaw;
    s.body.head.fx = -Math.sin(line); s.body.head.fz = -Math.cos(line);
    s.body.head.x += Math.sin(nose) * 0.1; s.body.head.z += Math.cos(nose) * 0.1;
    for (let i = 0; i < 4 * 90; i++) {
      s.run(1 / 90);
      s.xr.input.sample(1 / 90, input);
      expect(input.foreAft).not.toBe(0);
      s.xr.holdInput(input);
      expect(input.foreAft).toBe(0);
      physics.step(input, 1 / 90);
    }
    expect(physics.state.holding).toBe(true);
    s.body.head.x += -Math.sin(line) * 0.25; s.body.head.z += -Math.cos(line) * 0.25;
    s.run(0.4);
    s.xr.input.sample(1 / 90, input);
    s.xr.holdInput(input);
    expect(input.pop).toBe(1);
    physics.step(input, 1 / 90);
    expect(physics.state.holding).toBe(false);
    expect(physics.state.switchStance).toBe(false);
    expect(physics.state.velocity.dot(physics.state.forward)).toBeGreaterThan(0);
    expect(physics.state.velocity.z).toBeLessThan(0); // down the hill
    // Riding on from where the step left them, eyes on the line: the board runs down the hill.
    // (The step used to read as a lasting lean, which turned the board round until it faced uphill.)
    s.xr.holding = false;
    const comfort = new Comfort(), toe = new THREE.Vector3();
    comfort.reset(0);
    let worst = 0;
    for (let i = 0; i < 8 * 90; i++) {
      const st = physics.state, fs = st.velocity.dot(st.forward) < 0 ? -1 : 1;
      const dir = physics.speed > 0.5 ? st.velocity : st.forward;
      const travel = Math.atan2(-dir.x, -dir.z);
      comfort.update(1 / 90, travel, physics.speed);
      s.xr.rig.update(st.position, comfort.yaw, s.xr.input.stance, s.xr.input.body, 1 / 90);
      physics.toeDirection(toe);
      s.xr.frame({} as XRFrame, 1 / 90, travel, fs, st.grounded ? physics.lastSlip : 0, st.velocity.dot(toe), Math.atan2(-st.forward.x * fs, -st.forward.z * fs), physics.speed, st.grounded);
      s.xr.input.sample(1 / 90, input);
      physics.step(input, 1 / 90);
      if (i > 90) worst = Math.max(worst, Math.abs(Math.atan2(-st.velocity.x, -st.velocity.z)));
    }
    expect(worst).toBeLessThan(50 * Math.PI / 180);
    expect(physics.speed).toBeGreaterThan(6);
    // Seated riders still start by leaning toward the lead side.
    s.xr.input.seated = true;
    input.foreAft = 0.6;
    s.xr.holdInput(input);
    expect(input.foreAft).toBe(0.6);
  });

  it('after a crash the result card counts down into the next run; a raised hand, pinch or trigger skips the wait', () => {
    const s = session();
    s.body.left = hand(0.9); s.body.right = hand(0.9);
    s.run(18);
    expect(s.xr.riding).toBe(true);
    s.xr.showResult('Caught an edge', '640 m  ·  1,200 points');
    s.run(1.1);
    expect(s.text().last).toMatch(/Caught an edge\|640 m.*\nNext run in 4\nLook toward the line/);
    expect(s.xr.takeRestart()).toBe(false);
    s.run(4.2);
    expect(s.xr.takeRestart()).toBe(true); // by itself: nothing to do but look down the line
    expect(s.xr.takeRestart()).toBe(false); // asked once

    s.xr.showResult('Caught an edge', '');
    s.run(1);
    s.body.left = hand(1.7);
    s.run(1);
    expect(s.xr.takeRestart()).toBe(true);
    s.body.left = hand(0.9);

    s.xr.showResult('Caught an edge', '');
    s.xr.manager.onSelect!(); // still flailing from the fall: ignored
    s.run(1);
    expect(s.xr.takeRestart()).toBe(false);
    s.xr.manager.onSelect!();
    expect(s.xr.takeRestart()).toBe(true);
  });

  it('the stance comes from the Enter VR button; the rider sits sideways, chest to the toe edge', () => {
    // Looking along -Z (yaw 0) during the hold: that is the toe side, the nose is over the lead shoulder.
    const reg = session();
    reg.run(8);
    expect(reg.xr.input.stance.side).toBe('regular');
    const ax = stanceAxes(reg.xr.input.stance, { tx: 0, tz: 0, nx: 0, nz: 0 });
    expect(ax.tz).toBeCloseTo(-1, 6); // toes = where the chest faces
    expect(ax.nx).toBeCloseTo(-1, 6); // regular: the nose (and the hill) to the left

    const goofy = session('goofy');
    goofy.run(8);
    expect(goofy.xr.input.stance.side).toBe('goofy');
    const gx = stanceAxes(goofy.xr.input.stance, { tx: 0, tz: 0, nx: 0, nz: 0 });
    expect(gx.tz).toBeCloseTo(-1, 6);
    expect(gx.nx).toBeCloseTo(1, 6); // goofy: the nose to the right
  });

  it('sitting down is detected at calibration: head and upper body steer, a small lean goes further', () => {
    const lean = (headY: number) => {
      const s = session();
      s.body.head.y = headY;
      s.body.hips = { x: 0, y: headY - 0.6, z: 0, roll: 0, fx: 0, fz: -1 }; // a pelvis that never moves
      s.run(8);
      expect(s.xr.riding).toBe(true);
      s.body.head.z -= 0.15; // chest faces -Z: that is the toe side
      s.run(0.3);
      return s;
    };
    const seated = lean(1.15);
    expect(seated.xr.input.seated).toBe(true);
    expect(seated.xr.input.useHips).toBe(false);
    expect(seated.xr.diagLines().join('\n')).toMatch(/SEATED/);
    const standing = lean(1.7);
    expect(standing.xr.input.seated).toBe(false);
    expect(standing.xr.input.useHips).toBe(true);
    expect(standing.xr.input.latest.edge).toBeCloseTo(0, 6); // tracked hips stayed put
    expect(seated.xr.input.latest.edge).toBeGreaterThan(0.5); // toe edge from the upper body alone
    // Standing up from the seat is flagged, with seated wording.
    seated.body.head.z += 0.15;
    seated.body.head.y += 0.3;
    seated.run(0.2);
    expect(seated.xr.safety.state.message).toMatch(/Stay seated/);
  });

  it('diagnostics toggle: grip squeeze, or arms crossed while standing still (never while riding)', () => {
    const s = session();
    s.body.left = { x: -0.25, y: 1.0, z: -0.3 }; s.body.right = { x: 0.25, y: 1.0, z: -0.3 };
    s.run(18);
    expect(s.xr.diag).toBe(false);
    s.xr.manager.onSqueeze!();
    expect(s.xr.diag).toBe(true);
    s.xr.manager.onSqueeze!();
    // Head faces -Z, so +X is its right: crossed = the right wrist left of the left wrist.
    s.body.left.x = 0.2; s.body.right.x = -0.2;
    s.run(2);
    expect(s.xr.diag).toBe(false); // riding
    s.xr.holding = true;
    s.run(2);
    expect(s.xr.diag).toBe(true);
    const lines = s.xr.diagLines().join('\n');
    expect(lines).toMatch(/fps/);
    expect(lines).toMatch(/stance regular  head 1\.70/);
    expect(lines).toMatch(/assist 0\.60/);
  });
});

describe('first-session defaults', () => {
  it('VR hands the physics a gentle balance assist', () => {
    const bi = new BodyInput();
    const out = createInput();
    bi.sample(1 / 120, out);
    expect(out.assist).toBe(0.6);
  });

  it('the mapper ignores hips when told to use the head', () => {
    const m = new PoseMapper();
    m.useHips = false;
    const b = emptyBody();
    b.hips = { x: 0, y: 0.5, z: -0.2, roll: 0.3, fx: 0, fz: -1 };
    const out = m.map(defaultStance(), b, { hipX: 0, hipY: 0, hipZ: 0, hipTilt: 0, twist: 0, standingHipHeight: 0, handToBoard: 0 });
    expect(m.status.source).toBe('head');
    expect(out.hipX).toBeCloseTo(0, 9);
  });

  it('the crash fade lifts again for the result card', () => {
    const c = new Comfort();
    c.reset(0);
    c.endRun();
    for (let i = 0; i < 60; i++) c.update(1 / 90, 0, 0);
    expect(c.fade).toBe(1);
    c.resume();
    for (let i = 0; i < 60; i++) c.update(1 / 90, 0, 0);
    expect(c.fade).toBe(0);
  });
});
