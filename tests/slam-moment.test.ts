import { describe, expect, it } from 'vitest';
import { SlamMoment } from '../src/physics/SlamMoment';
import { Stunt } from '../src/physics/Stunts';
import { GamepadRider, PAD, type PadLike } from '../src/input/GamepadInput';
import { KeyPad } from '../src/input/KeyPad';
import { GameLoop } from '../src/core/GameLoop';
import { trickPoints, type TrickFacts } from '../src/score/Scoring';

const DT = 1 / 120;

/** A guitar on a long rail, let go after a second; `at(m, t)` is called every step. */
function play(at: (m: SlamMoment, st: Stunt) => void, left = 9): { shown: number; hit: boolean; slams: number } {
  const st = new Stunt(), m = new SlamMoment();
  m.random = () => 0.6; // X
  let shown = 0, hit = false, slams = 0;
  for (let t = 0; t < 4; t += DT) {
    st.step(t < 1.5 && t > 0 ? 'Headliner' : '', left - t, DT);
    m.step(st, left - t, DT);
    if (st.slam) { slams++; hit = m.hit; }
    if (m.open) shown += DT;
    at(m, st);
  }
  return { shown, hit, slams };
}

describe('the button moment of a big slam', () => {
  it('shows while the board comes down, long enough to read and press', () => {
    const r = play(() => {});
    expect(r.slams).toBe(1);
    expect(r.shown).toBeGreaterThan(0.6);
    expect(r.hit).toBe(false);
  });

  it('shows ahead of time when the rail is ending', () => {
    expect(play(() => {}, 2.4).shown).toBeGreaterThan(0.6);
  });

  it('the right button makes it perfect, the wrong one or none only loses the bonus', () => {
    expect(play((m) => { if (m.open) m.press(2); }).hit).toBe(true);
    const wrong = play((m) => { if (m.open) m.press(0); });
    expect(wrong.hit).toBe(false);
    expect(wrong.slams).toBe(1);
    // (no second try by hammering on all four)
    expect(play((m) => { if (m.open) { m.press(0); m.press(1); m.press(2); m.press(3); } }).hit).toBe(false);
  });

  it('does not show for a plain handstand', () => {
    const st = new Stunt(), m = new SlamMoment();
    for (let t = 0; t < 3; t += DT) { st.step(t < 1.5 ? 'Skyscraper' : '', 9 - t, DT); m.step(st, 9 - t, DT); expect(m.open).toBe(false); }
  });

  it('never asks for a button that is held down already', () => {
    let asked = -1;
    play((m) => { m.busy = 1 << 2; if (m.open) asked = m.button; });
    expect(asked).toBe(3);
  });

  it('on the pad the press does nothing else: no jump, no grab, until it is let go', () => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    const pad: PadLike = { axes: [0, 0, 0, 0], buttons, mapping: 'standard', connected: true };
    const rider = new GamepadRider(), m = new SlamMoment();
    rider.source = () => pad;
    rider.moment = m;
    rider.engaged = true;
    const out = { edge: 0, foreAft: 0, compression: 0, pop: 0, windup: 0, pivot: 0, grab: 0, feet: 0 };
    m.open = true; m.button = 0;
    const set = (i: number, on: boolean): void => { buttons[i]!.pressed = on; buttons[i]!.value = on ? 1 : 0; };
    let pop = 0, crouch = 0, grab = 0;
    set(PAD.A, true); set(PAD.X, false);
    for (let i = 0; i < 60; i++) { out.pop = out.compression = out.grab = 0; rider.apply(DT, out); pop += out.pop; crouch = Math.max(crouch, out.compression); grab += out.grab; }
    expect(m.hit).toBe(true);
    set(PAD.A, false);
    for (let i = 0; i < 20; i++) { out.pop = 0; rider.apply(DT, out); pop += out.pop; }
    expect([pop, crouch, grab]).toEqual([0, 0, 0]);
    // Pressed again afterwards it is the knees again.
    m.reset();
    set(PAD.A, true);
    for (let i = 0; i < 60; i++) { out.compression = 0; rider.apply(DT, out); }
    expect(out.compression).toBeGreaterThan(0.5);
  });

  it('on the keys the same: X, E, Q and Space belong to it while it shows', () => {
    const keys = new KeyPad(), m = new SlamMoment();
    keys.moment = m;
    m.open = true; m.button = 2;
    keys.down('KeyE');
    expect([m.hit, keys.has('KeyE')]).toEqual([true, false]);
    keys.down('KeyE'); // (the keyboard repeats it)
    m.reset();
    keys.down('KeyE');
    expect(keys.has('KeyE')).toBe(false);
    keys.up('KeyE');
    keys.down('KeyE');
    expect(keys.has('KeyE')).toBe(true);
  });

  it('pays, and slow motion only stretches time', () => {
    const f: TrickFacts = { halves: 0, flips: 0, grabTime: 0, tweak: 0, airTime: 1, switchTakeoff: false, switchLanding: false, rail: 0, stomped: true, sweetSpot: false, stash: false };
    expect(trickPoints({ ...f, slams: 1 })).toBeGreaterThan(trickPoints(f) + 500);
    let steps = 0;
    const loop = new GameLoop({ step: () => { steps++; } });
    loop.frame(0);
    for (let i = 1; i <= 60; i++) loop.frame(i / 60);
    const real = steps;
    loop.rate = 0.5; steps = 0;
    for (let i = 61; i <= 120; i++) loop.frame(i / 60);
    expect(Math.abs(steps - real / 2)).toBeLessThan(3);
  });
});
