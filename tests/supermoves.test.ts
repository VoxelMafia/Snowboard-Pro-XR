import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { DesktopController } from '../src/input/DesktopController';
import { PAD, type PadLike } from '../src/input/GamepadInput';
import { createInput } from '../src/physics/Biomechanics';
import { AUTO_STRAP_AT, Bindings, type SuperKind, BACK_FOOT, FRONT_FOOT, MIN_AIR, STRAP_TIME, SUPER_MIN } from '../src/physics/Bindings';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { POINTS, superPoints, trickPoints, type TrickFacts } from '../src/score/Scoring';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TrickTracker } from '../src/training/TrickTracker';
import { InclinedPlane } from './helpers';

const DT = 1 / 120;

/** Step the bindings through an air of `air` s, asking for `feet` from `from` to `to` s into it. */
function fly(b: Bindings, feet: number, grab: boolean, air: number, from = 0, to = air) {
  for (let t = 0; t < air; t += DT) b.step(t >= from && t < to ? feet : 0, grab, t, air - t, DT);
}

describe('bindings', () => {
  it('a foot comes out over STRAP_TIME, never in the first moments of an air, and straps back in when let go', () => {
    const b = new Bindings();
    b.step(FRONT_FOOT, false, MIN_AIR * 0.5, 2, DT);
    expect(b.front).toBe(0); // (a hop over a bump is not a super move)
    for (let t = MIN_AIR + DT; t < MIN_AIR + STRAP_TIME * 0.5; t += DT) b.step(FRONT_FOOT, false, t, 2, DT);
    expect(b.front).toBeGreaterThan(0.3);
    expect(b.front).toBeLessThan(0.7);
    for (let i = 0; i < STRAP_TIME / DT; i++) b.step(FRONT_FOOT, false, 0.6, 2, DT);
    expect(b.front).toBe(1);
    expect(b.back).toBe(0);
    expect(b.kind).toBe('One-foot');
    for (let i = 0; i < STRAP_TIME / DT + 1; i++) b.step(0, false, 1, 2, DT);
    expect(b.strapped).toBe(true);
  });

  it('both feet with a grab is a no-footer; both without one brings the board up, only once both feet are out', () => {
    const b = new Bindings();
    for (let t = 0.2; t < 0.6; t += DT) b.step(FRONT_FOOT | BACK_FOOT, true, t, 2, DT);
    expect(b.kind).toBe('No-foot');
    expect(b.board).toBe(0);
    for (let t = 0.6; t < 1.2; t += DT) b.step(FRONT_FOOT | BACK_FOOT, false, t, 2, DT);
    expect(b.kind).toBe('Board-off');
    // Let go: the board goes back down before a foot straps in.
    b.step(0, false, 1.3, 2, DT);
    expect(b.board).toBeLessThan(1);
    expect(b.front).toBe(1);
  });

  it('near the snow the feet strap in by themselves; the best move held long enough is what counts', () => {
    const b = new Bindings();
    fly(b, FRONT_FOOT | BACK_FOOT, true, 1.4);
    expect(b.touchdown()).toBe('clean'); // (held all the way, yet strapped in for the snow)
    const out: { superKind?: SuperKind; superTime?: number } = {};
    b.bestInto(out);
    expect(out.superKind).toBe('No-foot');
    expect(out.superTime!).toBeGreaterThan(1.4 - MIN_AIR - AUTO_STRAP_AT - 2 * STRAP_TIME);
    const short = new Bindings();
    fly(short, FRONT_FOOT, false, 1.2, 0.3, 0.3 + STRAP_TIME + SUPER_MIN * 0.5);
    short.bestInto(out);
    expect(out.superKind).toBe('');
  });

  it('the family: leading foot off with a grab is a can-can, both off on the nose a Superman', () => {
    const can = new Bindings();
    for (let t = 0.2; t < 0.7; t += DT) can.step(FRONT_FOOT, true, t, 2, DT);
    expect(can.kind).toBe('Can-can');
    expect(can.look).toBe('Can-can');
    const back = new Bindings();
    for (let t = 0.2; t < 0.7; t += DT) back.step(BACK_FOOT, true, t, 2, DT);
    expect(back.kind).toBe('One-foot');
    const sup = new Bindings();
    for (let t = 0.2; t < 0.7; t += DT) sup.step(FRONT_FOOT | BACK_FOOT, true, t, 2, DT, true);
    expect(sup.kind).toBe('Superman');
    // Easing back in, the body keeps the Superman shape until strapped in.
    for (let i = 0; i < 5; i++) sup.step(0, true, 0.71, 2, DT, true);
    expect(sup.kind).toBe('');
    expect(sup.look).toBe('Superman');
    for (let i = 0; i < 60; i++) sup.step(0, false, 0.8, 2, DT);
    expect(sup.look).toBe('');
    const out: { superKind?: SuperKind; superTime?: number } = {};
    sup.bestInto(out);
    expect(out.superKind).toBe('Superman');
  });

  it('touchdown: a foot still coming in is sketchy, the board still up is a fall', () => {
    const late = new Bindings();
    // An air too short to strap in from: the foot is still out at the snow.
    for (let t = 0.2; t < 0.6; t += DT) late.step(FRONT_FOOT, false, t, 1, DT);
    late.step(0, false, 0.6, 0.01, DT);
    expect(late.touchdown()).toBe('late');
    const up = new Bindings();
    for (let t = 0.2; t < 1.2; t += DT) up.step(FRONT_FOOT | BACK_FOOT, false, t, 2, DT);
    up.step(0, false, 1.2, 0.01, DT);
    expect(up.touchdown()).toBe('fall');
  });
});

describe('super moves on the pad, in the physics, in the points', () => {
  function rig() {
    const axes = [0, 0, 0, 0];
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    const pad: PadLike = { axes, buttons, mapping: 'standard', connected: true };
    const ctl = new DesktopController({ addEventListener: () => {}, removeEventListener: () => {} } as unknown as Window);
    ctl.pad.source = () => pad;
    const bus = new EventBus();
    const lands: LandingEvent[] = [], bails: string[] = [];
    bus.on('land', (e) => lands.push({ ...e }));
    bus.on('bail', (e) => bails.push(e.reason));
    const physics = new SnowboardPhysics(new InclinedPlane(24, 'powder'), ARCADE_PHYSICS, bus);
    ctl.pad.ride = physics;
    const input = createInput();
    const press = (i: number, on: boolean) => { buttons[i]!.pressed = on; buttons[i]!.value = on ? 1 : 0; };
    const stick = (x: number, y: number) => { axes[2] = x; axes[3] = y; };
    /** Launched off a big hit: 14 m up, 12 m/s down the hill (about 1.7 s of air). */
    const launch = () => {
      physics.reset(0, 0, 0, -1, 12);
      for (let i = 0; i < 30; i++) { ctl.sample(DT, input); physics.step(input, DT); }
      physics.state.position.y += 14;
      physics.state.grounded = false;
    };
    const fly = (until: () => boolean, each?: () => void) => {
      for (let i = 0; i < 120 * 6 && !physics.state.crashed; i++) {
        each?.();
        ctl.sample(DT, input);
        physics.step(input, DT);
        if (until()) break;
      }
    };
    return { press, stick, launch, fly, physics, input, lands, bails, ctl, bus };
  }

  it('LB is the leading foot, RB the trailing one, only in the air; RB no longer grabs', () => {
    const r = rig();
    r.physics.reset(0, 0, 0, -1, 10);
    r.press(PAD.LB, true); r.press(PAD.RB, true);
    for (let i = 0; i < 60; i++) { r.ctl.sample(DT, r.input); r.physics.step(r.input, DT); }
    expect(r.input.feet).toBe(0); // (on the snow nothing comes out)
    expect(r.input.grab).toBe(0);
    r.launch();
    r.fly(() => r.physics.state.airTime > 0.3);
    expect(r.input.feet).toBe(3);
    r.press(PAD.RB, false);
    r.fly(() => r.physics.state.airTime > 0.35);
    expect(r.input.feet).toBe(1);
  });

  for (const [name, buttons, grab, kind] of [
    ['one-footer', [PAD.LB], false, 'One-foot'],
    ['no-footer', [PAD.LB, PAD.RB], true, 'No-foot'],
    ['board-off', [PAD.LB, PAD.RB], false, 'Board-off'],
    ['superman (both feet, right stick up to the nose)', [PAD.LB, PAD.RB], 'nose', 'Superman'],
    ['can-can (leading foot, grab)', [PAD.LB], true, 'Can-can'],
  ] as const) {
    it(`a ${name} held through a big air is landed clean, named and paid`, () => {
      const r = rig();
      const tricks = new TrickTracker(r.bus, new SlopeSpline({ seed: 1 }), null);
      r.launch();
      for (const b of buttons) r.press(b, true);
      if (grab === 'nose') r.stick(0, -1); else r.press(PAD.X, grab);
      r.fly(() => r.lands.length > 0, () => { if (r.physics.timeToLand < 0.5) { r.press(PAD.X, false); r.stick(0, 0); } });
      expect(r.bails).toEqual([]);
      expect(r.lands[0]!.superKind, `air ${r.lands[0]!.airTime.toFixed(2)} s, held ${r.lands[0]!.superTime}`).toBe(kind);
      expect(r.lands[0]!.superTime!).toBeGreaterThan(0.35);
      expect(r.lands[0]!.grade).not.toBe('bail');
      expect(tricks.last!.trick.startsWith(kind)).toBe(true);
      // (a 14 m drop may come down sketchy: half points, still more than the move itself is worth on its own)
      expect(tricks.last!.points).toBeGreaterThanOrEqual(superPoints(kind, 0.5) * POINTS.sketchy);
    });
  }

  it('let go too late for a short air: a foot still out lands sketchy; the board still in the hands falls', () => {
    const r = rig();
    // A short air: 2 m up. The foot comes out, but the snow arrives before it is back in.
    r.physics.reset(0, 0, 0, -1, 10);
    for (let i = 0; i < 30; i++) { r.ctl.sample(DT, r.input); r.physics.step(r.input, DT); }
    r.physics.state.position.y += 1.6;
    r.physics.state.grounded = false;
    // (Forced at the last moment: what a rider gets when the snow comes before the foot is back in.)
    r.fly(() => r.lands.length > 0, () => { if (r.physics.timeToLand < 0.03) r.physics.bindings.front = 1; });
    expect(r.lands[0]!.grade).toBe('sketchy');
    const f = rig();
    f.physics.reset(0, 0, 0, -1, 10);
    for (let i = 0; i < 30; i++) { f.ctl.sample(DT, f.input); f.physics.step(f.input, DT); }
    f.physics.state.position.y += 1.6;
    f.physics.state.grounded = false;
    f.fly(() => f.lands.length > 0 || f.bails.length > 0, () => { if (f.physics.timeToLand < 0.03) f.physics.bindings.front = f.physics.bindings.back = f.physics.bindings.board = 1; });
    expect(f.bails).toEqual(['boardOff']);
  });

  it('points: each move is worth more than the last, and lifts a spin or flip in the same air', () => {
    expect(superPoints('One-foot', 1)).toBe(POINTS.oneFoot + POINTS.oneFootPerSecond);
    expect(superPoints('Can-can', 1)).toBeGreaterThan(superPoints('One-foot', 1));
    expect(superPoints('No-foot', 1)).toBeGreaterThan(superPoints('Can-can', 1));
    expect(superPoints('Superman', 1)).toBeGreaterThan(superPoints('No-foot', 1));
    expect(superPoints('Board-off', 1)).toBeGreaterThan(superPoints('Superman', 1));
    expect(superPoints('Board-off', 10)).toBe(superPoints('Board-off', POINTS.superHoldMax));
    expect(superPoints('', 1)).toBe(0);
    const base: TrickFacts = { halves: 2, flips: 0, grabTime: 0, tweak: 0, airTime: 0, switchTakeoff: false, switchLanding: false, rail: 0, stomped: true, sweetSpot: false, stash: false };
    const plain = trickPoints(base), withSuper = trickPoints({ ...base, superKind: 'One-foot', superTime: 1 });
    expect(withSuper).toBe(Math.round((250 * POINTS.superSpin + superPoints('One-foot', 1)) * POINTS.stomp));
    expect(withSuper).toBeGreaterThan(plain);
  });
});
