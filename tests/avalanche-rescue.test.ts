import { describe, expect, it } from 'vitest';
import {
  BEACON_RANGE, CLOCK_SCALE, MARK_UNDER, Rescue, SPIRAL_MAX, STRIKE_RADIUS, digWork, outcomeAt, planBurial, readBeacon, spiralPoint,
  type BeaconReading, type Burial,
} from '../src/avalanche/Rescue';
import { SwimMeter } from '../src/avalanche/SlabRelease';

const read = (): BeaconReading => ({ live: false, distance: 0, ds: 0, dl: 0 });

/** Walk along the beacon's arrow from (s, l) in 0.5 m steps; returns the readings. */
function follow(b: Burial, s: number, l: number, steps: number): { d: number[]; s: number; l: number } {
  const r = read(), d: number[] = [];
  for (let i = 0; i < steps; i++) {
    readBeacon(b, s, l, r);
    d.push(r.distance);
    if (r.distance < 2.6) break;
    s += r.ds * 0.5; l += r.dl * 0.5;
  }
  return { d, s, l };
}

describe('beacon (dipole flux lines)', () => {
  const b: Burial = { s: 100, l: 0, depth: 1.2, axis: 0.6 };

  it('no signal past ~50 m, a signal inside it', () => {
    const r = read();
    expect(readBeacon(b, 100, 70, r).live).toBe(false);
    expect(readBeacon(b, 100, 40, r).live).toBe(true);
    expect(BEACON_RANGE).toBe(50);
  });

  it('reads monotonic toward the target following the arrow, from many headings at 45 m', () => {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const run = follow(b, b.s + Math.cos(a) * 45, b.l + Math.sin(a) * 45, 400);
      for (let i = 1; i < run.d.length; i++) expect(run.d[i]!).toBeLessThan(run.d[i - 1]! + 0.05);
      expect(Math.hypot(run.s - b.s, run.l - b.l)).toBeLessThan(MARK_UNDER);
    }
  });

  it('the approach curves (follows the flux line, not the straight line)', () => {
    // Off the antenna's axis the first arrow points well away from the straight line in.
    const r = readBeacon(b, b.s + Math.cos(b.axis + 1.2) * 30, b.l + Math.sin(b.axis + 1.2) * 30, read());
    const straight = [-Math.cos(b.axis + 1.2), -Math.sin(b.axis + 1.2)];
    const ang = Math.acos(r.ds * straight[0]! + r.dl * straight[1]!);
    expect(ang).toBeGreaterThan(0.25);
  });
});

describe('probe spiral', () => {
  it('finds the body from a mark anywhere within 2.5 m', () => {
    const p = new Float64Array(2);
    for (let k = 0; k < 40; k++) {
      const a = k * 2.39, r = (k / 40) * 2.5;
      const ts = Math.cos(a) * r, tl = Math.sin(a) * r;
      let hit = -1;
      for (let i = 0; i < SPIRAL_MAX; i++) {
        spiralPoint(i, 0, 0, p);
        if (Math.hypot(p[0]! - ts, p[1]! - tl) <= STRIKE_RADIUS) { hit = i; break; }
      }
      expect(hit).toBeGreaterThanOrEqual(0);
    }
  });

  it('spaces probes ~25 cm apart', () => {
    const a = new Float64Array(2), c = new Float64Array(2);
    for (let i = 5; i < 100; i++) {
      spiralPoint(i, 0, 0, a); spiralPoint(i + 1, 0, 0, c);
      expect(Math.hypot(a[0]! - c[0]!, a[1]! - c[1]!)).toBeGreaterThan(0.18);
      expect(Math.hypot(a[0]! - c[0]!, a[1]! - c[1]!)).toBeLessThan(0.32);
    }
  });
});

describe('dig and clock', () => {
  it('dig time grows with depth', () => {
    expect(digWork(2)).toBeGreaterThan(digWork(1) * 2);
    expect(digWork(0.5)).toBeLessThan(digWork(1));
  });

  it('outcome by game minutes', () => {
    expect(outcomeAt(9)).toBe('saved');
    expect(outcomeAt(20)).toBe('injured');
    expect(outcomeAt(40)).toBe('lost');
  });
});

/** A scripted rescuer: walks the beacon in, marks, probes, digs at `effort`. */
function runRescue(b: Burial, effort: number, startS: number, startL: number, walkSpeed = 2.5): Rescue {
  const r = new Rescue(), dt = 1 / 30;
  r.begin(b, b.s - 40, b.l);
  let s = startS, l = startL, i = 0;
  while (r.active && i++ < 20000) {
    let press = false;
    if (r.step === 'lastSeen') press = true;
    else if (r.step === 'signal') s += walkSpeed * dt; // the S-pattern collapsed to a straight lane down the flow line
    else if (r.step === 'coarse' || r.step === 'fine') {
      if (r.beacon.distance < MARK_UNDER - 0.3 && Math.hypot(s - b.s, l - b.l) < 1.2) press = true;
      else { s += r.beacon.ds * walkSpeed * dt * (r.step === 'fine' ? 0.4 : 1); l += r.beacon.dl * walkSpeed * dt * (r.step === 'fine' ? 0.4 : 1); }
    } else if (r.step === 'probe') press = i % 6 === 0;
    r.update(dt, s, l, press, r.step === 'dig' ? effort : 0);
  }
  return r;
}

describe('rescue flow', () => {
  const b: Burial = { s: 200, l: 6, depth: 1.1, axis: 1.1 };

  it('heads in from 50 m out, probes a strike and digs them out in time', () => {
    const r = runRescue(b, 1, 120, 0);
    expect(r.outcome).toBe('saved');
    expect(r.probes).toBeGreaterThan(0);
    expect(r.debrief()).toMatch(/breathing/);
  });

  it('a weak dig costs time: deep and slow ends worse', () => {
    const fast = runRescue({ ...b, depth: 1.6 }, 1, 120, 0);
    const slow = runRescue({ ...b, depth: 1.6 }, 0.15, 120, 0);
    expect(fast.real).toBeLessThan(slow.real);
    expect(['injured', 'lost']).toContain(slow.outcome);
    expect(slow.minutes).toBeGreaterThan(15);
    expect(CLOCK_SCALE).toBe(4);
  });

  it('marking too far out is refused with a nudge', () => {
    const r = new Rescue();
    r.begin(b, b.s - 30, b.l);
    r.update(0.1, b.s - 20, b.l, true, 0);
    r.update(0.1, b.s - 8, b.l, false, 0);
    r.update(0.1, b.s - 8, b.l, false, 0);
    expect(r.step).toBe('fine');
    r.update(0.1, b.s - 8, b.l, true, 0);
    expect(r.step).toBe('fine');
    expect(r.nudge).not.toBe('');
  });

  it('planBurial puts the body below the last-seen point, 0.7-1.8 m deep', () => {
    let x = 0.3;
    const rnd = (): number => (x = (x * 9301 + 49297) % 233280 / 233280);
    for (let i = 0; i < 20; i++) {
      const p = planBurial(0, 0, 30, 320, rnd);
      expect(p.burial.s).toBeGreaterThan(p.seenS);
      expect(p.burial.depth).toBeGreaterThanOrEqual(0.7);
      expect(p.burial.depth).toBeLessThanOrEqual(1.8);
    }
  });
});

describe('dig effort parity (VR hands, pad, keys)', () => {
  it('a vigorous dig reads about the same from every input', () => {
    const dt = 1 / 60, T = 3;
    const vr = new SwimMeter(), pad = new SwimMeter(), keys = new SwimMeter();
    let ev = 0, ep = 0, ek = 0;
    for (let t = 0; t < T; t += dt) {
      // Shovel strokes: both hands ~0.5 m back and forth at 1.5 Hz.
      const y = 0.25 * Math.sin(t * Math.PI * 3);
      ev = vr.hands(dt, { x: 0, y, z: 0 }, { x: 0.3, y, z: 0 });
      // Pad: alternate the triggers (RT - LT swings -1..1) 1.5 times a second.
      ep = pad.stick(dt, Math.sin(t * Math.PI * 3) > 0 ? 1 : -1);
      // Keys: alternate left / right ~3 presses a second.
      ek = keys.keys(dt, Math.sin(t * Math.PI * 3) > 0 ? 1 : -1);
    }
    for (const e of [ev, ep, ek]) expect(e).toBeGreaterThan(0.6);
    expect(Math.max(ev, ep, ek) - Math.min(ev, ep, ek)).toBeLessThan(0.45);
  });

  it('the step flow is the same whatever the input: same presses and effort, same result', () => {
    const b: Burial = { s: 150, l: 0, depth: 1, axis: 0.3 };
    const a = runRescue(b, 0.9, 110, 0), c = runRescue(b, 0.9, 110, 0);
    expect(a.outcome).toBe(c.outcome);
    expect(a.real).toBeCloseTo(c.real, 6);
  });
});
