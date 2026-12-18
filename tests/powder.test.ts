import { describe, expect, it } from 'vitest';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { createInput } from '../src/physics/Biomechanics';
import { InclinedPlane } from './helpers';
import type { Ground, GroundSample } from '../src/terrain/Ground';

/** A face under 80 cm of loose snow. */
class DeepFace extends InclinedPlane implements Ground {
  constructor(pitch: number) { super(pitch, 'powder'); }
  override sample(x: number, z: number, out: GroundSample): GroundSample { super.sample(x, z, out); out.depth = 0.8; return out; }
}

const DT = 1 / 120;
/** Ride deep powder for a while at about one speed and report how the board sits and runs. */
function ride(speed: number, o: { foreAft?: number; pitch?: number; seconds?: number; hold?: boolean } = {}) {
  const p = new SnowboardPhysics(new DeepFace(o.pitch ?? 18), ARCADE_PHYSICS);
  p.reset(0, 0, 0, -1, speed);
  const i = createInput();
  i.foreAft = o.foreAft ?? 0;
  for (let t = 0; t < (o.seconds ?? 1.5); t += DT) {
    p.step(i, DT);
    if (o.hold !== false) p.state.velocity.setLength(speed); // (held at this speed: how it sits, not where it ends up)
  }
  return p;
}

describe('deep powder rides deep', () => {
  it('floats up with speed: sunk to the shins at walking pace, planing just under the surface when it runs', () => {
    const slow = ride(2), mid = ride(7), fast = ride(16);
    expect(slow.sink).toBeGreaterThan(0.65);
    expect(mid.sink).toBeLessThan(slow.sink - 0.1);
    expect(fast.sink).toBeLessThan(0.3);
    expect(fast.sink).toBeGreaterThan(0.15); // never hovering on top
    expect(fast.float).toBeGreaterThan(0.9);
    expect(slow.sinkDistance).toBeGreaterThan(fast.sinkDistance + 0.2);
  });

  it('leaning back lifts the nose and floats it sooner; weight on the nose buries it', () => {
    const centred = ride(6), back = ride(6, { foreAft: -1 }), nose = ride(6, { foreAft: 1 });
    expect(back.sink).toBeLessThan(centred.sink - 0.08);
    expect(nose.sink).toBeGreaterThan(centred.sink + 0.08);
  });

  it('sunk and slow it ploughs, floating it runs: slow snow drags far more for its speed', () => {
    const lost = (v: number) => { const p = ride(v, { pitch: 0, seconds: 1, hold: false }); return v - p.speed; };
    // On the flat a crawl loses most of its speed in a second; at pace the same snow costs a small share.
    expect(lost(3) / 3).toBeGreaterThan(0.12);
    expect(lost(16) / 16).toBeLessThan(0.2);
    expect(lost(3) / 3).toBeGreaterThan(0.6 * (lost(16) / 16));
  });

  it('a slash throws the board across its line: it digs in, scrubs speed without catching, and floats back up', () => {
    const p = new SnowboardPhysics(new DeepFace(18), ARCADE_PHYSICS);
    p.reset(0, 0, 0, -1, 14);
    const i = createInput();
    for (let t = 0; t < 1; t += DT) p.step(i, DT);
    const before = p.sink, v0 = p.speed;
    // Thrown across: the board turned 60 degrees to its line of travel.
    p.state.forward.applyAxisAngle(p.rideNormal, 60 * Math.PI / 180);
    let peak = 0, deepest = 0;
    for (let t = 0; t < 0.4; t += DT) { p.step(i, DT); peak = Math.max(peak, p.slash); deepest = Math.max(deepest, p.sink); }
    expect(p.state.crashed).toBe(false);
    expect(peak).toBeGreaterThan(0.6);
    expect(deepest).toBeGreaterThan(before + 0.15);
    expect(p.speed).toBeLessThan(v0); // on an 18 degree face it would have gained
    for (let t = 0; t < 2.5; t += DT) p.step(i, DT);
    expect(p.state.crashed).toBe(false);
    expect(p.slash).toBeLessThan(0.15);
    expect(p.sink).toBeLessThan(before + 0.08);
  });
});
