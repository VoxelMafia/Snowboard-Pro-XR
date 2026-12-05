import { describe, expect, it } from 'vitest';
import { AutoPop } from '../src/input/AutoPop';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { ProfileGround } from './helpers';

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** A 2 m ledge at 40 m: the snow breaks away over 30 cm. */
const ledge = (d: number): number => -2 * smooth((d - 40) / 0.3);
/** A kicker: 6 m ramp rising 1.1 m to a lip at 40 m, then back to the slope. */
const kicker = (d: number): number => (d < 34 || d > 40.3 ? 0 : d <= 40 ? 1.1 * smooth((d - 34) / 6) ** 1 : 1.1 * (1 - smooth((d - 40) / 0.3)));
/** A gentle roller, 30 m long and 1 m high. */
const roller = (d: number): number => (d < 30 || d > 60 ? 0 : 0.5 * (1 - Math.cos(((d - 30) / 30) * 2 * Math.PI)));

function ride(profile: (d: number) => number, speed: number, auto: boolean, manual = false, held: { foreAft?: number; windup?: number; flick?: boolean } = {}) {
  const ground = new ProfileGround(14, profile);
  const physics = new SnowboardPhysics(ground);
  physics.reset(0, 0, 0, -1, speed);
  physics.state.velocity.set(0, -speed * Math.sin(14 * Math.PI / 180), -speed * Math.cos(14 * Math.PI / 180));
  const pop = new AutoPop();
  pop.enabled = auto;
  const input = createInput();
  let air = 0, clear = 0, popAt = NaN, flip = 0, spin = 0;
  for (let i = 0; i < 120 * 8 && !physics.state.crashed; i++) {
    const s = physics.state;
    input.foreAft = held.flick && !s.grounded && s.airTime > 0.1 && s.airTime < 0.2 ? 0 : held.foreAft ?? 0;
    input.windup = -s.position.z > 38.8 ? held.windup ?? 0 : 0; // wound up on the way into the lip
    input.pop = manual && -s.position.z > 39.6 && -s.position.z < 39.9 && s.grounded ? 1 : 0;
    const before = pop.count;
    pop.apply(1 / 120, s, ground, input);
    if (pop.count > before) popAt = -s.position.z;
    physics.step(input, 1 / 120);
    if (!physics.state.grounded) {
      air += 1 / 120;
      flip = Math.max(flip, Math.abs(physics.state.flipAngle));
      spin = Math.max(spin, Math.abs(physics.state.spinAngle));
      const d = -physics.state.position.z;
      clear = Math.max(clear, physics.state.position.y - ground.height(d));
    }
  }
  return { air, clear, popAt, flip, spin, count: pop.count, crashed: physics.state.crashReason };
}

describe('auto jump', () => {
  for (const speed of [7, 12, 18]) {
    it(`${speed} m/s: pops by itself on the lip of a ledge and of a kicker`, () => {
      for (const [name, profile] of [['ledge', ledge], ['kicker', kicker]] as const) {
        const off = ride(profile, speed, false);
        const on = ride(profile, speed, true);
        console.info(`${name} v=${speed}: pop at ${on.popAt.toFixed(2)} m, air ${off.air.toFixed(2)} -> ${on.air.toFixed(2)} s, clearance ${off.clear.toFixed(2)} -> ${on.clear.toFixed(2)} m ${on.crashed ?? ''}`);
        expect(on.crashed).toBeNull();
        expect(on.count).toBe(1);
        expect(on.popAt).toBeGreaterThan(38); // on the lip (a fast rider leaves this rounded ramp a little early)
        expect(on.popAt).toBeLessThan(40.4);
        expect(on.air).toBeGreaterThan(off.air + 0.08);
      }
    });
  }

  it('stays on the snow on an even slope and over a gentle roller', () => {
    expect(ride(() => 0, 14, true).count).toBe(0);
    expect(ride(roller, 14, true).count).toBe(0);
  });

  it('an ollie from the rider on the lip still adds height', () => {
    const auto = ride(ledge, 12, true);
    const both = ride(ledge, 12, true, true);
    expect(both.crashed).toBeNull();
    expect(both.air).toBeGreaterThan(auto.air + 0.03);
  });

  it('an automatic jump flies straight: a lean or twist held into the lip is not a trick', () => {
    for (const profile of [ledge, kicker]) {
      const lean = ride(profile, 12, true, false, { foreAft: 1 });
      expect(lean.crashed).toBeNull();
      expect(lean.flip).toBeLessThan(0.05);
      const twist = ride(profile, 12, true, false, { windup: 0.3 });
      expect(twist.spin).toBeLessThan(0.15); // a loaded spin would be most of a rotation
    }
  });

  it('tricks on purpose still work: let go and lean again in the air, or ollie yourself', () => {
    const flick = ride(ledge, 12, true, false, { foreAft: -1, flick: true });
    expect(flick.flip).toBeGreaterThan(1);
    const own = ride(ledge, 12, true, true, { windup: 0.8 });
    expect(own.spin).toBeGreaterThan(0.5);
  });

  it('does nothing in the start hold, when creeping, or switched off', () => {
    const ground = new ProfileGround(14, ledge);
    const pop = new AutoPop();
    const input = createInput();
    const rider = { position: { x: 0, y: 0, z: -39.9 }, velocity: { x: 0, y: 0, z: -12 }, grounded: true, holding: true } as never as Parameters<AutoPop['apply']>[1];
    for (let i = 0; i < 60; i++) pop.apply(1 / 120, rider, ground, input);
    expect(input.pop).toBe(0);
    (rider as { holding: boolean }).holding = false;
    (rider.velocity as { z: number }).z = -2;
    for (let i = 0; i < 60; i++) pop.apply(1 / 120, rider, ground, input);
    expect(input.pop).toBe(0);
    (rider.velocity as { z: number }).z = -12;
    pop.apply(1 / 120, rider, ground, input);
    expect(input.pop).toBeGreaterThan(0.5);
  });
});
