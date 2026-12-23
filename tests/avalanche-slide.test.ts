import { describe, expect, it } from 'vitest';
import { SlabRelease, SwimMeter, triggerChance } from '../src/avalanche/SlabRelease';
import { rateSlope, type SlopeProfile } from '../src/avalanche/SlopeHazard';
import type { Line } from '../src/avalanche/LineChoice';
import { makeSnowpack, type Snowpack } from '../src/avalanche/Snowpack';
import { EventBus } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { InclinedPlane } from './helpers';

const day = (danger: 1 | 2 | 3 | 4 | 5, d = 6): Snowpack => ({
  day: d, danger, problem: 'wind slab', loaded: [true, true, false, false, false, false, false, true],
  elevation: 'alpine', newSnowCm: 40, windFrom: 4, windStrength: 3, signs: danger >= 4 ? ['whumpfs', 'shooting cracks'] : [],
});
const line = (sp: Snowpack, p: SlopeProfile): Line => ({ name: 't', lateral: 0, profile: p, hazard: rateSlope(sp, p) });
const LOADED_STEEP: SlopeProfile = { steepestDeg: 39, aspect: 0, convexity: 0.8, trap: 'gully', escape: false };
const SCOURED_MELLOW: SlopeProfile = { steepestDeg: 31, aspect: 4, convexity: 0, trap: 'none', escape: true };

/** Ride a slide headless: the rider moves at `speed` m/s, `cut` rad off the fall line, from the trigger. */
function ride(slide: SlabRelease, speed: number, cut: number, swimEffort = 0, seconds = 40): SlabRelease {
  let s = 0, l = 0;
  for (let t = 0; t < seconds && slide.phase !== 'escaped' && slide.phase !== 'surfaced' && slide.phase !== 'buried'; t += 1 / 60) {
    if (slide.phase !== 'caught') { s += Math.cos(cut) * speed / 60; l += Math.sin(cut) * speed / 60; }
    slide.update(1 / 60, s, l, swimEffort);
  }
  return slide;
}

describe('slab release: trigger', () => {
  it('orders trigger chance: loaded steep convex over a trap >> scoured mellow wrong aspect', () => {
    const sp = day(3);
    expect(triggerChance(line(sp, LOADED_STEEP))).toBeGreaterThan(0.6);
    expect(triggerChance(line(sp, SCOURED_MELLOW))).toBeLessThan(0.05);
    expect(triggerChance(line(day(4), LOADED_STEEP))).toBeGreaterThanOrEqual(triggerChance(line(day(2), LOADED_STEEP)));
  });

  it('is deterministic per seed, day and line', () => {
    const sp = makeSnowpack(9, 6), ln = line(sp, LOADED_STEEP);
    const a = new SlabRelease(), b = new SlabRelease();
    a.arm(ln, sp, 9, 100); b.arm(ln, sp, 9, 100);
    expect(a.triggerS).toBe(b.triggerS);
  });

  it('a right GO line almost never slides, a wrong GO slides often', () => {
    let goRuns = 0, goSlides = 0, badRuns = 0, badSlides = 0;
    const slide = new SlabRelease();
    for (let seed = 1; seed < 400; seed++) {
      const sp = makeSnowpack(seed, 4 + (seed % 6));
      for (const p of [LOADED_STEEP, SCOURED_MELLOW, { ...LOADED_STEEP, aspect: 4, trap: 'none' as const, escape: true }, { ...SCOURED_MELLOW, aspect: 0 }]) {
        const ln = line(sp, p);
        slide.arm(ln, sp, seed, 0);
        const slid = Number.isFinite(slide.triggerS);
        if (ln.hazard.go) { goRuns++; if (slid) goSlides++; } else { badRuns++; if (slid) badSlides++; }
      }
    }
    expect(goRuns).toBeGreaterThan(100);
    expect(badRuns).toBeGreaterThan(100);
    expect(goSlides / goRuns).toBeLessThan(0.08);
    expect(badSlides / badRuns).toBeGreaterThan(0.45);
  });
});

describe('slab release: chase down a track', () => {
  const chase = (speed: number, cut = 0) => {
    const s = new SlabRelease();
    s.chase(100, 0, 700);
    let caught = false, near = Infinity, at = 0;
    for (let t = 0; t < 60 && s.phase !== 'escaped'; t += 1 / 60) {
      at += speed / 60;
      s.update(1 / 60, at, at * cut);
      caught ||= s.caught;
      if (s.phase === 'sliding' && s.time > 4) near = Math.min(near, s.gap);
    }
    return { s, caught, near };
  };
  it('stays close behind whoever keeps moving, and stops where the track says', () => {
    for (const v of [22, 27, 38]) {
      const r = chase(v);
      expect(r.caught, `${v} m/s`).toBe(false);
      expect(r.near, `${v} m/s`).toBeGreaterThan(10);
      expect(r.near, `${v} m/s`).toBeLessThan(60);
      for (let t = 0; t < 10; t += 1 / 60) r.s.update(1 / 60, 2000, 0);
      expect(Math.abs(r.s.frontS - 700), `${v} m/s`).toBeLessThan(1.5);
    }
  });
  it('knocks a slow rider over without ending the run, and cannot be left to the side', () => {
    const r = chase(12);
    expect(r.caught).toBe(true);
    expect(r.s.phase).toBe('escaped');
    expect(r.s.debrief()).toBeNull();
    expect(chase(12, 2).caught).toBe(true);
  });
  it('leaves nothing behind for the next slide on the mountain', () => {
    const r = chase(27), sp = day(3);
    r.s.arm(line(sp, LOADED_STEEP), sp, 1, -25, true);
    ride(r.s, 25, 0);
    expect(r.s.escape).not.toBeNull();
    expect(r.s.runout).toBe(r.s.tuning.runout);
  });
});

describe('slab release: escape and burial', () => {
  const forced = (): SlabRelease => {
    const sp = day(3), s = new SlabRelease();
    s.arm(line(sp, LOADED_STEEP), sp, 1, -25, true); // breaks at s = 0
    return s;
  };

  it('warns first (whumpf), then the crown breaks above the rider', () => {
    const s = forced();
    s.update(1 / 60, 0, 0);
    expect(s.whumpf).toBe(true);
    expect(s.phase).toBe('warning');
    let released = false;
    for (let t = 0; t < 2 && !released; t += 1 / 60) { s.update(1 / 60, 3, 0); released = s.released; }
    expect(released).toBe(true);
    expect(s.crownS).toBeLessThan(3);
  });

  it('straight down at moderate speed gets caught; cutting out ~45 degrees at speed escapes to the flank', () => {
    expect(ride(forced(), 12, 0).phase).toBe('buried');
    // The debris now runs at up to 45 m/s: only a fast cut gets out of it.
    const out = ride(forced(), 25, Math.PI / 4);
    expect(out.phase).toBe('escaped');
    expect(out.escape).toBe('flank');
    expect(out.debrief()!.concept).toBe('escape routes');
  });

  it('caught: a hard swim stays on top, giving up is a burial with the rescue hook called', () => {
    expect(ride(forced(), 12, 0, 1).phase).toBe('surfaced');
    const s = forced();
    let hook = false;
    s.onBuried = () => { hook = true; };
    ride(s, 12, 0, 0);
    expect(s.phase).toBe('buried');
    expect(hook).toBe(true);
    expect(s.debrief()!.concept).toBe('terrain traps');
  });

  it('a burial ends the run: the rider is knocked down and stays down (one life)', () => {
    const bus = new EventBus();
    const p = new SnowboardPhysics(new InclinedPlane(30, 'powder'), undefined, bus);
    p.reset(0, 0, 0, -1, 10);
    let bail = '';
    bus.on('bail', (e) => { bail = e.reason; });
    p.knockDown('avalanche');
    expect(p.state.crashed).toBe(true);
    expect(bail).toBe('avalanche');
    const input = createInput();
    for (let i = 0; i < 600; i++) p.step(input, 1 / 120);
    expect(p.state.crashed).toBe(true);
  });
});

describe('swim parity', () => {
  it('VR arm strokes and the pad stick (and keys) read the same effort for the same vigour', () => {
    const dt = 1 / 60;
    const vr = new SwimMeter(), pad = new SwimMeter(), keys = new SwimMeter();
    for (let i = 0; i < 180; i++) {
      const t = i * dt;
      // Hands: strokes 3 per second, 0.5 m amplitude (~1.5 m/s each).
      const a = Math.sin(t * Math.PI * 2 * 1.5) * 0.25;
      vr.hands(dt, { x: -0.3, y: 1 + a, z: a }, { x: 0.3, y: 1 - a, z: -a });
      // Stick: swung end to end 3 times a second.
      pad.stick(dt, Math.sign(Math.sin(t * Math.PI * 2 * 1.5)));
      keys.keys(dt, Math.floor(t * 3) % 2 ? 1 : -1);
    }
    expect([vr.effort, pad.effort, keys.effort].map((e) => e > 0.7)).toEqual([true, true, true]); expect(vr.effort).toBeGreaterThan(0.7);
    expect(pad.effort).toBeGreaterThan(0.7);
    expect(keys.effort).toBeGreaterThan(0.7);
    // Doing nothing is no swim on any of them.
    const idle = new SwimMeter();
    for (let i = 0; i < 60; i++) idle.hands(dt, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 });
    expect(idle.effort).toBeLessThan(0.05);
  });

  it('the same vigour survives the swim from VR and from the pad', () => {
    for (const mode of ['vr', 'pad'] as const) {
      const sp = day(3), s = new SlabRelease(), m = new SwimMeter();
      s.arm(line(sp, LOADED_STEEP), sp, 1, -25, true);
      let t = 0, pos = 0;
      while (s.phase !== 'surfaced' && s.phase !== 'buried' && t < 30) {
        const dt = 1 / 60;
        t += dt;
        let e = 0;
        if (s.phase === 'caught') {
          const a = Math.sin(t * Math.PI * 3) * 0.25;
          e = mode === 'vr' ? m.hands(dt, { x: -0.3, y: 1 + a, z: a }, { x: 0.3, y: 1 - a, z: -a }) : m.stick(dt, Math.sign(Math.sin(t * Math.PI * 3)));
        } else pos += 12 * dt;
        s.update(dt, pos, 0, e);
      }
      expect(s.phase, mode).toBe('surfaced');
    }
  });
});
