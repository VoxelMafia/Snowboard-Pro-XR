import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { createInput } from '../src/physics/Biomechanics';
import { BodyInput } from '../src/vr/BodyInput';
import { Comfort } from '../src/vr/Comfort';
import { PoseMapper, emptyBody, type TrackedBody } from '../src/vr/PoseMapper';
import { QUEST } from '../src/vr/QualityProfile';
import { defaultStance, stanceAxes } from '../src/vr/Stance';
import { XRMode, oneHandUp } from '../src/vr/XRMode';

/** Just enough of a page for the canvas-drawn panels (nothing is rendered in these tests). */
beforeAll(() => {
  const ctx = new Proxy({ canvas: { width: 1024, height: 384 } }, { get: (t, k) => (k in t ? (t as never)[k] : () => undefined), set: () => true });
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
    expect(s.text().last).toMatch(/Starting in 3/);
    s.run(3.2);
    expect(s.xr.riding).toBe(true);
    expect(s.ready()).toBe(1);
    expect(s.xr.input.stance.side).toBe('regular');
    expect(s.xr.input.stance.headHeight).toBeCloseTo(1.7, 6);
  });

  it('with no hands tracked, or no answer, it carries on as Regular instead of waiting forever', () => {
    const none = session();
    none.run(3.2 + 2.2);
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
    withHips.run(6);
    expect(withHips.xr.input.useHips).toBe(true);
    expect(withHips.xr.input.stance.hipHeight).toBeCloseTo(0.95, 6);
    expect(withHips.xr.diagLines().join('\n')).toMatch(/steer: BODY hips/);

    const without = session();
    without.run(6);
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
    s.run(6);
    s.xr.holding = true;
    s.run(0.1);
    expect(s.text().last).toMatch(/Ready to drop in\|Lean onto your LEFT foot/);
    s.xr.holding = false;
    s.run(0.1);
    expect(s.text().mesh.visible).toBe(false);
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

  it('the stance comes from the Enter VR button, and the calibration gaze is the nose of the board', () => {
    // Looking along -Z (yaw 0) over the front shoulder: the nose points along the gaze.
    const reg = session();
    reg.run(8);
    expect(reg.xr.input.stance.side).toBe('regular');
    const ax = stanceAxes(reg.xr.input.stance, { tx: 0, tz: 0, nx: 0, nz: 0 });
    expect(ax.nx).toBeCloseTo(0, 6);
    expect(ax.nz).toBeCloseTo(-1, 6); // nose = where the rider looks = down the hill
    expect(ax.tx).toBeCloseTo(1, 6); // regular: toes to the right of the line

    const goofy = session('goofy');
    goofy.run(8);
    expect(goofy.xr.input.stance.side).toBe('goofy');
    const gx = stanceAxes(goofy.xr.input.stance, { tx: 0, tz: 0, nx: 0, nz: 0 });
    expect(gx.nz).toBeCloseTo(-1, 6);
    expect(gx.tx).toBeCloseTo(-1, 6); // goofy: toes to the left
  });

  it('sitting down is detected at calibration: head and upper body steer, a small lean goes further', () => {
    const lean = (headY: number) => {
      const s = session();
      s.body.head.y = headY;
      s.body.hips = { x: 0, y: headY - 0.6, z: 0, roll: 0, fx: 0, fz: -1 }; // a pelvis that never moves
      s.run(8);
      expect(s.xr.riding).toBe(true);
      s.body.head.x += 0.15; // gaze -Z = nose, so +X is the toe side for Regular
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
    seated.body.head.x -= 0.15;
    seated.body.head.y += 0.3;
    seated.run(0.2);
    expect(seated.xr.safety.state.message).toMatch(/Stay seated/);
  });

  it('rotating the arm line steers: base pose is neutral, the head adds, one hand alone falls back to the head', () => {
    const s = session();
    s.body.head.y = 1.15; // seated, looking along -Z
    // Regular base pose: left hand out in front and a little left, right hand behind it pointing at it.
    s.body.left = { x: -0.12, y: 0.9, z: -0.55 };
    s.body.right = { x: 0.05, y: 0.9, z: -0.25 };
    s.run(8);
    expect(s.xr.riding).toBe(true);
    const inp = s.xr.input;
    expect(Math.abs(inp.headSteerAmount)).toBeLessThan(0.02); // the pose itself asks for nothing
    // Swing the arm line 30 degrees to the left about the rear hand; the head stays put.
    const turn = (deg: number) => {
      const a = (deg * Math.PI) / 180, dx = -0.17, dz = -0.3;
      s.body.left = { x: 0.05 + dx * Math.cos(a) + dz * Math.sin(a), y: 0.9, z: -0.25 - dx * Math.sin(a) + dz * Math.cos(a) };
    };
    turn(30);
    s.run(1);
    expect(Math.round((inp.handTurn * 180) / Math.PI)).toBe(30);
    const left = inp.headSteerAmount;
    expect(Math.abs(left)).toBeGreaterThan(0.5);
    turn(-30);
    s.run(1);
    expect(Math.sign(inp.headSteerAmount)).toBe(-Math.sign(left)); // the other way carves the other way
    // Same sign as looking that way, and looking as well asks for more.
    turn(0);
    s.body.head.fx = -Math.sin(0.35); s.body.head.fz = -Math.cos(0.35); // look 20 degrees left
    s.run(1);
    const gazeOnly = inp.headSteerAmount;
    expect(Math.sign(gazeOnly)).toBe(Math.sign(left));
    turn(15);
    s.run(1);
    expect(Math.abs(inp.headSteerAmount)).toBeGreaterThan(Math.abs(gazeOnly));
    // A hand lost: the head alone steers, at full strength.
    s.body.right = null;
    s.run(1);
    expect(inp.handTurn).toBe(0);
    expect(Math.abs(inp.headSteerAmount)).toBeGreaterThan(Math.abs(gazeOnly));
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
