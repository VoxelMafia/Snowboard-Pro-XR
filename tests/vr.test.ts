import { describe, expect, it } from 'vitest';
import type { BodyPose } from '../src/physics/Biomechanics';
import { createInput } from '../src/physics/Biomechanics';
import { BodyInput } from '../src/vr/BodyInput';
import { Comfort } from '../src/vr/Comfort';
import { PoseMapper, emptyBody } from '../src/vr/PoseMapper';
import { QUEST, ringTriangles } from '../src/vr/QualityProfile';
import { SafetyMonitor, polygonEdgeDistance } from '../src/vr/Safety';
import { StanceCalibrator, defaultStance, stanceAxes, toStance, type Stance } from '../src/vr/Stance';

const pose = (): BodyPose => ({ hipX: 0, hipY: 0, hipZ: 0, hipTilt: 0, twist: 0, standingHipHeight: 0, handToBoard: 0 });

describe('stance frame and calibration', () => {
  it('regular puts the nose on the rider\'s left, goofy on the right', () => {
    // Facing -Z (toeYaw 0): left is -X.
    const reg = stanceAxes({ ...defaultStance(), side: 'regular' }, { tx: 0, tz: 0, nx: 0, nz: 0 });
    expect([reg.tx, reg.tz]).toEqual([-0, -1]);
    expect(reg.nx).toBeCloseTo(-1, 9);
    const goofy = stanceAxes({ ...defaultStance(), side: 'goofy' }, { tx: 0, tz: 0, nx: 0, nz: 0 });
    expect(goofy.nx).toBeCloseTo(1, 9);
  });

  it('room points map into the stance frame (x toe, z nose) relative to the stance centre', () => {
    const st: Stance = { ...defaultStance(), cx: 1, cz: 2, toeYaw: Math.PI / 2 }; // toes face -X
    const p = { x: 0, y: 0, z: 0 };
    toStance(st, 0.8, 1, 2, p); // 0.2 m toward -X = toward the toes
    expect(p.x).toBeCloseTo(0.2, 9);
    expect(p.z).toBeCloseTo(0, 9);
  });

  it('captures the stance after a still hold and restarts if the rider moves', () => {
    const cal = new StanceCalibrator(1);
    let st: Stance | null = null;
    for (let i = 0; i < 50; i++) st = cal.push(1 / 60, 0.3, 1.75, -0.2, 0, -1, 'goofy');
    expect(st).toBeNull(); // 0.83 s
    cal.push(1 / 60, 0.6, 1.75, -0.2, 0, -1, 'goofy'); // moved 30 cm: reset
    expect(cal.progress).toBe(0);
    for (let i = 0; i < 70 && !st; i++) st = cal.push(1 / 60, 0.6, 1.75, -0.2, 0, -1, 'goofy');
    expect(st!.side).toBe('goofy');
    expect(st!.cx).toBeCloseTo(0.6, 9);
    expect(st!.cz).toBeCloseTo(-0.2, 9);
    expect(st!.headHeight).toBeCloseTo(1.75, 9);
    expect(st!.toeYaw).toBeCloseTo(0, 9);
    expect(st!.hipHeight).toBeCloseTo(1.75 * 0.53, 6);
  });
});

describe('body pose mapping (shadow snowboarding)', () => {
  const st: Stance = { ...defaultStance(), headHeight: 1.7, hipHeight: 0.95 };

  it('with body tracking, the hips drive edge/fore-aft/compression and chest-vs-hips twist', () => {
    const m = new PoseMapper();
    const b = emptyBody();
    // Toes face -Z; nose (regular) is -X. Hips shifted 10 cm toward the toes and 5 cm toward the nose.
    b.hips = { x: -0.05, y: 0.8, z: -0.1, roll: 0.2, fx: 0, fz: -1 };
    b.chest = { fx: -Math.sin(0.5), fz: -Math.cos(0.5) }; // shoulders turned 0.5 rad
    const out = m.map(st, b, pose());
    expect(m.status.source).toBe('body');
    expect(out.hipX).toBeCloseTo(0.1, 9);
    expect(out.hipZ).toBeCloseTo(0.05, 9);
    expect(out.hipY).toBe(0.8);
    expect(out.hipTilt).toBe(0.2);
    expect(out.twist).toBeCloseTo(0.5, 9);
  });

  it('without body tracking, the head stands in (scaled) and crouching lowers the hips', () => {
    const m = new PoseMapper();
    const b = emptyBody();
    b.head = { x: 0, y: 1.4, z: -0.3, fx: 0, fz: -1 }; // leaning 30 cm onto the toes, 30 cm crouch
    const out = m.map(st, b, pose());
    expect(m.status.source).toBe('head');
    expect(out.hipX).toBeCloseTo(0.18, 9);
    expect(out.hipY).toBeCloseTo(0.95 - 0.3 * 0.85, 9);
    expect(out.hipTilt).toBeGreaterThan(0.1);
  });

  it('grab: a hand reaching the board edge on the floor; hands at the hips are not a grab', () => {
    const m = new PoseMapper();
    const b = emptyBody();
    b.left = { x: -0.3, y: 0.15, z: -0.16 }; // near the nose, just past the toe edge, near the floor
    expect(m.map(st, b, pose()).handToBoard).toBeLessThan(0.1);
    b.left = { x: -0.2, y: 0.95, z: -0.2 };
    expect(m.map(st, b, pose()).handToBoard).toBeGreaterThan(0.6);
  });

  it('a crouch-and-extend pops once; actually jumping off the floor does not (jump cap)', () => {
    const bi = new BodyInput();
    bi.stance = st;
    const out = createInput();
    const frame = (headY: number) => { bi.body.head.y = headY; bi.onFrame(1 / 90); bi.sample(1 / 120, out); return out.pop; };
    for (let i = 0; i < 30; i++) frame(1.35); // crouched
    let pops = 0;
    for (let i = 0; i <= 18; i++) if (frame(1.35 + (0.35 * i) / 18) > 0) pops++; // extend in 0.2 s
    expect(pops).toBe(1);
    bi.sample(1 / 120, out);
    expect(out.pop).toBe(0); // delivered once only
    let jumpPops = 0;
    for (let i = 0; i < 30; i++) frame(1.7);
    for (let i = 0; i <= 10; i++) if (frame(1.7 + 0.03 * i) > 0) jumpPops++; // feet leave the floor
    expect(bi.jumping).toBe(true);
    expect(jumpPops).toBe(0);
  });

  it('head steering is neutral after calibration and carves toward the direction the rider looks', () => {
    const bi = new BodyInput();
    bi.stance = st;
    // Chest to -Z, nose to the left (yaw 90 deg). For this check "straight" is the head square on.
    bi.tune.v.look = 0; bi.tune.v.over = 1;
    const yaw = (a: number) => {
      bi.body.head.fx = -Math.sin(a);
      bi.body.head.fz = -Math.cos(a);
    };
    yaw(0);
    // Board travel is 90 degrees to the calibrated sideways stance; it must still be neutral.
    bi.calibrateSteering(Math.PI / 2);
    for (let i = 0; i < 30; i++) bi.onFrame(1 / 90, Math.PI / 2);
    expect(bi.latest.edge).toBeCloseTo(0, 3);

    yaw(45 * Math.PI / 180); // well past the 20 deg free-look cone
    for (let i = 0; i < 60; i++) bi.onFrame(1 / 90, Math.PI / 2);
    expect(bi.latest.edge).toBeLessThan(-0.2); // positive yaw is left; toe/edge sign turns travel left

    yaw(0);
    for (let i = 0; i < 90; i++) bi.onFrame(1 / 90, Math.PI / 2);
    expect(bi.latest.edge).toBeCloseTo(0, 2);
  });
});

describe('comfort', () => {
  it('player-space yaw follows travel at a capped rate (a board spin does not spin the world)', () => {
    const c = new Comfort();
    c.reset(0);
    c.update(1 / 90, Math.PI / 2, 10);
    expect(Math.abs(c.yawRate)).toBeLessThanOrEqual(c.settings.maxYawRate + 1e-9);
    for (let i = 0; i < 300; i++) c.update(1 / 90, Math.PI / 2, 10);
    expect(c.yaw).toBeCloseTo(Math.PI / 2, 3);
  });

  it('no vignette by default; if enabled it rises in fast turns; run end fades instead of tumbling', () => {
    const c = new Comfort();
    c.reset(0);
    for (let i = 0; i < 30; i++) c.update(1 / 90, (i * 0.05) % Math.PI, 15);
    expect(c.vignette).toBe(0);
    c.settings.vignette = true;
    c.reset(0);
    for (let i = 0; i < 30; i++) c.update(1 / 90, (i * 0.05) % Math.PI, 15);
    expect(c.vignette).toBeGreaterThan(0.2);
    c.settings.vignette = false;
    for (let i = 0; i < 200; i++) c.update(1 / 90, 1, 15);
    expect(c.vignette).toBeLessThan(0.01);
    c.endRun();
    for (let i = 0; i < 60; i++) c.update(1 / 90, 1, 0);
    expect(c.fade).toBe(1);
  });
});

describe('safety', () => {
  it('warns then pauses as the rider drifts off the spot or nears the guardian edge', () => {
    const s = new SafetyMonitor();
    expect(s.update(0.1, false).level).toBe('ok');
    expect(s.update(0.5, false).level).toBe('warn');
    expect(s.update(0.8, false).level).toBe('pause');
    expect(s.update(0.1, true).message).toMatch(/feet on the floor/);
    const square = [-1, -1, 1, -1, 1, 1, -1, 1];
    expect(polygonEdgeDistance(0, 0, square)).toEqual({ inside: true, dist: 1 });
    expect(s.update(0.1, false, { x: 0.6, z: 0 }, square).level).toBe('warn');
    expect(s.update(0.1, false, { x: 0.9, z: 0 }, square).level).toBe('pause');
    expect(s.update(0.1, false, { x: 1.5, z: 0 }, square).level).toBe('pause');
  });
});

describe('Quest budget', () => {
  it('terrain LOD keeps terrain triangles well inside the standalone budget', () => {
    const near = ringTriangles(QUEST.nearAhead + 3, 32, QUEST.nearCell, QUEST.nearWidth);
    const far = ringTriangles(QUEST.farAhead + 1, 32, QUEST.farCell, QUEST.farWidth);
    const desktopNear = ringTriangles(25, 32, 2, 380);
    expect(near + far).toBeLessThan(QUEST.maxTriangles * 0.3);
    expect(near + far).toBeLessThan(desktopNear / 4);
  });
});
