import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { DEFAULT_BODY } from '../src/physics/RiderBody';
import { DEFAULT_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { InclinedPlane, ProfileGround, run } from './helpers';

const DT = 1 / 120;

describe('centre of mass: balance against the turn', () => {
  it('a turn at speed holds: the lean stays within what the rider can angulate against', () => {
    const p = new SnowboardPhysics(new InclinedPlane(15));
    p.reset(0, 0, 0, -1, 12);
    const input = createInput();
    input.edge = 0.5;
    let worst = 0;
    run(p, input, 180, () => { worst = Math.max(worst, p.body.tipping); });
    expect(p.state.crashed).toBe(false);
    expect(Math.abs(p.body.imbalance)).toBeLessThan(DEFAULT_BODY.resist);
    expect(worst).toBeLessThan(0.1);
    expect(p.body.com.x).toBeGreaterThan(0.3); // hips inside the toe-side turn
    expect(p.body.com.y).toBeLessThan(1);
  });

  it('leaning hard with no speed to hold you up falls into the turn; balance assist stands the body up', () => {
    const lean = (assist: number) => {
      const p = new SnowboardPhysics(new InclinedPlane(0));
      p.reset(0, 0, 0, -1, 2);
      const input = createInput();
      input.edge = 1;
      input.assist = assist;
      run(p, input, 360);
      return p;
    };
    const raw = lean(0);
    expect(raw.state.crashReason).toBe('balance');
    expect(raw.crash.throwToe).toBe(1);
    const helped = lean(1);
    expect(helped.state.crashed).toBe(false);
    expect(Math.abs(helped.body.lean)).toBeLessThan(0.3);
  });

  it('heavy lean on ice asks more than the edge can give: the rider tips far more than on a groomer', () => {
    const tip = (surface: 'groomer' | 'ice') => {
      const p = new SnowboardPhysics(new InclinedPlane(12, surface));
      p.reset(0, 0, 0, -1, 14);
      const input = createInput();
      input.edge = 1;
      let worst = 0;
      run(p, input, 150, () => { worst = Math.max(worst, p.body.tipping); });
      return worst;
    };
    expect(tip('groomer')).toBeLessThan(0.1);
    expect(tip('ice')).toBeGreaterThan(tip('groomer') + 0.05);
  });
});

describe('centre of mass: pressure along the board', () => {
  function turned(foreAft: number, switchRide: boolean, speed = 5): number {
    const p = new SnowboardPhysics(new InclinedPlane(0));
    p.reset(0, 0, 0, switchRide ? 1 : -1, 0);
    p.state.velocity.set(0, 0, -speed); // travelling -Z either way; switch = tail first
    const input = createInput();
    input.edge = 0.35;
    input.foreAft = foreAft;
    run(p, input, 90);
    expect(p.state.crashed).toBe(false);
    const f = p.state.forward;
    return Math.abs(Math.atan2(f.x * (switchRide ? -1 : 1), -f.z * (switchRide ? -1 : 1)));
  }

  it('at the grip limit a weighted nose lets the tail step out; weight back locks it in', () => {
    expect(turned(1, false, 12)).toBeGreaterThan(turned(-1, false, 12) * 1.1);
  });

  it('weight on the nose bites and turns in tighter; weight back runs wider', () => {
    expect(turned(1, false)).toBeGreaterThan(turned(0, false) * 1.08);
    expect(turned(-1, false)).toBeLessThan(turned(0, false) * 0.95);
  });

  it('riding switch flips it: weight toward the tail (now leading) turns in', () => {
    expect(turned(-1, true)).toBeGreaterThan(turned(1, true) * 1.15);
  });
});

describe('centre of mass: legs as suspension', () => {
  it('dropping into a crouch unweights the board, then the legs take the load again', () => {
    const p = new SnowboardPhysics(new InclinedPlane(10));
    p.reset(0, 0, 0, -1, 8);
    const input = createInput();
    run(p, input, 30);
    expect(p.body.load).toBeCloseTo(1, 1);
    input.compression = 1;
    let lo = 1, hi = 1;
    run(p, input, 90, () => { lo = Math.min(lo, p.body.load); hi = Math.max(hi, p.body.load); });
    expect(lo).toBeLessThan(0.3);
    expect(hi).toBeGreaterThan(1.2);
    expect(p.body.height).toBeCloseTo(DEFAULT_BODY.comHeight - DEFAULT_BODY.legTravel, 1);
  });

  it('a trough presses the rider into the board', () => {
    const p = new SnowboardPhysics(new ProfileGround(8, (d) => (d > 20 && d < 32 ? -0.5 * (1 - Math.cos(((d - 20) / 12) * 2 * Math.PI)) : 0)));
    p.reset(0, 0, 0, -1, 9);
    let hi = 0, low = 2;
    run(p, createInput(), 400, () => { hi = Math.max(hi, p.body.load); low = Math.min(low, p.body.height); });
    expect(hi).toBeGreaterThan(1.3);
    expect(low).toBeLessThan(0.97);
  });

  it('extending off a lip adds pop; pulling the knees up keeps it low', () => {
    const air = (extend: number) => {
      // A 1 m ledge at d = 20.
      const p = new SnowboardPhysics(new ProfileGround(5, (d) => (d > 20 ? -1 : 0)));
      p.reset(0, 0, 0, -1, 10);
      const input = createInput();
      input.compression = extend > 0 ? 1 : extend < 0 ? 0 : 0.5;
      let t = 0;
      run(p, input, 600, () => {
        const d = -p.state.position.z;
        if (d > 18.5 && p.state.grounded && p.state.airTime === 0 && t === 0) input.compression = Math.max(0, Math.min(1, input.compression - extend * 8 * DT));
        if (!p.state.grounded) t = Math.max(t, p.state.airTime);
      }, () => t > 0 && p.state.grounded);
      return t;
    };
    expect(air(1)).toBeGreaterThan(air(0) + 0.08);
    expect(air(-1)).toBeLessThan(air(0) - 0.05);
  });
});

describe('centre of mass: landings', () => {
  function land(flipLeft: number, foreAft = 0) {
    const bus = new EventBus();
    const lands: { grade: string; weight: number }[] = [];
    bus.on('land', (e) => lands.push({ grade: e.grade, weight: e.weight ?? 0 }));
    const p = new SnowboardPhysics(new InclinedPlane(15), DEFAULT_PHYSICS, bus);
    p.reset(0, 0, 0, -1, 10);
    const input = createInput();
    input.pop = 0.6;
    p.step(input, DT);
    input.pop = 0;
    input.foreAft = foreAft;
    run(p, input, 400, () => { if (!p.state.grounded) p.state.flipAngle = flipLeft; }, () => p.state.grounded);
    return { ...lands[0]!, reason: p.state.crashReason };
  }

  it('weight centred over the board stomps', () => {
    const l = land(0);
    expect(l.grade).toBe('stomp');
    expect(Math.abs(l.weight)).toBeLessThan(0.2);
  });

  it('coming down a little short of a backflip lands on the tail: sketchy, not a stomp', () => {
    const l = land(0.5);
    expect(l.grade).toBe('sketchy');
    expect(l.weight).toBeLessThan(-0.5);
    expect(l.reason).toBeNull();
  });
});

describe('falls and stumbles', () => {
  it('a bail plays out: the rider slides on, ploughs to a stop, and the fall says which way they went', () => {
    const p = new SnowboardPhysics(new InclinedPlane(15));
    p.reset(0, 0, 0, -1, 14);
    p.state.velocity.x += 9; // hard sideways onto a flat base: catches the toe edge
    const input = createInput();
    run(p, input, 60);
    expect(p.state.crashReason).toBe('edgeCatch');
    expect(p.crash.active).toBe(true);
    expect(p.crash.throwToe).toBeGreaterThan(0.3);
    const at = p.state.position.clone();
    const v0 = p.crash.slideSpeed;
    for (let i = 0; i < 60; i++) p.step(input, DT);
    expect(p.state.position.distanceTo(at)).toBeGreaterThan(2);
    expect(p.crash.slideSpeed).toBeLessThan(v0);
    for (let i = 0; i < 120 * 6 && !p.crash.settled; i++) p.step(input, DT);
    expect(p.crash.settled).toBe(true);
    expect(p.crash.time).toBeLessThan(6);
    expect(p.crash.tumble).toBeGreaterThan(Math.PI);
  });

  it('clipping a tree is a stumble you ride out; hitting the trunk square ends the run', () => {
    const hit = (trunk: boolean) => {
      const bus = new EventBus();
      let stumbles = 0;
      bus.on('stumble', () => stumbles++);
      const obstacles = { hitObstacle: (_x: number, z: number, r: number) => z < -5 && z > -5.6 && (trunk || r > 0.2) };
      const p = new SnowboardPhysics(new InclinedPlane(10), DEFAULT_PHYSICS, bus, undefined, obstacles);
      p.reset(0, 0, 0, -1, 10);
      let wobble = 0;
      run(p, createInput(), 240, () => { wobble = Math.max(wobble, p.wobble); });
      return { stumbles, wobble, reason: p.state.crashReason, speed: p.speed };
    };
    const clip = hit(false);
    expect(clip.reason).toBeNull();
    expect(clip.stumbles).toBe(1);
    expect(clip.wobble).toBeGreaterThan(0.3);
    const square = hit(true);
    expect(square.reason).toBe('tree');
  });
});

describe('workout: effort read-out', () => {
  function session(crouch: (t: number) => number, edge: (t: number) => number) {
    const p = new SnowboardPhysics(new InclinedPlane(8));
    p.reset(0, 0, 0, -1, 8);
    const input = createInput();
    input.assist = 1;
    let t = 0;
    run(p, input, 120 * 20, () => { t += DT; input.compression = crouch(t); input.edge = edge(t); });
    expect(p.state.crashed).toBe(false);
    return p.effort;
  }

  it('standing tall and riding straight is nearly free; squats, a held low stance and linked turns all cost', () => {
    const idle = session(() => 0, () => 0);
    const held = session(() => 0.7, () => 0);
    const squats = session((t) => 0.5 - 0.5 * Math.cos(t * 2 * Math.PI), () => 0);
    const turns = session(() => 0.4, (t) => 0.5 * Math.sign(Math.sin((t * 2 * Math.PI) / 2)));
    expect(idle.intensity).toBeLessThan(0.02);
    expect(held.power).toBeGreaterThan(1.5);
    expect(held.squat).toBeGreaterThan(0.5);
    expect(squats.work).toBeGreaterThan(held.work * 1.5);
    expect(squats.intensity).toBeGreaterThan(0.5);
    expect(turns.turns).toBeGreaterThanOrEqual(18);
    expect(turns.turnsPerMinute).toBeGreaterThan(50);
    expect(turns.turnsPerMinute).toBeLessThan(70);
    expect(squats.kcal(75)).toBeGreaterThan(1);
    expect(squats.kcal(75)).toBeLessThan(15);
  });
});

describe('snow type', () => {
  it('a hard carve on ice chatters and holds a wider line than the same carve on a groomer', () => {
    const carve = (surface: 'groomer' | 'ice') => {
      const p = new SnowboardPhysics(new InclinedPlane(6, surface));
      p.reset(0, 0, 0, -1, 14);
      const input = createInput();
      input.edge = 0.6;
      input.compression = 0.5;
      input.assist = 1;
      let chatter = 0;
      run(p, input, 90, () => { chatter = Math.max(chatter, p.chatter); });
      return { chatter, turned: Math.abs(Math.atan2(p.state.velocity.x, -p.state.velocity.z)), crashed: p.state.crashed };
    };
    const ice = carve('ice'), groomer = carve('groomer');
    expect(groomer.chatter).toBe(0);
    expect(ice.chatter).toBeGreaterThan(0.3);
    expect(ice.turned).toBeLessThan(groomer.turned * 0.8);
    expect(ice.crashed).toBe(false);
  });

  it('a low stance holds an edge that standing tall lets go of', () => {
    const turned = (crouch: number) => {
      const p = new SnowboardPhysics(new InclinedPlane(6));
      p.reset(0, 0, 0, -1, 14);
      const input = createInput();
      input.edge = 0.6;
      input.compression = crouch;
      run(p, input, 30); // let the crouch settle before measuring
      const h0 = Math.atan2(p.state.velocity.x, -p.state.velocity.z);
      run(p, input, 90);
      return Math.abs(Math.atan2(p.state.velocity.x, -p.state.velocity.z) - h0);
    };
    expect(turned(0.8)).toBeGreaterThan(turned(0) * 1.05);
  });
});
