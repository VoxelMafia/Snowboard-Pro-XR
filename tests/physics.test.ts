import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { carveRadius, DEFAULT_PHYSICS, popVelocity, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import type { Ground } from '../src/terrain/Ground';
import { InclinedPlane } from './helpers';

const DEG = Math.PI / 180;
const DT = 1 / 120;

function carveOnFlat(edgeDeg: number): { radius: number; carving: boolean } {
  const p = new SnowboardPhysics(new InclinedPlane(0));
  // 5 m/s keeps the turn inside edge grip (no wash-out) for every angle tested.
  p.reset(0, 0, 0, -1, 5);
  p.state.edgeAngle = edgeDeg * DEG;
  const input = createInput();
  input.edge = (edgeDeg * DEG) / DEFAULT_PHYSICS.maxEdgeAngle;
  for (let i = 0; i < 12; i++) p.step(input, DT);
  const vf = p.state.velocity.dot(p.state.forward);
  return { radius: vf / p.lastYawRate, carving: p.lastCarving };
}

describe('(a) carve radius vs edge angle', () => {
  it('measured radius decreases monotonically and matches R_sc*cos(theta)', () => {
    // From the angle where the sidecut has fully bitten (edgeBite) the arc is the sidecut's own.
    const angles = [15, 20, 30, 40, 50];
    const radii = angles.map((a) => {
      const r = carveOnFlat(a);
      expect(r.carving).toBe(true);
      // yaw uses pre-friction speed, so allow ~1% vs the analytic R_sc*cos(theta)
      const expected = carveRadius(DEFAULT_PHYSICS.sidecutRadius, a * DEG);
      expect(Math.abs(r.radius - expected) / expected).toBeLessThan(0.01);
      return r.radius;
    });
    for (let i = 1; i < radii.length; i++) expect(radii[i]!).toBeLessThan(radii[i - 1]!);
  });

  it('a barely tipped board turns gently: the turn builds in progressively up to the bite angle', () => {
    const radii = [3, 6, 9, 12, 15].map((a) => carveOnFlat(a).radius);
    for (let i = 1; i < radii.length; i++) expect(radii[i]!).toBeLessThan(radii[i - 1]!);
    // 3 deg of edge is a long sweeping correction, not the 9 m sidecut arc.
    expect(radii[0]!).toBeGreaterThan(5 * DEFAULT_PHYSICS.sidecutRadius);
    expect(radii[2]!).toBeLessThan(2.5 * DEFAULT_PHYSICS.sidecutRadius);
  });

  it('toe edge turns toward the toe side, heel edge toward the heel side', () => {
    for (const sign of [1, -1]) {
      const p = new SnowboardPhysics(new InclinedPlane(0));
      p.reset(0, 0, 0, -1, 10);
      p.state.edgeAngle = sign * 30 * DEG;
      const input = createInput();
      input.edge = sign * 0.5;
      for (let i = 0; i < 60; i++) p.step(input, DT);
      // toe = forward x up = +X at start
      expect(Math.sign(p.state.position.x)).toBe(sign);
    }
  });
});

const V = 6;
function speedAfter(slipDeg: number, edgeDeg: number, seconds: number): { v0: number; v1: number; carving: boolean } {
  const p = new SnowboardPhysics(new InclinedPlane(0));
  p.reset(0, 0, 0, -1, V);
  // Rotate velocity off the board axis by slipDeg. Positive slip -> velocity toward toe (+X).
  const a = slipDeg * DEG;
  p.state.velocity.set(Math.sin(a) * V, 0, -Math.cos(a) * V);
  p.state.edgeAngle = edgeDeg * DEG;
  const input = createInput();
  input.edge = (edgeDeg * DEG) / DEFAULT_PHYSICS.maxEdgeAngle;
  let carving = true;
  for (let i = 0; i < seconds * 120; i++) {
    p.step(input, DT);
    carving &&= p.lastCarving;
  }
  expect(p.state.crashed).toBe(false);
  return { v0: V, v1: p.speed, carving };
}

describe('(b) skid vs carve speed', () => {
  it('slip > 12 deg decelerates hard; slip < 6 deg carve preserves speed', () => {
    // Skid: 20 deg slip toward toe side with heel edge set (trailing edge -> no catch).
    // Measured over 0.25 s: a skid scrubs its slip away and recovers into a carve after that.
    const T = 0.25;
    const skid = speedAfter(20, -20, T);
    // Carve: 3 deg slip toward heel side on the toe edge.
    const carve = speedAfter(-3, 20, T);
    expect(carve.carving).toBe(true);
    expect(skid.carving).toBe(false);
    const skidDecel = (skid.v0 - skid.v1) / T;
    const carveDecel = (carve.v0 - carve.v1) / T;
    expect(carveDecel).toBeLessThan(1); // only base friction + air drag
    expect(skidDecel).toBeGreaterThan(2.5); // > 0.25 g
    expect(skidDecel).toBeGreaterThan(4 * carveDecel);
  });
});

describe('(c) downhill edge catch', () => {
  // Board across a 20 deg slope (nose +X). Toe side points uphill, so sliding downhill is toward the heel.
  function sideslip(edgeDeg: number): { caught: boolean; events: number } {
    const bus = new EventBus();
    let events = 0;
    bus.on('edgeCatch', () => events++);
    const p = new SnowboardPhysics(new InclinedPlane(20), DEFAULT_PHYSICS, bus);
    p.reset(0, 0, 1, 0, 3);
    p.state.velocity.z -= 2; // sliding down the fall line, laterally to the board
    p.state.edgeAngle = edgeDeg * DEG;
    const input = createInput();
    input.edge = (edgeDeg * DEG) / DEFAULT_PHYSICS.maxEdgeAngle;
    for (let i = 0; i < 60 && !p.state.crashed; i++) p.step(input, DT);
    return { caught: p.state.crashed, events };
  }

  it('flat-basing while sliding laterally catches an edge', () => {
    expect(sideslip(0)).toEqual({ caught: true, events: 1 });
  });
  it('dropping the downhill (heel) edge catches', () => {
    expect(sideslip(-10).caught).toBe(true);
  });
  it('holding the uphill (toe) edge does not catch', () => {
    expect(sideslip(15).caught).toBe(false);
  });
});

describe('(d) ollie', () => {
  it('pop impulse reaches the expected vertical velocity and height', () => {
    const p = new SnowboardPhysics(new InclinedPlane(0));
    p.reset(0, 0, 0, -1, 5);
    const input = createInput();
    input.pop = 1;
    p.step(input, DT);
    input.pop = 0;
    const expected = popVelocity(9.81, DEFAULT_PHYSICS.ollieHeight);
    expect(p.state.grounded).toBe(false);
    expect(p.state.velocity.y).toBeCloseTo(expected - 9.81 * DT, 6);
    let apex = 0;
    while (!p.state.grounded) {
      p.step(input, DT);
      apex = Math.max(apex, p.state.position.y);
    }
    expect(apex).toBeGreaterThan(DEFAULT_PHYSICS.ollieHeight * 0.95);
    expect(apex).toBeLessThan(DEFAULT_PHYSICS.ollieHeight * 1.02);
  });

  it('half pop gives half height', () => {
    const p = new SnowboardPhysics(new InclinedPlane(0));
    p.reset(0, 0, 0, -1, 5);
    const input = createInput();
    input.pop = 0.5;
    p.step(input, DT);
    expect(p.state.velocity.y + 9.81 * DT).toBeCloseTo(popVelocity(9.81, 0.3), 6);
  });
});

describe('powder immersion', () => {
  it('low-speed board settles deep inside the knee-deep snowpack', () => {
    const ground: Ground = {
      sample(_x, _z, out) {
        out.height = 0.5;
        out.depth = 0.5;
        out.surface = 'powder';
        out.normal.set(0, 1, 0);
        return out;
      },
    };
    const p = new SnowboardPhysics(ground);
    p.reset(0, 0, 0, -1, 2);
    const input = createInput();
    for (let i = 0; i < 240; i++) p.step(input, DT);
    expect(p.sink).toBeGreaterThan(0.6);
    expect(p.state.position.y).toBeLessThan(0.2);
    expect(p.state.position.y).toBeGreaterThanOrEqual(0);
  });

  it('fast board planes just under the surface: still in the powder, never hovering on it', () => {
    const ground: Ground = {
      sample(_x, _z, out) {
        out.height = 0.5;
        out.depth = 0.5;
        out.surface = 'powder';
        out.normal.set(0, 1, 0);
        return out;
      },
    };
    const p = new SnowboardPhysics(ground);
    p.reset(0, 0, 0, -1, 18);
    const input = createInput();
    for (let i = 0; i < 120; i++) p.step(input, DT);
    expect(p.sink).toBeGreaterThan(0.15);
    expect(p.sink).toBeLessThan(0.4);
    expect(p.state.position.y).toBeLessThan(0.45);
  });

  it('pops upward from the powder surface after first sinking into it', () => {
    const ground: Ground = {
      sample(_x, _z, out) {
        out.height = 0.5;
        out.depth = 0.5;
        out.surface = 'powder';
        out.normal.set(0, 1, 0);
        return out;
      },
    };
    const p = new SnowboardPhysics(ground);
    p.reset(0, 0, 0, -1, 2);
    const input = createInput();
    for (let i = 0; i < 120; i++) p.step(input, DT);
    expect(p.sink).toBeGreaterThan(0.6);
    input.pop = 1;
    p.step(input, DT);
    expect(p.state.grounded).toBe(false);
    expect(p.state.position.y).toBeGreaterThan(0.5);
  });
});

describe('surfaces', () => {
  it('ice skids less than groomer, powder bleeds more speed', () => {
    const run = (surf: 'groomer' | 'ice' | 'powder') => {
      const p = new SnowboardPhysics(new InclinedPlane(0, surf));
      p.reset(0, 0, 0, -1, 15);
      p.state.velocity.set(Math.sin(20 * DEG) * 15, 0, -Math.cos(20 * DEG) * 15);
      p.state.edgeAngle = -20 * DEG;
      const input = createInput();
      input.edge = -20 / 60;
      for (let i = 0; i < 120; i++) p.step(input, DT);
      return p.speed;
    };
    expect(run('ice')).toBeGreaterThan(run('groomer'));
    expect(run('powder')).toBeLessThan(run('groomer'));
  });
});

describe('forgiving ride feel', () => {
  it('a brief wrong-edge wobble during a transition is saved, not a bail', () => {
    const bus = new EventBus();
    let saves = 0;
    bus.on('edgeSave', () => saves++);
    const p = new SnowboardPhysics(new InclinedPlane(20), DEFAULT_PHYSICS, bus);
    p.reset(0, 0, 0, -1, 12);
    // Sliding 6 m/s toward the toes at 12 m/s (slip ~27 deg) on a flat base for a moment...
    p.state.velocity.x += 6;
    const input = createInput();
    for (let i = 0; i < 14; i++) p.step(input, DT);
    expect(p.wobble).toBeGreaterThan(0);
    // ...then setting the uphill (heel) edge recovers.
    input.edge = -0.4;
    for (let i = 0; i < 120 && !p.state.crashed; i++) p.step(input, DT);
    expect(p.state.crashed).toBe(false);
    expect(saves).toBe(1);
  });

  it('a short hop landing crossed up skids out sketchy instead of bailing', () => {
    const bus = new EventBus();
    const grades: string[] = [];
    bus.on('land', (e) => grades.push(e.grade));
    const p = new SnowboardPhysics(new InclinedPlane(15), DEFAULT_PHYSICS, bus);
    p.reset(0, 0, 0, -1, 10);
    const input = createInput();
    input.pop = 0.1;
    p.step(input, DT);
    input.pop = 0;
    p.state.forward.applyAxisAngle(new Vector3(0, 1, 0), 1.05); // ~60 deg off: past the landing assist and bailMisalign
    p.state.spinMomentum = 0;
    for (let i = 0; i < 240 && !grades.length; i++) p.step(input, DT);
    expect(grades[0]).toBe('sketchy');
    expect(p.state.crashed).toBe(false);
  });
});

describe('arcade air', () => {
  function bigAir(foreAft: number, releaseAt: number, up = 7) {
    const bus = new EventBus();
    const lands: { grade: string; flip: number }[] = [];
    let bail = '';
    bus.on('land', (e) => lands.push({ grade: e.grade, flip: e.flip }));
    bus.on('bail', (e) => (bail = e.reason));
    const p = new SnowboardPhysics(new InclinedPlane(25), DEFAULT_PHYSICS, bus);
    p.reset(0, 0, 0, -1, 12);
    p.state.position.y += 0.01;
    p.state.grounded = false;
    p.state.velocity.y += up; // a big kicker's worth of air (~1.4 s)
    const input = createInput();
    for (let i = 0; i < 600 && !lands.length; i++) {
      input.foreAft = p.state.airTime < releaseAt ? foreAft : 0;
      input.compression = input.foreAft ? 1 : 0;
      p.step(input, DT);
    }
    return { lands, bail };
  }
  it('leaning back and tucking throws a backflip that lands', () => {
    const r = bigAir(-1, 0.7);
    expect(r.bail).toBe('');
    expect(Math.round(r.lands[0]!.flip / (2 * Math.PI))).toBe(1);
  });
  it('still mid-flip at touchdown lands on your head', () => {
    const r = bigAir(-1, 5, 8);
    // (Upside down, or far enough round to come down on the tail and loop out.)
    expect(r.bail).toMatch(/overFlipped|balance/);
  });
});

describe('edge-hold start', () => {
  function start(foreAft: number) {
    const bus = new EventBus();
    let dropped: boolean | null = null;
    bus.on('dropIn', (e) => (dropped = e.switchStance));
    const p = new SnowboardPhysics(new InclinedPlane(30), DEFAULT_PHYSICS, bus);
    p.resetEdgeHold(0, 0, 0, -1); // fall line is -z
    const input = createInput();
    for (let i = 0; i < 240; i++) p.step(input, DT);
    const still = p.speed;
    input.foreAft = foreAft;
    for (let i = 0; i < 240; i++) p.step(input, DT);
    return { still, dropped, p };
  }
  it('holds still on the heel edge across a steep fall line, then nose-down drops in regular', () => {
    const r = start(1);
    expect(r.still).toBe(0);
    expect(r.dropped).toBe(false);
    expect(r.p.state.crashed).toBe(false);
    expect(r.p.state.velocity.z).toBeLessThan(-1);
    expect(r.p.state.switchStance).toBe(false);
  });
  it('tail-down drops in switch and keeps riding switch', () => {
    const r = start(-1);
    expect(r.dropped).toBe(true);
    expect(r.p.state.crashed).toBe(false);
    expect(r.p.state.switchStance).toBe(true);
  });
});

describe('drop-in commits', () => {
  it('rolls in close to the fall line and picks up speed', () => {
    const p = new SnowboardPhysics(new InclinedPlane(25), DEFAULT_PHYSICS);
    p.resetEdgeHold(0, 0, 0, -1);
    const input = createInput();
    input.foreAft = 1;
    for (let i = 0; i < 60; i++) p.step(input, DT);
    input.foreAft = 0;
    for (let i = 0; i < 240; i++) p.step(input, DT);
    expect(p.state.crashed).toBe(false);
    expect(p.speed).toBeGreaterThan(8);
  });
});
